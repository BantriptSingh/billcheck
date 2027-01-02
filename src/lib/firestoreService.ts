import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  updateDoc,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { apiRequest } from './apiClient';
import type { PreparedInvoiceUpload } from './storageUpload';
import {
  DEFAULT_COMPANY_SETTINGS,
  OFFICIAL_GST_RATES_INDIA,
  type CheckingStepRecord,
  type InvoiceLineItemV2,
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

function makeIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}-${rand}`;
}

function toIsoString(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return '';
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

// --- Reads (scoped to user's own company by firestore.rules) ---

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

// Only allowed browser write in firestore.rules: updating a user's own display theme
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

// --- Server-Authoritative Actions (Browser sends only action + inputs; server decides everything) ---

export async function createCompanyWorkspace(input: {
  name: string;
  gstin: string;
  theme: ThemeMode;
}): Promise<{ company: Company; member: CompanyMember }> {
  return apiRequest<{ company: Company; member: CompanyMember }>('/api/companies', {
    method: 'POST',
    idempotencyKey: makeIdempotencyKey('co'),
    body: input,
  });
}

export async function acceptTeamInvite(inviteId: string, theme: ThemeMode): Promise<void> {
  await apiRequest(`/api/invites/${encodeURIComponent(inviteId)}/accept`, {
    method: 'POST',
    body: { theme },
  });
}

export async function createTeamInvite(
  companyId: string,
  email: string,
  role: MemberRole
): Promise<TeamInvite> {
  const res = await apiRequest<{ invite: TeamInvite }>('/api/invites', {
    method: 'POST',
    idempotencyKey: makeIdempotencyKey('inv'),
    body: { companyId, email, role },
  });
  return res.invite;
}

export async function revokeTeamInvite(companyId: string, inviteId: string): Promise<void> {
  await apiRequest(`/api/invites/${encodeURIComponent(inviteId)}/revoke`, {
    method: 'POST',
    body: { companyId },
  });
}

export async function updateCompanyMemberRole(
  companyId: string,
  memberUid: string,
  role: MemberRole
): Promise<void> {
  await apiRequest(
    `/api/companies/${encodeURIComponent(companyId)}/members/${encodeURIComponent(memberUid)}`,
    {
      method: 'PATCH',
      body: { role },
    }
  );
}

export async function removeCompanyMember(companyId: string, memberUid: string): Promise<void> {
  await apiRequest(
    `/api/companies/${encodeURIComponent(companyId)}/members/${encodeURIComponent(memberUid)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function saveCompanySettings(
  companyId: string,
  patch: Partial<Company>
): Promise<Company> {
  const res = await apiRequest<{ company: Company }>(
    `/api/companies/${encodeURIComponent(companyId)}/settings`,
    {
      method: 'PATCH',
      body: patch,
    }
  );
  return res.company;
}

export async function createOrderWithDelivery(
  companyId: string,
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
  }
): Promise<{ order: OrderV2; delivery: OrderDeliveryV2 | null }> {
  return apiRequest<{ order: OrderV2; delivery: OrderDeliveryV2 | null }>('/api/orders', {
    method: 'POST',
    idempotencyKey: makeIdempotencyKey('ord'),
    body: {
      companyId,
      ...input,
    },
  });
}

export async function recordOrderDelivery(input: {
  companyId: string;
  orderId: string;
  receivedDate: string;
  items: Array<{ itemId: string; deliveredQty: string }>;
}): Promise<OrderDeliveryV2> {
  const res = await apiRequest<{ delivery: OrderDeliveryV2 }>(
    `/api/orders/${encodeURIComponent(input.orderId)}/deliveries`,
    {
      method: 'POST',
      idempotencyKey: makeIdempotencyKey('del'),
      body: {
        companyId: input.companyId,
        receivedDate: input.receivedDate,
        items: input.items,
      },
    }
  );
  return res.delivery;
}

