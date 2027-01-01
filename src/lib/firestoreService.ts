import Decimal from 'decimal.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { apiRequest } from './apiClient';
import type { PreparedInvoiceUpload } from './storageUpload';
import {
  DEFAULT_COMPANY_SETTINGS,
  evaluateInvoiceV2,
  findOrderItemMatch,
  getFinancialYear,
  matchSupplier,
  normalizeDateIso,
  normalizeInvoiceNumber,
  normalizeItemName,
  normalizeSupplierName,
  OFFICIAL_GST_RATES_INDIA,
  type CheckingStepRecord,
  type ExtractedInvoiceV2,
  type InvoiceLineItemV2,
  type InvoiceV2,
  type OrderItemV2,
} from '../../shared/verification';
import type {
  Company,
  CompanyMember,
  InvoiceRecord,
  MemberRole,
  OrderDeliveryV2,
  OrderV2,
  SourceType,
  SupplierV2,
  TeamInvite,
  ThemeMode,
  UserProfile,
} from '../types/invoice';

const STUCK_CHECKING_MS = 3 * 60 * 1000;

function randomId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${raw}`;
}

function toIsoString(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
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

function normalizeCompanyDoc(raw: Record<string, unknown>, fallbackId: string): Company {
  const rates = Array.isArray(raw.allowedGstRates)
    ? raw.allowedGstRates
        .map((r) => Number(r))
        .filter((r) => Number.isFinite(r) && r >= 0 && r <= 50)
    : OFFICIAL_GST_RATES_INDIA;

  return {
    id: String(raw.id || fallbackId),
    name: String(raw.name || ''),
    ownerUid: String(raw.ownerUid || ''),
    gstin: String(raw.gstin || ''),
    roundingTolerancePaise: Math.max(
      0,
      Math.round(Number(raw.roundingTolerancePaise ?? DEFAULT_COMPANY_SETTINGS.roundingTolerancePaise))
    ),
    priceTolerancePct: Math.max(
      0,
      Number(raw.priceTolerancePct ?? DEFAULT_COMPANY_SETTINGS.priceTolerancePct)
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
      Number(raw.defaultGstRate ?? DEFAULT_COMPANY_SETTINGS.defaultGstRate)
    ),
    allowedGstRates: rates.length > 0 ? rates : [...OFFICIAL_GST_RATES_INDIA],
    dailyAiLimitPerUser: Math.max(
      1,
      Math.round(Number(raw.dailyAiLimitPerUser ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerUser))
    ),
    dailyAiLimitPerCompany: Math.max(
      1,
      Math.round(Number(raw.dailyAiLimitPerCompany ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerCompany))
    ),
    memberCount:
      typeof raw.memberCount === 'number' && Number.isFinite(raw.memberCount)
        ? Math.max(1, Math.round(raw.memberCount))
        : undefined,
    createdAt: toIsoString(raw.createdAt) || undefined,
    updatedAt: toIsoString(raw.updatedAt) || undefined,
  };
}

function normalizeInvoiceDoc(raw: Record<string, unknown>): InvoiceRecord {
  const createdAt = toIsoString(raw.createdAt);
  const updatedAt = toIsoString(raw.updatedAt);
  const inv = {
    ...(raw as unknown as InvoiceRecord),
    createdAt,
    updatedAt,
  };
  if (inv.status === 'checking' && createdAt) {
    const createdMs = Date.parse(createdAt);
    if (Number.isFinite(createdMs) && Date.now() - createdMs > STUCK_CHECKING_MS) {
      return {
        ...inv,
        status: 'needs_check',
        headline: 'Could not finish checking',
        headlineNote: 'Checking timed out after 3 minutes. Please upload the invoice again.',
        shortSummary: 'Could not finish checking',
      };
    }
  }
  return inv;
}

function normalizeOrderDoc(raw: Record<string, unknown>): OrderV2 {
  return {
    ...(raw as unknown as OrderV2),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function normalizeSupplierDoc(raw: Record<string, unknown>): SupplierV2 {
  return {
    ...(raw as unknown as SupplierV2),
    createdAt: toIsoString(raw.createdAt),
    updatedAt: toIsoString(raw.updatedAt),
  };
}

function normalizeDeliveryDoc(raw: Record<string, unknown>): OrderDeliveryV2 {
  return {
    ...(raw as unknown as OrderDeliveryV2),
    createdAt: toIsoString(raw.createdAt),
  };
}

function normalizeMemberDoc(raw: Record<string, unknown>): CompanyMember {
  return {
    ...(raw as unknown as CompanyMember),
    joinedAt: toIsoString(raw.joinedAt),
  };
}

function makeAuditDoc(
  companyId: string,
  actorUid: string,
  action: string,
  targetType: string,
  targetId: string,
  summary: string
) {
  const id = randomId('aud');
  return {
    id,
    data: {
      id,
      companyId,
      actorUid,
      action: action.slice(0, 64),
      targetType: targetType.slice(0, 32),
      targetId: targetId.slice(0, 128),
      summary: summary.slice(0, 240),
      createdAt: serverTimestamp(),
    },
  };
}

// --- Reads ---

export async function loadUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    const theme: ThemeMode = raw.theme === 'genz' ? 'genz' : 'clear';
    const roleRaw = String(raw.role || 'none');
    const role: UserProfile['role'] =
      roleRaw === 'owner' || roleRaw === 'reviewer' || roleRaw === 'viewer' ? roleRaw : 'none';
    return {
      uid: String(raw.uid || uid),
      email: String(raw.email || ''),
      displayName: String(raw.displayName || ''),
      companyId: String(raw.companyId || ''),
      role,
      theme,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function updateUserTheme(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), { theme, updatedAt: serverTimestamp() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadPendingInvitesForEmail(email: string): Promise<TeamInvite[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  const path = 'invites';
  try {
    const q = query(collection(db, 'invites'), where('email', '==', cleanEmail), limit(20));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as TeamInvite)
      .filter((inv) => inv.status === 'pending');
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadInvoicesPage(
  companyId: string,
  options: { limit?: number; cursorDoc?: QueryDocumentSnapshot | null } = {}
): Promise<{
  invoices: InvoiceRecord[];
  lastDoc: QueryDocumentSnapshot | null;
  hasMore: boolean;
}> {
  const pageSize = Math.max(1, Math.min(50, options.limit ?? 25));
  const path = `companies/${companyId}/invoices`;
  try {
    const colRef = collection(db, 'companies', companyId, 'invoices');
    const q = options.cursorDoc
      ? query(colRef, orderBy('createdAt', 'desc'), startAfter(options.cursorDoc), limit(pageSize + 1))
      : query(colRef, orderBy('createdAt', 'desc'), limit(pageSize + 1));
    const snap = await getDocs(q);
    const rawDocs = snap.docs.slice(0, pageSize);
    const hasMore = snap.docs.length > pageSize;
    const invoices = rawDocs
      .map((d) => normalizeInvoiceDoc(d.data() as Record<string, unknown>))
      .filter((inv) => !inv.archived);
    const lastDoc = rawDocs.length > 0 ? rawDocs[rawDocs.length - 1] : null;
    return { invoices, lastDoc, hasMore };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadOrdersPage(
  companyId: string,
  options: { limit?: number } = {}
): Promise<{ orders: OrderV2[] }> {
  const pageSize = Math.max(1, Math.min(50, options.limit ?? 25));
  const path = `companies/${companyId}/orders`;
  try {
    const q = query(
      collection(db, 'companies', companyId, 'orders'),
      orderBy('createdAt', 'desc'),
      limit(pageSize)
    );
    const snap = await getDocs(q);
    return {
      orders: snap.docs.map((d) => normalizeOrderDoc(d.data() as Record<string, unknown>)),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function loadInvoiceFileSnapshot(
  companyId: string,
  invoiceId: string
): Promise<{ dataUrl: string; mimeType: string } | null> {
  const path = `companies/${companyId}/invoiceFiles/${invoiceId}`;
  try {
    const snap = await getDoc(doc(db, 'companies', companyId, 'invoiceFiles', invoiceId));
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    const dataUrl = String(raw.dataUrl || '');
    if (!dataUrl) return null;
    return {
      dataUrl,
      mimeType: String(raw.mimeType || 'image/jpeg'),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function loadCompanyWorkspace(companyId: string): Promise<{
  company: Company | null;
  invoices: InvoiceRecord[];
  lastInvoiceDoc: QueryDocumentSnapshot | null;
  hasMoreInvoices: boolean;
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  suppliers: SupplierV2[];
  members: CompanyMember[];
  invites: TeamInvite[];
}> {
  const path = `companies/${companyId}`;
  try {
    const [coSnap, invPage, ordPage, delSnap, supSnap, memSnap, inviteSnap] = await Promise.all([
      getDoc(doc(db, 'companies', companyId)),
      loadInvoicesPage(companyId, { limit: 25 }),
      loadOrdersPage(companyId, { limit: 25 }),
      getDocs(query(collection(db, 'companies', companyId, 'deliveries'), limit(50))),
      getDocs(query(collection(db, 'companies', companyId, 'suppliers'), limit(50))),
      getDocs(query(collection(db, 'companies', companyId, 'members'), limit(50))),
      getDocs(query(collection(db, 'invites'), where('companyId', '==', companyId), limit(50))),
    ]);

    const company = coSnap.exists()
      ? normalizeCompanyDoc(coSnap.data() as Record<string, unknown>, companyId)
      : null;

    return {
      company,
      invoices: invPage.invoices,
      lastInvoiceDoc: invPage.lastDoc,
      hasMoreInvoices: invPage.hasMore,
      orders: ordPage.orders,
      deliveries: delSnap.docs.map((d) => normalizeDeliveryDoc(d.data() as Record<string, unknown>)),
      suppliers: supSnap.docs.map((d) => normalizeSupplierDoc(d.data() as Record<string, unknown>)),
      members: memSnap.docs.map((d) => normalizeMemberDoc(d.data() as Record<string, unknown>)),
      invites: inviteSnap.docs.map((d) => d.data() as TeamInvite),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export function subscribeToInvoice(
  companyId: string,
  invoiceId: string,
  onUpdate: (invoice: InvoiceRecord) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'companies', companyId, 'invoices', invoiceId),
    (snap) => {
      if (snap.exists()) {
        onUpdate(normalizeInvoiceDoc(snap.data() as Record<string, unknown>));
      }
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, `companies/${companyId}/invoices/${invoiceId}`);
    }
  );
}

// --- Writes (Client SDK, enforced by hardened firestore.rules) ---

export async function createCompanyWorkspace(
  user: User,
  input: { name: string; gstin: string; theme: ThemeMode }
): Promise<{ company: Company; member: CompanyMember }> {
  const cleanName = input.name.trim().slice(0, 140);
  if (cleanName.length < 2) {
    throw new Error('Please enter your company or shop name.');
  }
  const cleanGstin = input.gstin.trim().toUpperCase().slice(0, 15);
  const emailLower = (user.email || '').trim().toLowerCase();
  const displayName = (user.displayName || emailLower.split('@')[0] || 'Owner').slice(0, 120);
  const companyId = randomId('co');
  const nowIso = new Date().toISOString();

  const path = `companies/${companyId}`;
  try {
    const existingProfileSnap = await getDoc(doc(db, 'users', user.uid));
    const batch = writeBatch(db);

    const companyData = {
      id: companyId,
      name: cleanName,
      ownerUid: user.uid,
      gstin: cleanGstin,
      roundingTolerancePaise: DEFAULT_COMPANY_SETTINGS.roundingTolerancePaise,
      priceTolerancePct: DEFAULT_COMPANY_SETTINGS.priceTolerancePct,
      highValueThresholdPaise: DEFAULT_COMPANY_SETTINGS.highValueThresholdPaise,
      requireOwnerForBankChange: DEFAULT_COMPANY_SETTINGS.requireOwnerForBankChange,
      defaultGstRate: DEFAULT_COMPANY_SETTINGS.defaultGstRate,
      allowedGstRates: [...OFFICIAL_GST_RATES_INDIA],
      dailyAiLimitPerUser: DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerUser,
      dailyAiLimitPerCompany: DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerCompany,
      memberCount: 1,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const memberData = {
      uid: user.uid,
      companyId,
      email: emailLower,
      displayName,
      role: 'owner' as const,
      invitedBy: user.uid,
      inviteId: '',
      joinedAt: serverTimestamp(),
    };

    batch.set(doc(db, 'companies', companyId), companyData);
    batch.set(doc(db, 'companies', companyId, 'members', user.uid), memberData);

    if (existingProfileSnap.exists()) {
      batch.update(doc(db, 'users', user.uid), {
        companyId,
        role: 'owner',
        displayName,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'users', user.uid), {
        uid: user.uid,
        email: emailLower,
        displayName,
        companyId,
        role: 'owner',
        theme: input.theme,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const audit = makeAuditDoc(companyId, user.uid, 'COMPANY_CREATED', 'company', companyId, `Created company ${cleanName}`);
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);

    await batch.commit();

    return {
      company: {
        ...companyData,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      member: {
        ...memberData,
        joinedAt: nowIso,
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function acceptTeamInvite(
  user: User,
  invite: TeamInvite,
  theme: ThemeMode
): Promise<void> {
  const emailLower = (user.email || '').trim().toLowerCase();
  const displayName = (user.displayName || emailLower.split('@')[0] || 'Member').slice(0, 120);
  const path = `invites/${invite.id}`;
  try {
    const [existingProfileSnap, companySnap] = await Promise.all([
      getDoc(doc(db, 'users', user.uid)),
      getDoc(doc(db, 'companies', invite.companyId)),
    ]);
    const currentCount =
      companySnap.exists() && typeof companySnap.data().memberCount === 'number'
        ? Math.max(1, Math.round(Number(companySnap.data().memberCount)))
        : 1;
    const batch = writeBatch(db);

    batch.update(doc(db, 'invites', invite.id), {
      status: 'accepted',
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'companies', invite.companyId, 'members', user.uid), {
      uid: user.uid,
      companyId: invite.companyId,
      email: emailLower,
      displayName,
      role: invite.role,
      invitedBy: invite.createdBy,
      inviteId: invite.id,
      joinedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'companies', invite.companyId), {
      memberCount: currentCount + 1,
      updatedAt: serverTimestamp(),
    });

    if (existingProfileSnap.exists()) {
      batch.update(doc(db, 'users', user.uid), {
        companyId: invite.companyId,
        role: invite.role,
        displayName,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'users', user.uid), {
        uid: user.uid,
        email: emailLower,
        displayName,
        companyId: invite.companyId,
        role: invite.role,
        theme,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const audit = makeAuditDoc(
      invite.companyId,
      user.uid,
      'INVITE_ACCEPTED',
      'member',
      user.uid,
      `Accepted ${invite.role} invite`
    );
    batch.set(doc(db, 'companies', invite.companyId, 'auditLogs', audit.id), audit.data);

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createTeamInvite(
  company: Company,
  actorUid: string,
  email: string,
  role: MemberRole
): Promise<TeamInvite> {
  const cleanEmail = email.trim().toLowerCase().slice(0, 254);
  const id = randomId('inv');
  const path = `invites/${id}`;
  try {
    const batch = writeBatch(db);
    const inviteDoc = {
      id,
      companyId: company.id,
      companyName: company.name.slice(0, 140),
      email: cleanEmail,
      role,
      status: 'pending' as const,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    batch.set(doc(db, 'invites', id), inviteDoc);
    const audit = makeAuditDoc(company.id, actorUid, 'INVITE_SENT', 'invite', id, `Invited ${cleanEmail} as ${role}`);
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return {
      id,
      companyId: company.id,
      companyName: company.name,
      email: cleanEmail,
      role,
      status: 'pending',
      createdBy: actorUid,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeTeamInvite(
  companyId: string,
  actorUid: string,
  inviteId: string
): Promise<void> {
  const path = `invites/${inviteId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    const audit = makeAuditDoc(companyId, actorUid, 'INVITE_REVOKED', 'invite', inviteId, 'Revoked team invite');
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCompanyMemberRole(
  companyId: string,
  actorUid: string,
  memberUid: string,
  role: MemberRole
): Promise<void> {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'members', memberUid), { role });
    const audit = makeAuditDoc(companyId, actorUid, 'MEMBER_ROLE_UPDATED', 'member', memberUid, `Updated role to ${role}`);
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeCompanyMember(
  companyId: string,
  actorUid: string,
  memberUid: string,
  currentMemberCount = 2
): Promise<void> {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'companies', companyId, 'members', memberUid));
    batch.update(doc(db, 'companies', companyId), {
      memberCount: Math.max(1, currentMemberCount - 1),
      updatedAt: serverTimestamp(),
    });
    const audit = makeAuditDoc(companyId, actorUid, 'MEMBER_REMOVED', 'member', memberUid, 'Removed team member');
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveCompanySettings(
  company: Company,
  actorUid: string,
  patch: Partial<Company>
): Promise<Company> {
  const path = `companies/${company.id}`;
  const updated: Company = {
    ...company,
    ...patch,
    name: String(patch.name ?? company.name).trim().slice(0, 140),
    gstin: String(patch.gstin ?? company.gstin).trim().toUpperCase().slice(0, 15),
    roundingTolerancePaise: Math.max(
      0,
      Math.round(Number(patch.roundingTolerancePaise ?? company.roundingTolerancePaise))
    ),
    priceTolerancePct: Math.max(0, Math.min(25, Number(patch.priceTolerancePct ?? company.priceTolerancePct))),
    highValueThresholdPaise: Math.max(
      0,
      Math.round(Number(patch.highValueThresholdPaise ?? company.highValueThresholdPaise))
    ),
    requireOwnerForBankChange: Boolean(
      patch.requireOwnerForBankChange ?? company.requireOwnerForBankChange
    ),
    defaultGstRate: Math.max(0, Math.min(50, Number(patch.defaultGstRate ?? company.defaultGstRate))),
    allowedGstRates:
      patch.allowedGstRates && patch.allowedGstRates.length > 0
        ? patch.allowedGstRates.slice(0, 12)
        : company.allowedGstRates,
    dailyAiLimitPerUser: Math.max(
      1,
      Math.min(500, Math.round(Number(patch.dailyAiLimitPerUser ?? company.dailyAiLimitPerUser)))
    ),
    dailyAiLimitPerCompany: Math.max(
      1,
      Math.min(5000, Math.round(Number(patch.dailyAiLimitPerCompany ?? company.dailyAiLimitPerCompany)))
    ),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', company.id), {
      name: updated.name,
      gstin: updated.gstin,
      roundingTolerancePaise: updated.roundingTolerancePaise,
      priceTolerancePct: updated.priceTolerancePct,
      highValueThresholdPaise: updated.highValueThresholdPaise,
      requireOwnerForBankChange: updated.requireOwnerForBankChange,
      defaultGstRate: updated.defaultGstRate,
      allowedGstRates: updated.allowedGstRates,
      dailyAiLimitPerUser: updated.dailyAiLimitPerUser,
      dailyAiLimitPerCompany: updated.dailyAiLimitPerCompany,
      updatedAt: serverTimestamp(),
    });
    const audit = makeAuditDoc(company.id, actorUid, 'SETTINGS_UPDATED', 'company', company.id, 'Updated company check settings');
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return updated;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createOrderWithDelivery(
  companyId: string,
  actorUid: string,
  input: {
    poNumber: string;
    supplierName: string;
    supplierGstin: string;
    items: Array<{
      itemId: string;
      description: string;
      orderedQty: string;
      unitPricePaise: number;
      gstRate: number;
    }>;
    deliveredItems: Array<{
      itemId: string;
      deliveredQty: string;
    }>;
  },
  suppliers: SupplierV2[]
): Promise<{ order: OrderV2; delivery: OrderDeliveryV2 | null }> {
  const poNumber = input.poNumber.trim().slice(0, 64);
  const supplierName = input.supplierName.trim().slice(0, 160);
  const supplierGstin = input.supplierGstin.trim().toUpperCase().slice(0, 15);
  const matchedSup = matchSupplier(supplierName, supplierGstin, suppliers);
  const supplierId = matchedSup?.id || '';
  const uniqueKey = buildUniqueOrderKey(supplierId, supplierGstin, supplierName, poNumber);
  const orderId = randomId('ord');
  const deliveryId = input.deliveredItems.length > 0 ? randomId('del') : '';
  const nowIso = new Date().toISOString();

  const orderItems: OrderItemV2[] = input.items.slice(0, 50).map((it, idx) => ({
    itemId: (it.itemId || `item-${idx + 1}`).slice(0, 64),
    description: it.description.trim().slice(0, 200),
    orderedQty: new Decimal(it.orderedQty || '0').toString(),
    unitPricePaise: Math.max(0, Math.round(it.unitPricePaise)),
    gstRate: Math.max(0, Math.min(50, Number(it.gstRate) || 0)),
    billedQty: '0',
  }));

  const path = `companies/${companyId}/orders/${orderId}`;
  try {
    await runTransaction(db, async (tx) => {
      if (uniqueKey) {
        const lockRef = doc(db, 'companies', companyId, 'uniqueOrders', uniqueKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          throw new Error('ORDER_DUPLICATE_PO');
        }
        tx.set(lockRef, {
          key: uniqueKey,
          companyId,
          orderId,
          createdBy: actorUid,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'companies', companyId, 'orders', orderId), {
        id: orderId,
        companyId,
        poNumber,
        supplierId,
        supplierName,
        supplierGstin,
        items: orderItems,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (deliveryId) {
        tx.set(doc(db, 'companies', companyId, 'deliveries', deliveryId), {
          id: deliveryId,
          companyId,
          orderId,
          receivedDate: todayIsoDate(),
          items: input.deliveredItems.slice(0, 50),
          createdBy: actorUid,
          createdAt: serverTimestamp(),
        });
      }

      const audit = makeAuditDoc(companyId, actorUid, 'ORDER_CREATED', 'order', orderId, `Added order ${poNumber || supplierName}`);
      tx.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    });

    const order: OrderV2 = {
      id: orderId,
      companyId,
      poNumber,
      supplierId,
      supplierName,
      supplierGstin,
      items: orderItems,
      createdBy: actorUid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const delivery: OrderDeliveryV2 | null = deliveryId
      ? {
          id: deliveryId,
          companyId,
          orderId,
          receivedDate: todayIsoDate(),
          items: input.deliveredItems.slice(0, 50),
          createdBy: actorUid,
          createdAt: nowIso,
        }
      : null;

    return { order, delivery };
  } catch (err) {
    if (err instanceof Error && err.message === 'ORDER_DUPLICATE_PO') {
      throw new Error('An order with this PO number already exists for this supplier.');
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

async function fetchAllInvoicesForDuplicates(companyId: string): Promise<InvoiceV2[]> {
  // Includes archived invoices so archived approved invoices ALWAYS count in duplicate checks
  const snap = await getDocs(
    query(collection(db, 'companies', companyId, 'invoices'), orderBy('createdAt', 'desc'), limit(300))
  );
  return snap.docs.map((d) => normalizeInvoiceDoc(d.data() as Record<string, unknown>));
}

function findMatchingOrder(
  orders: OrderV2[],
  poNumber: string,
  supplierId: string,
  supplierGstin: string,
  supplierName: string
): OrderV2 | null {
  const normPo = normalizeInvoiceNumber(poNumber);
  if (normPo) {
    const byPo = orders.find((o) => normalizeInvoiceNumber(o.poNumber) === normPo);
    if (byPo) return byPo;
  }
  const normSup = normalizeSupplierName(supplierName);
  return (
    orders.find(
      (o) =>
        (supplierId && o.supplierId === supplierId) ||
        (supplierGstin && o.supplierGstin === supplierGstin) ||
        (normSup && normalizeSupplierName(o.supplierName) === normSup)
    ) || null
  );
}

export async function checkAndSaveInvoice(params: {
  company: Company;
  actorUid: string;
  prepared: PreparedInvoiceUpload;
  sourceType: SourceType;
  suppliers: SupplierV2[];
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  onSteps: (steps: CheckingStepRecord[]) => void;
}): Promise<{ readable: boolean; reason?: string; invoice?: InvoiceRecord; deduplicated?: boolean }> {
  const { company, actorUid, prepared, sourceType, suppliers, orders, deliveries, onSteps } = params;
  const lockKey = `up_${prepared.fileHash.slice(0, 40)}`;
  const invoiceId = randomId('inv');
  const dayKey = todayIsoDate();
  const nowIso = new Date().toISOString();

  // 1. Atomic check for repeated file upload + daily AI usage limit + initial "checking" record
  onSteps([
    { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'file', label: 'Reserve check slot', state: 'running' },
    { id: 'read', label: 'Read the invoice', state: 'waiting' },
    { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
    { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
  ]);

  let deduplicatedInvoiceId: string | null = null;
  const initialCheckingSteps: CheckingStepRecord[] = [
    { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'file', label: 'Verify file type and size', state: 'running' },
    { id: 'read', label: 'Read the invoice', state: 'waiting' },
    { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
    { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
  ];

  try {
    await runTransaction(db, async (tx) => {
      const lockRef = doc(db, 'companies', company.id, 'uploadLocks', lockKey);
      const lockSnap = await tx.get(lockRef);
      if (lockSnap.exists()) {
        deduplicatedInvoiceId = String(lockSnap.data().invoiceId || '');
        return;
      }

      const usageRef = doc(db, 'companies', company.id, 'aiUsage', dayKey);
      const usageSnap = await tx.get(usageRef);
      const prevCount = usageSnap.exists() ? Number(usageSnap.data().companyCount || 0) : 0;
      const prevByUser =
        usageSnap.exists() && typeof usageSnap.data().byUser === 'object' && usageSnap.data().byUser
          ? ({ ...(usageSnap.data().byUser as Record<string, number>) } as Record<string, number>)
          : {};
      const userCount = Number(prevByUser[actorUid] || 0);

      if (prevCount >= company.dailyAiLimitPerCompany) {
        throw new Error('COMPANY_AI_LIMIT_REACHED');
      }
      if (userCount >= company.dailyAiLimitPerUser) {
        throw new Error('USER_AI_LIMIT_REACHED');
      }

      prevByUser[actorUid] = userCount + 1;
      if (usageSnap.exists()) {
        tx.update(usageRef, {
          companyCount: prevCount + 1,
          byUser: prevByUser,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(usageRef, {
          date: dayKey,
          companyCount: 1,
          byUser: prevByUser,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(lockRef, {
        key: lockKey,
        companyId: company.id,
        invoiceId,
        uploadedBy: actorUid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'companies', company.id, 'invoices', invoiceId), {
        id: invoiceId,
        companyId: company.id,
        uploadedBy: actorUid,
        sourceType,
        storagePath: prepared.previewDataUrl ? `invoiceFiles/${invoiceId}` : '',
        fileMimeType: prepared.contentType.slice(0, 80),
        fileSizeBytes: Math.min(10_485_760, Math.round(prepared.sizeBytes)),
        pageCount: 1,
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
        checkingSteps: initialCheckingSteps,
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const audit = makeAuditDoc(company.id, actorUid, 'INVOICE_UPLOADED', 'invoice', invoiceId, `Uploaded ${sourceType} invoice`);
      tx.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'COMPANY_AI_LIMIT_REACHED') {
      throw new Error('Daily company invoice-checking limit reached. Try again tomorrow or adjust limits in Settings.');
    }
    if (err instanceof Error && err.message === 'USER_AI_LIMIT_REACHED') {
      throw new Error('Your daily invoice-checking limit has been reached. Try again tomorrow.');
    }
    handleFirestoreError(err, OperationType.CREATE, `companies/${company.id}/invoices/${invoiceId}`);
  }

  if (deduplicatedInvoiceId) {
    const existingSnap = await getDoc(doc(db, 'companies', company.id, 'invoices', deduplicatedInvoiceId));
    if (existingSnap.exists()) {
      return {
        readable: true,
        invoice: normalizeInvoiceDoc(existingSnap.data() as Record<string, unknown>),
        deduplicated: true,
      };
    }
  }

  // Save compact preview snapshot in separate subcollection so list queries stay small
  if (prepared.previewDataUrl) {
    try {
      await setDoc(doc(db, 'companies', company.id, 'invoiceFiles', invoiceId), {
        invoiceId,
        companyId: company.id,
        mimeType: prepared.contentType.slice(0, 80),
        dataUrl: prepared.previewDataUrl,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal: invoice verification still proceeds
    }
  }

  // 2. Call server-side Gemini extraction + file magic-byte/PDF validation + bank HMAC
  onSteps([
    { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'read', label: 'Read the invoice', state: 'running' },
    { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
    { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
  ]);

  try {
    const extractRes = await apiRequest<{
      readable: boolean;
      reason?: string;
      extracted?: Omit<ExtractedInvoiceV2, 'bankAccountNumber'> & {
        bankAccountLast4: string;
        bankAccountHmac: string;
      };
      validated?: { mimeType: string; sizeBytes: number; pageCount: number };
    }>('/api/invoices/extract', {
      method: 'POST',
      body: {
        fileBase64: prepared.fileBase64,
        sourceType,
      },
    });

    if (!extractRes.readable || !extractRes.extracted) {
      const failSteps: CheckingStepRecord[] = [
        { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
        { id: 'read', label: 'Read the invoice', state: 'failed', status: 'serious', statusText: 'Unreadable' },
      ];
      await updateDoc(doc(db, 'companies', company.id, 'invoices', invoiceId), {
        status: 'needs_check',
        headline: 'Could not read this file',
        headlineNote: extractRes.reason || 'The photo or PDF could not be read clearly.',
        shortSummary: 'Could not read this file',
        checkingSteps: failSteps,
        updatedAt: serverTimestamp(),
      });
      return {
        readable: false,
        reason: extractRes.reason || 'The photo or PDF could not be read clearly.',
      };
    }

    onSteps([
      { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'read', label: 'Read the invoice', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'duplicates', label: 'Check duplicates and math', state: 'running' },
      { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
    ]);

    const ext = extractRes.extracted;
    const allInvoices = await fetchAllInvoicesForDuplicates(company.id);
    const matchedSupplier = matchSupplier(ext.supplierName, ext.supplierGstin, suppliers);
    const matchedOrder = findMatchingOrder(
      orders,
      ext.poNumber,
      matchedSupplier?.id || '',
      ext.supplierGstin,
      ext.supplierName
    );

    onSteps([
      { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'read', label: 'Read the invoice', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'duplicates', label: 'Check duplicates and math', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'running' },
    ]);

    const extractedForChecks: ExtractedInvoiceV2 = {
      ...ext,
      bankAccountNumber: '',
    };

    const result = evaluateInvoiceV2({
      extracted: extractedForChecks,
      bankAccountHmac: ext.bankAccountHmac,
      existingInvoices: allInvoices,
      suppliers,
      orders,
      deliveries,
      settings: company,
      currentInvoiceId: invoiceId,
      linkedOrderId: matchedOrder?.id || '',
      bankChangeConfirmed: false,
    });

    const doneSteps: CheckingStepRecord[] = [
      { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'read', label: 'Read the invoice', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'duplicates', label: 'Check duplicates and math', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'done', status: result.severity, statusText: result.severity === 'ok' ? 'OK' : 'Check' },
    ];

    const finalPatch = {
      supplierId: result.matchedSupplierId || matchedSupplier?.id || '',
      supplierName: ext.supplierName.slice(0, 160),
      normalizedSupplier: normalizeSupplierName(ext.supplierName).slice(0, 160),
      supplierGstin: ext.supplierGstin.slice(0, 15),
      invoiceNumber: ext.invoiceNumber.slice(0, 80),
      normalizedInvoiceNumber: normalizeInvoiceNumber(ext.invoiceNumber).slice(0, 80),
      financialYear: getFinancialYear(ext.invoiceDate).slice(0, 16),
      poNumber: ext.poNumber.slice(0, 64),
      linkedOrderId: result.linkedOrderId || matchedOrder?.id || '',
      invoiceDate: ext.invoiceDate.slice(0, 10),
      dueDate: normalizeDateIso(ext.dueDate || '').slice(0, 10),
      currencySymbol: (ext.currencySymbol || '₹').slice(0, 8),
      placeOfSupplyStateCode: ext.placeOfSupplyStateCode.slice(0, 2),
      lineItems: ext.lineItems.slice(0, 100),
      subtotalPaise: ext.subtotalPaise,
      cgstPaise: ext.cgstPaise,
      sgstPaise: ext.sgstPaise,
      igstPaise: ext.igstPaise,
      taxPaise: ext.taxPaise,
      taxRate: ext.taxRate,
      totalPaise: ext.totalPaise,
      extraPaise: result.extraPaise,
      bankName: ext.bankName.slice(0, 100),
      bankAccountLast4: ext.bankAccountLast4.slice(0, 8),
      bankAccountHmac: ext.bankAccountHmac.slice(0, 128),
      bankIfsc: ext.bankIfsc.slice(0, 16),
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
      checkingSteps: doneSteps,
      emailDraft: (result.emailDraft || '').slice(0, 4000),
      bankChangeCallNotice: (result.bankChangeCallNotice || '').slice(0, 400),
      promptInjectionDetected: ext.suspiciousInstructions.length > 0,
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', company.id, 'invoices', invoiceId), finalPatch);
    const audit = makeAuditDoc(
      company.id,
      actorUid,
      'INVOICE_CHECKED',
      'invoice',
      invoiceId,
      `${result.headline} (${result.problems.length} problems)`
    );
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();

    const saved: InvoiceRecord = {
      id: invoiceId,
      companyId: company.id,
      uploadedBy: actorUid,
      sourceType,
      storagePath: prepared.previewDataUrl ? `invoiceFiles/${invoiceId}` : '',
      fileMimeType: extractRes.validated?.mimeType || prepared.contentType,
      fileSizeBytes: extractRes.validated?.sizeBytes || prepared.sizeBytes,
      pageCount: extractRes.validated?.pageCount || 1,
      ...finalPatch,
      bankChangeConfirmed: false,
      bankConfirmedBy: '',
      bankConfirmedAt: '',
      archived: false,
      decisionBy: '',
      decisionReason: '',
      decidedAt: '',
      uniqueApprovalKey: '',
      createdAt: nowIso,
      updatedAt: nowIso,
      sessionPreviewUrl: prepared.previewObjectUrl,
    };

    return { readable: true, invoice: saved };
  } catch (err) {
    // Only mark THIS newly created invoice as failed
    try {
      await updateDoc(doc(db, 'companies', company.id, 'invoices', invoiceId), {
        status: 'needs_check',
        headline: 'Could not finish checking',
        headlineNote: err instanceof Error ? err.message.slice(0, 380) : 'Check did not finish.',
        shortSummary: 'Could not finish checking',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // ignore secondary failure
    }
    throw err;
  }
}

export async function recheckInvoiceWithOrder(params: {
  company: Company;
  actorUid: string;
  invoice: InvoiceRecord;
  order: OrderV2;
  deliveries: OrderDeliveryV2[];
  suppliers: SupplierV2[];
}): Promise<InvoiceRecord> {
  const { company, actorUid, invoice, order, deliveries, suppliers } = params;
  const allInvoices = await fetchAllInvoicesForDuplicates(company.id);

  const extracted: ExtractedInvoiceV2 = {
    readable: true,
    supplierName: invoice.supplierName,
    supplierGstin: invoice.supplierGstin,
    invoiceNumber: invoice.invoiceNumber,
    poNumber: invoice.poNumber || order.poNumber,
    invoiceDate: invoice.invoiceDate,
    currencySymbol: invoice.currencySymbol,
    placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
    lineItems: invoice.lineItems,
    subtotalPaise: invoice.subtotalPaise,
    cgstPaise: invoice.cgstPaise,
    sgstPaise: invoice.sgstPaise,
    igstPaise: invoice.igstPaise,
    taxPaise: invoice.taxPaise,
    taxRate: invoice.taxRate,
    totalPaise: invoice.totalPaise,
    bankName: invoice.bankName,
    bankAccountNumber: '',
    bankIfsc: invoice.bankIfsc,
    suspiciousInstructions: invoice.promptInjectionDetected ? ['Flagged earlier'] : [],
  };

  const result = evaluateInvoiceV2({
    extracted,
    bankAccountHmac: invoice.bankAccountHmac,
    existingInvoices: allInvoices,
    suppliers,
    orders: [order],
    deliveries,
    settings: company,
    currentInvoiceId: invoice.id,
    linkedOrderId: order.id,
    bankChangeConfirmed: invoice.bankChangeConfirmed,
    confirmedItemMatches: invoice.confirmedItemMatches,
  });

  const patch = {
    linkedOrderId: order.id,
    poNumber: (invoice.poNumber || order.poNumber).slice(0, 64),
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
    updatedAt: serverTimestamp(),
  };

  const path = `companies/${company.id}/invoices/${invoice.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', company.id, 'invoices', invoice.id), patch);
    const audit = makeAuditDoc(company.id, actorUid, 'INVOICE_RECHECKED', 'invoice', invoice.id, `Re-checked against order ${order.poNumber}`);
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return {
      ...invoice,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function confirmBankAccountChange(params: {
  company: Company;
  actorUid: string;
  invoice: InvoiceRecord;
  note: string;
  suppliers: SupplierV2[];
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  isSoloOwner?: boolean;
}): Promise<void> {
  const { company, actorUid, invoice, note, suppliers, orders, deliveries, isSoloOwner = false } = params;
  const cleanNote = note.trim().slice(0, 300);
  if (cleanNote.length < 5) {
    throw new Error('Enter a short note explaining how you verified the bank account.');
  }
  if (invoice.uploadedBy === actorUid && !isSoloOwner) {
    throw new Error('A second team member must confirm this bank account.');
  }

  const allInvoices = await fetchAllInvoicesForDuplicates(company.id);
  const existingSupplier = matchSupplier(invoice.supplierName, invoice.supplierGstin, suppliers);
  const supplierId = existingSupplier?.id || randomId('sup');
  const nowIso = new Date().toISOString();

  const updatedSupplierForCheck: SupplierV2 = {
    id: supplierId,
    companyId: company.id,
    name: (invoice.supplierName || existingSupplier?.name || 'Supplier').slice(0, 160),
    normalizedName: normalizeSupplierName(invoice.supplierName || existingSupplier?.name || '').slice(0, 160),
    gstin: (invoice.supplierGstin || existingSupplier?.gstin || '').slice(0, 15),
    phone: (existingSupplier?.phone || '').slice(0, 32),
    bankName: invoice.bankName.slice(0, 100),
    bankAccountLast4: invoice.bankAccountLast4.slice(0, 8),
    bankAccountHmac: invoice.bankAccountHmac.slice(0, 128),
    bankIfsc: invoice.bankIfsc.slice(0, 16),
    bankConfirmedBy: invoice.uploadedBy,
    bankConfirmedBySecond: actorUid,
    bankConfirmedNote: cleanNote,
    createdAt: existingSupplier?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextSuppliers = [
    ...suppliers.filter((s) => s.id !== supplierId),
    updatedSupplierForCheck,
  ];

  const result = evaluateInvoiceV2({
    extracted: {
      readable: true,
      supplierName: invoice.supplierName,
      supplierGstin: invoice.supplierGstin,
      invoiceNumber: invoice.invoiceNumber,
      poNumber: invoice.poNumber,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currencySymbol: invoice.currencySymbol,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      lineItems: invoice.lineItems,
      subtotalPaise: invoice.subtotalPaise,
      cgstPaise: invoice.cgstPaise,
      sgstPaise: invoice.sgstPaise,
      igstPaise: invoice.igstPaise,
      taxPaise: invoice.taxPaise,
      taxRate: invoice.taxRate,
      totalPaise: invoice.totalPaise,
      bankName: invoice.bankName,
      bankAccountNumber: '',
      bankIfsc: invoice.bankIfsc,
      suspiciousInstructions: invoice.promptInjectionDetected ? ['Flagged earlier'] : [],
    },
    bankAccountHmac: invoice.bankAccountHmac,
    existingInvoices: allInvoices,
    suppliers: nextSuppliers,
    orders,
    deliveries,
    settings: company,
    currentInvoiceId: invoice.id,
    linkedOrderId: invoice.linkedOrderId,
    bankChangeConfirmed: true,
    confirmedItemMatches: invoice.confirmedItemMatches,
  });

  const path = `companies/${company.id}/invoices/${invoice.id}`;
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'companies', company.id, 'invoices', invoice.id);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) throw new Error('Invoice not found.');
      const cur = invSnap.data() as InvoiceRecord;
      if (cur.archived || cur.status === 'approved' || cur.status === 'sent_back') {
        throw new Error('This invoice is already decided and locked.');
      }

      const supRef = doc(db, 'companies', company.id, 'suppliers', supplierId);
      const supSnap = await tx.get(supRef);
      if (supSnap.exists()) {
        tx.update(supRef, {
          name: updatedSupplierForCheck.name,
          normalizedName: updatedSupplierForCheck.normalizedName,
          gstin: updatedSupplierForCheck.gstin,
          bankName: updatedSupplierForCheck.bankName,
          bankAccountLast4: updatedSupplierForCheck.bankAccountLast4,
          bankAccountHmac: updatedSupplierForCheck.bankAccountHmac,
          bankIfsc: updatedSupplierForCheck.bankIfsc,
          bankConfirmedBy: updatedSupplierForCheck.bankConfirmedBy,
          bankConfirmedBySecond: actorUid,
          bankConfirmedNote: cleanNote,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(supRef, {
          ...updatedSupplierForCheck,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(invRef, {
        supplierId,
        bankChangeConfirmed: true,
        bankConfirmedBy: actorUid,
        bankConfirmedAt: nowIso,
        status: result.status,
        headline: result.headline.slice(0, 200),
        headlineNote: result.headlineNote.slice(0, 400),
        shortSummary: result.shortSummary.slice(0, 200),
        problems: result.problems.slice(0, 30),
        checkedItems: result.checkedItems.slice(0, 20),
        emailDraft: (result.emailDraft || '').slice(0, 4000),
        bankChangeCallNotice: (result.bankChangeCallNotice || '').slice(0, 400),
        updatedAt: serverTimestamp(),
      });

      const audit = makeAuditDoc(company.id, actorUid, 'BANK_CONFIRMED', 'invoice', invoice.id, `Confirmed bank •••• ${invoice.bankAccountLast4}`);
      tx.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already decided')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function approveInvoiceRecord(params: {
  company: Company;
  actorUid: string;
  invoice: InvoiceRecord;
  reason?: string;
  isSoloOwner?: boolean;
}): Promise<void> {
  const { company, actorUid, invoice, reason, isSoloOwner = false } = params;
  const cleanReason = String(reason || '').trim().slice(0, 400);
  const isSelfApprove = invoice.uploadedBy === actorUid;
  if (isSelfApprove && !isSoloOwner) {
    throw new Error('You uploaded this invoice, so a second team member must approve it.');
  }
  if ((invoice.problems?.length || 0) > 0 && cleanReason.length < 5) {
    throw new Error('Please enter a short reason to approve an invoice that has problems.');
  }
  if (isSelfApprove && isSoloOwner && cleanReason.length < 5) {
    throw new Error('Please enter a short reason for solo-owner approval.');
  }

  const uniqueKey = buildUniqueApprovalKey(
    invoice.supplierId || invoice.supplierGstin || invoice.normalizedSupplier,
    invoice.financialYear,
    invoice.normalizedInvoiceNumber
  );
  const nowIso = new Date().toISOString();
  const path = `companies/${company.id}/invoices/${invoice.id}`;

  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'companies', company.id, 'invoices', invoice.id);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) throw new Error('Invoice not found.');
      const cur = invSnap.data() as InvoiceRecord;
      if (cur.archived || cur.status === 'approved' || cur.status === 'sent_back') {
        throw new Error('This invoice is already decided and locked.');
      }
      if (cur.status === 'checking') {
        throw new Error('Wait until checking finishes before approving.');
      }

      if (uniqueKey) {
        const lockRef = doc(db, 'companies', company.id, 'uniqueApprovals', uniqueKey);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists()) {
          throw new Error('DUPLICATE_APPROVAL_LOCK');
        }
        tx.set(lockRef, {
          key: uniqueKey,
          companyId: company.id,
          invoiceId: invoice.id,
          approvedBy: actorUid,
          createdAt: serverTimestamp(),
        });
      }

      if (cur.linkedOrderId) {
        const ordRef = doc(db, 'companies', company.id, 'orders', cur.linkedOrderId);
        const ordSnap = await tx.get(ordRef);
        if (ordSnap.exists()) {
          const orderData = ordSnap.data() as OrderV2;
          const updatedItems = orderData.items.map((item) => {
            const matchedQty = (cur.lineItems || [])
              .filter((li) => {
                const m = findOrderItemMatch(li.description, orderData.items, cur.confirmedItemMatches);
                return m?.item.itemId === item.itemId;
              })
              .reduce((acc, li) => acc.plus(new Decimal(li.qty || '0')), new Decimal(0));
            return {
              ...item,
              billedQty: new Decimal(item.billedQty || '0').plus(matchedQty).toString(),
            };
          });
          tx.update(ordRef, {
            items: updatedItems,
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(invRef, {
        status: 'approved',
        decisionBy: actorUid,
        decisionReason: cleanReason,
        decidedAt: nowIso,
        uniqueApprovalKey: uniqueKey,
        updatedAt: serverTimestamp(),
      });

      const audit = makeAuditDoc(
        company.id,
        actorUid,
        isSelfApprove ? 'INVOICE_SOLO_APPROVED' : 'INVOICE_APPROVED',
        'invoice',
        invoice.id,
        `Approved ${invoice.supplierName || 'invoice'}`
      );
      tx.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && err.message === 'DUPLICATE_APPROVAL_LOCK') {
      throw new Error('An approved invoice with this supplier and invoice number already exists.');
    }
    if (err instanceof Error && (err.message.includes('locked') || err.message.includes('Wait until'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function sendBackInvoiceRecord(params: {
  companyId: string;
  actorUid: string;
  invoiceId: string;
  emailDraft: string;
}): Promise<void> {
  const { companyId, actorUid, invoiceId, emailDraft } = params;
  const nowIso = new Date().toISOString();
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'companies', companyId, 'invoices', invoiceId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) throw new Error('Invoice not found.');
      const cur = invSnap.data() as InvoiceRecord;
      if (cur.archived || cur.status === 'approved' || cur.status === 'sent_back') {
        throw new Error('This invoice is already decided and locked.');
      }
      if (cur.status === 'checking') {
        throw new Error('Cannot send back an invoice while it is still checking.');
      }
      tx.update(invRef, {
        status: 'sent_back',
        decisionBy: actorUid,
        emailDraft: emailDraft.slice(0, 4000),
        decidedAt: nowIso,
        updatedAt: serverTimestamp(),
      });
      const audit = makeAuditDoc(companyId, actorUid, 'INVOICE_SENT_BACK', 'invoice', invoiceId, 'Sent invoice back to supplier');
      tx.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('locked') || err.message.includes('still checking'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function archiveInvoiceRecord(params: {
  companyId: string;
  actorUid: string;
  invoiceId: string;
}): Promise<void> {
  const { companyId, actorUid, invoiceId } = params;
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'companies', companyId, 'invoices', invoiceId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) throw new Error('Invoice not found.');
      const cur = invSnap.data() as InvoiceRecord;
      if (cur.archived || cur.status === 'approved' || cur.status === 'sent_back') {
        throw new Error('This invoice is already decided and locked.');
      }
      tx.update(invRef, {
        archived: true,
        updatedAt: serverTimestamp(),
      });
      const audit = makeAuditDoc(companyId, actorUid, 'INVOICE_ARCHIVED', 'invoice', invoiceId, 'Archived invoice');
      tx.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('locked')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function confirmInvoiceItemMatch(params: {
  company: Company;
  actorUid: string;
  invoice: InvoiceRecord;
  invoiceItemDesc: string;
  orderItemId: string;
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  suppliers: SupplierV2[];
}): Promise<InvoiceRecord> {
  const { company, actorUid, invoice, invoiceItemDesc, orderItemId, orders, deliveries, suppliers } = params;
  const normKey = normalizeItemName(invoiceItemDesc);
  if (!normKey) throw new Error('Item name cannot be empty.');

  const nextMatches: Record<string, string> = {
    ...(invoice.confirmedItemMatches || {}),
    [normKey]: orderItemId.slice(0, 64),
  };

  const allInvoices = await fetchAllInvoicesForDuplicates(company.id);
  const result = evaluateInvoiceV2({
    extracted: {
      readable: true,
      supplierName: invoice.supplierName,
      supplierGstin: invoice.supplierGstin,
      invoiceNumber: invoice.invoiceNumber,
      poNumber: invoice.poNumber,
      invoiceDate: invoice.invoiceDate,
      dueDate: invoice.dueDate,
      currencySymbol: invoice.currencySymbol,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      lineItems: invoice.lineItems,
      subtotalPaise: invoice.subtotalPaise,
      cgstPaise: invoice.cgstPaise,
      sgstPaise: invoice.sgstPaise,
      igstPaise: invoice.igstPaise,
      taxPaise: invoice.taxPaise,
      taxRate: invoice.taxRate,
      totalPaise: invoice.totalPaise,
      bankName: invoice.bankName,
      bankAccountNumber: '',
      bankIfsc: invoice.bankIfsc,
      suspiciousInstructions: invoice.promptInjectionDetected ? ['Flagged earlier'] : [],
    },
    bankAccountHmac: invoice.bankAccountHmac,
    existingInvoices: allInvoices,
    suppliers,
    orders,
    deliveries,
    settings: company,
    currentInvoiceId: invoice.id,
    linkedOrderId: invoice.linkedOrderId,
    bankChangeConfirmed: invoice.bankChangeConfirmed,
    confirmedItemMatches: nextMatches,
  });

  const patch = {
    confirmedItemMatches: nextMatches,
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
    updatedAt: serverTimestamp(),
  };

  const path = `companies/${company.id}/invoices/${invoice.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', company.id, 'invoices', invoice.id), patch);
    const audit = makeAuditDoc(
      company.id,
      actorUid,
      'ITEM_MATCH_CONFIRMED',
      'invoice',
      invoice.id,
      `Confirmed item match for "${invoiceItemDesc.slice(0, 80)}"`
    );
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return {
      ...invoice,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function editInvoiceAndRecheck(params: {
  company: Company;
  actorUid: string;
  invoice: InvoiceRecord;
  edits: {
    supplierName: string;
    supplierGstin: string;
    invoiceNumber: string;
    invoiceDate: string;
    dueDate: string;
    poNumber: string;
    subtotalPaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
    taxPaise: number;
    taxRate: number;
    totalPaise: number;
    lineItems: InvoiceLineItemV2[];
  };
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  suppliers: SupplierV2[];
}): Promise<InvoiceRecord> {
  const { company, actorUid, invoice, edits, orders, deliveries, suppliers } = params;
  const cleanSupplierName = edits.supplierName.trim().slice(0, 160);
  const cleanGstin = edits.supplierGstin.trim().toUpperCase().slice(0, 15);
  const cleanInvNo = edits.invoiceNumber.trim().slice(0, 80);
  const cleanInvDate = normalizeDateIso(edits.invoiceDate).slice(0, 10);
  const cleanDueDate = normalizeDateIso(edits.dueDate).slice(0, 10);
  const cleanPo = edits.poNumber.trim().slice(0, 64);

  const matchedSupplier = matchSupplier(cleanSupplierName, cleanGstin, suppliers);
  const matchedOrder =
    orders.find((o) => o.id === invoice.linkedOrderId) ||
    findMatchingOrder(orders, cleanPo, matchedSupplier?.id || '', cleanGstin, cleanSupplierName);

  const allInvoices = await fetchAllInvoicesForDuplicates(company.id);
  const result = evaluateInvoiceV2({
    extracted: {
      readable: true,
      supplierName: cleanSupplierName,
      supplierGstin: cleanGstin,
      invoiceNumber: cleanInvNo,
      poNumber: cleanPo,
      invoiceDate: cleanInvDate,
      dueDate: cleanDueDate,
      currencySymbol: invoice.currencySymbol,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
      lineItems: edits.lineItems.slice(0, 100),
      subtotalPaise: Math.max(0, Math.round(edits.subtotalPaise)),
      cgstPaise: Math.max(0, Math.round(edits.cgstPaise)),
      sgstPaise: Math.max(0, Math.round(edits.sgstPaise)),
      igstPaise: Math.max(0, Math.round(edits.igstPaise)),
      taxPaise: Math.max(0, Math.round(edits.taxPaise)),
      taxRate: Math.max(0, Math.min(50, Number(edits.taxRate) || 0)),
      totalPaise: Math.max(0, Math.round(edits.totalPaise)),
      bankName: invoice.bankName,
      bankAccountNumber: '',
      bankIfsc: invoice.bankIfsc,
      suspiciousInstructions: invoice.promptInjectionDetected ? ['Flagged earlier'] : [],
    },
    bankAccountHmac: invoice.bankAccountHmac,
    existingInvoices: allInvoices,
    suppliers,
    orders,
    deliveries,
    settings: company,
    currentInvoiceId: invoice.id,
    linkedOrderId: matchedOrder?.id || '',
    bankChangeConfirmed: invoice.bankChangeConfirmed,
    confirmedItemMatches: invoice.confirmedItemMatches,
  });

  const patch = {
    supplierId: result.matchedSupplierId || matchedSupplier?.id || '',
    supplierName: cleanSupplierName,
    normalizedSupplier: normalizeSupplierName(cleanSupplierName).slice(0, 160),
    supplierGstin: cleanGstin,
    invoiceNumber: cleanInvNo,
    normalizedInvoiceNumber: normalizeInvoiceNumber(cleanInvNo).slice(0, 80),
    financialYear: getFinancialYear(cleanInvDate).slice(0, 16),
    poNumber: cleanPo,
    linkedOrderId: result.linkedOrderId || matchedOrder?.id || '',
    invoiceDate: cleanInvDate,
    dueDate: cleanDueDate,
    lineItems: edits.lineItems.slice(0, 100),
    subtotalPaise: Math.max(0, Math.round(edits.subtotalPaise)),
    cgstPaise: Math.max(0, Math.round(edits.cgstPaise)),
    sgstPaise: Math.max(0, Math.round(edits.sgstPaise)),
    igstPaise: Math.max(0, Math.round(edits.igstPaise)),
    taxPaise: Math.max(0, Math.round(edits.taxPaise)),
    taxRate: Math.max(0, Math.min(50, Number(edits.taxRate) || 0)),
    totalPaise: Math.max(0, Math.round(edits.totalPaise)),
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
    updatedAt: serverTimestamp(),
  };

  const path = `companies/${company.id}/invoices/${invoice.id}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', company.id, 'invoices', invoice.id), patch);
    const audit = makeAuditDoc(
      company.id,
      actorUid,
      'INVOICE_EDITED',
      'invoice',
      invoice.id,
      `Edited read fields and re-checked (${result.problems.length} problems)`
    );
    batch.set(doc(db, 'companies', company.id, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return {
      ...invoice,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function markInvoicePaid(params: {
  companyId: string;
  actorUid: string;
  invoiceId: string;
  paidAt: string;
  paymentReference: string;
  dueDate?: string;
}): Promise<void> {
  const { companyId, actorUid, invoiceId, paidAt, paymentReference, dueDate } = params;
  const cleanPaidAt = normalizeDateIso(paidAt) || todayIsoDate();
  const cleanRef = paymentReference.trim().slice(0, 80);
  if (cleanRef.length < 3) {
    throw new Error('Enter a UTR or bank payment reference (at least 3 characters).');
  }
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  try {
    await runTransaction(db, async (tx) => {
      const invRef = doc(db, 'companies', companyId, 'invoices', invoiceId);
      const invSnap = await tx.get(invRef);
      if (!invSnap.exists()) throw new Error('Invoice not found.');
      const cur = invSnap.data() as InvoiceRecord;
      if (cur.status !== 'approved' || cur.archived) {
        throw new Error('Only approved invoices can be marked as paid.');
      }
      if (cur.paidAt) {
        throw new Error('This invoice is already marked as paid.');
      }
      const updatePayload: Record<string, unknown> = {
        paidAt: cleanPaidAt,
        paymentReference: cleanRef,
        paidBy: actorUid,
        updatedAt: serverTimestamp(),
      };
      if (dueDate !== undefined) {
        updatePayload.dueDate = normalizeDateIso(dueDate).slice(0, 10);
      }
      tx.update(invRef, updatePayload);
      const audit = makeAuditDoc(
        companyId,
        actorUid,
        'INVOICE_PAID',
        'invoice',
        invoiceId,
        `Marked paid on ${cleanPaidAt} (Ref ${cleanRef})`
      );
      tx.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already marked') || err.message.includes('Only approved'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceDueDate(params: {
  companyId: string;
  actorUid: string;
  invoiceId: string;
  dueDate: string;
}): Promise<void> {
  const { companyId, actorUid, invoiceId, dueDate } = params;
  const cleanDueDate = normalizeDateIso(dueDate).slice(0, 10);
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'companies', companyId, 'invoices', invoiceId), {
      dueDate: cleanDueDate,
      updatedAt: serverTimestamp(),
    });
    const audit = makeAuditDoc(
      companyId,
      actorUid,
      'INVOICE_DUE_DATE_UPDATED',
      'invoice',
      invoiceId,
      cleanDueDate ? `Set payment due date to ${cleanDueDate}` : 'Cleared payment due date'
    );
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function recordOrderDelivery(params: {
  companyId: string;
  actorUid: string;
  orderId: string;
  receivedDate: string;
  items: Array<{ itemId: string; deliveredQty: string }>;
}): Promise<OrderDeliveryV2> {
  const { companyId, actorUid, orderId, receivedDate, items } = params;
  const cleanDate = normalizeDateIso(receivedDate) || todayIsoDate();
  const cleanItems = items
    .map((it) => ({
      itemId: it.itemId.slice(0, 64),
      deliveredQty: new Decimal(it.deliveredQty || '0').toString(),
    }))
    .filter((it) => new Decimal(it.deliveredQty).gt(0))
    .slice(0, 50);

  if (cleanItems.length === 0) {
    throw new Error('Enter at least one delivered quantity greater than zero.');
  }

  const deliveryId = randomId('del');
  const nowIso = new Date().toISOString();
  const path = `companies/${companyId}/deliveries/${deliveryId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'companies', companyId, 'deliveries', deliveryId), {
      id: deliveryId,
      companyId,
      orderId,
      receivedDate: cleanDate,
      items: cleanItems,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
    });
    const audit = makeAuditDoc(
      companyId,
      actorUid,
      'DELIVERY_RECORDED',
      'order',
      orderId,
      `Recorded delivery (${cleanItems.length} ${cleanItems.length === 1 ? 'item' : 'items'}) on ${cleanDate}`
    );
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
    return {
      id: deliveryId,
      companyId,
      orderId,
      receivedDate: cleanDate,
      items: cleanItems,
      createdBy: actorUid,
      createdAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function upsertSupplierContact(params: {
  companyId: string;
  actorUid: string;
  existing?: SupplierV2 | null;
  name: string;
  gstin: string;
  phone: string;
}): Promise<SupplierV2> {
  const { companyId, actorUid, existing, name, gstin, phone } = params;
  const cleanName = name.trim().slice(0, 160);
  if (cleanName.length < 2) {
    throw new Error('Enter the supplier name.');
  }
  const cleanGstin = gstin.trim().toUpperCase().slice(0, 15);
  const cleanPhone = phone.trim().slice(0, 32);
  const normalizedName = normalizeSupplierName(cleanName).slice(0, 160);
  const nowIso = new Date().toISOString();
  const supplierId = existing?.id || randomId('sup');
  const path = `companies/${companyId}/suppliers/${supplierId}`;

  try {
    const batch = writeBatch(db);
    if (existing) {
      batch.update(doc(db, 'companies', companyId, 'suppliers', supplierId), {
        name: cleanName,
        normalizedName,
        gstin: cleanGstin,
        phone: cleanPhone,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'companies', companyId, 'suppliers', supplierId), {
        id: supplierId,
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const audit = makeAuditDoc(
      companyId,
      actorUid,
      existing ? 'SUPPLIER_UPDATED' : 'SUPPLIER_CREATED',
      'supplier',
      supplierId,
      `${existing ? 'Updated' : 'Added'} supplier ${cleanName}`
    );
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();

    return {
      id: supplierId,
      companyId,
      name: cleanName,
      normalizedName,
      gstin: cleanGstin,
      phone: cleanPhone,
      bankName: existing?.bankName || '',
      bankAccountLast4: existing?.bankAccountLast4 || '',
      bankAccountHmac: existing?.bankAccountHmac || '',
      bankIfsc: existing?.bankIfsc || '',
      bankConfirmedBy: existing?.bankConfirmedBy || '',
      bankConfirmedBySecond: existing?.bankConfirmedBySecond || '',
      bankConfirmedNote: existing?.bankConfirmedNote || '',
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function mergeDuplicateSuppliers(params: {
  companyId: string;
  actorUid: string;
  primary: SupplierV2;
  duplicate: SupplierV2;
  invoices: InvoiceRecord[];
  orders: OrderV2[];
}): Promise<void> {
  const { companyId, actorUid, primary, duplicate, invoices, orders } = params;
  if (primary.id === duplicate.id) return;

  const path = `companies/${companyId}/suppliers/${duplicate.id}`;
  try {
    const batch = writeBatch(db);

    // Carry over missing phone / GSTIN / verified bank from duplicate onto primary
    const mergedPrimaryPatch: Record<string, unknown> = {
      name: primary.name,
      normalizedName: primary.normalizedName || normalizeSupplierName(primary.name),
      gstin: primary.gstin || duplicate.gstin || '',
      phone: primary.phone || duplicate.phone || '',
      bankName: primary.bankName || duplicate.bankName || '',
      bankAccountLast4: primary.bankAccountLast4 || duplicate.bankAccountLast4 || '',
      bankAccountHmac: primary.bankAccountHmac || duplicate.bankAccountHmac || '',
      bankIfsc: primary.bankIfsc || duplicate.bankIfsc || '',
      bankConfirmedBy: primary.bankConfirmedBy || duplicate.bankConfirmedBy || '',
      bankConfirmedBySecond: primary.bankConfirmedBySecond || duplicate.bankConfirmedBySecond || '',
      bankConfirmedNote: primary.bankConfirmedNote || duplicate.bankConfirmedNote || '',
      updatedAt: serverTimestamp(),
    };
    batch.update(doc(db, 'companies', companyId, 'suppliers', primary.id), mergedPrimaryPatch);

    // Mark duplicate as merged (keeps audit history intact)
    batch.update(doc(db, 'companies', companyId, 'suppliers', duplicate.id), {
      mergedIntoSupplierId: primary.id,
      updatedAt: serverTimestamp(),
    });

    // Re-link invoices & orders pointing to duplicate
    const affectedInvoices = invoices.filter(
      (inv) =>
        !inv.archived &&
        (inv.supplierId === duplicate.id ||
          (Boolean(duplicate.gstin) && inv.supplierGstin === duplicate.gstin && inv.supplierId !== primary.id))
    );
    for (const inv of affectedInvoices.slice(0, 150)) {
      batch.update(doc(db, 'companies', companyId, 'invoices', inv.id), {
        supplierId: primary.id,
        updatedAt: serverTimestamp(),
      });
    }

    const affectedOrders = orders.filter((ord) => ord.supplierId === duplicate.id);
    for (const ord of affectedOrders.slice(0, 100)) {
      batch.update(doc(db, 'companies', companyId, 'orders', ord.id), {
        supplierId: primary.id,
        supplierName: primary.name.slice(0, 160),
        supplierGstin: (primary.gstin || duplicate.gstin || '').slice(0, 15),
        updatedAt: serverTimestamp(),
      });
    }

    const audit = makeAuditDoc(
      companyId,
      actorUid,
      'SUPPLIERS_MERGED',
      'supplier',
      primary.id,
      `Merged "${duplicate.name}" into "${primary.name}"`
    );
    batch.set(doc(db, 'companies', companyId, 'auditLogs', audit.id), audit.data);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
