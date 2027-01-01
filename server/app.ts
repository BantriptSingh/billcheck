import crypto from 'crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import Decimal from 'decimal.js';
import {
  DEFAULT_COMPANY_SETTINGS,
  evaluateInvoiceV2,
  getFinancialYear,
  matchSupplier,
  normalizeDateIso,
  normalizeInvoiceNumber,
  normalizeSupplierName,
  validateGstin,
  type CheckingStepRecord,
  type CompanySettingsV2,
  type InvoiceV2,
  type MemberRole,
  type OrderDeliveryV2,
  type OrderItemV2,
  type OrderV2,
  type SourceType,
  type SupplierV2,
} from '../shared/verification.js';
import {
  getAdminDb,
  getAdminStorage,
  hmacBankAccount,
  STORAGE_BUCKET,
  verifyBearerUser,
  type AuthenticatedCaller,
} from './firebaseAdmin.js';
import { assertValidCompanyStoragePath, validateInvoiceBuffer } from './fileValidation.js';
import { extractInvoiceWithGemini } from './geminiExtractor.js';
import { writeAuditLog, writeAuditLogInTx } from './audit.js';

interface AuthedRequest extends Request {
  caller?: AuthenticatedCaller;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function safeId(raw: unknown): string {
  const s = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{1,128}$/.test(s) ? s : '';
}

function normalizeSettings(data: Record<string, unknown> | undefined): CompanySettingsV2 {
  if (!data) return DEFAULT_COMPANY_SETTINGS;
  const rates = Array.isArray(data.allowedGstRates)
    ? data.allowedGstRates.map((r) => Number(r)).filter((r) => Number.isFinite(r) && r >= 0 && r <= 50)
    : DEFAULT_COMPANY_SETTINGS.allowedGstRates;
  return {
    roundingTolerancePaise: Math.max(
      0,
      Number(data.roundingTolerancePaise ?? DEFAULT_COMPANY_SETTINGS.roundingTolerancePaise)
    ),
    priceTolerancePct: Math.max(
      0,
      Math.min(25, Number(data.priceTolerancePct ?? DEFAULT_COMPANY_SETTINGS.priceTolerancePct))
    ),
    highValueThresholdPaise: Math.max(
      0,
      Number(data.highValueThresholdPaise ?? DEFAULT_COMPANY_SETTINGS.highValueThresholdPaise)
    ),
    requireOwnerForBankChange: Boolean(
      data.requireOwnerForBankChange ?? DEFAULT_COMPANY_SETTINGS.requireOwnerForBankChange
    ),
    defaultGstRate: Math.max(
      0,
      Math.min(50, Number(data.defaultGstRate ?? DEFAULT_COMPANY_SETTINGS.defaultGstRate))
    ),
    allowedGstRates: rates.length > 0 ? rates : DEFAULT_COMPANY_SETTINGS.allowedGstRates,
    dailyAiLimitPerUser: Math.max(
      1,
      Number(data.dailyAiLimitPerUser ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerUser)
    ),
    dailyAiLimitPerCompany: Math.max(
      1,
      Number(data.dailyAiLimitPerCompany ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerCompany)
    ),
  };
}

async function getMemberRole(companyId: string, uid: string): Promise<MemberRole | null> {
  const db = getAdminDb();
  const snap = await db.collection('companies').doc(companyId).collection('members').doc(uid).get();
  if (!snap.exists) return null;
  const role = snap.data()?.role;
  return role === 'owner' || role === 'reviewer' || role === 'viewer' ? role : null;
}

async function queryDuplicateCandidates(
  companyId: string,
  normInvNo: string,
  gstin: string,
  normSupplier: string
): Promise<InvoiceV2[]> {
  const db = getAdminDb();
  const col = db.collection('companies').doc(companyId).collection('invoices');
  const map = new Map<string, InvoiceV2>();

  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [];
  if (normInvNo) {
    queries.push(col.where('normalizedInvoiceNumber', '==', normInvNo).get());
  }
  if (gstin) {
    queries.push(col.where('supplierGstin', '==', gstin.toUpperCase()).get());
  }
  if (normSupplier) {
    queries.push(col.where('normalizedSupplier', '==', normSupplier).get());
  }

  const snaps = await Promise.all(queries);
  for (const snap of snaps) {
    for (const d of snap.docs) {
      map.set(d.id, d.data() as InvoiceV2);
    }
  }
  return Array.from(map.values());
}

function buildUniqueApprovalKey(supplierId: string, normSupplier: string, financialYear: string, normInvNo: string): string {
  const supKey = (supplierId || normSupplier || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fyKey = financialYear.replace(/[^a-zA-Z0-9_-]/g, '_');
  const invKey = (normInvNo || 'missing').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${supKey}__${fyKey}__${invKey}`.slice(0, 128);
}

function handleError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : '';
  if (msg === 'BANK_HMAC_SECRET_MISSING') {
    res.status(503).json({ error: 'Server secret BANK_HMAC_SECRET is not configured yet.' });
    return;
  }
  if (msg === 'GEMINI_API_KEY_MISSING') {
    res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
    return;
  }
  if (msg.includes('PERMISSION_DENIED') || msg.includes('Could not load the default credentials')) {
    res.status(503).json({
      error: 'Server database access is not configured yet. Set FIREBASE_SERVICE_ACCOUNT_JSON in server secrets.',
    });
    return;
  }
  // Never log invoice or bank details
  console.error('API error:', err instanceof Error ? err.name : 'UnknownError');
  res.status(500).json({ error: 'The server could not finish this request. Please try again.' });
}

export function createApiApp(): express.Express {
  const app = express();

  // Security headers (frameguard off so AI Studio preview iframe works)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  // Auth middleware for all /api/* routes
  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const caller = await verifyBearerUser(req.headers.authorization);
      if (!caller) {
        res.status(401).json({ error: 'Please sign in with Google to continue.' });
        return;
      }
      req.caller = caller;
      next();
    } catch (err) {
      handleError(res, err);
    }
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // 1. Create company + owner + audit log atomically
  app.post('/api/companies', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const name = String(req.body?.name || '').trim().slice(0, 120);
      const gstin = String(req.body?.gstin || '').trim().toUpperCase().slice(0, 15);
      if (!name) {
        res.status(400).json({ error: 'Please enter your company or shop name.' });
        return;
      }
      if (gstin) {
        const gCheck = validateGstin(gstin);
        if (!gCheck.valid) {
          res.status(400).json({ error: gCheck.reason || 'Invalid GST number.' });
          return;
        }
      }

      const db = getAdminDb();
      const companyId = makeId('co');
      const now = new Date().toISOString();
      const company = {
        id: companyId,
        name,
        ownerUid: caller.uid,
        gstin,
        ...DEFAULT_COMPANY_SETTINGS,
        createdAt: now,
        updatedAt: now,
      };
      const member = {
        uid: caller.uid,
        companyId,
        email: caller.email,
        displayName: caller.displayName,
        role: 'owner' as const,
        invitedBy: caller.uid,
        inviteId: '',
        joinedAt: now,
      };

      await db.runTransaction(async (tx) => {
        const userRef = db.collection('users').doc(caller.uid);
        const userSnap = await tx.get(userRef);
        tx.set(db.collection('companies').doc(companyId), company);
        tx.set(db.collection('companies').doc(companyId).collection('members').doc(caller.uid), member);
        if (userSnap.exists) {
          tx.update(userRef, { companyId, role: 'owner', updatedAt: now });
        } else {
          tx.set(userRef, {
            uid: caller.uid,
            email: caller.email,
            displayName: caller.displayName,
            companyId,
            role: 'owner',
            theme: 'clear',
            createdAt: now,
            updatedAt: now,
          });
        }
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'COMPANY_CREATED',
          targetType: 'company',
          targetId: companyId,
          summary: `Created company ${name}`,
        });
      });

      res.status(201).json({ company, member });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 2. Team Invites
  app.post('/api/invites', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const email = String(req.body?.email || '').trim().toLowerCase();
      const role = req.body?.role as MemberRole;
      if (!companyId || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !['owner', 'reviewer', 'viewer'].includes(role)) {
        res.status(400).json({ error: 'Please provide a valid email address and role.' });
        return;
      }
      const callerRole = await getMemberRole(companyId, caller.uid);
      if (callerRole !== 'owner') {
        res.status(403).json({ error: 'Only company owners can send invites.' });
        return;
      }

      const db = getAdminDb();
      const coSnap = await db.collection('companies').doc(companyId).get();
      if (!coSnap.exists) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      const inviteId = makeId('invt');
      const now = new Date().toISOString();
      const invite = {
        id: inviteId,
        companyId,
        companyName: String(coSnap.data()?.name || 'Company'),
        email,
        role,
        status: 'pending' as const,
        createdBy: caller.uid,
        createdAt: now,
        updatedAt: now,
      };
      await db.runTransaction(async (tx) => {
        tx.set(db.collection('invites').doc(inviteId), invite);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVITE_CREATED',
          targetType: 'invite',
          targetId: inviteId,
          summary: `Invited ${email} as ${role}`,
        });
      });
      res.status(201).json({ invite });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/invites/accept', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const inviteId = safeId(req.body?.inviteId);
      if (!inviteId) {
        res.status(400).json({ error: 'Invalid invite ID.' });
        return;
      }
      const db = getAdminDb();
      const now = new Date().toISOString();
      let joinedCompanyId = '';

      await db.runTransaction(async (tx) => {
        const invRef = db.collection('invites').doc(inviteId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) {
          throw new Error('INVITE_NOT_FOUND');
        }
        const inv = invSnap.data()!;
        if (inv.status !== 'pending') {
          throw new Error('INVITE_NOT_PENDING');
        }
        if (String(inv.email || '').toLowerCase() !== caller.email) {
          throw new Error('INVITE_EMAIL_MISMATCH');
        }
        joinedCompanyId = String(inv.companyId);
        tx.update(invRef, { status: 'accepted', updatedAt: now });
        tx.set(db.collection('companies').doc(joinedCompanyId).collection('members').doc(caller.uid), {
          uid: caller.uid,
          companyId: joinedCompanyId,
          email: caller.email,
          displayName: caller.displayName,
          role: inv.role,
          invitedBy: inv.createdBy,
          inviteId,
          joinedAt: now,
        });
        tx.set(
          db.collection('users').doc(caller.uid),
          {
            uid: caller.uid,
            email: caller.email,
            displayName: caller.displayName,
            companyId: joinedCompanyId,
            role: inv.role,
            updatedAt: now,
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          companyId: joinedCompanyId,
          actorUid: caller.uid,
          action: 'INVITE_ACCEPTED',
          targetType: 'member',
          targetId: caller.uid,
          summary: `Accepted invite as ${inv.role}`,
        });
      });

      res.json({ companyId: joinedCompanyId });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'INVITE_NOT_FOUND') {
        res.status(404).json({ error: 'Invite not found.' });
        return;
      }
      if (m === 'INVITE_NOT_PENDING') {
        res.status(409).json({ error: 'This invite is no longer active.' });
        return;
      }
      if (m === 'INVITE_EMAIL_MISMATCH') {
        res.status(403).json({ error: 'This invite belongs to a different email address.' });
        return;
      }
      handleError(res, err);
    }
  });

  app.post('/api/invites/:id/revoke', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const inviteId = safeId(req.params.id);
      const db = getAdminDb();
      const invSnap = await db.collection('invites').doc(inviteId).get();
      if (!invSnap.exists) {
        res.status(404).json({ error: 'Invite not found.' });
        return;
      }
      const companyId = String(invSnap.data()!.companyId);
      if ((await getMemberRole(companyId, caller.uid)) !== 'owner') {
        res.status(403).json({ error: 'Only company owners can revoke invites.' });
        return;
      }
      await db.runTransaction(async (tx) => {
        tx.update(db.collection('invites').doc(inviteId), {
          status: 'revoked',
          updatedAt: new Date().toISOString(),
        });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVITE_REVOKED',
          targetType: 'invite',
          targetId: inviteId,
          summary: 'Revoked pending invite',
        });
      });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.patch('/api/members/:uid', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const memberUid = safeId(req.params.uid);
      const companyId = safeId(req.body?.companyId);
      const role = req.body?.role as MemberRole;
      if (!companyId || !memberUid || !['owner', 'reviewer', 'viewer'].includes(role)) {
        res.status(400).json({ error: 'Invalid member update request.' });
        return;
      }
      if (memberUid === caller.uid) {
        res.status(400).json({ error: 'You cannot change your own role.' });
        return;
      }
      if ((await getMemberRole(companyId, caller.uid)) !== 'owner') {
        res.status(403).json({ error: 'Only company owners can change roles.' });
        return;
      }
      const db = getAdminDb();
      await db.runTransaction(async (tx) => {
        tx.update(db.collection('companies').doc(companyId).collection('members').doc(memberUid), { role });
        tx.update(db.collection('users').doc(memberUid), { role, updatedAt: new Date().toISOString() });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'MEMBER_ROLE_UPDATED',
          targetType: 'member',
          targetId: memberUid,
          summary: `Changed role to ${role}`,
        });
      });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.delete('/api/members/:uid', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const memberUid = safeId(req.params.uid);
      const companyId = safeId(req.query.companyId || req.body?.companyId);
      if (!companyId || !memberUid || memberUid === caller.uid) {
        res.status(400).json({ error: 'Invalid member removal request.' });
        return;
      }
      if ((await getMemberRole(companyId, caller.uid)) !== 'owner') {
        res.status(403).json({ error: 'Only company owners can remove members.' });
        return;
      }
      const db = getAdminDb();
      await db.runTransaction(async (tx) => {
        tx.delete(db.collection('companies').doc(companyId).collection('members').doc(memberUid));
        tx.set(
          db.collection('users').doc(memberUid),
          { companyId: '', role: 'none', updatedAt: new Date().toISOString() },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'MEMBER_REMOVED',
          targetType: 'member',
          targetId: memberUid,
          summary: 'Removed team member',
        });
      });
      res.json({ ok: true });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 3. Company settings (includes allowedGstRates)
  app.patch('/api/settings', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      if (!companyId) {
        res.status(400).json({ error: 'Company ID is required.' });
        return;
      }
      if ((await getMemberRole(companyId, caller.uid)) !== 'owner') {
        res.status(403).json({ error: 'Only company owners can update settings.' });
        return;
      }

      const patch: Record<string, unknown> = { updatedAt: new Date().toISOString() };
      if (typeof req.body?.name === 'string' && req.body.name.trim()) {
        patch.name = req.body.name.trim().slice(0, 120);
      }
      if (typeof req.body?.gstin === 'string') {
        const cleanG = req.body.gstin.trim().toUpperCase();
        if (cleanG && !validateGstin(cleanG).valid) {
          res.status(400).json({ error: 'Invalid company GST number.' });
          return;
        }
        patch.gstin = cleanG;
      }
      if (req.body?.roundingTolerancePaise !== undefined) {
        patch.roundingTolerancePaise = Math.max(0, Math.min(50000, Math.round(Number(req.body.roundingTolerancePaise) || 0)));
      }
      if (req.body?.priceTolerancePct !== undefined) {
        patch.priceTolerancePct = Math.max(0, Math.min(25, Number(req.body.priceTolerancePct) || 0));
      }
      if (req.body?.highValueThresholdPaise !== undefined) {
        patch.highValueThresholdPaise = Math.max(0, Math.round(Number(req.body.highValueThresholdPaise) || 0));
      }
      if (typeof req.body?.requireOwnerForBankChange === 'boolean') {
        patch.requireOwnerForBankChange = req.body.requireOwnerForBankChange;
      }
      if (req.body?.defaultGstRate !== undefined) {
        patch.defaultGstRate = Math.max(0, Math.min(50, Number(req.body.defaultGstRate) || 18));
      }
      if (Array.isArray(req.body?.allowedGstRates)) {
        const cleanRates = Array.from(
          new Set(
            req.body.allowedGstRates
              .map((r: unknown) => Number(r))
              .filter((r: number) => Number.isFinite(r) && r >= 0 && r <= 50)
          )
        ).sort((a, b) => (a as number) - (b as number));
        if (cleanRates.length === 0) {
          res.status(400).json({ error: 'Keep at least one allowed GST rate.' });
          return;
        }
        patch.allowedGstRates = cleanRates;
      }

      const db = getAdminDb();
      await db.runTransaction(async (tx) => {
        tx.update(db.collection('companies').doc(companyId), patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'SETTINGS_UPDATED',
          targetType: 'settings',
          targetId: companyId,
          summary: 'Updated company verification settings',
        });
      });

      res.json({ ok: true, patch });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 4. Multi-item Orders & separate Deliveries
  app.post('/api/orders', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can add orders.' });
        return;
      }

      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Add at least one item to the order.' });
        return;
      }

      const items: OrderItemV2[] = rawItems.slice(0, 100).map((it: Record<string, unknown>, idx: number) => ({
        itemId: safeId(it.itemId) || `item-${idx + 1}`,
        description: String(it.description || '').trim().slice(0, 200),
        orderedQty: new Decimal(String(it.orderedQty || '0').replace(/[^0-9.]/g, '') || '0').toString(),
        unitPricePaise: Math.max(0, Math.round(Number(it.unitPricePaise) || 0)),
        gstRate: Math.max(0, Math.min(50, Number(it.gstRate) || 0)),
        billedQty: '0',
      }));

      if (items.some((i) => !i.description)) {
        res.status(400).json({ error: 'Every order item needs a name.' });
        return;
      }

      const now = new Date().toISOString();
      const orderId = makeId('po');
      const order: OrderV2 = {
        id: orderId,
        companyId,
        poNumber: String(req.body?.poNumber || '').trim().slice(0, 64),
        supplierId: safeId(req.body?.supplierId),
        supplierName: String(req.body?.supplierName || '').trim().slice(0, 160),
        supplierGstin: String(req.body?.supplierGstin || '').trim().toUpperCase().slice(0, 15),
        items,
        createdBy: caller.uid,
        createdAt: now,
        updatedAt: now,
      };

      const db = getAdminDb();
      await db.runTransaction(async (tx) => {
        tx.set(db.collection('companies').doc(companyId).collection('orders').doc(orderId), order);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'ORDER_CREATED',
          targetType: 'order',
          targetId: orderId,
          summary: `Created order ${order.poNumber || orderId} with ${items.length} items`,
        });
      });

      res.status(201).json({ order });
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/orders/:orderId/deliveries', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const orderId = safeId(req.params.orderId);
      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can record deliveries.' });
        return;
      }
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        res.status(400).json({ error: 'Include at least one delivered item.' });
        return;
      }
      const deliveryId = makeId('del');
      const now = new Date().toISOString();
      const delivery: OrderDeliveryV2 = {
        id: deliveryId,
        companyId,
        orderId,
        receivedDate: normalizeDateIso(String(req.body?.receivedDate || now.slice(0, 10))) || now.slice(0, 10),
        items: rawItems.slice(0, 100).map((it: Record<string, unknown>) => ({
          itemId: safeId(it.itemId) || 'item-1',
          deliveredQty: new Decimal(String(it.deliveredQty || '0').replace(/[^0-9.]/g, '') || '0').toString(),
        })),
        createdBy: caller.uid,
        createdAt: now,
      };

      const db = getAdminDb();
      await db.runTransaction(async (tx) => {
        const orderRef = db.collection('companies').doc(companyId).collection('orders').doc(orderId);
        const orderSnap = await tx.get(orderRef);
        if (!orderSnap.exists) throw new Error('ORDER_NOT_FOUND');
        tx.set(db.collection('companies').doc(companyId).collection('deliveries').doc(deliveryId), delivery);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'DELIVERY_RECORDED',
          targetType: 'delivery',
          targetId: deliveryId,
          summary: `Recorded delivery for order ${orderId}`,
        });
      });

      res.status(201).json({ delivery });
    } catch (err) {
      if (err instanceof Error && err.message === 'ORDER_NOT_FOUND') {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      handleError(res, err);
    }
  });

  // 5. Storage-backed invoice checking with real step persistence & AI daily limits
  app.post('/api/invoices/check', requireAuth, async (req: AuthedRequest, res: Response) => {
    const db = getAdminDb();
    let companyId = '';
    let invoiceId = '';

    try {
      const caller = req.caller!;
      companyId = safeId(req.body?.companyId);
      invoiceId = safeId(req.body?.invoiceId) || makeId('inv');
      const sourceType = (['camera', 'photo', 'pdf'].includes(req.body?.sourceType)
        ? req.body.sourceType
        : 'photo') as SourceType;

      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can upload invoices.' });
        return;
      }

      const storagePath = assertValidCompanyStoragePath(companyId, req.body?.storagePath);
      const coSnap = await db.collection('companies').doc(companyId).get();
      if (!coSnap.exists) {
        res.status(404).json({ error: 'Company not found.' });
        return;
      }
      const settings = normalizeSettings(coSnap.data());

      // Enforce per-user and per-company daily AI usage limits atomically
      const todayKey = new Date().toISOString().slice(0, 10);
      await db.runTransaction(async (tx) => {
        const usageRef = db.collection('companies').doc(companyId).collection('aiUsage').doc(todayKey);
        const snap = await tx.get(usageRef);
        const data = snap.exists ? snap.data()! : { companyCount: 0, byUser: {} };
        const companyCount = Number(data.companyCount || 0);
        const userCount = Number((data.byUser || {})[caller.uid] || 0);
        if (userCount >= settings.dailyAiLimitPerUser) {
          throw new Error('USER_AI_LIMIT');
        }
        if (companyCount >= settings.dailyAiLimitPerCompany) {
          throw new Error('COMPANY_AI_LIMIT');
        }
        tx.set(
          usageRef,
          {
            date: todayKey,
            companyCount: companyCount + 1,
            byUser: { ...(data.byUser || {}), [caller.uid]: userCount + 1 },
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      });

      const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
      const now = new Date().toISOString();
      const steps: CheckingStepRecord[] = [
        { id: 'file', label: 'Verify file type and size', state: 'running' },
        { id: 'read', label: 'Read the invoice', state: 'waiting' },
        { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
        { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
      ];

      // Save invoice as "checking" FIRST
      await db.runTransaction(async (tx) => {
        const baseDoc: InvoiceV2 = {
          id: invoiceId,
          companyId,
          uploadedBy: caller.uid,
          sourceType,
          storagePath,
          supplierId: '',
          supplierName: 'Checking...',
          normalizedSupplier: '',
          supplierGstin: '',
          invoiceNumber: '',
          normalizedInvoiceNumber: '',
          financialYear: getFinancialYear(now.slice(0, 10)),
          poNumber: '',
          invoiceDate: '',
          currencySymbol: '₹',
          placeOfSupplyStateCode: '',
          lineItems: [],
          subtotalPaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
          taxPaise: 0,
          taxRate: 0,
          totalPaise: 0,
          extraPaise: 0,
          bankName: '',
          bankAccountLast4: '',
          bankAccountHmac: '',
          bankIfsc: '',
          bankChangeConfirmed: false,
          status: 'checking',
          archived: false,
          problems: [],
          checkedItems: [],
          notCheckedItems: [],
          checkingSteps: steps,
          headline: 'Checking invoice...',
          headlineNote: '',
          shortSummary: 'Checking...',
          comparisonTitle: '',
          expectedLabel: '',
          expectedValue: '',
          actualLabel: '',
          actualValue: '',
          linkedOrderId: '',
          emailDraft: '',
          promptInjectionDetected: false,
          decisionBy: '',
          decisionReason: '',
          uniqueApprovalKey: '',
          createdAt: now,
          updatedAt: now,
        };
        tx.set(invRef, baseDoc);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_UPLOADED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Uploaded ${sourceType} invoice for checking`,
        });
      });

      // Step 1: Download from Storage & validate real magic bytes, 10 MB, 5 PDF pages
      const bucket = STORAGE_BUCKET ? getAdminStorage().bucket(STORAGE_BUCKET) : getAdminStorage().bucket();
      const [fileBuf] = await bucket.file(storagePath).download();
      const validated = await validateInvoiceBuffer(fileBuf);

      steps[0] = { ...steps[0], state: 'done', status: 'ok', statusText: 'OK', finishedAt: new Date().toISOString() };
      steps[1] = { ...steps[1], state: 'running' };
      await invRef.update({ checkingSteps: steps, updatedAt: new Date().toISOString() });

      // Step 2: Real Gemini extraction
      const extracted = await extractInvoiceWithGemini(fileBuf, validated.mimeType);
      if (!extracted.readable) {
        steps[1] = {
          ...steps[1],
          state: 'failed',
          status: 'serious',
          statusText: 'Unreadable',
          finishedAt: new Date().toISOString(),
        };
        await invRef.update({
          status: 'needs_check',
          headline: 'Could not finish checking',
          headlineNote: extracted.unreadableReason || 'The photo or PDF could not be read clearly.',
          shortSummary: 'Could not finish checking',
          checkingSteps: steps,
          updatedAt: new Date().toISOString(),
        });
        await writeAuditLog(db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_CHECK_FAILED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: 'File could not be read clearly',
        });
        res.status(200).json({ invoiceId, status: 'needs_check', readable: false, reason: extracted.unreadableReason });
        return;
      }

      steps[1] = { ...steps[1], state: 'done', status: 'ok', statusText: 'OK', finishedAt: new Date().toISOString() };
      steps[2] = { ...steps[2], state: 'running' };
      await invRef.update({ checkingSteps: steps, updatedAt: new Date().toISOString() });

      // Step 3: Keyed HMAC bank account + server-wide duplicate query
      const bankInfo = hmacBankAccount(extracted.bankAccountNumber);
      const normSupplier = normalizeSupplierName(extracted.supplierName);
      const normInvNo = normalizeInvoiceNumber(extracted.invoiceNumber);
      const [candidateInvoices, suppliersSnap, ordersSnap, deliveriesSnap] = await Promise.all([
        queryDuplicateCandidates(companyId, normInvNo, extracted.supplierGstin, normSupplier),
        db.collection('companies').doc(companyId).collection('suppliers').get(),
        db.collection('companies').doc(companyId).collection('orders').get(),
        db.collection('companies').doc(companyId).collection('deliveries').get(),
      ]);

      steps[2] = { ...steps[2], state: 'done', status: 'ok', statusText: 'OK', finishedAt: new Date().toISOString() };
      steps[3] = { ...steps[3], state: 'running' };
      await invRef.update({ checkingSteps: steps, updatedAt: new Date().toISOString() });

      const suppliers = suppliersSnap.docs.map((d) => d.data() as SupplierV2);
      const orders = ordersSnap.docs.map((d) => d.data() as OrderV2);
      const deliveries = deliveriesSnap.docs.map((d) => d.data() as OrderDeliveryV2);

      // Step 4: Full deterministic verification
      const result = evaluateInvoiceV2({
        extracted,
        bankAccountHmac: bankInfo.hmac,
        existingInvoices: candidateInvoices,
        suppliers,
        orders,
        deliveries,
        settings,
        currentInvoiceId: invoiceId,
      });

      steps[3] = {
        ...steps[3],
        state: 'done',
        status: result.severity,
        statusText: result.severity === 'ok' ? 'OK' : result.severity === 'serious' ? 'Serious' : 'Check',
        finishedAt: new Date().toISOString(),
      };

      const fy = getFinancialYear(extracted.invoiceDate || new Date().toISOString().slice(0, 10));
      const finalPatch = {
        supplierId: result.matchedSupplierId,
        supplierName: extracted.supplierName,
        normalizedSupplier: normSupplier,
        supplierGstin: extracted.supplierGstin,
        invoiceNumber: extracted.invoiceNumber,
        normalizedInvoiceNumber: normInvNo,
        financialYear: fy,
        poNumber: extracted.poNumber,
        invoiceDate: extracted.invoiceDate,
        currencySymbol: extracted.currencySymbol,
        placeOfSupplyStateCode: extracted.placeOfSupplyStateCode,
        lineItems: extracted.lineItems,
        subtotalPaise: extracted.subtotalPaise,
        cgstPaise: extracted.cgstPaise,
        sgstPaise: extracted.sgstPaise,
        igstPaise: extracted.igstPaise,
        taxPaise: extracted.taxPaise,
        taxRate: extracted.taxRate,
        totalPaise: extracted.totalPaise,
        extraPaise: result.extraPaise,
        bankName: extracted.bankName,
        bankAccountLast4: bankInfo.last4,
        bankAccountHmac: bankInfo.hmac,
        bankIfsc: extracted.bankIfsc,
        status: result.status,
        problems: result.problems,
        checkedItems: result.checkedItems,
        notCheckedItems: result.notCheckedItems,
        checkingSteps: steps,
        headline: result.headline,
        headlineNote: result.headlineNote,
        shortSummary: result.shortSummary,
        comparisonTitle: result.comparisonTitle,
        expectedLabel: result.expectedLabel,
        expectedValue: result.expectedValue,
        actualLabel: result.actualLabel,
        actualValue: result.actualValue,
        linkedOrderId: result.linkedOrderId,
        emailDraft: result.emailDraft,
        promptInjectionDetected: result.promptInjectionDetected,
        updatedAt: new Date().toISOString(),
      };

      await db.runTransaction(async (tx) => {
        tx.update(invRef, finalPatch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_CHECKED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Completed checks (${result.status}, ${result.problems.length} problems)`,
        });
      });

      const finalSnap = await invRef.get();
      res.status(200).json({ invoice: finalSnap.data(), readable: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'USER_AI_LIMIT') {
        res.status(429).json({ error: 'Daily invoice check limit reached for your account.' });
        return;
      }
      if (msg === 'COMPANY_AI_LIMIT') {
        res.status(429).json({ error: 'Daily invoice check limit reached for your company.' });
        return;
      }
      // If invoice already started checking, mark failed plainly
      if (companyId && invoiceId) {
        try {
          await db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId).update({
            status: 'needs_check',
            headline: 'Could not finish checking',
            headlineNote: 'Please try uploading the invoice again.',
            shortSummary: 'Could not finish checking',
            updatedAt: new Date().toISOString(),
          });
          await writeAuditLog(db, {
            companyId,
            actorUid: req.caller?.uid || 'system',
            action: 'INVOICE_CHECK_FAILED',
            targetType: 'invoice',
            targetId: invoiceId,
            summary: 'Check failed before completion',
          });
        } catch {
          // ignore secondary failure
        }
      }
      handleError(res, err);
    }
  });

  // 6. Re-check invoice after linking an order
  app.post('/api/invoices/:id/recheck', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const invoiceId = safeId(req.params.id);
      const linkedOrderId = safeId(req.body?.orderId);
      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can re-check invoices.' });
        return;
      }

      const db = getAdminDb();
      const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
      const invSnap = await invRef.get();
      if (!invSnap.exists) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const inv = invSnap.data() as InvoiceV2;
      if (inv.status === 'approved' || inv.status === 'sent_back') {
        res.status(409).json({ error: 'Decided invoices cannot be changed.' });
        return;
      }

      const [coSnap, candidateInvoices, suppliersSnap, ordersSnap, deliveriesSnap] = await Promise.all([
        db.collection('companies').doc(companyId).get(),
        queryDuplicateCandidates(companyId, inv.normalizedInvoiceNumber, inv.supplierGstin, inv.normalizedSupplier),
        db.collection('companies').doc(companyId).collection('suppliers').get(),
        db.collection('companies').doc(companyId).collection('orders').get(),
        db.collection('companies').doc(companyId).collection('deliveries').get(),
      ]);

      const result = evaluateInvoiceV2({
        extracted: {
          readable: true,
          supplierName: inv.supplierName,
          supplierGstin: inv.supplierGstin,
          invoiceNumber: inv.invoiceNumber,
          poNumber: inv.poNumber,
          invoiceDate: inv.invoiceDate,
          currencySymbol: inv.currencySymbol,
          placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
          lineItems: inv.lineItems,
          subtotalPaise: inv.subtotalPaise,
          cgstPaise: inv.cgstPaise,
          sgstPaise: inv.sgstPaise,
          igstPaise: inv.igstPaise,
          taxPaise: inv.taxPaise,
          taxRate: inv.taxRate,
          totalPaise: inv.totalPaise,
          bankName: inv.bankName,
          bankAccountNumber: inv.bankAccountLast4 ? `****${inv.bankAccountLast4}` : '',
          bankIfsc: inv.bankIfsc,
          suspiciousInstructions: inv.promptInjectionDetected ? ['Flagged during upload'] : [],
        },
        bankAccountHmac: inv.bankAccountHmac,
        existingInvoices: candidateInvoices,
        suppliers: suppliersSnap.docs.map((d) => d.data() as SupplierV2),
        orders: ordersSnap.docs.map((d) => d.data() as OrderV2),
        deliveries: deliveriesSnap.docs.map((d) => d.data() as OrderDeliveryV2),
        settings: normalizeSettings(coSnap.data()),
        currentInvoiceId: invoiceId,
        linkedOrderId: linkedOrderId || inv.linkedOrderId || undefined,
        bankChangeConfirmed: inv.bankChangeConfirmed,
      });

      const patch = {
        linkedOrderId: result.linkedOrderId,
        supplierId: result.matchedSupplierId,
        status: result.status,
        extraPaise: result.extraPaise,
        problems: result.problems,
        checkedItems: result.checkedItems,
        notCheckedItems: result.notCheckedItems,
        headline: result.headline,
        headlineNote: result.headlineNote,
        shortSummary: result.shortSummary,
        comparisonTitle: result.comparisonTitle,
        expectedLabel: result.expectedLabel,
        expectedValue: result.expectedValue,
        actualLabel: result.actualLabel,
        actualValue: result.actualValue,
        emailDraft: result.emailDraft,
        updatedAt: new Date().toISOString(),
      };

      await db.runTransaction(async (tx) => {
        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_RECHECKED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Re-checked invoice (${result.problems.length} problems)`,
        });
      });

      res.json({ invoice: { ...inv, ...patch } });
    } catch (err) {
      handleError(res, err);
    }
  });

  // 7. Approve invoice atomically in ONE Firestore transaction
  app.post('/api/invoices/:id/approve', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const invoiceId = safeId(req.params.id);
      const reason = String(req.body?.reason || '').trim().slice(0, 500);

      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can approve invoices.' });
        return;
      }

      const db = getAdminDb();
      const now = new Date().toISOString();

      await db.runTransaction(async (tx) => {
        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const coRef = db.collection('companies').doc(companyId);
        const [invSnap, coSnap] = await Promise.all([tx.get(invRef), tx.get(coRef)]);
        if (!invSnap.exists) throw new Error('NOT_FOUND');

        const inv = invSnap.data() as InvoiceV2;
        if (inv.archived) throw new Error('ARCHIVED');
        if (inv.status === 'approved' || inv.status === 'sent_back') throw new Error('ALREADY_DECIDED');
        if (inv.status === 'checking') throw new Error('STILL_CHECKING');
        if (inv.uploadedBy === caller.uid) throw new Error('SELF_APPROVAL_BLOCKED');

        const settings = normalizeSettings(coSnap.data());
        const [suppliersSnap, ordersSnap, deliveriesSnap] = await Promise.all([
          tx.get(db.collection('companies').doc(companyId).collection('suppliers')),
          tx.get(db.collection('companies').doc(companyId).collection('orders')),
          tx.get(db.collection('companies').doc(companyId).collection('deliveries')),
        ]);
        const suppliers = suppliersSnap.docs.map((d) => d.data() as SupplierV2);
        const orders = ordersSnap.docs.map((d) => d.data() as OrderV2);
        const deliveries = deliveriesSnap.docs.map((d) => d.data() as OrderDeliveryV2);

        const freshDupsSnap = inv.normalizedInvoiceNumber
          ? await tx.get(
              db
                .collection('companies')
                .doc(companyId)
                .collection('invoices')
                .where('normalizedInvoiceNumber', '==', inv.normalizedInvoiceNumber)
            )
          : null;
        const candidateInvoices = freshDupsSnap
          ? freshDupsSnap.docs.map((d) => d.data() as InvoiceV2)
          : [];

        const recheck = evaluateInvoiceV2({
          extracted: {
            readable: true,
            supplierName: inv.supplierName,
            supplierGstin: inv.supplierGstin,
            invoiceNumber: inv.invoiceNumber,
            poNumber: inv.poNumber,
            invoiceDate: inv.invoiceDate,
            currencySymbol: inv.currencySymbol,
            placeOfSupplyStateCode: inv.placeOfSupplyStateCode,
            lineItems: inv.lineItems,
            subtotalPaise: inv.subtotalPaise,
            cgstPaise: inv.cgstPaise,
            sgstPaise: inv.sgstPaise,
            igstPaise: inv.igstPaise,
            taxPaise: inv.taxPaise,
            taxRate: inv.taxRate,
            totalPaise: inv.totalPaise,
            bankName: inv.bankName,
            bankAccountNumber: inv.bankAccountLast4 ? `****${inv.bankAccountLast4}` : '',
            bankIfsc: inv.bankIfsc,
            suspiciousInstructions: inv.promptInjectionDetected ? ['Flagged'] : [],
          },
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: candidateInvoices,
          suppliers,
          orders,
          deliveries,
          settings,
          currentInvoiceId: invoiceId,
          linkedOrderId: inv.linkedOrderId || undefined,
          bankChangeConfirmed: inv.bankChangeConfirmed,
        });

        const hasUnconfirmedBank = recheck.problems.some(
          (p) => p.code === 'BANK_ACCOUNT_CHANGED' || p.code === 'BANK_ACCOUNT_UNCONFIRMED'
        );
        if (hasUnconfirmedBank && settings.requireOwnerForBankChange && role !== 'owner') {
          throw new Error('BANK_REQUIRES_OWNER');
        }
        if (recheck.problems.length > 0 && reason.length < 5) {
          throw new Error('REASON_REQUIRED');
        }

        const uniqueKey = buildUniqueApprovalKey(
          recheck.matchedSupplierId,
          inv.normalizedSupplier,
          inv.financialYear || getFinancialYear(inv.invoiceDate),
          inv.normalizedInvoiceNumber
        );
        const uniqueRef = db.collection('companies').doc(companyId).collection('uniqueApprovals').doc(uniqueKey);
        const uniqueSnap = await tx.get(uniqueRef);
        if (uniqueSnap.exists) {
          throw new Error('UNIQUE_APPROVAL_EXISTS');
        }

        // Update billedQty on linked order items
        if (recheck.linkedOrderId && recheck.matchedAllocations.length > 0) {
          const orderRef = db.collection('companies').doc(companyId).collection('orders').doc(recheck.linkedOrderId);
          const orderSnap = await tx.get(orderRef);
          if (orderSnap.exists) {
            const ord = orderSnap.data() as OrderV2;
            const allocMap = new Map<string, Decimal>();
            for (const a of recheck.matchedAllocations) {
              allocMap.set(a.itemId, (allocMap.get(a.itemId) || new Decimal(0)).plus(new Decimal(a.qty)));
            }
            const nextItems = ord.items.map((item) => {
              const add = allocMap.get(item.itemId);
              if (!add) return item;
              return {
                ...item,
                billedQty: new Decimal(item.billedQty || '0').plus(add).toString(),
              };
            });
            tx.update(orderRef, { items: nextItems, updatedAt: now });
          }
        }

        tx.create(uniqueRef, {
          key: uniqueKey,
          companyId,
          invoiceId,
          approvedBy: caller.uid,
          createdAt: now,
        });
        tx.update(invRef, {
          status: 'approved',
          decisionBy: caller.uid,
          decisionReason: reason,
          uniqueApprovalKey: uniqueKey,
          problems: recheck.problems,
          updatedAt: now,
        });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_APPROVED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: reason ? `Approved with reason: ${reason.slice(0, 120)}` : 'Approved invoice',
        });
      });

      res.json({ ok: true, status: 'approved' });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      const map: Record<string, [number, string]> = {
        NOT_FOUND: [404, 'Invoice not found.'],
        ARCHIVED: [409, 'Archived invoices cannot be approved.'],
        ALREADY_DECIDED: [409, 'This invoice has already been decided.'],
        STILL_CHECKING: [409, 'Wait for invoice checks to finish before approving.'],
        SELF_APPROVAL_BLOCKED: [403, 'You cannot approve an invoice you uploaded. Ask another reviewer.'],
        BANK_REQUIRES_OWNER: [403, 'A second person (owner) must confirm the bank account before approval.'],
        REASON_REQUIRED: [400, 'Please enter a short reason to approve an invoice that has problems.'],
        UNIQUE_APPROVAL_EXISTS: [409, 'Another invoice with the same supplier, financial year, and number is already approved.'],
      };
      if (map[m]) {
        res.status(map[m][0]).json({ error: map[m][1] });
        return;
      }
      handleError(res, err);
    }
  });

  // 8. Send back & Archive (NO delete endpoint exists!)
  app.post('/api/invoices/:id/send-back', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const invoiceId = safeId(req.params.id);
      const emailDraft = String(req.body?.emailDraft || '').slice(0, 3000);
      const reason = String(req.body?.reason || '').trim().slice(0, 500);
      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can send invoices back.' });
        return;
      }
      const db = getAdminDb();
      const now = new Date().toISOString();
      await db.runTransaction(async (tx) => {
        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const snap = await tx.get(invRef);
        if (!snap.exists) throw new Error('NOT_FOUND');
        const inv = snap.data() as InvoiceV2;
        if (inv.status === 'approved' || inv.status === 'sent_back') throw new Error('ALREADY_DECIDED');
        tx.update(invRef, {
          status: 'sent_back',
          decisionBy: caller.uid,
          decisionReason: reason,
          emailDraft: emailDraft || inv.emailDraft,
          updatedAt: now,
        });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_SENT_BACK',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: 'Sent invoice back to supplier',
        });
      });
      res.json({ ok: true, status: 'sent_back' });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      if (m === 'ALREADY_DECIDED') {
        res.status(409).json({ error: 'Decided invoices cannot be changed.' });
        return;
      }
      handleError(res, err);
    }
  });

  app.post('/api/invoices/:id/archive', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const invoiceId = safeId(req.params.id);
      if ((await getMemberRole(companyId, caller.uid)) !== 'owner') {
        res.status(403).json({ error: 'Only company owners can archive invoices.' });
        return;
      }
      const db = getAdminDb();
      const now = new Date().toISOString();
      await db.runTransaction(async (tx) => {
        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const snap = await tx.get(invRef);
        if (!snap.exists) throw new Error('NOT_FOUND');
        tx.update(invRef, { archived: true, updatedAt: now });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'INVOICE_ARCHIVED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: 'Archived invoice (no deletion)',
        });
      });
      res.json({ ok: true, archived: true });
    } catch (err) {
      if (err instanceof Error && err.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      handleError(res, err);
    }
  });

  // 9. Two-person bank account confirmation (saves supplier + invoice together)
  app.post('/api/invoices/:id/confirm-bank', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.body?.companyId);
      const invoiceId = safeId(req.params.id);
      const note = String(req.body?.note || '').trim().slice(0, 300);
      if (note.length < 5) {
        res.status(400).json({ error: 'Enter a short note explaining how you verified the bank account.' });
        return;
      }
      const role = await getMemberRole(companyId, caller.uid);
      if (role !== 'owner' && role !== 'reviewer') {
        res.status(403).json({ error: 'Only owners and reviewers can confirm bank details.' });
        return;
      }

      const db = getAdminDb();
      const now = new Date().toISOString();
      await db.runTransaction(async (tx) => {
        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new Error('NOT_FOUND');
        const inv = invSnap.data() as InvoiceV2;
        if (inv.uploadedBy === caller.uid) throw new Error('SECOND_PERSON_REQUIRED');
        if (!inv.bankAccountHmac) throw new Error('NO_BANK_ON_INVOICE');

        const supSnap = await tx.get(db.collection('companies').doc(companyId).collection('suppliers'));
        const existing = matchSupplier(
          inv.supplierName,
          inv.supplierGstin,
          supSnap.docs.map((d) => d.data() as SupplierV2)
        );
        const supplierId = existing?.id || makeId('sup');
        const supRef = db.collection('companies').doc(companyId).collection('suppliers').doc(supplierId);

        tx.set(
          supRef,
          {
            id: supplierId,
            companyId,
            name: inv.supplierName,
            normalizedName: inv.normalizedSupplier || normalizeSupplierName(inv.supplierName),
            gstin: inv.supplierGstin,
            bankName: inv.bankName,
            bankAccountLast4: inv.bankAccountLast4,
            bankAccountHmac: inv.bankAccountHmac,
            bankIfsc: inv.bankIfsc,
            bankConfirmedBy: inv.uploadedBy,
            bankConfirmedBySecond: caller.uid,
            bankConfirmedNote: note,
            createdAt: existing?.createdAt || now,
            updatedAt: now,
          },
          { merge: true }
        );

        const remainingProblems = (inv.problems || []).filter(
          (p) => p.code !== 'BANK_ACCOUNT_CHANGED' && p.code !== 'BANK_ACCOUNT_UNCONFIRMED'
        );
        tx.update(invRef, {
          supplierId,
          bankChangeConfirmed: true,
          problems: remainingProblems,
          status: remainingProblems.length > 0 ? 'needs_check' : 'waiting_approval',
          updatedAt: now,
        });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: caller.uid,
          action: 'BANK_CONFIRMED',
          targetType: 'supplier',
          targetId: supplierId,
          summary: `Second-person bank confirmation completed for invoice ${invoiceId}`,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      const m = err instanceof Error ? err.message : '';
      if (m === 'NOT_FOUND') {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      if (m === 'SECOND_PERSON_REQUIRED') {
        res.status(403).json({ error: 'A second person must confirm the bank account (not the uploader).' });
        return;
      }
      if (m === 'NO_BANK_ON_INVOICE') {
        res.status(400).json({ error: 'No bank account details found on this invoice.' });
        return;
      }
      handleError(res, err);
    }
  });

  // 10. Private invoice file access (members of that company only)
  app.get('/api/invoices/:id/file', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const caller = req.caller!;
      const companyId = safeId(req.query.companyId);
      const invoiceId = safeId(req.params.id);
      if (!companyId || !invoiceId) {
        res.status(400).json({ error: 'Missing company or invoice ID.' });
        return;
      }
      const role = await getMemberRole(companyId, caller.uid);
      if (!role) {
        res.status(403).json({ error: 'You do not have access to this company file.' });
        return;
      }
      const db = getAdminDb();
      const snap = await db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId).get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }
      const inv = snap.data() as InvoiceV2;
      const safePath = assertValidCompanyStoragePath(companyId, inv.storagePath);
      const bucket = STORAGE_BUCKET ? getAdminStorage().bucket(STORAGE_BUCKET) : getAdminStorage().bucket();
      const file = bucket.file(safePath);
      const [meta] = await file.getMetadata();
      res.setHeader('Content-Type', meta.contentType || 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=300');
      file.createReadStream().on('error', () => {
        if (!res.headersSent) res.status(404).json({ error: 'File not found.' });
      }).pipe(res);
    } catch (err) {
      handleError(res, err);
    }
  });

  // JSON-only 404 for unknown /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // JSON-only global error handler for /api/*
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    handleError(res, err);
  });

  return app;
}