export async function checkAndSaveInvoice(params: {
  companyId: string;
  prepared: PreparedInvoiceUpload;
  sourceType: SourceType;
  onSteps: (steps: CheckingStepRecord[]) => void;
}): Promise<{ readable: boolean; reason?: string; invoice?: InvoiceRecord; deduplicated?: boolean }> {
  const { companyId, prepared, sourceType, onSteps } = params;

  onSteps([
    { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'file', label: 'Verify file type and size', state: 'running' },
    { id: 'read', label: 'Read the invoice', state: 'waiting' },
    { id: 'duplicates', label: 'Check duplicates and math', state: 'waiting' },
    { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'waiting' },
  ]);

  const res = await apiRequest<{
    readable: boolean;
    reason?: string;
    deduplicated?: boolean;
    invoice?: InvoiceRecord;
  }>('/api/invoices/check', {
    method: 'POST',
    idempotencyKey: `chk-${prepared.fileHash.slice(0, 32)}`,
    body: {
      companyId,
      fileBase64: prepared.fileBase64,
      fileName: prepared.fileName,
      declaredMimeType: prepared.contentType,
      sourceType,
      previewDataUrl: prepared.previewDataUrl || '',
    },
  });

  if (!res.readable) {
    onSteps([
      { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
      { id: 'read', label: 'Read the invoice', state: 'failed', status: 'serious', statusText: 'Unreadable' },
    ]);
    return { readable: false, reason: res.reason };
  }

  onSteps([
    { id: 'upload', label: 'Prepare file safely', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'file', label: 'Verify file type and size', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'read', label: 'Read the invoice', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'duplicates', label: 'Check duplicates and math', state: 'done', status: 'ok', statusText: 'OK' },
    { id: 'orders', label: 'Compare bank, supplier, and orders', state: 'done', status: 'ok', statusText: 'Done' },
  ]);

  return {
    readable: true,
    deduplicated: res.deduplicated,
    invoice: res.invoice
      ? {
          ...res.invoice,
          sessionPreviewUrl: prepared.previewObjectUrl || undefined,
        }
      : undefined,
  };
}

export async function recheckInvoiceWithOrder(params: {
  companyId: string;
  invoiceId: string;
  orderId: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/link-order`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        orderId: params.orderId,
      },
    }
  );
  return res.invoice;
}

export async function confirmInvoiceItemMatch(params: {
  companyId: string;
  invoiceId: string;
  invoiceItemDesc: string;
  orderItemId: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/confirm-item-match`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        invoiceItemDesc: params.invoiceItemDesc,
        orderItemId: params.orderItemId,
      },
    }
  );
  return res.invoice;
}

export async function editInvoiceAndRecheck(params: {
  companyId: string;
  invoiceId: string;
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
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/edit`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        ...params.edits,
      },
    }
  );
  return res.invoice;
}

export async function confirmBankAccountChange(params: {
  companyId: string;
  invoiceId: string;
  note: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/confirm-bank`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        note: params.note,
      },
    }
  );
  return res.invoice;
}

export async function approveInvoiceRecord(params: {
  companyId: string;
  invoiceId: string;
  reason?: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/approve`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        reason: params.reason || '',
      },
    }
  );
  return res.invoice;
}

export async function sendBackInvoiceRecord(params: {
  companyId: string;
  invoiceId: string;
  emailDraft: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/send-back`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        emailDraft: params.emailDraft,
      },
    }
  );
  return res.invoice;
}

export async function archiveInvoiceRecord(params: {
  companyId: string;
  invoiceId: string;
}): Promise<void> {
  await apiRequest(`/api/invoices/${encodeURIComponent(params.invoiceId)}/archive`, {
    method: 'POST',
    body: {
      companyId: params.companyId,
    },
  });
}

export async function markInvoicePaid(params: {
  companyId: string;
  invoiceId: string;
  paidAt: string;
  paymentReference: string;
  dueDate?: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/mark-paid`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        paidAt: params.paidAt,
        paymentReference: params.paymentReference,
        ...(params.dueDate !== undefined ? { dueDate: params.dueDate } : {}),
      },
    }
  );
  return res.invoice;
}

export async function updateInvoiceDueDate(params: {
  companyId: string;
  invoiceId: string;
  dueDate: string;
}): Promise<InvoiceRecord> {
  const res = await apiRequest<{ invoice: InvoiceRecord }>(
    `/api/invoices/${encodeURIComponent(params.invoiceId)}/due-date`,
    {
      method: 'POST',
      body: {
        companyId: params.companyId,
        dueDate: params.dueDate,
      },
    }
  );
  return res.invoice;
}

export async function upsertSupplierContact(params: {
  companyId: string;
  supplierId?: string;
  name: string;
  gstin: string;
  phone: string;
}): Promise<SupplierV2> {
  const res = await apiRequest<{ supplier: SupplierV2 }>('/api/suppliers/contact', {
    method: 'POST',
    body: params,
  });
  return res.supplier;
}

export async function mergeDuplicateSuppliers(params: {
  companyId: string;
  primaryId: string;
  duplicateId: string;
}): Promise<void> {
  await apiRequest('/api/suppliers/merge', {
    method: 'POST',
    body: params,
  });
}
