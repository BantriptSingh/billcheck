import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  Company,
  CompanyMember,
  CompanySettings,
  InvoiceRecord,
  MemberRole,
  PurchaseOrder,
  SupplierRecord,
  TeamInvite,
  ThemeMode,
  UserProfile,
} from '../types/invoice';
import { DEFAULT_COMPANY_SETTINGS } from '../types/invoice';
import { makeSafeDocId, normalizeText } from './verification';

function randomId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${rand}`;
}

export async function loadUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as UserProfile;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function ensureInitialUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  const existing = await loadUserProfile(uid);
  if (existing) return existing;

  const cleanEmail = email.trim().toLowerCase();
  const cleanName = (displayName || cleanEmail.split('@')[0] || 'User').slice(0, 120);
  const path = `users/${uid}`;
  const profile = {
    uid,
    email: cleanEmail,
    displayName: cleanName,
    companyId: '',
    role: 'none' as const,
    theme: 'clear' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid), profile);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return {
    uid,
    email: cleanEmail,
    displayName: cleanName,
    companyId: '',
    role: 'none',
    theme: 'clear',
  };
}

export async function updateUserTheme(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function loadPendingInvitesForEmail(email: string): Promise<TeamInvite[]> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) return [];
  const path = 'invites';
  try {
    const q = query(
      collection(db, 'invites'),
      where('email', '==', cleanEmail),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as TeamInvite)
      .filter((inv) => inv.status === 'pending');
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createCompanyAndOwner(params: {
  uid: string;
  email: string;
  displayName: string;
  companyName: string;
  gstin: string;
}): Promise<{ company: Company; profile: UserProfile; member: CompanyMember }> {
  const companyId = randomId('co');
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanName = params.companyName.trim().slice(0, 120);
  const cleanGstin = params.gstin.trim().toUpperCase().slice(0, 15);
  const displayName = (params.displayName || cleanEmail.split('@')[0] || 'Owner').slice(0, 120);

  const batch = writeBatch(db);
  const companyRef = doc(db, 'companies', companyId);
  const memberRef = doc(db, 'companies', companyId, 'members', params.uid);
  const userRef = doc(db, 'users', params.uid);

  batch.set(companyRef, {
    id: companyId,
    name: cleanName,
    ownerUid: params.uid,
    gstin: cleanGstin,
    roundingTolerance: DEFAULT_COMPANY_SETTINGS.roundingTolerance,
    priceTolerancePct: DEFAULT_COMPANY_SETTINGS.priceTolerancePct,
    highValueThreshold: DEFAULT_COMPANY_SETTINGS.highValueThreshold,
    requireOwnerForBankChange: DEFAULT_COMPANY_SETTINGS.requireOwnerForBankChange,
    defaultGstRate: DEFAULT_COMPANY_SETTINGS.defaultGstRate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(memberRef, {
    uid: params.uid,
    companyId,
    email: cleanEmail,
    displayName,
    role: 'owner',
    invitedBy: params.uid,
    inviteId: '',
    joinedAt: serverTimestamp(),
  });

  batch.update(userRef, {
    companyId,
    role: 'owner',
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `companies/${companyId}`);
  }

  return {
    company: {
      id: companyId,
      name: cleanName,
      ownerUid: params.uid,
      gstin: cleanGstin,
      ...DEFAULT_COMPANY_SETTINGS,
    },
    profile: {
      uid: params.uid,
      email: cleanEmail,
      displayName,
      companyId,
      role: 'owner',
      theme: 'clear',
    },
    member: {
      uid: params.uid,
      companyId,
      email: cleanEmail,
      displayName,
      role: 'owner',
      invitedBy: params.uid,
      inviteId: '',
    },
  };
}

export async function acceptTeamInvite(params: {
  invite: TeamInvite;
  uid: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const { invite, uid, email, displayName } = params;
  const cleanEmail = email.trim().toLowerCase();
  const batch = writeBatch(db);

  batch.update(doc(db, 'invites', invite.id), {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'companies', invite.companyId, 'members', uid), {
    uid,
    companyId: invite.companyId,
    email: cleanEmail,
    displayName: (displayName || cleanEmail.split('@')[0] || 'Member').slice(0, 120),
    role: invite.role,
    invitedBy: invite.createdBy,
    inviteId: invite.id,
    joinedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'users', uid), {
    companyId: invite.companyId,
    role: invite.role,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `invites/${invite.id}`);
  }
}

export async function loadCompanyWorkspace(companyId: string): Promise<{
  company: Company | null;
  invoices: InvoiceRecord[];
  orders: PurchaseOrder[];
  suppliers: SupplierRecord[];
  members: CompanyMember[];
  invites: TeamInvite[];
}> {
  try {
    const [coSnap, invSnap, ordSnap, supSnap, memSnap, inviteSnap] = await Promise.all([
      getDoc(doc(db, 'companies', companyId)),
      getDocs(query(collection(db, 'companies', companyId, 'invoices'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'orders'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'suppliers'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'members'), limit(50))),
      getDocs(query(collection(db, 'invites'), where('companyId', '==', companyId), limit(50))),
    ]);

    const company = coSnap.exists() ? (coSnap.data() as Company) : null;
    const invoices = invSnap.docs
      .map((d) => {
        const raw = d.data() as InvoiceRecord & { createdAt?: { toMillis?: () => number } };
        return {
          ...raw,
          createdAtMs: raw.createdAt?.toMillis ? raw.createdAt.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    const orders = ordSnap.docs.map((d) => d.data() as PurchaseOrder);
    const suppliers = supSnap.docs.map((d) => d.data() as SupplierRecord);
    const members = memSnap.docs.map((d) => d.data() as CompanyMember);
    const invites = inviteSnap.docs.map((d) => d.data() as TeamInvite);

    return { company, invoices, orders, suppliers, members, invites };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `companies/${companyId}`);
  }
}

export async function saveInvoice(
  companyId: string,
  invoice: Omit<InvoiceRecord, 'id' | 'companyId' | 'createdAtMs' | 'sessionPreviewUrl'>
): Promise<InvoiceRecord> {
  const id = randomId('inv');
  const path = `companies/${companyId}/invoices/${id}`;
  const docData = {
    id,
    companyId,
    uploadedBy: invoice.uploadedBy,
    sourceType: invoice.sourceType,
    supplierName: invoice.supplierName.slice(0, 160),
    normalizedSupplier: invoice.normalizedSupplier.slice(0, 160),
    supplierGstin: invoice.supplierGstin.slice(0, 15),
    invoiceNumber: invoice.invoiceNumber.slice(0, 80),
    normalizedInvoiceNumber: invoice.normalizedInvoiceNumber.slice(0, 80),
    poNumber: invoice.poNumber.slice(0, 64),
    invoiceDate: invoice.invoiceDate.slice(0, 40),
    currencySymbol: invoice.currencySymbol.slice(0, 8),
    subtotalAmount: Number(invoice.subtotalAmount) || 0,
    taxAmount: Number(invoice.taxAmount) || 0,
    taxRate: Number(invoice.taxRate) || 0,
    taxLabel: invoice.taxLabel.slice(0, 40),
    totalAmount: Number(invoice.totalAmount) || 0,
    extraAmount: Number(invoice.extraAmount) || 0,
    bankName: invoice.bankName.slice(0, 100),
    bankAccountLast4: invoice.bankAccountLast4.slice(0, 8),
    bankAccountHash: invoice.bankAccountHash.slice(0, 128),
    bankIfsc: invoice.bankIfsc.slice(0, 16),
    bankChangeConfirmed: false,
    severity: invoice.severity,
    issueType: invoice.issueType,
    shortSummary: invoice.shortSummary.slice(0, 180),
    headline: invoice.headline.slice(0, 240),
    headlineNote: invoice.headlineNote.slice(0, 240),
    comparisonTitle: invoice.comparisonTitle.slice(0, 180),
    expectedLabel: invoice.expectedLabel.slice(0, 80),
    expectedValue: invoice.expectedValue.slice(0, 120),
    actualLabel: invoice.actualLabel.slice(0, 80),
    actualValue: invoice.actualValue.slice(0, 120),
    linkedOrderId: invoice.linkedOrderId.slice(0, 128),
    checkedItems: invoice.checkedItems.slice(0, 12),
    notCheckedItems: invoice.notCheckedItems.slice(0, 10),
    lineItems: invoice.lineItems.slice(0, 50),
    emailDraft: invoice.emailDraft.slice(0, 3000),
    status: 'pending' as const,
    handledBy: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'companies', companyId, 'invoices', id), docData);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return {
    ...invoice,
    id,
    companyId,
    bankChangeConfirmed: false,
    status: 'pending',
    handledBy: '',
    createdAtMs: Date.now(),
  };
}

export async function updateInvoiceStatus(
  companyId: string,
  invoiceId: string,
  status: 'approved' | 'sent_back',
  handledBy: string,
  emailDraft?: string
): Promise<void> {
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  const update: Record<string, unknown> = {
    status,
    handledBy,
    updatedAt: serverTimestamp(),
  };
  if (typeof emailDraft === 'string') {
    update.emailDraft = emailDraft.slice(0, 3000);
  }
  try {
    await updateDoc(doc(db, 'companies', companyId, 'invoices', invoiceId), update);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceVerification(
  companyId: string,
  invoiceId: string,
  patch: Partial<
    Pick<
      InvoiceRecord,
      | 'linkedOrderId'
      | 'severity'
      | 'issueType'
      | 'extraAmount'
      | 'shortSummary'
      | 'headline'
      | 'headlineNote'
      | 'comparisonTitle'
      | 'expectedLabel'
      | 'expectedValue'
      | 'actualLabel'
      | 'actualValue'
      | 'checkedItems'
      | 'notCheckedItems'
      | 'emailDraft'
    >
  >
): Promise<void> {
  const path = `companies/${companyId}/invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'invoices', invoiceId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveOrderAndLink(
  companyId: string,
  createdBy: string,
  input: {
    poNumber: string;
    supplierName: string;
    itemDescription: string;
    orderedQty: number;
    receivedQty: number;
    unitPrice: number;
    gstRate: number;
  }
): Promise<PurchaseOrder> {
  const id = randomId('po');
  const path = `companies/${companyId}/orders/${id}`;
  const order: PurchaseOrder = {
    id,
    companyId,
    poNumber: input.poNumber.trim().slice(0, 64),
    supplierName: input.supplierName.trim().slice(0, 160),
    normalizedSupplier: normalizeText(input.supplierName).slice(0, 160),
    itemDescription: input.itemDescription.trim().slice(0, 240),
    orderedQty: Math.max(0, Number(input.orderedQty) || 0),
    receivedQty: Math.max(0, Number(input.receivedQty) || 0),
    unitPrice: Math.max(0, Number(input.unitPrice) || 0),
    gstRate: Math.max(0, Math.min(28, Number(input.gstRate) || 0)),
    createdBy,
  };

  try {
    await setDoc(doc(db, 'companies', companyId, 'orders', id), {
      ...order,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return order;
}

export async function saveSupplierBankDetails(
  companyId: string,
  confirmedBy: string,
  supplier: {
    name: string;
    gstin: string;
    bankName: string;
    bankAccountLast4: string;
    bankAccountHash: string;
    bankIfsc: string;
    note: string;
  },
  existingSuppliers: SupplierRecord[]
): Promise<SupplierRecord> {
  const norm = normalizeText(supplier.name);
  const existing = existingSuppliers.find((s) => s.normalizedName === norm);
  const id = existing?.id || makeSafeDocId('sup', norm);
  const path = `companies/${companyId}/suppliers/${id}`;

  const data: SupplierRecord = {
    id,
    companyId,
    name: supplier.name.trim().slice(0, 160),
    normalizedName: norm.slice(0, 160),
    gstin: supplier.gstin.trim().toUpperCase().slice(0, 15),
    bankName: supplier.bankName.trim().slice(0, 100),
    bankAccountLast4: supplier.bankAccountLast4.slice(0, 8),
    bankAccountHash: supplier.bankAccountHash.slice(0, 128),
    bankIfsc: supplier.bankIfsc.trim().toUpperCase().slice(0, 16),
    bankConfirmedBy: confirmedBy,
    bankConfirmedNote: supplier.note.trim().slice(0, 300),
  };

  try {
    if (existing) {
      await updateDoc(doc(db, 'companies', companyId, 'suppliers', id), {
        name: data.name,
        normalizedName: data.normalizedName,
        gstin: data.gstin,
        bankName: data.bankName,
        bankAccountLast4: data.bankAccountLast4,
        bankAccountHash: data.bankAccountHash,
        bankIfsc: data.bankIfsc,
        bankConfirmedBy: data.bankConfirmedBy,
        bankConfirmedNote: data.bankConfirmedNote,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'companies', companyId, 'suppliers', id), {
        ...data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }

  return data;
}

export async function confirmInvoiceBankChange(params: {
  companyId: string;
  invoice: InvoiceRecord;
  ownerUid: string;
  note: string;
  existingSuppliers: SupplierRecord[];
  recomputed: {
    severity: InvoiceRecord['severity'];
    issueType: InvoiceRecord['issueType'];
    shortSummary: string;
    headline: string;
    headlineNote: string;
    checkedItems: InvoiceRecord['checkedItems'];
    notCheckedItems: InvoiceRecord['notCheckedItems'];
  };
}): Promise<SupplierRecord> {
  const { companyId, invoice, ownerUid, note, existingSuppliers, recomputed } = params;
  const savedSupplier = await saveSupplierBankDetails(
    companyId,
    ownerUid,
    {
      name: invoice.supplierName,
      gstin: invoice.supplierGstin,
      bankName: invoice.bankName,
      bankAccountLast4: invoice.bankAccountLast4,
      bankAccountHash: invoice.bankAccountHash,
      bankIfsc: invoice.bankIfsc,
      note,
    },
    existingSuppliers
  );

  const path = `companies/${companyId}/invoices/${invoice.id}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'invoices', invoice.id), {
      bankChangeConfirmed: true,
      severity: recomputed.severity,
      issueType: recomputed.issueType,
      shortSummary: recomputed.shortSummary,
      headline: recomputed.headline,
      headlineNote: recomputed.headlineNote,
      checkedItems: recomputed.checkedItems,
      notCheckedItems: recomputed.notCheckedItems,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  return savedSupplier;
}

export async function createTeamInvite(params: {
  companyId: string;
  companyName: string;
  email: string;
  role: MemberRole;
  createdBy: string;
}): Promise<TeamInvite> {
  const id = randomId('invt');
  const cleanEmail = params.email.trim().toLowerCase();
  const path = `invites/${id}`;

  const invite: TeamInvite = {
    id,
    companyId: params.companyId,
    companyName: params.companyName.slice(0, 120),
    email: cleanEmail,
    role: params.role,
    status: 'pending',
    createdBy: params.createdBy,
  };

  try {
    await setDoc(doc(db, 'invites', id), {
      ...invite,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  return invite;
}

export async function revokeTeamInvite(inviteId: string): Promise<void> {
  const path = `invites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'invites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateMemberRole(
  companyId: string,
  memberUid: string,
  role: MemberRole
): Promise<void> {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'companies', companyId, 'members', memberUid), {
      role,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function removeCompanyMember(companyId: string, memberUid: string): Promise<void> {
  const path = `companies/${companyId}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'companies', companyId, 'members', memberUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateCompanySettings(
  companyId: string,
  patch: Partial<Pick<Company, 'name' | 'gstin'> & CompanySettings>
): Promise<void> {
  const path = `companies/${companyId}`;
  try {
    await updateDoc(doc(db, 'companies', companyId), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function getFreshIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google first.');
  }
  return user.getIdToken();
}
