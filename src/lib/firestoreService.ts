import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DEFAULT_COMPANY_SETTINGS,
  OFFICIAL_GST_RATES_INDIA,
} from '../../shared/verification';
import type {
  Company,
  CompanyMember,
  InvoiceRecord,
  OrderDeliveryV2,
  OrderV2,
  SupplierV2,
  TeamInvite,
  ThemeMode,
  UserProfile,
} from '../types/invoice';

/**
 * Browser Firestore access is READ-ONLY for all company records.
 * Every write (except the signed-in user's own theme preference) goes through server APIs.
 */

function normalizeCompanyDoc(raw: Record<string, unknown>, fallbackId: string): Company {
  const rates = Array.isArray(raw.allowedGstRates)
    ? raw.allowedGstRates.map((r) => Number(r)).filter((r) => Number.isFinite(r) && r >= 0 && r <= 50)
    : OFFICIAL_GST_RATES_INDIA;

  return {
    id: String(raw.id || fallbackId),
    name: String(raw.name || ''),
    ownerUid: String(raw.ownerUid || ''),
    gstin: String(raw.gstin || ''),
    roundingTolerancePaise: Math.max(
      0,
      Number(raw.roundingTolerancePaise ?? DEFAULT_COMPANY_SETTINGS.roundingTolerancePaise)
    ),
    priceTolerancePct: Math.max(
      0,
      Number(raw.priceTolerancePct ?? DEFAULT_COMPANY_SETTINGS.priceTolerancePct)
    ),
    highValueThresholdPaise: Math.max(
      0,
      Number(raw.highValueThresholdPaise ?? DEFAULT_COMPANY_SETTINGS.highValueThresholdPaise)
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
      Number(raw.dailyAiLimitPerUser ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerUser)
    ),
    dailyAiLimitPerCompany: Math.max(
      1,
      Number(raw.dailyAiLimitPerCompany ?? DEFAULT_COMPANY_SETTINGS.dailyAiLimitPerCompany)
    ),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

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

/**
 * The ONLY direct browser write allowed by firestore.rules:
 * updating the signed-in user's own `theme` field.
 */
export async function updateUserTheme(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), { theme });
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

export async function loadCompanyWorkspace(companyId: string): Promise<{
  company: Company | null;
  invoices: InvoiceRecord[];
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  suppliers: SupplierV2[];
  members: CompanyMember[];
  invites: TeamInvite[];
}> {
  try {
    const [coSnap, invSnap, ordSnap, delSnap, supSnap, memSnap, inviteSnap] = await Promise.all([
      getDoc(doc(db, 'companies', companyId)),
      getDocs(query(collection(db, 'companies', companyId, 'invoices'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'orders'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'deliveries'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'suppliers'), limit(200))),
      getDocs(query(collection(db, 'companies', companyId, 'members'), limit(50))),
      getDocs(query(collection(db, 'invites'), where('companyId', '==', companyId), limit(50))),
    ]);

    const company = coSnap.exists()
      ? normalizeCompanyDoc(coSnap.data() as Record<string, unknown>, companyId)
      : null;

    const invoices = invSnap.docs
      .map((d) => d.data() as InvoiceRecord)
      .filter((inv) => !inv.archived)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

    const orders = ordSnap.docs.map((d) => d.data() as OrderV2);
    const deliveries = delSnap.docs.map((d) => d.data() as OrderDeliveryV2);
    const suppliers = supSnap.docs.map((d) => d.data() as SupplierV2);
    const members = memSnap.docs.map((d) => d.data() as CompanyMember);
    const invites = inviteSnap.docs.map((d) => d.data() as TeamInvite);

    return { company, invoices, orders, deliveries, suppliers, members, invites };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `companies/${companyId}`);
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
        onUpdate(snap.data() as InvoiceRecord);
      }
    },
    () => {
      // Non-fatal: caller also handles HTTP response from /api/invoices/check
    }
  );
}
