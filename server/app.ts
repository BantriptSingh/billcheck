import crypto from 'crypto';
import Decimal from 'decimal.js';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
import {
  DEFAULT_COMPANY_SETTINGS,
  OFFICIAL_GST_RATES_INDIA,
  evaluateInvoiceV2,
  findOrderItemMatch,
  getFinancialYear,
  matchSupplier,
  normalizeDateIso,
  normalizeInvoiceNumber,
  normalizeItemName,
  normalizeSupplierName,
  type CheckingStepRecord,
  type CompanySettingsV2,
  type ExtractedInvoiceV2,
  type InvoiceLineItemV2,
  type InvoiceV2,
  type MemberRole,
  type OrderDeliveryV2,
  type OrderItemV2,
  type OrderV2,
  type SourceType,
  type SupplierV2,
} from '../shared/verification.js';
import {
  assertCoreSecretsConfigured,
  getAdminDb,
  getMissingServerSecrets,
  hmacBankAccount,
  MissingServerSecretError,
  verifyBearerUser,
  type VerifiedUser,
} from './firebaseAdmin.js';
import { FileValidationError, MAX_INVOICE_FILE_BYTES, validateInvoiceBuffer } from './fileValidation.js';
import { extractInvoiceFromTextWithGemini, extractInvoiceWithGemini } from './geminiExtractor.js';
import { writeAuditLog, writeAuditLogInTx } from './audit.js';
import {
  assertApprovalAuthorAllowed,
  assertBankConfirmAuthorAllowed,
  assertInvoiceMutable,
  assertSendBackAllowed,
  buildUploadCheckLockKey,
  HttpGuardError,
  isInvoiceCheckingStuck,
  normalizeRequestKey,
} from './guards.js';

interface AuthedRequest extends Request {
  user?: VerifiedUser;
}

const VALID_ROLES = new Set<MemberRole>(['owner', 'reviewer', 'viewer']);
const VALID_SOURCE_TYPES = new Set<SourceType>(['pdf', 'photo', 'camera', 'spreadsheet', 'document']);
const MAX_PREVIEW_DATA_URL_CHARS = 700_000;

function randomId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function toIsoString(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function isValidId(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length >= 1 && raw.length <= 128 && /^[a-zA-Z0-9._-]+$/.test(raw);
}

function getIdempotencyKey(req: Request): string {
  return normalizeRequestKey(req.headers['idempotency-key'] || req.headers['x-idempotency-key']);
}

function normalizeCompanySettings(raw: Record<string, unknown>): CompanySettingsV2 {
  const rates = Array.isArray(raw.allowedGstRates)
    ? raw.allowedGstRates.map((r) => Number(r)).filter((r) => Number.isFinite(r) && r >= 0 && r <= 50)
    : OFFICIAL_GST_RATES_INDIA;

  return {
    roundingTolerancePaise: Math.max(
      0,
      Math.round(Number(raw.roundingTolerancePaise ?? DEFAULT_COMPANY_SETTINGS.roundingTolerancePaise))
    ),
    priceTolerancePct: Math.max(
      0,
      Math.min(25, Number(raw.priceTolerancePct ?? DEFAULT_COMPANY_SETTINGS.priceTolerancePct))
    ),
    highValueThresholdPaise: Math.max(
      0,
      Math.round(Number(raw.highValueThresholdPaise ?? DEFAULT_COMPANY_SETTINGS.highValueThresholdPaise))
    ),
    requireOwnerForBankChange: Boolean(
      raw.requireOwnerForBankChange ?? DEFAULT_COMPANY_SETTINGS.requireOwnerForBankChange
    ),
    defaultGstRate: Math.max(
      0,
      Math.min(50, Number(raw.defaultGstRate ?? DEFAULT_COMPANY_SETTINGS.defaultGstRate))
    ),
    allowedGstRates: rates.length > 0 ? rates : [...OFFICIAL_GST_RATES_INDIA],
    dailyAiLimitPerUser: Math.max(
      1,
      Math.min(500, Math.round(Number(raw.dailyAiLimitPerUser ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerUser)))
    ),
    dailyAiLimitPerCompany: Math.max(
      1,
      Math.min(
        5000,
        Math.round(Number(raw.dailyAiLimitPerCompany ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerCompany))
      )
    ),
  };
}

function normalizeInvoiceData(raw: Record<string, unknown>): InvoiceV2 & Record<string, unknown> {
  return {
    ...(raw as unknown as InvoiceV2 & Record<string, unknown>),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function normalizeOrderData(raw: Record<string, unknown>): OrderV2 {
  return {
    ...(raw as unknown as OrderV2),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function normalizeDeliveryData(raw: Record<string, unknown>): OrderDeliveryV2 {
  return {
    ...(raw as unknown as OrderDeliveryV2),
    createdAt: toIsoString(raw.createdAt),
  };
}

function normalizeSupplierData(raw: Record<string, unknown>): SupplierV2 {
  return {
    ...(raw as unknown as SupplierV2),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function buildUniqueOrderKey(
  supplierId: string,
  supplierGstin: string,
  supplierName: string,
  poNumber: string
): string {
  const supRaw =
    supplierId || supplierGstin.toUpperCase() || normalizeSupplierName(supplierName) || 'unknown';
  const poRaw = normalizeInvoiceNumber(poNumber);
  if (!poRaw) return '';
  return `${supRaw.replace(/[^a-zA-Z0-9_-]/g, '_')}__${poRaw}`.slice(0, 128);
}

function buildUniqueApprovalKey(
  supplierKey: string,
  financialYear: string,
  normalizedInvoiceNumber: string
): string {
  const invPart = (normalizedInvoiceNumber || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!invPart) return '';
  const supPart = (supplierKey || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_');
  const fyPart = (financialYear || getFinancialYear(todayIsoDate())).replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${supPart}__${fyPart}__${invPart}`.slice(0, 128);
}

function sanitizePreviewDataUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PREVIEW_DATA_URL_CHARS) return '';
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^data:application\/pdf;base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return '';
}

function sanitizeLineItems(raw: unknown): InvoiceLineItemV2[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 100)
    .map((entry) => {
      const item = (entry || {}) as Record<string, unknown>;
      const description = String(item.description || '').trim().slice(0, 200);
      let qty = '0';
      try {
        const d = new Decimal(String(item.qty ?? '0').trim() || '0');
        qty = d.isFinite() && d.gte(0) ? d.toString() : '0';
      } catch {
        qty = '0';
      }
      return {
        description,
        qty,
        unitPricePaise: Math.max(0, Math.round(Number(item.unitPricePaise) || 0)),
        amountPaise: Math.max(0, Math.round(Number(item.amountPaise) || 0)),
        gstRate: Math.max(0, Math.min(50, Number(item.gstRate) || 0)),
      };
    })
    .filter((it) => it.description.length > 0);
}

function extractedFromInvoice(inv: InvoiceV2): ExtractedInvoiceV2 {
  return {
    readable: true,
    supplierName: inv.supplierName || '',
    supplierGstin: inv.supplierGstin || '',
    invoiceNumber: inv.invoiceNumber || '',
    poNumber: inv.poNumber || '',
    invoiceDate: inv.invoiceDate || '',
    dueDate: inv.dueDate || '',
    currencySymbol: inv.currencySymbol || '₹',
    placeOfSupplyStateCode: inv.placeOfSupplyStateCode || '',
    lineItems: Array.isArray(inv.lineItems) ? inv.lineItems : [],
    subtotalPaise: Math.max(0, Math.round(Number(inv.subtotalPaise) || 0)),
    cgstPaise: Math.max(0, Math.round(Number(inv.cgstPaise) || 0)),
    sgstPaise: Math.max(0, Math.round(Number(inv.sgstPaise) || 0)),
    igstPaise: Math.max(0, Math.round(Number(inv.igstPaise) || 0)),
    taxPaise: Math.max(0, Math.round(Number(inv.taxPaise) || 0)),
    taxRate: Math.max(0, Math.min(50, Number(inv.taxRate) || 0)),
    totalPaise: Math.max(0, Math.round(Number(inv.totalPaise) || 0)),
    bankName: inv.bankName || '',
    bankAccountNumber: '',
    bankIfsc: inv.bankIfsc || '',
    suspiciousInstructions: inv.promptInjectionDetected ? ['Flagged during extraction'] : [],
  };
}

function evaluationPatch(result: ReturnType<typeof evaluateInvoiceV2>) {
  return {
    extraPaise: result.extraPaise,
    status: result.status,
    headline: result.headline.slice(0, 200),
    headlineNote: result.headlineNote.slice(0, 400),
    shortSummary: result.shortSummary.slice(0, 200),
    comparisonTitle: result.comparisonTitle.slice(0, 160),
    expectedLabel: result.expectedLabel.slice(0, 120),
    expectedValue: result.expectedValue.slice(0, 120),
    actualLabel: result.actualLabel.slice(0, 120),
    actualValue: result.actualValue.slice(0, 120),
    problems: result.problems.slice(0, 30),
    checkedItems: result.checkedItems.slice(0, 20),
    notCheckedItems: result.notCheckedItems.slice(0, 12),
    emailDraft: (result.emailDraft || '').slice(0, 4000),
    bankChangeCallNotice: (result.bankChangeCallNotice || '').slice(0, 400),
  };
}

async function getMemberRoleInTx(
  tx: Transaction,
  db: Firestore,
  companyId: string,
  uid: string
): Promise<MemberRole> {
  const memSnap = await tx.get(
    db.collection('companies').doc(companyId).collection('members').doc(uid)
  );
  if (!memSnap.exists) {
    throw new HttpGuardError(403, 'You are not a member of this company.');
  }
  const role = String(memSnap.data()?.role || '') as MemberRole;
  if (!VALID_ROLES.has(role)) {
    throw new HttpGuardError(403, 'Your company role is not valid.');
  }
  return role;
}

async function getMemberRole(db: Firestore, companyId: string, uid: string): Promise<MemberRole> {
  const memSnap = await db.collection('companies').doc(companyId).collection('members').doc(uid).get();
  if (!memSnap.exists) {
    throw new HttpGuardError(403, 'You are not a member of this company.');
  }
  const role = String(memSnap.data()?.role || '') as MemberRole;
  if (!VALID_ROLES.has(role)) {
    throw new HttpGuardError(403, 'Your company role is not valid.');
  }
  return role;
}

function assertRole(role: MemberRole, allowed: MemberRole[], message?: string): void {
  if (!allowed.includes(role)) {
    throw new HttpGuardError(403, message || 'You do not have permission to perform this action.');
  }
}

/**
 * Indexed duplicate lookup on the server.
 * Never scans every invoice in the browser or company; queries only indexed fields
 * and includes archived approved invoices so they still count as duplicates.
 */
async function queryDuplicateCandidates(
  db: Firestore,
  companyId: string,
  criteria: Array<{
    normalizedInvoiceNumber?: string;
    supplierGstin?: string;
    normalizedSupplier?: string;
  }>
): Promise<InvoiceV2[]> {
  const col = db.collection('companies').doc(companyId).collection('invoices');
  const invNums = new Set<string>();
  const gstins = new Set<string>();
  const supNames = new Set<string>();

  for (const c of criteria) {
    if (c.normalizedInvoiceNumber) invNums.add(c.normalizedInvoiceNumber);
    if (c.supplierGstin) gstins.add(c.supplierGstin.toUpperCase());
    if (c.normalizedSupplier) supNames.add(c.normalizedSupplier);
  }

  const queries: Array<Promise<FirebaseFirestore.QuerySnapshot>> = [];
  for (const num of invNums) {
    queries.push(col.where('normalizedInvoiceNumber', '==', num).limit(25).get());
  }
  for (const gstin of gstins) {
    queries.push(col.where('supplierGstin', '==', gstin).limit(50).get());
  }
  for (const sup of supNames) {
    queries.push(col.where('normalizedSupplier', '==', sup).limit(50).get());
  }

  if (queries.length === 0) return [];
  const snapshots = await Promise.all(queries);
  const byId = new Map<string, InvoiceV2>();
  for (const snap of snapshots) {
    for (const d of snap.docs) {
      byId.set(d.id, normalizeInvoiceData(d.data() as Record<string, unknown>));
    }
  }
  return Array.from(byId.values());
}

async function loadCompanyContextForChecks(db: Firestore, companyId: string) {
  const coRef = db.collection('companies').doc(companyId);
  const [supSnap, ordSnap, delSnap] = await Promise.all([
    coRef.collection('suppliers').limit(200).get(),
    coRef.collection('orders').limit(200).get(),
    coRef.collection('deliveries').limit(400).get(),
  ]);

  return {
    suppliers: supSnap.docs.map((d) => normalizeSupplierData(d.data() as Record<string, unknown>)),
    orders: ordSnap.docs.map((d) => normalizeOrderData(d.data() as Record<string, unknown>)),
    deliveries: delSnap.docs.map((d) => normalizeDeliveryData(d.data() as Record<string, unknown>)),
  };
}

function handleRouteError(res: Response, err: unknown, fallbackMessage: string): void {
  if (err instanceof MissingServerSecretError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof HttpGuardError || err instanceof FileValidationError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (err instanceof Error && err.message === 'GEMINI_API_KEY_MISSING') {
    res.status(503).json({ error: 'Invoice reader is not configured. Set GEMINI_API_KEY in server secrets.' });
    return;
  }
  if (err instanceof Error && err.message === 'UNAUTHORIZED') {
    res.status(401).json({ error: 'Please sign in again to continue.' });
    return;
  }
  if (err instanceof Error && err.message === 'EMAIL_UNVERIFIED') {
    res.status(403).json({ error: 'Please verify your email address before using BillCheck.' });
    return;
  }
  console.error('API route error:', err instanceof Error ? err.name : 'UnknownError');
  res.status(500).json({ error: fallbackMessage });
}

export interface ApiAppDeps {
  getDb?: () => Firestore;
  verifyUser?: (authHeader: string | undefined) => Promise<VerifiedUser>;
  checkCoreSecrets?: () => void;
  getMissingSecrets?: () => string[];
  hasGeminiKey?: () => boolean;
  extractBinary?: (buffer: Buffer, mimeType: string) => Promise<ExtractedInvoiceV2>;
  extractText?: (documentText: string, fileKindLabel: string) => Promise<ExtractedInvoiceV2>;
  hashBankAccount?: (rawAccount: string) => { last4: string; hmac: string };
}

export function createApiApp(deps: ApiAppDeps = {}): Express {
  const resolveDb = deps.getDb ?? getAdminDb;
  const resolveVerifyUser = deps.verifyUser ?? verifyBearerUser;
  const resolveCheckSecrets = deps.checkCoreSecrets ?? assertCoreSecretsConfigured;
  const resolveMissingSecrets = deps.getMissingSecrets ?? getMissingServerSecrets;
  const resolveHasGeminiKey = deps.hasGeminiKey ?? (() => Boolean(process.env.GEMINI_API_KEY?.trim()));
  const resolveExtractBinary = deps.extractBinary ?? extractInvoiceWithGemini;
  const resolveExtractText = deps.extractText ?? extractInvoiceFromTextWithGemini;
  const resolveHashBank = deps.hashBankAccount ?? hmacBankAccount;

  const app = express();
  app.disable('x-powered-by');
  // 3 MB binary file becomes ~4 MB in base64 + compact preview (~0.7 MB) -> 6 MB JSON limit
  app.use(express.json({ limit: '6mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health endpoint (never crashes when secrets are unset; reports missing secrets clearly)
  app.get('/api/health', (_req: Request, res: Response) => {
    const missingSecrets = resolveMissingSecrets();
    res.json({
      ok: true,
      configured: missingSecrets.length === 0,
      missingSecrets,
    });
  });

  const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      resolveCheckSecrets();
      req.user = await resolveVerifyUser(req.headers.authorization);
      next();
    } catch (err) {
      handleRouteError(res, err, 'Authentication failed.');
    }
  };

  // --- User / Company Bootstrap ---

  app.get('/api/me', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const userSnap = await db.collection('users').doc(user.uid).get();
      const userData = userSnap.exists ? (userSnap.data() as Record<string, unknown>) : null;
      const companyId = String(userData?.companyId || '');

      if (!companyId) {
        const invSnap = user.email
          ? await db.collection('invites').where('email', '==', user.email).limit(20).get()
          : null;
        const pendingInvites = invSnap
          ? invSnap.docs
              .map((d) => d.data() as Record<string, unknown>)
              .filter((inv) => inv.status === 'pending')
          : [];
        res.json({
          profile: userData || {
            uid: user.uid,
            email: user.email,
            displayName: user.name,
            companyId: '',
            role: 'none',
            theme: 'clear',
          },
          company: null,
          role: 'none',
          realMemberCount: 0,
          pendingInvites,
        });
        return;
      }

      const [coSnap, memSnap, allMembersSnap] = await Promise.all([
        db.collection('companies').doc(companyId).get(),
        db.collection('companies').doc(companyId).collection('members').doc(user.uid).get(),
        db.collection('companies').doc(companyId).collection('members').get(),
      ]);

      if (!coSnap.exists || !memSnap.exists) {
        res.json({
          profile: {
            uid: user.uid,
            email: user.email,
            displayName: user.name,
            companyId: '',
            role: 'none',
            theme: userData?.theme === 'genz' ? 'genz' : 'clear',
          },
          company: null,
          role: 'none',
          realMemberCount: 0,
          pendingInvites: [],
        });
        return;
      }

      const coRaw = coSnap.data() as Record<string, unknown>;
      res.json({
        profile: {
          uid: user.uid,
          email: user.email,
          displayName: String(userData?.displayName || user.name),
          companyId,
          role: String(memSnap.data()?.role || 'viewer'),
          theme: userData?.theme === 'genz' ? 'genz' : 'clear',
        },
        company: {
          id: companyId,
          name: String(coRaw.name || ''),
          ownerUid: String(coRaw.ownerUid || ''),
          gstin: String(coRaw.gstin || ''),
          ...normalizeCompanySettings(coRaw),
          memberCount: allMembersSnap.size,
          createdAt: toIsoString(coRaw.createdAt),
          updatedAt: toIsoString(coRaw.updatedAt),
        },
        role: String(memSnap.data()?.role || 'viewer'),
        realMemberCount: allMembersSnap.size,
        pendingInvites: [],
      });
    } catch (err) {
      handleRouteError(res, err, 'Could not load your account.');
    }
  });

  app.post('/api/companies', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const cleanName = String(body.name || '').trim().slice(0, 140);
      if (cleanName.length < 2) {
        throw new HttpGuardError(400, 'Please enter your company or shop name.');
      }
      const cleanGstin = String(body.gstin || '').trim().toUpperCase().slice(0, 15);
      const theme = body.theme === 'genz' ? 'genz' : 'clear';
      const idemKey = getIdempotencyKey(req);

      const result = await db.runTransaction(async (tx) => {
        const userRef = db.collection('users').doc(user.uid);
        const userSnap = await tx.get(userRef);

        if (idemKey) {
          const idemRef = db.collection('idempotency').doc(`co_${user.uid}_${idemKey}`.slice(0, 128));
          const idemSnap = await tx.get(idemRef);
          if (idemSnap.exists) {
            const existingCoId = String(idemSnap.data()?.companyId || '');
            const existingCo = existingCoId
              ? await tx.get(db.collection('companies').doc(existingCoId))
              : null;
            const existingMem = existingCoId
              ? await tx.get(
                  db.collection('companies').doc(existingCoId).collection('members').doc(user.uid)
                )
              : null;
            if (existingCo?.exists && existingMem?.exists) {
              return { company: existingCo.data(), member: existingMem.data() };
            }
          }
        }

        const existingCompanyId = String(userSnap.data()?.companyId || '');
        if (existingCompanyId) {
          throw new HttpGuardError(409, 'Your account already belongs to a company.');
        }

        const companyId = randomId('co');
        const nowIso = new Date().toISOString();
        const companyDoc = {
          id: companyId,
          name: cleanName,
          ownerUid: user.uid,
          gstin: cleanGstin,
          ...DEFAULT_COMPANY_SETTINGS,
          allowedGstRates: [...OFFICIAL_GST_RATES_INDIA],
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const memberDoc = {
          uid: user.uid,
          companyId,
          email: user.email,
          displayName: user.name.slice(0, 120),
          role: 'owner' as const,
          invitedBy: user.uid,
          inviteId: '',
          joinedAt: nowIso,
        };

        tx.create(db.collection('companies').doc(companyId), companyDoc);
        tx.create(
          db.collection('companies').doc(companyId).collection('members').doc(user.uid),
          memberDoc
        );
        tx.set(
          userRef,
          {
            uid: user.uid,
            email: user.email,
            displayName: user.name.slice(0, 120),
            companyId,
            role: 'owner',
            theme,
            createdAt: userSnap.exists ? userSnap.data()?.createdAt || nowIso : nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        if (idemKey) {
          tx.set(db.collection('idempotency').doc(`co_${user.uid}_${idemKey}`.slice(0, 128)), {
            companyId,
            actorUid: user.uid,
            createdAt: nowIso,
          });
        }
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'COMPANY_CREATED',
          targetType: 'company',
          targetId: companyId,
          summary: `Created company ${cleanName}`,
        });

        return { company: companyDoc, member: memberDoc };
      });

      res.status(201).json(result);
    } catch (err) {
      handleRouteError(res, err, 'Could not create your company.');
    }
  });

  // --- Team Invites & Members ---

  app.post('/api/invites', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const cleanEmail = String(body.email || '').trim().toLowerCase().slice(0, 254);
      const role = String(body.role || '') as MemberRole;
      const idemKey = getIdempotencyKey(req);

      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new HttpGuardError(400, 'Please enter a valid email address.');
      }
      if (!VALID_ROLES.has(role)) throw new HttpGuardError(400, 'Invalid team role.');

      const invite = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner'], 'Only company owners can invite team members.');

        const coSnap = await tx.get(db.collection('companies').doc(companyId));
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');

        if (idemKey) {
          const idemRef = db
            .collection('companies')
            .doc(companyId)
            .collection('idempotency')
            .doc(`inv_${idemKey}`.slice(0, 128));
          const idemSnap = await tx.get(idemRef);
          if (idemSnap.exists) {
            const existingId = String(idemSnap.data()?.inviteId || '');
            if (existingId) {
              const existingInv = await tx.get(db.collection('invites').doc(existingId));
              if (existingInv.exists) return existingInv.data();
            }
          }
        }

        const inviteId = randomId('inv');
        const nowIso = new Date().toISOString();
        const inviteDoc = {
          id: inviteId,
          companyId,
          companyName: String(coSnap.data()?.name || '').slice(0, 140),
          email: cleanEmail,
          role,
          status: 'pending' as const,
          createdBy: user.uid,
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.create(db.collection('invites').doc(inviteId), inviteDoc);
        if (idemKey) {
          tx.set(
            db
              .collection('companies')
              .doc(companyId)
              .collection('idempotency')
              .doc(`inv_${idemKey}`.slice(0, 128)),
            { inviteId, actorUid: user.uid, createdAt: nowIso }
          );
        }
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVITE_CREATED',
          targetType: 'invite',
          targetId: inviteId,
          summary: `Invited ${cleanEmail} as ${role}`,
        });

        return inviteDoc;
      });

      res.status(201).json({ invite });
    } catch (err) {
      handleRouteError(res, err, 'Could not send invite.');
    }
  });

  app.post('/api/invites/:id/accept', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const inviteId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const theme = body.theme === 'genz' ? 'genz' : 'clear';

      if (!isValidId(inviteId)) throw new HttpGuardError(400, 'Invalid invite ID.');

      const result = await db.runTransaction(async (tx) => {
        const invRef = db.collection('invites').doc(inviteId);
        const userRef = db.collection('users').doc(user.uid);
        const [invSnap, userSnap] = await Promise.all([tx.get(invRef), tx.get(userRef)]);

        if (!invSnap.exists) throw new HttpGuardError(404, 'Invite not found.');
        const inv = invSnap.data() as Record<string, unknown>;
        if (inv.status !== 'pending') {
          throw new HttpGuardError(409, 'This invite is no longer pending.');
        }
        if (String(inv.email || '').toLowerCase() !== user.email) {
          throw new HttpGuardError(403, 'This invite was sent to a different email address.');
        }
        const companyId = String(inv.companyId || '');
        const role = String(inv.role || 'viewer') as MemberRole;
        const coSnap = await tx.get(db.collection('companies').doc(companyId));
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');

        const nowIso = new Date().toISOString();
        const memberDoc = {
          uid: user.uid,
          companyId,
          email: user.email,
          displayName: user.name.slice(0, 120),
          role,
          invitedBy: String(inv.createdBy || ''),
          inviteId,
          joinedAt: nowIso,
        };

        tx.update(invRef, { status: 'accepted', updatedAt: nowIso });
        tx.set(
          db.collection('companies').doc(companyId).collection('members').doc(user.uid),
          memberDoc
        );
        tx.set(
          userRef,
          {
            uid: user.uid,
            email: user.email,
            displayName: user.name.slice(0, 120),
            companyId,
            role,
            theme: userSnap.exists && userSnap.data()?.theme ? userSnap.data()?.theme : theme,
            createdAt: userSnap.exists ? userSnap.data()?.createdAt || nowIso : nowIso,
            updatedAt: nowIso,
          },
          { merge: true }
        );
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVITE_ACCEPTED',
          targetType: 'member',
          targetId: user.uid,
          summary: `Accepted ${role} invite`,
        });

        return { companyId, member: memberDoc };
      });

      res.json(result);
    } catch (err) {
      handleRouteError(res, err, 'Could not accept invite.');
    }
  });

  app.post('/api/invites/:id/revoke', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const inviteId = req.params.id;
      const companyId = String((req.body as Record<string, unknown>)?.companyId || '');
      if (!isValidId(inviteId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invite or company ID.');
      }

      await db.runTransaction(async (tx) => {
        const role = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(role, ['owner'], 'Only company owners can revoke invites.');
        const invRef = db.collection('invites').doc(inviteId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists || invSnap.data()?.companyId !== companyId) {
          throw new HttpGuardError(404, 'Invite not found.');
        }
        tx.update(invRef, { status: 'revoked', updatedAt: new Date().toISOString() });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVITE_REVOKED',
          targetType: 'invite',
          targetId: inviteId,
          summary: 'Revoked team invite',
        });
      });

      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err, 'Could not revoke invite.');
    }
  });

  app.patch(
    '/api/companies/:companyId/members/:memberUid',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      try {
        const user = req.user!;
        const db = resolveDb();
        const { companyId, memberUid } = req.params;
        const nextRole = String((req.body as Record<string, unknown>)?.role || '') as MemberRole;
        if (!isValidId(companyId) || !isValidId(memberUid)) {
          throw new HttpGuardError(400, 'Invalid company or member ID.');
        }
        if (!VALID_ROLES.has(nextRole)) throw new HttpGuardError(400, 'Invalid role.');

        await db.runTransaction(async (tx) => {
          const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
          assertRole(callerRole, ['owner'], 'Only company owners can change roles.');

          const membersRef = db.collection('companies').doc(companyId).collection('members');
          const [targetSnap, allMembersSnap] = await Promise.all([
            tx.get(membersRef.doc(memberUid)),
            tx.get(membersRef),
          ]);
          if (!targetSnap.exists) throw new HttpGuardError(404, 'Team member not found.');

          const currentTargetRole = String(targetSnap.data()?.role || '');
          const ownerCount = allMembersSnap.docs.filter((d) => d.data().role === 'owner').length;
          if (currentTargetRole === 'owner' && nextRole !== 'owner' && ownerCount <= 1) {
            throw new HttpGuardError(400, 'Keep at least one company owner.');
          }

          tx.update(membersRef.doc(memberUid), { role: nextRole });
          tx.set(
            db.collection('users').doc(memberUid),
            { role: nextRole, updatedAt: new Date().toISOString() },
            { merge: true }
          );
          writeAuditLogInTx(tx, db, {
            companyId,
            actorUid: user.uid,
            action: 'MEMBER_ROLE_UPDATED',
            targetType: 'member',
            targetId: memberUid,
            summary: `Updated member role to ${nextRole}`,
          });
        });

        res.json({ ok: true });
      } catch (err) {
        handleRouteError(res, err, 'Could not update member role.');
      }
    }
  );

  app.delete(
    '/api/companies/:companyId/members/:memberUid',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      try {
        const user = req.user!;
        const db = resolveDb();
        const { companyId, memberUid } = req.params;
        if (!isValidId(companyId) || !isValidId(memberUid)) {
          throw new HttpGuardError(400, 'Invalid company or member ID.');
        }
        if (memberUid === user.uid) {
          throw new HttpGuardError(400, 'You cannot remove yourself from the company.');
        }

        await db.runTransaction(async (tx) => {
          const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
          assertRole(callerRole, ['owner'], 'Only company owners can remove team members.');

          const memberRef = db.collection('companies').doc(companyId).collection('members').doc(memberUid);
          const targetSnap = await tx.get(memberRef);
          if (!targetSnap.exists) throw new HttpGuardError(404, 'Team member not found.');

          tx.delete(memberRef);
          tx.set(
            db.collection('users').doc(memberUid),
            { companyId: '', role: 'none', updatedAt: new Date().toISOString() },
            { merge: true }
          );
          writeAuditLogInTx(tx, db, {
            companyId,
            actorUid: user.uid,
            action: 'MEMBER_REMOVED',
            targetType: 'member',
            targetId: memberUid,
            summary: 'Removed team member',
          });
        });

        res.json({ ok: true });
      } catch (err) {
        handleRouteError(res, err, 'Could not remove team member.');
      }
    }
  );

  app.patch('/api/companies/:companyId/settings', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const { companyId } = req.params;
      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      const patch = (req.body || {}) as Record<string, unknown>;

      const company = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner'], 'Only company owners can update company settings.');

        const coRef = db.collection('companies').doc(companyId);
        const coSnap = await tx.get(coRef);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');

        const existing = coSnap.data() as Record<string, unknown>;
        const mergedSettings = normalizeCompanySettings({ ...existing, ...patch });
        const cleanName = String(patch.name ?? existing.name ?? '').trim().slice(0, 140);
        if (cleanName.length < 2) {
          throw new HttpGuardError(400, 'Company name must be at least 2 characters.');
        }
        const cleanGstin = String(patch.gstin ?? existing.gstin ?? '').trim().toUpperCase().slice(0, 15);
        const nowIso = new Date().toISOString();

        const updatePayload = {
          name: cleanName,
          gstin: cleanGstin,
          ...mergedSettings,
          updatedAt: nowIso,
        };

        tx.update(coRef, updatePayload);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'SETTINGS_UPDATED',
          targetType: 'settings',
          targetId: companyId,
          summary: 'Updated company check settings',
        });

        return {
          id: companyId,
          ownerUid: String(existing.ownerUid || ''),
          ...updatePayload,
          createdAt: toIsoString(existing.createdAt),
        };
      });

      res.json({ company });
    } catch (err) {
      handleRouteError(res, err, 'Could not save company settings.');
    }
  });

  // --- Paged Lists with Lazy Stuck-Checking Timeout ---

  app.get('/api/companies/:companyId/invoices', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const { companyId } = req.params;
      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      await getMemberRole(db, companyId, user.uid);

      const pageSize = Math.max(1, Math.min(50, Number(req.query.limit) || 25));
      const cursorId = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';

      const col = db.collection('companies').doc(companyId).collection('invoices');
      let q = col.orderBy('createdAt', 'desc').limit(pageSize + 1);
      if (cursorId && isValidId(cursorId)) {
        const cursorSnap = await col.doc(cursorId).get();
        if (cursorSnap.exists) {
          q = col.orderBy('createdAt', 'desc').startAfter(cursorSnap).limit(pageSize + 1);
        }
      }

      const snap = await q.get();
      const rawDocs = snap.docs.slice(0, pageSize);
      const hasMore = snap.docs.length > pageSize;
      const nextCursor = rawDocs.length > 0 ? rawDocs[rawDocs.length - 1].id : null;

      const invoices: Array<InvoiceV2 & Record<string, unknown>> = [];
      for (const docSnap of rawDocs) {
        const inv = normalizeInvoiceData(docSnap.data() as Record<string, unknown>);
        if (inv.archived) continue;

        if (isInvoiceCheckingStuck(inv)) {
          const nowIso = new Date().toISOString();
          const timeoutPatch = {
            status: 'needs_check' as const,
            headline: 'Could not finish checking',
            headlineNote: 'Checking timed out after 3 minutes. Please upload the invoice again.',
            shortSummary: 'Could not finish checking',
            updatedAt: nowIso,
          };
          await docSnap.ref.update(timeoutPatch);
          await writeAuditLog(db, {
            companyId,
            actorUid: user.uid,
            action: 'INVOICE_CHECK_TIMED_OUT',
            targetType: 'invoice',
            targetId: inv.id,
            summary: 'Invoice check timed out after 3 minutes',
          });
          invoices.push({ ...inv, ...timeoutPatch });
        } else {
          invoices.push(inv);
        }
      }

      res.json({ invoices, nextCursor, hasMore });
    } catch (err) {
      handleRouteError(res, err, 'Could not load invoices.');
    }
  });

  // --- Invoice Check (Server-Authoritative Extraction + Verification, NO Storage) ---

  app.post('/api/invoices/check', requireAuth, async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    let createdInvoiceId = '';
    let createdCompanyId = '';

    try {
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const fileBase64 = String(body.fileBase64 || '');
      const fileName = String(body.fileName || '').slice(0, 200);
      const declaredMimeType = String(body.declaredMimeType || '').slice(0, 120);
      const rawSource = String(body.sourceType || 'pdf') as SourceType;
      const sourceType: SourceType = VALID_SOURCE_TYPES.has(rawSource) ? rawSource : 'pdf';
      const previewDataUrl = sanitizePreviewDataUrl(body.previewDataUrl);
      const requestKey = getIdempotencyKey(req);

      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      if (!fileBase64) throw new FileValidationError(400, 'No invoice file was received.');

      if (!resolveHasGeminiKey()) {
        throw new Error('GEMINI_API_KEY_MISSING');
      }

      const cleanedB64 = fileBase64.includes(',') ? fileBase64.split(',').pop() || '' : fileBase64;
      const approxBytes = Math.floor((cleanedB64.length * 3) / 4);
      if (approxBytes > MAX_INVOICE_FILE_BYTES + 1024) {
        throw new FileValidationError(
          413,
          'File is larger than the 3 MB limit after compression. Please use a smaller file or lower-resolution photo.'
        );
      }

      const buffer = Buffer.from(cleanedB64, 'base64');
      const validated = await validateInvoiceBuffer(buffer, { fileName, declaredMimeType });
      const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
      const { fileLockKey, requestLockKey } = buildUploadCheckLockKey(fileHash, requestKey);

      const dayKey = todayIsoDate();
      const newInvoiceId = randomId('inv');
      const nowIso = new Date().toISOString();

      // 1. Atomic transaction: verify writer role, deduplicate upload, reserve daily AI limits BEFORE Gemini, tx.create invoice + audit
      const txStart = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(
          callerRole,
          ['owner', 'reviewer'],
          'You have viewer access. Ask an owner or reviewer to upload invoices.'
        );

        const coRef = db.collection('companies').doc(companyId);
        const coSnap = await tx.get(coRef);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);

        const fileLockRef = coRef.collection('uploadLocks').doc(fileLockKey);
        const reqLockRef = requestLockKey ? coRef.collection('uploadLocks').doc(requestLockKey) : null;
        const usageRef = coRef.collection('aiUsage').doc(dayKey);

        const [fileLockSnap, reqLockSnap, usageSnap] = await Promise.all([
          tx.get(fileLockRef),
          reqLockRef ? tx.get(reqLockRef) : Promise.resolve(null),
          tx.get(usageRef),
        ]);

        const existingInvoiceId =
          (fileLockSnap.exists ? String(fileLockSnap.data()?.invoiceId || '') : '') ||
          (reqLockSnap?.exists ? String(reqLockSnap.data()?.invoiceId || '') : '');

        if (existingInvoiceId) {
          const existingSnap = await tx.get(coRef.collection('invoices').doc(existingInvoiceId));
          if (existingSnap.exists) {
            return {
              deduplicated: true as const,
              settings,
              existingInvoice: normalizeInvoiceData(existingSnap.data() as Record<string, unknown>),
            };
          }
        }

        const prevCount = usageSnap.exists ? Number(usageSnap.data()?.companyCount || 0) : 0;
        const prevByUser =
          usageSnap.exists && typeof usageSnap.data()?.byUser === 'object' && usageSnap.data()?.byUser
            ? ({ ...(usageSnap.data()?.byUser as Record<string, number>) } as Record<string, number>)
            : {};
        const userCount = Number(prevByUser[user.uid] || 0);

        if (prevCount >= settings.dailyAiLimitPerCompany) {
          throw new HttpGuardError(
            429,
            'Daily company invoice-checking limit reached. Try again tomorrow or adjust limits in Settings.'
          );
        }
        if (userCount >= settings.dailyAiLimitPerUser) {
          throw new HttpGuardError(
            429,
            'Your daily invoice-checking limit has been reached. Try again tomorrow.'
          );
        }

        prevByUser[user.uid] = userCount + 1;
        tx.set(
          usageRef,
          {
            date: dayKey,
            companyCount: prevCount + 1,
            byUser: prevByUser,
            updatedAt: nowIso,
          },
          { merge: true }
        );

        const lockPayload = {
          companyId,
          invoiceId: newInvoiceId,
          uploadedBy: user.uid,
          createdAt: nowIso,
        };
        tx.set(fileLockRef, { key: fileLockKey, ...lockPayload });
        if (reqLockRef) {
          tx.set(reqLockRef, { key: requestLockKey, ...lockPayload });
        }

        const initialSteps: CheckingStepRecord[] = [
          { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
          { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
          { id: 'read', label: 'Read the invoice', state: 'running' },
          { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
          { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
        ];

        tx.create(coRef.collection('invoices').doc(newInvoiceId), {
          id: newInvoiceId,
          companyId,
          uploadedBy: user.uid,
          lastEditedBy: '',
          editedByUids: [],
          sourceType,
          storagePath: '',
          previewSaved: false,
          fileMimeType: validated.mimeType.slice(0, 80),
          fileSizeBytes: validated.sizeBytes,
          pageCount: validated.pageCount,
          supplierId: '',
          supplierName: '',
          normalizedSupplier: '',
          supplierGstin: '',
          invoiceNumber: '',
          normalizedInvoiceNumber: '',
          financialYear: '',
          poNumber: '',
          linkedOrderId: '',
          invoiceDate: '',
          dueDate: '',
          currencySymbol: '₹',
          placeOfSupplyStateCode: '',
          lineItems: [],
          confirmedItemMatches: {},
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
          bankConfirmedBy: '',
          bankConfirmedAt: '',
          status: 'checking',
          archived: false,
          headline: 'Checking invoice...',
          headlineNote: '',
          shortSummary: 'Checking invoice...',
          comparisonTitle: '',
          expectedLabel: '',
          expectedValue: '',
          actualLabel: '',
          actualValue: '',
          problems: [],
          checkedItems: [],
          notCheckedItems: [],
          checkingSteps: initialSteps,
          emailDraft: '',
          bankChangeCallNotice: '',
          promptInjectionDetected: false,
          decisionBy: '',
          decisionReason: '',
          decidedAt: '',
          uniqueApprovalKey: '',
          paidAt: '',
          paymentReference: '',
          paidBy: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        });

        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_UPLOADED',
          targetType: 'invoice',
          targetId: newInvoiceId,
          summary: `Uploaded ${sourceType} invoice (${validated.mimeType})`,
        });

        return { deduplicated: false as const, settings };
      });

      if (txStart.deduplicated) {
        res.json({
          readable: true,
          deduplicated: true,
          invoice: txStart.existingInvoice,
        });
        return;
      }

      createdInvoiceId = newInvoiceId;
      createdCompanyId = companyId;

      // 2. Call Gemini extraction (binary PDF/photo OR parsed text from .xlsx/.csv/.docx)
      const extracted =
        validated.kind === 'text'
          ? await resolveExtractText(
              validated.extractedText || '',
              validated.fileKindLabel || 'document'
            )
          : await resolveExtractBinary(buffer, validated.mimeType);

      if (!extracted.readable) {
        const failSteps: CheckingStepRecord[] = [
          { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
          { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
          { id: 'read', label: 'Read the invoice', state: 'failed', status: 'serious', statusText: 'Unreadable' },
        ];
        const reason = extracted.unreadableReason || 'This file could not be read clearly as an invoice.';
        await db.runTransaction(async (tx) => {
          tx.update(db.collection('companies').doc(companyId).collection('invoices').doc(newInvoiceId), {
            status: 'needs_check',
            headline: 'Could not read this file',
            headlineNote: reason.slice(0, 380),
            shortSummary: 'Could not read this file',
            checkingSteps: failSteps,
            updatedAt: new Date().toISOString(),
          });
          writeAuditLogInTx(tx, db, {
            companyId,
            actorUid: user.uid,
            action: 'INVOICE_CHECK_FAILED',
            targetType: 'invoice',
            targetId: newInvoiceId,
            summary: 'File could not be read as an invoice',
          });
        });
        res.json({ readable: false, reason });
        return;
      }

      // 3. Server-side bank HMAC, indexed duplicate query, and deterministic checks
      const { last4: bankAccountLast4, hmac: bankAccountHmac } = resolveHashBank(
        extracted.bankAccountNumber
      );
      const normInvNum = normalizeInvoiceNumber(extracted.invoiceNumber);
      const normSup = normalizeSupplierName(extracted.supplierName);
      const cleanGstin = extracted.supplierGstin.trim().toUpperCase();

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: normInvNum,
            supplierGstin: cleanGstin,
            normalizedSupplier: normSup,
          },
        ]),
      ]);

      const result = evaluateInvoiceV2({
        extracted: { ...extracted, bankAccountNumber: '' },
        bankAccountHmac,
        existingInvoices: duplicateCandidates,
        suppliers: context.suppliers,
        orders: context.orders,
        deliveries: context.deliveries,
        settings: txStart.settings,
        currentInvoiceId: newInvoiceId,
        bankChangeConfirmed: false,
      });

      const doneSteps: CheckingStepRecord[] = [
        { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'read', label: 'Read the invoice', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'duplicates', label: 'Check duplicates and math', state: 'done', status: 'ok', statusText: 'OK' },
        {
          id: 'orders',
          label: 'Compare bank, supplier, and orders',
          state: 'done',
          status: result.severity,
          statusText: result.severity === 'ok' ? 'OK' : 'Check',
        },
      ];

      const savedInvoice = await db.runTransaction(async (tx) => {
        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(newInvoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice record disappeared.');

        const previewSaved = Boolean(previewDataUrl);
        const updatedAt = new Date().toISOString();

        if (previewSaved) {
          tx.set(coRef.collection('invoiceFiles').doc(newInvoiceId), {
            invoiceId: newInvoiceId,
            companyId,
            mimeType: validated.mimeType.slice(0, 80),
            dataUrl: previewDataUrl,
            createdBy: user.uid,
            createdAt: updatedAt,
          });
        }

        const finalPatch = {
          storagePath: previewSaved ? `invoiceFiles/${newInvoiceId}` : '',
          previewSaved,
          supplierId: result.matchedSupplierId || '',
          supplierName: extracted.supplierName.slice(0, 160),
          normalizedSupplier: normSup.slice(0, 160),
          supplierGstin: cleanGstin.slice(0, 15),
          invoiceNumber: extracted.invoiceNumber.slice(0, 80),
          normalizedInvoiceNumber: normInvNum.slice(0, 80),
          financialYear: getFinancialYear(normalizeDateIso(extracted.invoiceDate)).slice(0, 16),
          poNumber: extracted.poNumber.slice(0, 64),
          linkedOrderId: result.linkedOrderId || '',
          invoiceDate: normalizeDateIso(extracted.invoiceDate).slice(0, 10),
          dueDate: normalizeDateIso(extracted.dueDate || '').slice(0, 10),
          currencySymbol: (extracted.currencySymbol || '₹').slice(0, 8),
          placeOfSupplyStateCode: extracted.placeOfSupplyStateCode.slice(0, 2),
          lineItems: extracted.lineItems.slice(0, 100),
          subtotalPaise: extracted.subtotalPaise,
          cgstPaise: extracted.cgstPaise,
          sgstPaise: extracted.sgstPaise,
          igstPaise: extracted.igstPaise,
          taxPaise: extracted.taxPaise,
          taxRate: extracted.taxRate,
          totalPaise: extracted.totalPaise,
          bankName: extracted.bankName.slice(0, 100),
          bankAccountLast4: bankAccountLast4.slice(0, 8),
          bankAccountHmac: bankAccountHmac.slice(0, 128),
          bankIfsc: extracted.bankIfsc.slice(0, 16),
          checkingSteps: doneSteps,
          promptInjectionDetected: result.promptInjectionDetected,
          ...evaluationPatch(result),
          updatedAt,
        };

        tx.update(invRef, finalPatch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_CHECKED',
          targetType: 'invoice',
          targetId: newInvoiceId,
          summary: `${result.headline} (${result.problems.length} problems)`,
        });

        return normalizeInvoiceData({
          ...(invSnap.data() as Record<string, unknown>),
          ...finalPatch,
        });
      });

      res.status(201).json({ readable: true, invoice: savedInvoice });
    } catch (err) {
      // Only modify the invoice created by THIS same request
      if (createdInvoiceId && createdCompanyId) {
        try {
          const db = resolveDb();
          await db.runTransaction(async (tx) => {
            tx.update(
              db
                .collection('companies')
                .doc(createdCompanyId)
                .collection('invoices')
                .doc(createdInvoiceId),
              {
                status: 'needs_check',
                headline: 'Could not finish checking',
                headlineNote:
                  err instanceof Error ? err.message.slice(0, 380) : 'Checking did not finish.',
                shortSummary: 'Could not finish checking',
                updatedAt: new Date().toISOString(),
              }
            );
            writeAuditLogInTx(tx, db, {
              companyId: createdCompanyId,
              actorUid: user.uid,
              action: 'INVOICE_CHECK_FAILED',
              targetType: 'invoice',
              targetId: createdInvoiceId,
              summary: 'Invoice check failed before completion',
            });
          });
        } catch {
          // ignore secondary cleanup error
        }
      }
      handleRouteError(res, err, 'Could not finish checking this invoice.');
    }
  });

  // --- Edit & Recheck ---

  app.post('/api/invoices/:id/edit', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }

      const cleanSupplierName = String(body.supplierName || '').trim().slice(0, 160);
      if (cleanSupplierName.length < 1) {
        throw new HttpGuardError(400, 'Enter the supplier name shown on the invoice.');
      }
      const cleanGstin = String(body.supplierGstin || '').trim().toUpperCase().slice(0, 15);
      const cleanInvNum = String(body.invoiceNumber || '').trim().slice(0, 80);
      const cleanPoNum = String(body.poNumber || '').trim().slice(0, 64);
      const cleanInvDate = normalizeDateIso(String(body.invoiceDate || '')).slice(0, 10);
      const cleanDueDate = normalizeDateIso(String(body.dueDate || '')).slice(0, 10);
      const subtotalPaise = Math.max(0, Math.round(Number(body.subtotalPaise) || 0));
      const cgstPaise = Math.max(0, Math.round(Number(body.cgstPaise) || 0));
      const sgstPaise = Math.max(0, Math.round(Number(body.sgstPaise) || 0));
      const igstPaise = Math.max(0, Math.round(Number(body.igstPaise) || 0));
      const taxPaise =
        Math.max(0, Math.round(Number(body.taxPaise) || 0)) || cgstPaise + sgstPaise + igstPaise;
      const taxRate = Math.max(0, Math.min(50, Number(body.taxRate) || 0));
      const totalPaise = Math.max(0, Math.round(Number(body.totalPaise) || 0));
      const lineItems = sanitizeLineItems(body.lineItems);

      // Verify membership before pre-fetching company context
      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer'], 'You do not have permission to edit invoices.');

      const preInvSnap = await db
        .collection('companies')
        .doc(companyId)
        .collection('invoices')
        .doc(invoiceId)
        .get();
      if (!preInvSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
      const preInv = normalizeInvoiceData(preInvSnap.data() as Record<string, unknown>);

      const normNewInv = normalizeInvoiceNumber(cleanInvNum);
      const normNewSup = normalizeSupplierName(cleanSupplierName);

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: normNewInv,
            supplierGstin: cleanGstin,
            normalizedSupplier: normNewSup,
          },
          {
            normalizedInvoiceNumber: preInv.normalizedInvoiceNumber,
            supplierGstin: preInv.supplierGstin,
            normalizedSupplier: preInv.normalizedSupplier,
          },
        ]),
      ]);

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const role = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(role, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(invoiceId);
        const [coSnap, invSnap] = await Promise.all([tx.get(coRef), tx.get(invRef)]);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);
        if (inv.status === 'checking') {
          throw new HttpGuardError(409, 'Wait for invoice checking to finish before editing.');
        }

        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);
        const editedExtracted: ExtractedInvoiceV2 = {
          ...extractedFromInvoice(inv),
          supplierName: cleanSupplierName,
          supplierGstin: cleanGstin,
          invoiceNumber: cleanInvNum,
          poNumber: cleanPoNum,
          invoiceDate: cleanInvDate,
          dueDate: cleanDueDate,
          subtotalPaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          taxPaise,
          taxRate,
          totalPaise,
          lineItems,
        };

        const result = evaluateInvoiceV2({
          extracted: editedExtracted,
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: duplicateCandidates,
          suppliers: context.suppliers,
          orders: context.orders,
          deliveries: context.deliveries,
          settings,
          currentInvoiceId: inv.id,
          linkedOrderId: inv.linkedOrderId || '',
          bankChangeConfirmed: inv.bankChangeConfirmed,
          confirmedItemMatches: inv.confirmedItemMatches,
        });

        const prevEditors = Array.isArray(inv.editedByUids) ? inv.editedByUids : [];
        const editedByUids = prevEditors.includes(user.uid)
          ? prevEditors
          : [...prevEditors, user.uid].slice(-20);
        const nowIso = new Date().toISOString();

        const patch = {
          supplierId: result.matchedSupplierId || inv.supplierId || '',
          supplierName: cleanSupplierName,
          normalizedSupplier: normNewSup.slice(0, 160),
          supplierGstin: cleanGstin,
          invoiceNumber: cleanInvNum,
          normalizedInvoiceNumber: normNewInv.slice(0, 80),
          financialYear: getFinancialYear(cleanInvDate || inv.invoiceDate).slice(0, 16),
          poNumber: cleanPoNum,
          linkedOrderId: result.linkedOrderId || inv.linkedOrderId || '',
          invoiceDate: cleanInvDate,
          dueDate: cleanDueDate,
          subtotalPaise,
          cgstPaise,
          sgstPaise,
          igstPaise,
          taxPaise,
          taxRate,
          totalPaise,
          lineItems,
          lastEditedBy: user.uid,
          editedByUids,
          ...evaluationPatch(result),
          updatedAt: nowIso,
        };

        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_EDITED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Edited invoice details and re-checked (${result.problems.length} problems)`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not save invoice edits.');
    }
  });

  // --- Link Order & Recheck ---

  const handleLinkOrderOrRecheck = async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const orderId = String(body.orderId || '');
      if (!isValidId(invoiceId) || !isValidId(companyId) || !isValidId(orderId)) {
        throw new HttpGuardError(400, 'Invalid invoice, company, or order ID.');
      }

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer']);

      const preInvSnap = await db
        .collection('companies')
        .doc(companyId)
        .collection('invoices')
        .doc(invoiceId)
        .get();
      if (!preInvSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
      const preInv = normalizeInvoiceData(preInvSnap.data() as Record<string, unknown>);

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: preInv.normalizedInvoiceNumber,
            supplierGstin: preInv.supplierGstin,
            normalizedSupplier: preInv.normalizedSupplier,
          },
        ]),
      ]);

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const role = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(role, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(invoiceId);
        const ordRef = coRef.collection('orders').doc(orderId);
        const [coSnap, invSnap, ordSnap] = await Promise.all([
          tx.get(coRef),
          tx.get(invRef),
          tx.get(ordRef),
        ]);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
        if (!ordSnap.exists) throw new HttpGuardError(404, 'Purchase order not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);
        if (inv.status === 'checking') {
          throw new HttpGuardError(409, 'Wait for invoice checking to finish before linking an order.');
        }

        const order = normalizeOrderData(ordSnap.data() as Record<string, unknown>);
        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);
        const extracted = extractedFromInvoice(inv);
        extracted.poNumber = inv.poNumber || order.poNumber;

        const result = evaluateInvoiceV2({
          extracted,
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: duplicateCandidates,
          suppliers: context.suppliers,
          orders: [order],
          deliveries: context.deliveries,
          settings,
          currentInvoiceId: inv.id,
          linkedOrderId: order.id,
          bankChangeConfirmed: inv.bankChangeConfirmed,
          confirmedItemMatches: inv.confirmedItemMatches,
        });

        const nowIso = new Date().toISOString();
        const patch = {
          linkedOrderId: order.id,
          poNumber: (inv.poNumber || order.poNumber).slice(0, 64),
          ...evaluationPatch(result),
          updatedAt: nowIso,
        };

        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_RECHECKED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Linked order ${order.poNumber || order.id} and re-checked (${result.problems.length} problems)`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not link order to invoice.');
    }
  };

  app.post('/api/invoices/:id/link-order', requireAuth, handleLinkOrderOrRecheck);
  app.post('/api/invoices/:id/recheck', requireAuth, handleLinkOrderOrRecheck);

  // --- Confirm Item Match ---

  app.post('/api/invoices/:id/confirm-item-match', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const invoiceItemDesc = String(body.invoiceItemDesc || '').trim();
      const orderItemId = String(body.orderItemId || '').trim();

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }
      const normKey = normalizeItemName(invoiceItemDesc);
      if (!normKey || !orderItemId) {
        throw new HttpGuardError(400, 'Missing item description or order item ID.');
      }

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer']);

      const preInvSnap = await db
        .collection('companies')
        .doc(companyId)
        .collection('invoices')
        .doc(invoiceId)
        .get();
      if (!preInvSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
      const preInv = normalizeInvoiceData(preInvSnap.data() as Record<string, unknown>);

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: preInv.normalizedInvoiceNumber,
            supplierGstin: preInv.supplierGstin,
            normalizedSupplier: preInv.normalizedSupplier,
          },
        ]),
      ]);

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const role = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(role, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(invoiceId);
        const [coSnap, invSnap] = await Promise.all([tx.get(coRef), tx.get(invRef)]);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);
        if (!inv.linkedOrderId) {
          throw new HttpGuardError(400, 'Link a purchase order before confirming item matches.');
        }

        const ordSnap = await tx.get(coRef.collection('orders').doc(inv.linkedOrderId));
        if (!ordSnap.exists) throw new HttpGuardError(404, 'Linked purchase order not found.');
        const order = normalizeOrderData(ordSnap.data() as Record<string, unknown>);

        const targetOrderItem = order.items.find((it) => it.itemId === orderItemId);
        if (!targetOrderItem) {
          throw new HttpGuardError(400, 'Selected item does not exist on the linked order.');
        }

        const nextConfirmed = {
          ...(inv.confirmedItemMatches || {}),
          [normKey]: orderItemId.slice(0, 64),
        };
        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);

        const result = evaluateInvoiceV2({
          extracted: extractedFromInvoice(inv),
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: duplicateCandidates,
          suppliers: context.suppliers,
          orders: [order],
          deliveries: context.deliveries,
          settings,
          currentInvoiceId: inv.id,
          linkedOrderId: order.id,
          bankChangeConfirmed: inv.bankChangeConfirmed,
          confirmedItemMatches: nextConfirmed,
        });

        const nowIso = new Date().toISOString();
        const patch = {
          confirmedItemMatches: nextConfirmed,
          ...evaluationPatch(result),
          updatedAt: nowIso,
        };

        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'ITEM_MATCH_CONFIRMED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Confirmed "${invoiceItemDesc.slice(0, 80)}" matches "${targetOrderItem.description.slice(0, 80)}"`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not confirm item match.');
    }
  });

  // --- Confirm Bank Account Change ---

  app.post('/api/invoices/:id/confirm-bank', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const cleanNote = String(body.note || '').trim().slice(0, 240);

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }
      if (cleanNote.length < 5) {
        throw new HttpGuardError(
          400,
          'Please enter a short note (at least 5 characters) explaining how you verified the bank account.'
        );
      }

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer']);

      const preInvSnap = await db
        .collection('companies')
        .doc(companyId)
        .collection('invoices')
        .doc(invoiceId)
        .get();
      if (!preInvSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
      const preInv = normalizeInvoiceData(preInvSnap.data() as Record<string, unknown>);

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: preInv.normalizedInvoiceNumber,
            supplierGstin: preInv.supplierGstin,
            normalizedSupplier: preInv.normalizedSupplier,
          },
        ]),
      ]);

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(invoiceId);
        const [coSnap, invSnap, membersSnap] = await Promise.all([
          tx.get(coRef),
          tx.get(invRef),
          tx.get(coRef.collection('members')),
        ]);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);
        if (!inv.bankAccountHmac) {
          throw new HttpGuardError(400, 'This invoice does not have a bank account to confirm.');
        }

        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);
        const realMemberCount = membersSnap.size;
        const { isSoloOwnerSelfConfirm } = assertBankConfirmAuthorAllowed({
          actorUid: user.uid,
          actorRole: callerRole,
          requireOwnerForBankChange: settings.requireOwnerForBankChange,
          realMemberCount,
          uploadedBy: inv.uploadedBy,
          lastEditedBy: inv.lastEditedBy,
          editedByUids: inv.editedByUids,
        });

        const existingSupplier =
          (inv.supplierId ? context.suppliers.find((s) => s.id === inv.supplierId) : null) ||
          matchSupplier(inv.supplierName, inv.supplierGstin, context.suppliers);
        const supplierId = existingSupplier?.id || randomId('sup');
        const supRef = coRef.collection('suppliers').doc(supplierId);
        const supSnap = await tx.get(supRef);
        const nowIso = new Date().toISOString();

        const updatedSupplier: SupplierV2 = {
          id: supplierId,
          companyId,
          name: (supSnap.exists ? String(supSnap.data()?.name || inv.supplierName) : inv.supplierName).slice(
            0,
            160
          ),
          normalizedName: normalizeSupplierName(
            supSnap.exists ? String(supSnap.data()?.name || inv.supplierName) : inv.supplierName
          ).slice(0, 160),
          gstin: (
            (supSnap.exists ? String(supSnap.data()?.gstin || '') : '') || inv.supplierGstin
          ).slice(0, 15),
          phone: supSnap.exists ? String(supSnap.data()?.phone || '') : '',
          bankName: inv.bankName.slice(0, 100),
          bankAccountLast4: inv.bankAccountLast4.slice(0, 8),
          bankAccountHmac: inv.bankAccountHmac.slice(0, 128),
          bankIfsc: inv.bankIfsc.slice(0, 16),
          bankConfirmedBy: inv.uploadedBy,
          bankConfirmedBySecond: user.uid,
          bankConfirmedNote: cleanNote,
          createdAt: supSnap.exists ? toIsoString(supSnap.data()?.createdAt) || nowIso : nowIso,
          updatedAt: nowIso,
        };

        if (supSnap.exists) {
          tx.update(supRef, {
            bankName: updatedSupplier.bankName,
            bankAccountLast4: updatedSupplier.bankAccountLast4,
            bankAccountHmac: updatedSupplier.bankAccountHmac,
            bankIfsc: updatedSupplier.bankIfsc,
            bankConfirmedBy: updatedSupplier.bankConfirmedBy,
            bankConfirmedBySecond: updatedSupplier.bankConfirmedBySecond,
            bankConfirmedNote: updatedSupplier.bankConfirmedNote,
            updatedAt: nowIso,
          });
        } else {
          tx.set(supRef, updatedSupplier);
        }

        const nextSuppliers = [
          updatedSupplier,
          ...context.suppliers.filter((s) => s.id !== supplierId),
        ];

        const result = evaluateInvoiceV2({
          extracted: extractedFromInvoice(inv),
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: duplicateCandidates,
          suppliers: nextSuppliers,
          orders: context.orders,
          deliveries: context.deliveries,
          settings,
          currentInvoiceId: inv.id,
          linkedOrderId: inv.linkedOrderId || '',
          bankChangeConfirmed: true,
          confirmedItemMatches: inv.confirmedItemMatches,
        });

        const patch = {
          supplierId,
          bankChangeConfirmed: true,
          bankConfirmedBy: user.uid,
          bankConfirmedAt: nowIso,
          ...evaluationPatch(result),
          updatedAt: nowIso,
        };

        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'BANK_CONFIRMED',
          targetType: 'supplier',
          targetId: supplierId,
          summary: `${isSoloOwnerSelfConfirm ? 'Solo owner confirmed' : 'Confirmed'} bank ending in ${inv.bankAccountLast4}: ${cleanNote}`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not save bank confirmation.');
    }
  });

  // --- Approve Invoice (Atomic Transaction + All Hard Guards) ---

  app.post('/api/invoices/:id/approve', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const reason = String(body.reason || '').trim().slice(0, 400);

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer'], 'You do not have permission to approve invoices.');

      const preInvSnap = await db
        .collection('companies')
        .doc(companyId)
        .collection('invoices')
        .doc(invoiceId)
        .get();
      if (!preInvSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');
      const preInv = normalizeInvoiceData(preInvSnap.data() as Record<string, unknown>);

      const [context, duplicateCandidates] = await Promise.all([
        loadCompanyContextForChecks(db, companyId),
        queryDuplicateCandidates(db, companyId, [
          {
            normalizedInvoiceNumber: preInv.normalizedInvoiceNumber,
            supplierGstin: preInv.supplierGstin,
            normalizedSupplier: preInv.normalizedSupplier,
          },
        ]),
      ]);

      const approvedInvoice = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const invRef = coRef.collection('invoices').doc(invoiceId);
        const [coSnap, invSnap, membersSnap] = await Promise.all([
          tx.get(coRef),
          tx.get(invRef),
          tx.get(coRef.collection('members')),
        ]);
        if (!coSnap.exists) throw new HttpGuardError(404, 'Company not found.');
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);
        if (inv.status === 'checking') {
          throw new HttpGuardError(409, 'Wait for invoice checking to finish before approving.');
        }

        const realMemberCount = membersSnap.size;
        const { isSoloOwnerSelfApproval } = assertApprovalAuthorAllowed({
          actorUid: user.uid,
          actorRole: callerRole,
          realMemberCount,
          uploadedBy: inv.uploadedBy,
          lastEditedBy: inv.lastEditedBy,
          editedByUids: inv.editedByUids,
          reason,
        });

        const settings = normalizeCompanySettings(coSnap.data() as Record<string, unknown>);

        // Read live linked order inside transaction if present
        let liveOrder: OrderV2 | null = null;
        if (inv.linkedOrderId) {
          const ordSnap = await tx.get(coRef.collection('orders').doc(inv.linkedOrderId));
          if (ordSnap.exists) {
            liveOrder = normalizeOrderData(ordSnap.data() as Record<string, unknown>);
          }
        }

        // Build unique approval lock key — refuse if missing invoice number
        const normInvNum = normalizeInvoiceNumber(inv.invoiceNumber || inv.normalizedInvoiceNumber || '');
        const supplierKey =
          inv.supplierId || inv.supplierGstin || inv.normalizedSupplier || normalizeSupplierName(inv.supplierName);
        const fy = inv.financialYear || getFinancialYear(inv.invoiceDate || todayIsoDate());
        const lockKey = buildUniqueApprovalKey(supplierKey, fy, normInvNum);
        if (!lockKey) {
          throw new HttpGuardError(
            400,
            'Add the invoice number before approving so BillCheck can prevent duplicate approvals.'
          );
        }

        const lockRef = coRef.collection('uniqueApprovals').doc(lockKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists) {
          throw new HttpGuardError(
            409,
            'This supplier invoice number has already been approved in this financial year.'
          );
        }

        // Re-run verification checks on the server using live state
        const ordersForEval = liveOrder
          ? [liveOrder, ...context.orders.filter((o) => o.id !== liveOrder!.id)]
          : context.orders;

        const fresh = evaluateInvoiceV2({
          extracted: extractedFromInvoice(inv),
          bankAccountHmac: inv.bankAccountHmac,
          existingInvoices: duplicateCandidates,
          suppliers: context.suppliers,
          orders: ordersForEval,
          deliveries: context.deliveries,
          settings,
          currentInvoiceId: inv.id,
          linkedOrderId: liveOrder?.id || '',
          bankChangeConfirmed: inv.bankChangeConfirmed,
          confirmedItemMatches: inv.confirmedItemMatches,
        });

        // Hard refusal: unconfirmed bank change or bank not confirmed by second person (when team > 1)
        const hasUnconfirmedBank = fresh.problems.some(
          (p) => p.code === 'BANK_ACCOUNT_CHANGED' || p.code === 'BANK_ACCOUNT_UNCONFIRMED'
        );
        if (hasUnconfirmedBank && !inv.bankChangeConfirmed) {
          throw new HttpGuardError(
            409,
            'Confirm the bank account change before approving this invoice.'
          );
        }
        const bankConfirmedByUid =
          typeof inv.bankConfirmedBy === 'string' ? inv.bankConfirmedBy : '';
        if (
          inv.bankChangeConfirmed &&
          realMemberCount > 1 &&
          bankConfirmedByUid &&
          (bankConfirmedByUid === inv.uploadedBy ||
            (Array.isArray(inv.editedByUids) && inv.editedByUids.includes(bankConfirmedByUid)))
        ) {
          throw new HttpGuardError(
            409,
            'A second team member must confirm the bank account change before approval.'
          );
        }

        // Hard refusal: billed quantity exceeds remaining ordered or received quantity
        let updatedOrderItems: OrderItemV2[] | null = null;
        if (liveOrder) {
          const orderDeliveries = context.deliveries.filter((d) => d.orderId === liveOrder!.id);
          const deliveredByItem = new Map<string, Decimal>();
          for (const del of orderDeliveries) {
            for (const di of del.items || []) {
              const prev = deliveredByItem.get(di.itemId) || new Decimal(0);
              deliveredByItem.set(di.itemId, prev.plus(new Decimal(di.deliveredQty || '0')));
            }
          }

          const addByItem = new Map<string, Decimal>();
          for (const li of inv.lineItems || []) {
            const match = findOrderItemMatch(li.description, liveOrder.items, inv.confirmedItemMatches);
            if (!match) continue;
            const prev = addByItem.get(match.item.itemId) || new Decimal(0);
            addByItem.set(match.item.itemId, prev.plus(new Decimal(li.qty || '0')));
          }

          updatedOrderItems = liveOrder.items.map((item) => {
            const add = addByItem.get(item.itemId);
            if (!add || add.lte(0)) return item;
            const prevBilled = new Decimal(item.billedQty || '0');
            const nextBilled = prevBilled.plus(add);
            const orderedQty = new Decimal(item.orderedQty || '0');
            const deliveredQty = deliveredByItem.get(item.itemId) || new Decimal(0);

            if (nextBilled.gt(orderedQty)) {
              throw new HttpGuardError(
                409,
                `Billed quantity for "${item.description}" exceeds the remaining ordered quantity.`
              );
            }
            if (nextBilled.gt(deliveredQty)) {
              throw new HttpGuardError(
                409,
                `Billed quantity for "${item.description}" exceeds the remaining delivered quantity.`
              );
            }
            return {
              ...item,
              billedQty: nextBilled.toString(),
            };
          });
        }

        // Hard refusal: flagged problems require a reason
        if (fresh.problems.length > 0 && reason.length < 5) {
          throw new HttpGuardError(
            400,
            'Please enter a short reason (at least 5 characters) to approve an invoice that has problems.'
          );
        }

        const nowIso = new Date().toISOString();

        // Write unique approval lock
        tx.create(lockRef, {
          key: lockKey,
          companyId,
          invoiceId: inv.id,
          approvedBy: user.uid,
          createdAt: nowIso,
        });

        // Update linked order cumulative billedQty
        if (liveOrder && updatedOrderItems) {
          tx.update(coRef.collection('orders').doc(liveOrder.id), {
            items: updatedOrderItems,
            updatedAt: nowIso,
          });
        }

        const patch = {
          ...evaluationPatch(fresh),
          status: 'approved' as const,
          decisionBy: user.uid,
          decisionReason: reason,
          decidedAt: nowIso,
          uniqueApprovalKey: lockKey,
          updatedAt: nowIso,
        };
        tx.update(invRef, patch);

        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: isSoloOwnerSelfApproval ? 'INVOICE_SOLO_APPROVED' : 'INVOICE_APPROVED',
          targetType: 'invoice',
          targetId: inv.id,
          summary: `${isSoloOwnerSelfApproval ? 'Solo owner approved' : 'Approved'} invoice ${inv.invoiceNumber || inv.id}${reason ? ` — ${reason}` : ''}`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: approvedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not approve this invoice.');
    }
  });

  // --- Send Back ---

  app.post('/api/invoices/:id/send-back', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const emailDraft = String(body.emailDraft || '').slice(0, 4000);

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertSendBackAllowed(inv);

        const nowIso = new Date().toISOString();
        const patch = {
          status: 'sent_back' as const,
          decisionBy: user.uid,
          emailDraft: emailDraft || inv.emailDraft || '',
          decidedAt: nowIso,
          updatedAt: nowIso,
        };
        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_SENT_BACK',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Sent back invoice ${inv.invoiceNumber || invoiceId}`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not send back invoice.');
    }
  });

  // --- Archive (Owner-only, never delete) ---

  app.post('/api/invoices/:id/archive', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const companyId = String((req.body as Record<string, unknown>)?.companyId || '');
      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }

      await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner'], 'Only company owners can archive invoices.');

        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        assertInvoiceMutable(inv);

        tx.update(invRef, { archived: true, updatedAt: new Date().toISOString() });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_ARCHIVED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Archived invoice ${inv.invoiceNumber || invoiceId}`,
        });
      });

      res.json({ ok: true });
    } catch (err) {
      handleRouteError(res, err, 'Could not archive invoice.');
    }
  });

  // --- Mark Paid ---

  app.post('/api/invoices/:id/mark-paid', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const cleanRef = String(body.paymentReference || '').trim().slice(0, 120);
      const cleanPaidAt = normalizeDateIso(String(body.paidAt || todayIsoDate())).slice(0, 10);
      const hasDueDate = body.dueDate !== undefined;
      const cleanDueDate = hasDueDate ? normalizeDateIso(String(body.dueDate || '')).slice(0, 10) : undefined;

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }
      if (cleanRef.length < 3) {
        throw new HttpGuardError(400, 'Enter a UTR or bank reference (at least 3 characters).');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanPaidAt)) {
        throw new HttpGuardError(400, 'Enter a valid payment date.');
      }

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        if (inv.archived) throw new HttpGuardError(409, 'Archived invoices cannot be marked paid.');
        if (inv.status !== 'approved') {
          throw new HttpGuardError(409, 'Only approved invoices can be marked as paid.');
        }
        if (inv.paidAt) {
          throw new HttpGuardError(409, 'This invoice is already marked as paid.');
        }

        const nowIso = new Date().toISOString();
        const patch: Record<string, unknown> = {
          paidAt: cleanPaidAt,
          paymentReference: cleanRef,
          paidBy: user.uid,
          updatedAt: nowIso,
        };
        if (cleanDueDate !== undefined) {
          patch.dueDate = cleanDueDate;
        }

        tx.update(invRef, patch);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_PAID',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: `Marked paid on ${cleanPaidAt} (Ref ${cleanRef})`,
        });

        return normalizeInvoiceData({ ...inv, ...patch });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not mark invoice as paid.');
    }
  });

  // --- Update Due Date ---

  app.post('/api/invoices/:id/due-date', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const invoiceId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const rawDue = String(body.dueDate || '').trim();
      const cleanDue = rawDue ? normalizeDateIso(rawDue).slice(0, 10) : '';

      if (!isValidId(invoiceId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid invoice or company ID.');
      }
      if (rawDue && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDue)) {
        throw new HttpGuardError(400, 'Enter a valid due date.');
      }

      const updatedInvoice = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const invRef = db.collection('companies').doc(companyId).collection('invoices').doc(invoiceId);
        const invSnap = await tx.get(invRef);
        if (!invSnap.exists) throw new HttpGuardError(404, 'Invoice not found.');

        const inv = normalizeInvoiceData(invSnap.data() as Record<string, unknown>);
        if (inv.archived) throw new HttpGuardError(409, 'Archived invoices cannot be updated.');
        if (inv.paidAt) throw new HttpGuardError(409, 'Paid invoices cannot change due date.');

        const nowIso = new Date().toISOString();
        tx.update(invRef, { dueDate: cleanDue, updatedAt: nowIso });
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'INVOICE_DUE_DATE_UPDATED',
          targetType: 'invoice',
          targetId: invoiceId,
          summary: cleanDue ? `Set due date to ${cleanDue}` : 'Cleared due date',
        });

        return normalizeInvoiceData({ ...inv, dueDate: cleanDue, updatedAt: nowIso });
      });

      res.json({ invoice: updatedInvoice });
    } catch (err) {
      handleRouteError(res, err, 'Could not update due date.');
    }
  });

  // --- Orders & Deliveries ---

  app.post('/api/orders', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const poNumber = String(body.poNumber || '').trim().slice(0, 64);
      const supplierName = String(body.supplierName || '').trim().slice(0, 160);
      const supplierGstin = String(body.supplierGstin || '').trim().toUpperCase().slice(0, 15);
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const rawDelivered = Array.isArray(body.deliveredItems) ? body.deliveredItems : [];
      const idemKey = getIdempotencyKey(req);

      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      if (supplierName.length < 2) throw new HttpGuardError(400, 'Enter the supplier name.');
      if (rawItems.length === 0) throw new HttpGuardError(400, 'Add at least one item to the order.');

      const orderItems: OrderItemV2[] = rawItems.slice(0, 50).map((entry, idx) => {
        const it = (entry || {}) as Record<string, unknown>;
        let orderedQty = '0';
        try {
          const d = new Decimal(String(it.orderedQty ?? '0').trim() || '0');
          if (!d.isFinite() || d.lte(0)) throw new Error('bad qty');
          orderedQty = d.toString();
        } catch {
          throw new HttpGuardError(400, `Enter a valid quantity for item ${idx + 1}.`);
        }
        const desc = String(it.description || '').trim().slice(0, 200);
        if (!desc) throw new HttpGuardError(400, `Enter a description for item ${idx + 1}.`);
        return {
          itemId: String(it.itemId || `item-${idx + 1}`).slice(0, 64),
          description: desc,
          orderedQty,
          unitPricePaise: Math.max(0, Math.round(Number(it.unitPricePaise) || 0)),
          gstRate: Math.max(0, Math.min(50, Number(it.gstRate) || 0)),
          billedQty: '0',
        };
      });

      const validItemIds = new Set(orderItems.map((i) => i.itemId));
      const deliveredItems = rawDelivered
        .slice(0, 50)
        .map((entry) => {
          const it = (entry || {}) as Record<string, unknown>;
          const itemId = String(it.itemId || '').slice(0, 64);
          let qty = '0';
          try {
            const d = new Decimal(String(it.deliveredQty ?? '0').trim() || '0');
            qty = d.isFinite() && d.gt(0) ? d.toString() : '0';
          } catch {
            qty = '0';
          }
          return { itemId, deliveredQty: qty };
        })
        .filter((it) => validItemIds.has(it.itemId) && new Decimal(it.deliveredQty).gt(0));

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner', 'reviewer']);

      const supSnap = await db.collection('companies').doc(companyId).collection('suppliers').limit(200).get();
      const suppliers = supSnap.docs.map((d) => normalizeSupplierData(d.data() as Record<string, unknown>));
      const matchedSup = matchSupplier(supplierName, supplierGstin, suppliers);
      const supplierId = matchedSup?.id || '';
      const uniqueKey = buildUniqueOrderKey(supplierId, supplierGstin, supplierName, poNumber);

      const created = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);

        if (idemKey) {
          const idemRef = coRef.collection('idempotency').doc(`ord_${idemKey}`.slice(0, 128));
          const idemSnap = await tx.get(idemRef);
          if (idemSnap.exists) {
            const existingOrderId = String(idemSnap.data()?.orderId || '');
            const existingDelId = String(idemSnap.data()?.deliveryId || '');
            const [ordSnap, delSnap] = await Promise.all([
              existingOrderId ? tx.get(coRef.collection('orders').doc(existingOrderId)) : Promise.resolve(null),
              existingDelId ? tx.get(coRef.collection('deliveries').doc(existingDelId)) : Promise.resolve(null),
            ]);
            if (ordSnap?.exists) {
              return {
                order: normalizeOrderData(ordSnap.data() as Record<string, unknown>),
                delivery: delSnap?.exists
                  ? normalizeDeliveryData(delSnap.data() as Record<string, unknown>)
                  : null,
              };
            }
          }
        }

        if (uniqueKey) {
          const lockRef = coRef.collection('uniqueOrders').doc(uniqueKey);
          const lockSnap = await tx.get(lockRef);
          if (lockSnap.exists) {
            throw new HttpGuardError(
              409,
              'An order with this PO number already exists for this supplier.'
            );
          }
        }

        const orderId = randomId('ord');
        const deliveryId = deliveredItems.length > 0 ? randomId('del') : '';
        const nowIso = new Date().toISOString();

        if (uniqueKey) {
          tx.create(coRef.collection('uniqueOrders').doc(uniqueKey), {
            key: uniqueKey,
            companyId,
            orderId,
            createdBy: user.uid,
            createdAt: nowIso,
          });
        }

        const orderDoc: OrderV2 = {
          id: orderId,
          companyId,
          poNumber,
          supplierId,
          supplierName,
          supplierGstin,
          items: orderItems,
          createdBy: user.uid,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tx.create(coRef.collection('orders').doc(orderId), orderDoc);

        let deliveryDoc: OrderDeliveryV2 | null = null;
        if (deliveryId) {
          deliveryDoc = {
            id: deliveryId,
            companyId,
            orderId,
            receivedDate: todayIsoDate(),
            items: deliveredItems,
            createdBy: user.uid,
            createdAt: nowIso,
          };
          tx.create(coRef.collection('deliveries').doc(deliveryId), deliveryDoc);
        }

        if (idemKey) {
          tx.set(coRef.collection('idempotency').doc(`ord_${idemKey}`.slice(0, 128)), {
            orderId,
            deliveryId,
            actorUid: user.uid,
            createdAt: nowIso,
          });
        }

        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'ORDER_CREATED',
          targetType: 'order',
          targetId: orderId,
          summary: `Created order ${poNumber || supplierName}`,
        });

        return { order: orderDoc, delivery: deliveryDoc };
      });

      res.status(201).json(created);
    } catch (err) {
      handleRouteError(res, err, 'Could not save purchase order.');
    }
  });

  app.post('/api/orders/:id/deliveries', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const orderId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const receivedDate = normalizeDateIso(String(body.receivedDate || todayIsoDate())).slice(0, 10);
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const idemKey = getIdempotencyKey(req);

      if (!isValidId(orderId) || !isValidId(companyId)) {
        throw new HttpGuardError(400, 'Invalid order or company ID.');
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate)) {
        throw new HttpGuardError(400, 'Enter a valid delivery date.');
      }

      const delivery = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);

        if (idemKey) {
          const idemSnap = await tx.get(
            coRef.collection('idempotency').doc(`del_${idemKey}`.slice(0, 128))
          );
          if (idemSnap.exists) {
            const existingDelId = String(idemSnap.data()?.deliveryId || '');
            if (existingDelId) {
              const delSnap = await tx.get(coRef.collection('deliveries').doc(existingDelId));
              if (delSnap.exists) {
                return normalizeDeliveryData(delSnap.data() as Record<string, unknown>);
              }
            }
          }
        }

        const ordSnap = await tx.get(coRef.collection('orders').doc(orderId));
        if (!ordSnap.exists) throw new HttpGuardError(404, 'Purchase order not found.');
        const order = normalizeOrderData(ordSnap.data() as Record<string, unknown>);
        const validItemIds = new Set(order.items.map((i) => i.itemId));

        const items = rawItems
          .slice(0, 50)
          .map((entry) => {
            const it = (entry || {}) as Record<string, unknown>;
            const itemId = String(it.itemId || '').slice(0, 64);
            let qty = '0';
            try {
              const d = new Decimal(String(it.deliveredQty ?? '0').trim() || '0');
              qty = d.isFinite() && d.gt(0) ? d.toString() : '0';
            } catch {
              qty = '0';
            }
            return { itemId, deliveredQty: qty };
          })
          .filter((it) => validItemIds.has(it.itemId) && new Decimal(it.deliveredQty).gt(0));

        if (items.length === 0) {
          throw new HttpGuardError(400, 'Enter a received quantity greater than zero for at least one order item.');
        }

        const deliveryId = randomId('del');
        const nowIso = new Date().toISOString();
        const docData: OrderDeliveryV2 = {
          id: deliveryId,
          companyId,
          orderId,
          receivedDate,
          items,
          createdBy: user.uid,
          createdAt: nowIso,
        };

        tx.create(coRef.collection('deliveries').doc(deliveryId), docData);
        if (idemKey) {
          tx.set(coRef.collection('idempotency').doc(`del_${idemKey}`.slice(0, 128)), {
            deliveryId,
            actorUid: user.uid,
            createdAt: nowIso,
          });
        }
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'DELIVERY_RECORDED',
          targetType: 'delivery',
          targetId: deliveryId,
          summary: `Recorded delivery for order ${order.poNumber || orderId} on ${receivedDate}`,
        });

        return docData;
      });

      res.status(201).json({ delivery });
    } catch (err) {
      handleRouteError(res, err, 'Could not record delivery.');
    }
  });

  // --- Suppliers: Contact & Merge ---

  app.post('/api/suppliers/contact', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const supplierId = body.supplierId ? String(body.supplierId) : '';
      const cleanName = String(body.name || '').trim().slice(0, 160);
      const cleanGstin = String(body.gstin || '').trim().toUpperCase().slice(0, 15);
      const cleanPhone = String(body.phone || '').trim().slice(0, 40);

      if (!isValidId(companyId)) throw new HttpGuardError(400, 'Invalid company ID.');
      if (supplierId && !isValidId(supplierId)) throw new HttpGuardError(400, 'Invalid supplier ID.');
      if (cleanName.length < 2) throw new HttpGuardError(400, 'Enter the supplier name.');

      const supplier = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner', 'reviewer']);

        const coRef = db.collection('companies').doc(companyId);
        const nowIso = new Date().toISOString();
        const normalizedName = normalizeSupplierName(cleanName).slice(0, 160);

        if (supplierId) {
          const supRef = coRef.collection('suppliers').doc(supplierId);
          const supSnap = await tx.get(supRef);
          if (!supSnap.exists) throw new HttpGuardError(404, 'Supplier not found.');

          const existing = normalizeSupplierData(supSnap.data() as Record<string, unknown>);
          const patch = {
            name: cleanName,
            normalizedName,
            gstin: cleanGstin,
            phone: cleanPhone,
            updatedAt: nowIso,
          };
          tx.update(supRef, patch);
          writeAuditLogInTx(tx, db, {
            companyId,
            actorUid: user.uid,
            action: 'SUPPLIER_UPDATED',
            targetType: 'supplier',
            targetId: supplierId,
            summary: `Updated supplier contact details for ${cleanName}`,
          });
          return { ...existing, ...patch };
        }

        const newId = randomId('sup');
        const newDoc: SupplierV2 = {
          id: newId,
          companyId,
          name: cleanName,
          normalizedName,
          gstin: cleanGstin,
          phone: cleanPhone,
          bankName: '',
          bankAccountLast4: '',
          bankAccountHmac: '',
          bankIfsc: '',
          bankConfirmedBy: '',
          bankConfirmedBySecond: '',
          bankConfirmedNote: '',
          createdAt: nowIso,
          updatedAt: nowIso,
        };

        tx.create(coRef.collection('suppliers').doc(newId), newDoc);
        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'SUPPLIER_CREATED',
          targetType: 'supplier',
          targetId: newId,
          summary: `Added supplier ${cleanName}`,
        });
        return newDoc;
      });

      res.json({ supplier });
    } catch (err) {
      handleRouteError(res, err, 'Could not save supplier contact.');
    }
  });

  app.post('/api/suppliers/merge', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const user = req.user!;
      const db = resolveDb();
      const body = (req.body || {}) as Record<string, unknown>;
      const companyId = String(body.companyId || '');
      const primaryId = String(body.primaryId || '');
      const duplicateId = String(body.duplicateId || '');

      if (!isValidId(companyId) || !isValidId(primaryId) || !isValidId(duplicateId)) {
        throw new HttpGuardError(400, 'Invalid company or supplier IDs.');
      }
      if (primaryId === duplicateId) {
        throw new HttpGuardError(400, 'Choose two different suppliers to merge.');
      }

      const preRole = await getMemberRole(db, companyId, user.uid);
      assertRole(preRole, ['owner'], 'Only company owners can merge suppliers.');

      const coRef = db.collection('companies').doc(companyId);
      const dupSnapPre = await coRef.collection('suppliers').doc(duplicateId).get();
      if (!dupSnapPre.exists) throw new HttpGuardError(404, 'Duplicate supplier not found.');
      const dupPre = normalizeSupplierData(dupSnapPre.data() as Record<string, unknown>);

      // Indexed queries to find invoices and orders belonging to the duplicate supplier
      const invQueries: Array<Promise<FirebaseFirestore.QuerySnapshot>> = [
        coRef.collection('invoices').where('supplierId', '==', duplicateId).limit(200).get(),
      ];
      if (dupPre.gstin) {
        invQueries.push(
          coRef.collection('invoices').where('supplierGstin', '==', dupPre.gstin).limit(200).get()
        );
      }
      if (dupPre.normalizedName) {
        invQueries.push(
          coRef
            .collection('invoices')
            .where('normalizedSupplier', '==', dupPre.normalizedName)
            .limit(200)
            .get()
        );
      }

      const [ordSnap, ...invSnaps] = await Promise.all([
        coRef.collection('orders').where('supplierId', '==', duplicateId).limit(200).get(),
        ...invQueries,
      ]);

      const invoiceIdsToRelink = new Set<string>();
      for (const s of invSnaps) {
        for (const d of s.docs) {
          if (d.data()?.supplierId !== primaryId) {
            invoiceIdsToRelink.add(d.id);
          }
        }
      }
      const orderIdsToRelink = ordSnap.docs
        .filter((d) => d.data()?.supplierId !== primaryId)
        .map((d) => d.id);

      // Guard against Firestore's 500-write transaction limit
      const maxRelinks = 450;
      const invoiceRelinkList = Array.from(invoiceIdsToRelink).slice(0, maxRelinks);
      const orderRelinkList = orderIdsToRelink.slice(0, Math.max(0, maxRelinks - invoiceRelinkList.length));

      const merged = await db.runTransaction(async (tx) => {
        const callerRole = await getMemberRoleInTx(tx, db, companyId, user.uid);
        assertRole(callerRole, ['owner'], 'Only company owners can merge suppliers.');

        const primaryRef = coRef.collection('suppliers').doc(primaryId);
        const dupRef = coRef.collection('suppliers').doc(duplicateId);
        const [primarySnap, dupSnap] = await Promise.all([tx.get(primaryRef), tx.get(dupRef)]);
        if (!primarySnap.exists || !dupSnap.exists) {
          throw new HttpGuardError(404, 'One of the selected suppliers was not found.');
        }

        const primary = normalizeSupplierData(primarySnap.data() as Record<string, unknown>);
        const duplicate = normalizeSupplierData(dupSnap.data() as Record<string, unknown>);
        if (primary.mergedIntoSupplierId || duplicate.mergedIntoSupplierId) {
          throw new HttpGuardError(409, 'One of these suppliers has already been merged.');
        }

        const nowIso = new Date().toISOString();
        const primaryPatch: Record<string, unknown> = {
          updatedAt: nowIso,
        };
        if (!primary.gstin && duplicate.gstin) primaryPatch.gstin = duplicate.gstin;
        if (!primary.phone && duplicate.phone) primaryPatch.phone = duplicate.phone;
        if (!primary.bankAccountHmac && duplicate.bankAccountHmac) {
          primaryPatch.bankName = duplicate.bankName;
          primaryPatch.bankAccountLast4 = duplicate.bankAccountLast4;
          primaryPatch.bankAccountHmac = duplicate.bankAccountHmac;
          primaryPatch.bankIfsc = duplicate.bankIfsc;
          primaryPatch.bankConfirmedBy = duplicate.bankConfirmedBy;
          primaryPatch.bankConfirmedBySecond = duplicate.bankConfirmedBySecond;
          primaryPatch.bankConfirmedNote = duplicate.bankConfirmedNote;
        }

        tx.update(primaryRef, primaryPatch);
        tx.update(dupRef, { mergedIntoSupplierId: primaryId, updatedAt: nowIso });

        for (const invId of invoiceRelinkList) {
          tx.update(coRef.collection('invoices').doc(invId), {
            supplierId: primaryId,
            updatedAt: nowIso,
          });
        }
        for (const ordId of orderRelinkList) {
          tx.update(coRef.collection('orders').doc(ordId), {
            supplierId: primaryId,
            updatedAt: nowIso,
          });
        }

        writeAuditLogInTx(tx, db, {
          companyId,
          actorUid: user.uid,
          action: 'SUPPLIERS_MERGED',
          targetType: 'supplier',
          targetId: primaryId,
          summary: `Merged "${duplicate.name}" into "${primary.name}"`,
        });

        return { primaryId, duplicateId };
      });

      res.json(merged);
    } catch (err) {
      handleRouteError(res, err, 'Could not merge suppliers.');
    }
  });

  // Catch unknown /api routes with clean 404 JSON
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
