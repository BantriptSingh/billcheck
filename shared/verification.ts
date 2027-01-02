import Decimal from 'decimal.js';

export type Severity = 'ok' | 'check' | 'serious';

export type InvoiceStatusV2 =
  | 'checking'
  | 'needs_check'
  | 'waiting_approval'
  | 'approved'
  | 'sent_back';

export type MemberRole = 'owner' | 'reviewer' | 'viewer';
export type SourceType = 'pdf' | 'photo' | 'camera' | 'spreadsheet' | 'document';

export interface CompanySettingsV2 {
  roundingTolerancePaise: number;
  priceTolerancePct: number;
  highValueThresholdPaise: number;
  requireOwnerForBankChange: boolean;
  defaultGstRate: number;
  allowedGstRates: number[];
  dailyAiLimitPerUser: number;
  dailyAiLimitPerCompany: number;
}

/**
 * Official India GST rates confirmed from PIB / 56th GST Council release (effective Sept 22, 2025):
 * Core slabs: 0%, 5%, 18%, 40% (12% and 28% were removed for general goods/services).
 * Special rates: 0.25% (rough precious stones), 3% (gold, silver, jewellery).
 * Source: https://www.pib.gov.in/ / https://cbic-gst.gov.in/
 */
export const OFFICIAL_GST_RATES_INDIA: number[] = [0, 0.25, 3, 5, 18, 40];

export const DEFAULT_COMPANY_SETTINGS: CompanySettingsV2 = {
  roundingTolerancePaise: 200, // ₹2
  priceTolerancePct: 0,
  highValueThresholdPaise: 5000000, // ₹50,000
  requireOwnerForBankChange: true,
  defaultGstRate: 18,
  allowedGstRates: [...OFFICIAL_GST_RATES_INDIA],
  dailyAiLimitPerUser: 50,
  dailyAiLimitPerCompany: 200,
};

export interface InvoiceLineItemV2 {
  description: string;
  qty: string; // Decimal string
  unitPricePaise: number;
  amountPaise: number;
  gstRate: number;
}

export interface OrderItemV2 {
  itemId: string;
  description: string;
  orderedQty: string; // Decimal string
  unitPricePaise: number;
  gstRate: number;
  billedQty: string; // Cumulative billed decimal string
}

export interface OrderV2 {
  id: string;
  companyId: string;
  poNumber: string;
  supplierId: string;
  supplierName: string;
  supplierGstin: string;
  items: OrderItemV2[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeliveryItemV2 {
  itemId: string;
  deliveredQty: string; // Decimal string
}

export interface OrderDeliveryV2 {
  id: string;
  companyId: string;
  orderId: string;
  receivedDate: string; // YYYY-MM-DD
  items: DeliveryItemV2[];
  createdBy: string;
  createdAt: string;
}

export interface SupplierV2 {
  id: string;
  companyId: string;
  name: string;
  normalizedName: string;
  gstin: string;
  phone?: string;
  mergedIntoSupplierId?: string;
  bankName: string;
  bankAccountLast4: string;
  bankAccountHmac: string;
  bankIfsc: string;
  bankConfirmedBy: string;
  bankConfirmedBySecond: string;
  bankConfirmedNote: string;
  createdAt: string;
  updatedAt: string;
}

export interface CheckItemV2 {
  id: string;
  label: string;
  status: Severity;
  statusText: string;
  detail: string;
}

export interface NotCheckedItemV2 {
  id: string;
  label: string;
  reason: string;
}

export interface VerificationProblem {
  code:
    | 'PROMPT_INJECTION_DETECTED'
    | 'MISSING_REQUIRED_FIELDS'
    | 'MISSING_LINE_DETAILS'
    | 'INVALID_GSTIN'
    | 'GSTIN_MISMATCH'
    | 'ORDER_SUPPLIER_MISMATCH'
    | 'DUPLICATE_INVOICE'
    | 'BANK_ACCOUNT_CHANGED'
    | 'BANK_ACCOUNT_UNCONFIRMED'
    | 'TOTAL_MATH_MISMATCH'
    | 'SUBTOTAL_MISMATCH'
    | 'LINE_ITEM_MATH_ERROR'
    | 'GST_RATE_DISALLOWED'
    | 'GST_AMOUNT_MISMATCH'
    | 'GST_RATE_ORDER_MISMATCH'
    | 'TAX_TYPE_MISMATCH'
    | 'ITEM_NOT_ON_ORDER'
    | 'ITEM_MATCH_UNCERTAIN'
    | 'PRICE_OVERCHARGE'
    | 'QTY_EXCEEDS_RECEIVED'
    | 'QTY_EXCEEDS_ORDERED'
    | 'HIGH_VALUE_REVIEW';
  severity: Exclude<Severity, 'ok'>;
  title: string;
  detail: string;
  extraPaise: number;
  invoiceItemDesc?: string;
  suggestedOrderItemId?: string;
  suggestedOrderItemDesc?: string;
}

export interface CheckingStepRecord {
  id: string;
  label: string;
  state: 'waiting' | 'running' | 'done' | 'failed';
  status?: Severity;
  statusText?: string;
  finishedAt?: string;
}

export interface InvoiceV2 {
  id: string;
  companyId: string;
  uploadedBy: string;
  lastEditedBy?: string;
  editedByUids?: string[];
  sourceType: SourceType;
  storagePath: string;
  previewSaved?: boolean;
  supplierId: string;
  supplierName: string;
  normalizedSupplier: string;
  supplierGstin: string;
  invoiceNumber: string;
  normalizedInvoiceNumber: string;
  financialYear: string;
  poNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  currencySymbol: string;
  placeOfSupplyStateCode: string;
  lineItems: InvoiceLineItemV2[];
  confirmedItemMatches?: Record<string, string>;
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  taxRate: number;
  totalPaise: number;
  extraPaise: number;
  bankName: string;
  bankAccountLast4: string;
  bankAccountHmac: string;
  bankIfsc: string;
  bankChangeConfirmed: boolean;
  status: InvoiceStatusV2;
  archived: boolean;
  problems: VerificationProblem[];
  checkedItems: CheckItemV2[];
  notCheckedItems: NotCheckedItemV2[];
  checkingSteps: CheckingStepRecord[];
  headline: string;
  headlineNote: string;
  shortSummary: string;
  comparisonTitle: string;
  expectedLabel: string;
  expectedValue: string;
  actualLabel: string;
  actualValue: string;
  linkedOrderId: string;
  emailDraft: string;
  bankChangeCallNotice?: string;
  promptInjectionDetected: boolean;
  decisionBy: string;
  decisionReason: string;
  uniqueApprovalKey: string;
  paidAt?: string;
  paymentReference?: string;
  paidBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedInvoiceV2 {
  readable: boolean;
  unreadableReason?: string;
  supplierName: string;
  supplierGstin: string;
  invoiceNumber: string;
  poNumber: string;
  invoiceDate: string; // YYYY-MM-DD or raw
  dueDate?: string; // YYYY-MM-DD or raw
  currencySymbol: string;
  placeOfSupplyStateCode: string;
  lineItems: InvoiceLineItemV2[];
  subtotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  taxRate: number;
  totalPaise: number;
  bankName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  suspiciousInstructions: string[];
}

export interface MatchedItemAllocation {
  itemId: string;
  qty: string;
}

export interface VerificationResultV2 {
  status: 'needs_check' | 'waiting_approval';
  severity: Severity;
  extraPaise: number;
  problems: VerificationProblem[];
  checkedItems: CheckItemV2[];
  notCheckedItems: NotCheckedItemV2[];
  headline: string;
  headlineNote: string;
  shortSummary: string;
  comparisonTitle: string;
  expectedLabel: string;
  expectedValue: string;
  actualLabel: string;
  actualValue: string;
  linkedOrderId: string;
  matchedSupplierId: string;
  matchedAllocations: MatchedItemAllocation[];
  promptInjectionDetected: boolean;
  emailDraft: string;
  bankChangeCallNotice?: string;
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function rupeesToPaise(input: string | number): number {
  const cleaned = typeof input === 'number' ? String(input) : String(input || '0').replace(/[^0-9.-]/g, '');
  if (!cleaned || !Number.isFinite(Number(cleaned))) return 0;
  return new Decimal(cleaned).times(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

export function paiseToRupeesString(paise: number): string {
  const d = new Decimal(Math.round(Number.isFinite(paise) ? paise : 0)).div(100);
  return d.toFixed(d.isInteger() ? 0 : 2);
}

export function formatPaise(paise: number, symbol = '₹'): string {
  const absPaise = Math.abs(Math.round(Number.isFinite(paise) ? paise : 0));
  const isWhole = absPaise % 100 === 0;
  const rupees = new Decimal(absPaise).div(100).toNumber();
  const formatted = rupees.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: isWhole ? 0 : 2,
  });
  return `${symbol}${formatted}`;
}

const DISPLAY_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatDisplayDate(raw: string | undefined | null): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  const iso = normalizeDateIso(clean);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return clean;
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return clean;
  return `${day} ${DISPLAY_MONTHS[monthIdx]} ${year}`;
}

export const TOTAL_WRONG_CODES = new Set<VerificationProblem['code']>([
  'TOTAL_MATH_MISMATCH',
  'SUBTOTAL_MISMATCH',
  'LINE_ITEM_MATH_ERROR',
  'GST_AMOUNT_MISMATCH',
]);

export function isInvoiceTotalWrong(problems: VerificationProblem[] | undefined | null): boolean {
  if (!Array.isArray(problems) || problems.length === 0) return false;
  return problems.some((p) => TOTAL_WRONG_CODES.has(p.code));
}

export function normalizeDateIso(raw: string): string {
  const clean = (raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(clean);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  const parsed = new Date(clean);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return '';
}

export function getFinancialYear(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((isoDate || '').trim());
  const d = match ? new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`) : new Date();
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1; // 1..12
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `FY${startYear}-${endShort}`;
}

export function normalizeSupplierName(raw: string): string {
  let s = (raw || '').toLowerCase();
  s = s.replace(/\bm\/s\.?\b/g, ' ');
  s = s.replace(/\bmessrs\.?\b/g, ' ');
  s = s.replace(/[^a-z0-9\s]+/g, ' ');
  s = s.replace(/\b(private|pvt|limited|ltd|llp|incorporated|inc|company|co)\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export function normalizeInvoiceNumber(raw: string): string {
  return (raw || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function normalizeItemName(raw: string): string {
  return (raw || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function singularizeWord(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('es') && /(ches|shes|xes|zes|sses)$/.test(word)) {
    return word.slice(0, -2);
  }
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

export function singularizeItemName(raw: string): string {
  const norm = normalizeItemName(raw);
  if (!norm) return '';
  return norm.split(' ').map(singularizeWord).join(' ');
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

export function findOrderItemMatch(
  invDesc: string,
  orderItems: OrderItemV2[],
  confirmedItemMatches?: Record<string, string>
): { item: OrderItemV2; uncertain: boolean } | null {
  const invNorm = normalizeItemName(invDesc);
  if (!invNorm) return null;

  const confirmedId = confirmedItemMatches?.[invNorm];
  if (confirmedId) {
    const confirmed = orderItems.find((oi) => oi.itemId === confirmedId);
    if (confirmed) return { item: confirmed, uncertain: false };
  }

  const exact = orderItems.find((oi) => normalizeItemName(oi.description) === invNorm);
  if (exact) return { item: exact, uncertain: false };

  const invSing = singularizeItemName(invDesc);
  const invTokens = invSing.split(' ').sort().join(' ');

  for (const oi of orderItems) {
    const poSing = singularizeItemName(oi.description);
    if (!poSing) continue;
    if (poSing === invSing) return { item: oi, uncertain: true };
    const poTokens = poSing.split(' ').sort().join(' ');
    if (poTokens === invTokens) return { item: oi, uncertain: true };
    const minLen = Math.min(invSing.length, poSing.length);
    if (minLen >= 6 && levenshtein(invSing, poSing) <= 2) {
      return { item: oi, uncertain: true };
    }
  }

  return null;
}

function lineItemsSignature(items: InvoiceLineItemV2[]): string {
  if (!items || items.length === 0) return '';
  return items
    .map((li) => `${singularizeItemName(li.description)}:${new Decimal(li.qty || '0').toString()}:${Math.round(li.amountPaise || 0)}`)
    .sort()
    .join('|');
}

function daysBetweenIso(a: string, b: string): number {
  const da = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a || '');
  const db = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || '');
  if (!da || !db) return Number.POSITIVE_INFINITY;
  const ta = Date.UTC(Number(da[1]), Number(da[2]) - 1, Number(da[3]));
  const tb = Date.UTC(Number(db[1]), Number(db[2]) - 1, Number(db[3]));
  return Math.abs(ta - tb) / (1000 * 60 * 60 * 24);
}

export interface GstinValidationResult {
  present: boolean;
  valid: boolean;
  stateCode?: string;
  reason?: string;
}

export function validateGstin(raw: string): GstinValidationResult {
  const clean = (raw || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!clean) {
    return { present: false, valid: false, reason: 'GST number not printed on invoice' };
  }
  if (!GSTIN_REGEX.test(clean)) {
    return { present: true, valid: false, reason: 'GST number must be 15 valid characters' };
  }
  const stateNum = Number(clean.slice(0, 2));
  const validState = (stateNum >= 1 && stateNum <= 38) || stateNum === 97 || stateNum === 99;
  if (!validState) {
    return { present: true, valid: false, reason: `Invalid GST state code "${clean.slice(0, 2)}"` };
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const code = GSTIN_CHARS.indexOf(clean[i]);
    const factor = i % 2 === 0 ? 1 : 2;
    const product = code * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const checkCode = (36 - (sum % 36)) % 36;
  const expected = GSTIN_CHARS[checkCode];
  if (clean[14] !== expected) {
    return {
      present: true,
      valid: false,
      stateCode: clean.slice(0, 2),
      reason: 'GST number check digit does not match',
    };
  }
  return { present: true, valid: true, stateCode: clean.slice(0, 2) };
}

export function matchSupplier(
  name: string,
  gstin: string,
  suppliers: SupplierV2[]
): SupplierV2 | null {
  const active = suppliers.filter((s) => !s.mergedIntoSupplierId);
  const cleanGstin = (gstin || '').trim().toUpperCase();
  if (cleanGstin) {
    const byGstin = active.find((s) => (s.gstin || '').trim().toUpperCase() === cleanGstin);
    if (byGstin) return byGstin;
  }
  const norm = normalizeSupplierName(name);
  if (norm) {
    const byName = active.find((s) => (s.normalizedName || normalizeSupplierName(s.name)) === norm);
    if (byName) return byName;
  }
  return null;
}

export interface SimilarSupplierPair {
  primary: SupplierV2;
  duplicate: SupplierV2;
  reason: string;
}

export function findSimilarSuppliers(suppliers: SupplierV2[]): SimilarSupplierPair[] {
  const active = suppliers.filter((s) => !s.mergedIntoSupplierId);
  const pairs: SimilarSupplierPair[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      const key = a.id < b.id ? `${a.id}::${b.id}` : `${b.id}::${a.id}`;
      if (seen.has(key)) continue;

      const normA = a.normalizedName || normalizeSupplierName(a.name);
      const normB = b.normalizedName || normalizeSupplierName(b.name);
      const singA = singularizeItemName(normA);
      const singB = singularizeItemName(normB);
      const gstA = (a.gstin || '').trim().toUpperCase();
      const gstB = (b.gstin || '').trim().toUpperCase();

      let reason = '';
      if (gstA && gstB && gstA === gstB) {
        reason = `Both have GSTIN ${gstA}`;
      } else if (gstA.length === 15 && gstB.length === 15 && gstA.slice(2, 12) === gstB.slice(2, 12)) {
        reason = 'Same PAN inside GSTIN';
      } else if (normA && normB && (normA === normB || singA === singB)) {
        reason = 'Same normalized company name';
      } else if (normA.length >= 5 && normB.length >= 5 && levenshtein(normA, normB) <= 2) {
        reason = 'Very similar supplier name';
      } else if (
        normA.length >= 6 &&
        normB.length >= 6 &&
        (normA.includes(normB) || normB.includes(normA))
      ) {
        reason = 'One supplier name contains the other';
      }

      if (reason) {
        seen.add(key);
        // Prefer the supplier with verified bank or GSTIN as primary
        const scoreA = (a.bankAccountLast4 ? 2 : 0) + (a.gstin ? 1 : 0) + (a.phone ? 1 : 0);
        const scoreB = (b.bankAccountLast4 ? 2 : 0) + (b.gstin ? 1 : 0) + (b.phone ? 1 : 0);
        const primary = scoreB > scoreA ? b : a;
        const duplicate = primary === a ? b : a;
        pairs.push({ primary, duplicate, reason });
      }
    }
  }
  return pairs;
}

export interface SupplierTrustScore {
  ready: boolean;
  score: number | null;
  label: string;
  reasons: string[];
}

export function computeSupplierTrustScore(
  supplier: SupplierV2,
  supplierInvoices: InvoiceV2[]
): SupplierTrustScore {
  const checked = supplierInvoices.filter((inv) => !inv.archived && inv.status !== 'checking');
  if (checked.length < 2) {
    return {
      ready: false,
      score: null,
      label: 'Not enough data yet',
      reasons: ['Needs at least 2 checked invoices to calculate a reliability score.'],
    };
  }

  let score = 100;
  const reasons: string[] = [];

  const cleanCount = checked.filter(
    (inv) => !(inv.problems || []).some((p) => p.severity === 'serious')
  ).length;
  const seriousInvoices = checked.length - cleanCount;
  const overchargeCount = checked.filter((inv) =>
    (inv.problems || []).some((p) => p.code === 'PRICE_OVERCHARGE' || p.code === 'QTY_EXCEEDS_RECEIVED')
  ).length;
  const duplicateCount = checked.filter((inv) =>
    (inv.problems || []).some((p) => p.code === 'DUPLICATE_INVOICE')
  ).length;
  const bankChanges = checked.filter((inv) =>
    (inv.problems || []).some((p) => p.code === 'BANK_ACCOUNT_CHANGED')
  ).length;

  const seriousRatio = seriousInvoices / checked.length;
  score -= Math.round(seriousRatio * 45);
  score -= Math.min(20, overchargeCount * 8);
  score -= Math.min(20, duplicateCount * 10);
  score -= Math.min(15, bankChanges * 10);
  if (!supplier.bankAccountLast4) score -= 5;
  score = Math.max(0, Math.min(100, score));

  reasons.push(`${cleanCount} of ${checked.length} checked invoices had no serious issues`);
  if (overchargeCount > 0) {
    reasons.push(`${overchargeCount} ${overchargeCount === 1 ? 'invoice' : 'invoices'} had a price or quantity overcharge`);
  }
  if (duplicateCount > 0) {
    reasons.push(`${duplicateCount} possible duplicate ${duplicateCount === 1 ? 'bill' : 'bills'} flagged`);
  }
  if (bankChanges > 0) {
    reasons.push(`${bankChanges} unverified bank account ${bankChanges === 1 ? 'change' : 'changes'} flagged`);
  }
  if (supplier.bankAccountLast4) {
    reasons.push(`Verified bank ending in ${supplier.bankAccountLast4} on file`);
  } else {
    reasons.push('Bank account not verified yet');
  }

  const label = score >= 85 ? 'Reliable' : score >= 60 ? 'Watch closely' : 'High risk';
  return { ready: true, score, label, reasons };
}

function escapeCsvCell(raw: string): string {
  const s = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildNeftPayoutCsv(invoices: InvoiceV2[], suppliers: SupplierV2[]): string {
  const headers = [
    'Beneficiary Name',
    'Supplier GSTIN',
    'Invoice Number',
    'Invoice Date',
    'Due Date',
    'Amount (INR)',
    'Bank Name',
    'Account Last 4',
    'IFSC',
    'Payment Mode',
    'Remarks',
  ];

  const rows = invoices.map((inv) => {
    const sup =
      suppliers.find((s) => s.id === inv.supplierId) ||
      matchSupplier(inv.supplierName, inv.supplierGstin, suppliers);
    const amountInr = new Decimal(Math.max(0, Math.round(inv.totalPaise || 0))).div(100).toFixed(2);
    const mode = (inv.totalPaise || 0) >= 20000000 ? 'RTGS' : 'NEFT';
    const bankName = sup?.bankName || inv.bankName || '';
    const last4 = sup?.bankAccountLast4 || inv.bankAccountLast4 || '';
    const ifsc = sup?.bankIfsc || inv.bankIfsc || '';
    const remarks = `INV ${inv.invoiceNumber || inv.id}`;

    return [
      inv.supplierName || sup?.name || '',
      inv.supplierGstin || sup?.gstin || '',
      inv.invoiceNumber || '',
      inv.invoiceDate || '',
      inv.dueDate || '',
      amountInr,
      bankName,
      last4 ? `XXXX${last4}` : '',
      ifsc,
      mode,
      remarks,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export interface DuplicateMatch {
  invoice: InvoiceV2;
  reason: 'same_number' | 'same_bill_30_days';
}

export function findDuplicateMatches(
  candidate: {
    supplierName: string;
    supplierGstin: string;
    invoiceNumber: string;
    invoiceDate: string;
    totalPaise: number;
    lineItems?: InvoiceLineItemV2[];
    currentInvoiceId?: string;
    roundingTolerancePaise?: number;
  },
  existingInvoices: InvoiceV2[]
): DuplicateMatch[] {
  const normSup = normalizeSupplierName(candidate.supplierName);
  const normInv = normalizeInvoiceNumber(candidate.invoiceNumber);
  const cleanGstin = (candidate.supplierGstin || '').trim().toUpperCase();
  const tol = Math.max(0, candidate.roundingTolerancePaise ?? 200);
  const candSig = lineItemsSignature(candidate.lineItems || []);
  const candDate = normalizeDateIso(candidate.invoiceDate);

  const matches: DuplicateMatch[] = [];
  for (const inv of existingInvoices) {
    if (candidate.currentInvoiceId && inv.id === candidate.currentInvoiceId) continue;
    // Approved invoices ALWAYS count in duplicate checks, even if archived
    if (inv.archived && inv.status !== 'approved') continue;
    // Corrected invoice is accepted after a previous copy was sent back
    if (inv.status === 'sent_back') continue;

    const invGstin = (inv.supplierGstin || '').trim().toUpperCase();
    const invNormSup = inv.normalizedSupplier || normalizeSupplierName(inv.supplierName);
    const sameSupplier =
      (Boolean(cleanGstin) && Boolean(invGstin) && cleanGstin === invGstin) ||
      (Boolean(normSup) && Boolean(invNormSup) && normSup === invNormSup);

    if (!sameSupplier) continue;

    const invNormNo = inv.normalizedInvoiceNumber || normalizeInvoiceNumber(inv.invoiceNumber);
    const sameNumber = Boolean(normInv) && Boolean(invNormNo) && normInv === invNormNo;
    if (sameNumber) {
      matches.push({ invoice: inv, reason: 'same_number' });
      continue;
    }

    const sameTotal = candidate.totalPaise > 0 && Math.abs(inv.totalPaise - candidate.totalPaise) <= tol;
    const invDate = normalizeDateIso(inv.invoiceDate);
    const sameDate = Boolean(candDate) && invDate === candDate;
    if (sameTotal && sameDate) {
      matches.push({ invoice: inv, reason: 'same_bill_30_days' });
      continue;
    }

    const invSig = lineItemsSignature(inv.lineItems || []);
    if (
      sameTotal &&
      Boolean(candSig) &&
      candSig === invSig &&
      Boolean(candDate) &&
      Boolean(invDate) &&
      daysBetweenIso(candDate, invDate) <= 30
    ) {
      matches.push({ invoice: inv, reason: 'same_bill_30_days' });
    }
  }
  return matches;
}

export function findDuplicateInvoices(
  candidate: {
    supplierName: string;
    supplierGstin: string;
    invoiceNumber: string;
    invoiceDate: string;
    totalPaise: number;
    lineItems?: InvoiceLineItemV2[];
    currentInvoiceId?: string;
    roundingTolerancePaise?: number;
  },
  existingInvoices: InvoiceV2[]
): InvoiceV2[] {
  return findDuplicateMatches(candidate, existingInvoices).map((m) => m.invoice);
}

function findMatchingOrder(
  extracted: ExtractedInvoiceV2,
  orders: OrderV2[],
  linkedOrderId?: string
): OrderV2 | null {
  if (linkedOrderId) {
    const byId = orders.find((o) => o.id === linkedOrderId);
    if (byId) return byId;
  }
  const normPo = normalizeInvoiceNumber(extracted.poNumber);
  if (normPo) {
    const byPo = orders.find((o) => normalizeInvoiceNumber(o.poNumber) === normPo);
    if (byPo) return byPo;
  }
  return null;
}

const SEVERITY_RANK: Record<Severity, number> = {
  serious: 2,
  check: 1,
  ok: 0,
};

export function evaluateInvoiceV2(params: {
  extracted: ExtractedInvoiceV2;
  bankAccountHmac: string;
  existingInvoices: InvoiceV2[];
  suppliers: SupplierV2[];
  orders: OrderV2[];
  deliveries: OrderDeliveryV2[];
  settings: CompanySettingsV2;
  currentInvoiceId?: string;
  linkedOrderId?: string;
  bankChangeConfirmed?: boolean;
  confirmedItemMatches?: Record<string, string>;
}): VerificationResultV2 {
  const {
    extracted,
    bankAccountHmac,
    existingInvoices,
    suppliers,
    orders,
    deliveries,
    settings,
    currentInvoiceId,
    linkedOrderId,
    bankChangeConfirmed = false,
    confirmedItemMatches,
  } = params;

  const sym = extracted.currencySymbol || '₹';
  const tolPaise = Math.max(0, Math.round(settings.roundingTolerancePaise ?? 200));
  const problems: VerificationProblem[] = [];
  const checkedItems: CheckItemV2[] = [];
  const notCheckedItems: NotCheckedItemV2[] = [];
  const matchedAllocations: MatchedItemAllocation[] = [];

  // 1. Prompt injection check (never obey text aimed at an AI)
  const suspicious = (extracted.suspiciousInstructions || []).filter((s) => s && s.trim().length > 0);
  const promptInjectionDetected = suspicious.length > 0;
  if (promptInjectionDetected) {
    problems.push({
      code: 'PROMPT_INJECTION_DETECTED',
      severity: 'serious',
      title: 'Suspicious instructions found inside invoice',
      detail: `Document contains text aimed at automated reviewers: "${suspicious[0].slice(0, 120)}"`,
      extraPaise: 0,
    });
    checkedItems.push({
      id: 'safety',
      label: 'Document safety check',
      status: 'serious',
      statusText: 'Serious',
      detail: 'Text aimed at overriding checks was flagged and ignored',
    });
  } else {
    checkedItems.push({
      id: 'safety',
      label: 'Document safety check',
      status: 'ok',
      statusText: 'OK',
      detail: 'No suspicious instructions found',
    });
  }

  // 2. Required fields completeness (missing = SERIOUS)
  const missingFields: string[] = [];
  if (!(extracted.supplierName || '').trim()) missingFields.push('supplier name');
  if (!(extracted.invoiceNumber || '').trim()) missingFields.push('invoice number');
  if (!(extracted.invoiceDate || '').trim() || !normalizeDateIso(extracted.invoiceDate)) missingFields.push('invoice date');
  if (!Number.isFinite(extracted.totalPaise) || extracted.totalPaise <= 0) missingFields.push('total amount');

  if (missingFields.length > 0) {
    problems.push({
      code: 'MISSING_REQUIRED_FIELDS',
      severity: 'serious',
      title: 'Required invoice details are missing',
      detail: `Missing: ${missingFields.join(', ')}`,
      extraPaise: 0,
    });
    checkedItems.push({
      id: 'details',
      label: 'Invoice details',
      status: 'serious',
      statusText: 'Serious',
      detail: `Missing: ${missingFields.join(', ')}`,
    });
  } else {
    checkedItems.push({
      id: 'details',
      label: 'Invoice details',
      status: 'ok',
      statusText: 'OK',
      detail: `Invoice ${extracted.invoiceNumber} dated ${normalizeDateIso(extracted.invoiceDate)}`,
    });
  }

  // 3. Supplier match (GSTIN first, then normalized name) & GSTIN validation
  const matchedSupplier = matchSupplier(extracted.supplierName, extracted.supplierGstin, suppliers);
  const gstinCheck = validateGstin(extracted.supplierGstin);
  if (gstinCheck.present) {
    if (!gstinCheck.valid) {
      problems.push({
        code: 'INVALID_GSTIN',
        severity: 'serious',
        title: 'Invalid supplier GST number',
        detail: `${extracted.supplierGstin}: ${gstinCheck.reason}`,
        extraPaise: 0,
      });
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'serious',
        statusText: 'Serious',
        detail: gstinCheck.reason || 'Invalid GSTIN',
      });
    } else if (
      matchedSupplier?.gstin &&
      matchedSupplier.gstin.trim().toUpperCase() !== extracted.supplierGstin.trim().toUpperCase()
    ) {
      problems.push({
        code: 'GSTIN_MISMATCH',
        severity: 'serious',
        title: 'Supplier GST number changed',
        detail: `Saved ${matchedSupplier.gstin}, invoice shows ${extracted.supplierGstin}`,
        extraPaise: 0,
      });
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'serious',
        statusText: 'Serious',
        detail: `Saved ${matchedSupplier.gstin}, invoice shows ${extracted.supplierGstin}`,
      });
    } else {
      checkedItems.push({
        id: 'gstin',
        label: 'GST number',
        status: 'ok',
        statusText: 'OK',
        detail: `${extracted.supplierGstin} (valid format & check digit)`,
      });
    }
  } else {
    notCheckedItems.push({
      id: 'gstin',
      label: 'GST number',
      reason: 'No GSTIN printed on the invoice',
    });
  }

  // 4. Duplicate check (same number, same date+total, or same items+total within 30 days)
  const dupMatches = findDuplicateMatches(
    {
      supplierName: extracted.supplierName,
      supplierGstin: extracted.supplierGstin,
      invoiceNumber: extracted.invoiceNumber,
      invoiceDate: normalizeDateIso(extracted.invoiceDate),
      totalPaise: extracted.totalPaise,
      lineItems: extracted.lineItems,
      currentInvoiceId,
      roundingTolerancePaise: tolPaise,
    },
    existingInvoices
  );

  if (dupMatches.length > 0) {
    const dupMatch = dupMatches[0];
    const dup = dupMatch.invoice;
    const isSameBillNewNo = dupMatch.reason === 'same_bill_30_days';
    const dupDateLabel = formatDisplayDate(dup.invoiceDate) || dup.invoiceDate;
    problems.push({
      code: 'DUPLICATE_INVOICE',
      severity: 'serious',
      title: isSameBillNewNo ? 'Billed twice?' : 'Possible duplicate invoice',
      detail: isSameBillNewNo
        ? `Same supplier, items, and total (${formatPaise(dup.totalPaise, sym)}) as ${dup.invoiceNumber || dupDateLabel} dated ${dupDateLabel}`
        : `Matches earlier invoice ${dup.invoiceNumber || dupDateLabel} (${formatPaise(dup.totalPaise, sym)})`,
      extraPaise: Math.max(0, extracted.totalPaise),
    });
    checkedItems.push({
      id: 'duplicate',
      label: 'Duplicate check',
      status: 'serious',
      statusText: 'Serious',
      detail: isSameBillNewNo
        ? `Same items & total within 30 days as ${dup.invoiceNumber || dupDateLabel}`
        : `Matches ${dup.invoiceNumber || dupDateLabel}`,
    });
  } else {
    checkedItems.push({
      id: 'duplicate',
      label: 'Duplicate check',
      status: 'ok',
      statusText: 'OK',
      detail: 'No matching active invoice found',
    });
  }

  // 5. Bank account change check (matched by GSTIN or normalized name)
  const hasBank = Boolean(bankAccountHmac || extracted.bankAccountNumber);
  let hasBankIssue = false;
  if (hasBank) {
    if (matchedSupplier && matchedSupplier.bankAccountHmac) {
      const changed =
        matchedSupplier.bankAccountHmac !== bankAccountHmac ||
        (Boolean(matchedSupplier.bankIfsc) &&
          Boolean(extracted.bankIfsc) &&
          matchedSupplier.bankIfsc.toUpperCase() !== extracted.bankIfsc.toUpperCase());

      if (changed && !bankChangeConfirmed) {
        hasBankIssue = true;
        problems.push({
          code: 'BANK_ACCOUNT_CHANGED',
          severity: 'serious',
          title: 'Bank account changed',
          detail: 'Differs from the saved supplier bank account — call the saved phone number to confirm',
          extraPaise: 0,
        });
        checkedItems.push({
          id: 'bank',
          label: 'Bank details',
          status: 'serious',
          statusText: 'Serious',
          detail: 'Differs from saved supplier bank account — two-person confirmation required',
        });
      } else {
        checkedItems.push({
          id: 'bank',
          label: 'Bank details',
          status: 'ok',
          statusText: 'OK',
          detail: bankChangeConfirmed
            ? 'New bank account confirmed'
            : `Matches saved account ending in ${matchedSupplier.bankAccountLast4}`,
        });
      }
    } else if (!bankChangeConfirmed) {
      hasBankIssue = true;
      problems.push({
        code: 'BANK_ACCOUNT_UNCONFIRMED',
        severity: 'check',
        title: 'New bank account needs confirmation',
        detail: 'First time seeing bank details for this supplier — call the saved phone number and confirm with a second person',
        extraPaise: 0,
      });
      notCheckedItems.push({
        id: 'bank',
        label: 'Bank change check',
        reason: 'No confirmed bank account saved for this supplier yet',
      });
    }
  } else {
    notCheckedItems.push({
      id: 'bank',
      label: 'Bank details',
      reason: 'No bank account printed on this invoice',
    });
  }

  // 6. Line items completeness (no items, or missing/zero qty or price = SERIOUS)
  let itemsSumPaise = 0;
  let mathOk = true;
  if (extracted.lineItems.length === 0) {
    mathOk = false;
    problems.push({
      code: 'MISSING_LINE_DETAILS',
      severity: 'serious',
      title: 'No line items read from invoice',
      detail: 'No items, quantities, or unit prices were read — cannot verify charges',
      extraPaise: 0,
    });
  }

  for (const li of extracted.lineItems) {
    itemsSumPaise += Math.round(li.amountPaise || 0);
    const qtyDec = new Decimal(li.qty || '0');
    if (qtyDec.lte(0) || !Number.isFinite(li.unitPricePaise) || li.unitPricePaise <= 0) {
      mathOk = false;
      const missingParts: string[] = [];
      if (qtyDec.lte(0)) missingParts.push('quantity');
      if (!Number.isFinite(li.unitPricePaise) || li.unitPricePaise <= 0) missingParts.push('unit price');
      problems.push({
        code: 'MISSING_LINE_DETAILS',
        severity: 'serious',
        title: `Missing or zero ${missingParts.join(' and ')}`,
        detail: `${li.description || 'Line item'} is missing a valid ${missingParts.join(' and ')}`,
        extraPaise: 0,
      });
    } else if (li.amountPaise > 0) {
      const expectedLinePaise = qtyDec.times(li.unitPricePaise).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
      if (Math.abs(li.amountPaise - expectedLinePaise) > tolPaise) {
        mathOk = false;
        problems.push({
          code: 'LINE_ITEM_MATH_ERROR',
          severity: 'check',
          title: 'Line item math does not match',
          detail: `${li.description}: ${qtyDec.toString()} × ${formatPaise(li.unitPricePaise, sym)} = ${formatPaise(expectedLinePaise, sym)}, billed ${formatPaise(li.amountPaise, sym)}`,
          extraPaise: Math.max(0, li.amountPaise - expectedLinePaise),
        });
      }
    }
  }

  if (extracted.lineItems.length > 0 && extracted.subtotalPaise > 0) {
    if (Math.abs(itemsSumPaise - extracted.subtotalPaise) > tolPaise) {
      mathOk = false;
      problems.push({
        code: 'SUBTOTAL_MISMATCH',
        severity: 'serious',
        title: 'Line items do not add up to subtotal',
        detail: `Items total ${formatPaise(itemsSumPaise, sym)}, invoice subtotal says ${formatPaise(extracted.subtotalPaise, sym)}`,
        extraPaise: Math.max(0, extracted.subtotalPaise - itemsSumPaise),
      });
    }
  }

  const taxComponentsSum = (extracted.cgstPaise || 0) + (extracted.sgstPaise || 0) + (extracted.igstPaise || 0);
  const effectiveTaxPaise = extracted.taxPaise > 0 ? extracted.taxPaise : taxComponentsSum;
  if (taxComponentsSum > 0 && extracted.taxPaise > 0 && Math.abs(taxComponentsSum - extracted.taxPaise) > tolPaise) {
    mathOk = false;
    problems.push({
      code: 'TOTAL_MATH_MISMATCH',
      severity: 'serious',
      title: 'Tax components do not match total tax',
      detail: `CGST + SGST + IGST is ${formatPaise(taxComponentsSum, sym)}, total tax shows ${formatPaise(extracted.taxPaise, sym)}`,
      extraPaise: Math.max(0, extracted.taxPaise - taxComponentsSum),
    });
  }

  if (extracted.subtotalPaise > 0) {
    const expectedGrand = extracted.subtotalPaise + effectiveTaxPaise;
    if (Math.abs(extracted.totalPaise - expectedGrand) > tolPaise) {
      mathOk = false;
      problems.push({
        code: 'TOTAL_MATH_MISMATCH',
        severity: 'serious',
        title: 'Subtotal + tax does not match total',
        detail: `Expected ${formatPaise(expectedGrand, sym)}, invoice total says ${formatPaise(extracted.totalPaise, sym)}`,
        extraPaise: Math.max(0, extracted.totalPaise - expectedGrand),
      });
    }
  }

  // Allowed GST rates check: per-item rates first (supports mixed 5% + 18% invoices!), else printed or calculated overall rate
  const allowedRates = settings.allowedGstRates?.length ? settings.allowedGstRates : OFFICIAL_GST_RATES_INDIA;
  const lineItemsHaveRates =
    extracted.lineItems.length > 0 && extracted.lineItems.some((li) => li.gstRate > 0);
  const calculatedOverallRate =
    effectiveTaxPaise > 0 && extracted.subtotalPaise > 0
      ? new Decimal(effectiveTaxPaise).times(100).div(extracted.subtotalPaise).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber()
      : 0;
  const effectiveOverallRate = extracted.taxRate > 0 ? extracted.taxRate : calculatedOverallRate;

  if (lineItemsHaveRates) {
    let expectedTaxFromItems = new Decimal(0);
    const flaggedDisallowed = new Set<number>();
    for (const li of extracted.lineItems) {
      const rate = li.gstRate > 0 ? li.gstRate : extracted.taxRate;
      if (rate > 0) {
        const isAllowed = allowedRates.some((r) => Math.abs(r - rate) < 0.05);
        if (!isAllowed && !flaggedDisallowed.has(rate)) {
          flaggedDisallowed.add(rate);
          problems.push({
            code: 'GST_RATE_DISALLOWED',
            severity: 'check',
            title: `GST rate ${rate}% is not in allowed slabs`,
            detail: `Allowed rates in settings: ${allowedRates.join('%, ')}%`,
            extraPaise: 0,
          });
        }
        expectedTaxFromItems = expectedTaxFromItems.plus(
          new Decimal(Math.max(0, li.amountPaise || 0)).times(rate).div(100)
        );
      }
    }
    const expectedTaxPaise = expectedTaxFromItems.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
    if (effectiveTaxPaise > 0 && expectedTaxPaise > 0 && Math.abs(effectiveTaxPaise - expectedTaxPaise) > tolPaise) {
      mathOk = false;
      problems.push({
        code: 'GST_AMOUNT_MISMATCH',
        severity: 'serious',
        title: 'GST amount does not match item tax rates',
        detail: `Calculated GST from line item rates is ${formatPaise(expectedTaxPaise, sym)}, billed ${formatPaise(effectiveTaxPaise, sym)}`,
        extraPaise: Math.max(0, effectiveTaxPaise - expectedTaxPaise),
      });
    }
  } else if (effectiveOverallRate > 0) {
    const isAllowed = allowedRates.some((r) => Math.abs(r - effectiveOverallRate) < 0.05);
    if (!isAllowed) {
      problems.push({
        code: 'GST_RATE_DISALLOWED',
        severity: 'check',
        title: `GST rate ${effectiveOverallRate}% is not in allowed slabs`,
        detail: `Allowed rates in settings: ${allowedRates.join('%, ')}%`,
        extraPaise: 0,
      });
    }
    if (extracted.taxRate > 0 && extracted.subtotalPaise > 0) {
      const expectedTax = new Decimal(extracted.subtotalPaise)
        .times(extracted.taxRate)
        .div(100)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();
      if (Math.abs(effectiveTaxPaise - expectedTax) > tolPaise) {
        mathOk = false;
        problems.push({
          code: 'GST_AMOUNT_MISMATCH',
          severity: 'serious',
          title: 'GST amount does not match tax rate',
          detail: `${extracted.taxRate}% of ${formatPaise(extracted.subtotalPaise, sym)} is ${formatPaise(expectedTax, sym)}, billed ${formatPaise(effectiveTaxPaise, sym)}`,
          extraPaise: Math.max(0, effectiveTaxPaise - expectedTax),
        });
      }
    }
  }

  // Intra-state (CGST+SGST) vs Inter-state (IGST) check
  const supplierState = gstinCheck.valid ? gstinCheck.stateCode : undefined;
  const posState = (extracted.placeOfSupplyStateCode || '').trim().slice(0, 2);
  const hasCgstSgst = (extracted.cgstPaise || 0) > 0 || (extracted.sgstPaise || 0) > 0;
  const hasIgst = (extracted.igstPaise || 0) > 0;

  if (supplierState && posState && /^\d{2}$/.test(posState)) {
    const intraState = supplierState === posState;
    if (!intraState && hasCgstSgst) {
      problems.push({
        code: 'TAX_TYPE_MISMATCH',
        severity: 'serious',
        title: 'CGST + SGST charged on inter-state supply',
        detail: `Supplier state ${supplierState} and place of supply ${posState} require IGST`,
        extraPaise: 0,
      });
    } else if (intraState && hasIgst) {
      problems.push({
        code: 'TAX_TYPE_MISMATCH',
        severity: 'serious',
        title: 'IGST charged on intra-state supply',
        detail: `Supplier state ${supplierState} and place of supply ${posState} require CGST + SGST`,
        extraPaise: 0,
      });
    } else if (hasCgstSgst || hasIgst) {
      checkedItems.push({
        id: 'tax-type',
        label: 'GST type (CGST/SGST vs IGST)',
        status: 'ok',
        statusText: 'OK',
        detail: intraState ? 'Intra-state CGST + SGST verified' : 'Inter-state IGST verified',
      });
    }
  } else if (hasCgstSgst || hasIgst) {
    notCheckedItems.push({
      id: 'tax-type',
      label: 'GST type (CGST/SGST vs IGST)',
      reason: 'Missing valid supplier state or place of supply state code',
    });
  }

  checkedItems.push({
    id: 'math',
    label: 'Subtotal, GST & total math',
    status: mathOk ? 'ok' : 'serious',
    statusText: mathOk ? 'OK' : 'Check',
    detail: mathOk
      ? `${formatPaise(extracted.subtotalPaise, sym)} + ${formatPaise(effectiveTaxPaise, sym)} = ${formatPaise(extracted.totalPaise, sym)}`
      : 'See flagged math or GST problems',
  });

  // 7. Purchase Order & Deliveries matching (in ANY sequence, summing repeated lines, matching supplier)
  const matchedOrder = findMatchingOrder(extracted, orders, linkedOrderId);
  if (!matchedOrder) {
    notCheckedItems.push({
      id: 'order-price',
      label: 'Order price',
      reason: 'No purchase order linked to this invoice',
    });
    notCheckedItems.push({
      id: 'goods-received',
      label: 'Delivery quantity',
      reason: 'No purchase order linked to this invoice',
    });
  } else {
    // Verify invoice supplier matches order supplier
    const orderGstin = (matchedOrder.supplierGstin || '').trim().toUpperCase();
    const invGstin = (extracted.supplierGstin || '').trim().toUpperCase();
    const orderNormSup = normalizeSupplierName(matchedOrder.supplierName);
    const invNormSup = normalizeSupplierName(extracted.supplierName);
    const orderSupplierMatches =
      (matchedSupplier && matchedOrder.supplierId && matchedSupplier.id === matchedOrder.supplierId) ||
      (Boolean(invGstin) && Boolean(orderGstin) && invGstin === orderGstin) ||
      (Boolean(invNormSup) && Boolean(orderNormSup) && invNormSup === orderNormSup);

    if (!orderSupplierMatches) {
      problems.push({
        code: 'ORDER_SUPPLIER_MISMATCH',
        severity: 'serious',
        title: 'Invoice supplier does not match order supplier',
        detail: `Order ${matchedOrder.poNumber} is for ${matchedOrder.supplierName}, invoice is from ${extracted.supplierName || 'unknown supplier'}`,
        extraPaise: 0,
      });
    }

    const orderDeliveries = deliveries.filter((d) => d.orderId === matchedOrder.id);
    const deliveredByItem = new Map<string, Decimal>();
    for (const del of orderDeliveries) {
      for (const di of del.items) {
        const prev = deliveredByItem.get(di.itemId) || new Decimal(0);
        deliveredByItem.set(di.itemId, prev.plus(new Decimal(di.deliveredQty || '0')));
      }
    }

    let orderItemsOk = true;
    let orderPriceOk = true;
    let orderQtyOk = true;
    const qtyByOrderItem = new Map<string, { poItem: OrderItemV2; totalQty: Decimal }>();

    for (const invLine of extracted.lineItems) {
      const match = findOrderItemMatch(invLine.description, matchedOrder.items, confirmedItemMatches);
      if (!match) {
        orderItemsOk = false;
        problems.push({
          code: 'ITEM_NOT_ON_ORDER',
          severity: 'serious',
          title: 'Item not on purchase order',
          detail: `"${invLine.description}" is billed on the invoice but missing from order ${matchedOrder.poNumber}`,
          extraPaise: Math.max(0, invLine.amountPaise || 0),
          invoiceItemDesc: invLine.description,
        });
        continue;
      }

      const { item: poItem, uncertain } = match;
      if (uncertain) {
        orderItemsOk = false;
        problems.push({
          code: 'ITEM_MATCH_UNCERTAIN',
          severity: 'check',
          title: 'Confirm item name match',
          detail: `Invoice says "${invLine.description}", order says "${poItem.description}" — please confirm they are the same item`,
          extraPaise: 0,
          invoiceItemDesc: invLine.description,
          suggestedOrderItemId: poItem.itemId,
          suggestedOrderItemDesc: poItem.description,
        });
      }

      const lineQty = new Decimal(invLine.qty || '0');
      matchedAllocations.push({ itemId: poItem.itemId, qty: lineQty.toString() });

      const prevAgg = qtyByOrderItem.get(poItem.itemId);
      qtyByOrderItem.set(poItem.itemId, {
        poItem,
        totalQty: (prevAgg?.totalQty || new Decimal(0)).plus(lineQty),
      });

      // Price check: compare MONEY LOST (unit gap × quantity) in integer paise
      const allowedUnitDeltaPaise = new Decimal(poItem.unitPricePaise)
        .times(Math.max(0, settings.priceTolerancePct || 0))
        .div(100)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();
      const unitGapPaise = invLine.unitPricePaise - poItem.unitPricePaise;
      if (poItem.unitPricePaise > 0 && unitGapPaise > allowedUnitDeltaPaise && lineQty.gt(0)) {
        const moneyLostPaise = new Decimal(unitGapPaise)
          .times(lineQty)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber();
        if (moneyLostPaise > tolPaise) {
          orderPriceOk = false;
          problems.push({
            code: 'PRICE_OVERCHARGE',
            severity: 'serious',
            title: `Price overcharge of ${formatPaise(moneyLostPaise, sym)}`,
            detail: `${poItem.description}: order ${formatPaise(poItem.unitPricePaise, sym)}, billed ${formatPaise(invLine.unitPricePaise, sym)} × ${lineQty.toString()} = ${formatPaise(moneyLostPaise, sym)} extra`,
            extraPaise: moneyLostPaise,
          });
        }
      }

      // Per-item GST rate check against order item (use effective calculated rate if line & invoice rate omitted)
      const billedGst =
        invLine.gstRate > 0 ? invLine.gstRate : effectiveOverallRate;
      if (poItem.gstRate > 0 && billedGst > 0 && Math.abs(billedGst - poItem.gstRate) > 0.1) {
        problems.push({
          code: 'GST_RATE_ORDER_MISMATCH',
          severity: 'serious',
          title: `GST charged at ${billedGst}% instead of ${poItem.gstRate}%`,
          detail: `${poItem.description}: order expects ${poItem.gstRate}%, invoice charges ${billedGst}%`,
          extraPaise: 0,
        });
      }
    }

    // Check aggregated quantities across repeated lines of the SAME item!
    for (const { poItem, totalQty } of qtyByOrderItem.values()) {
      const previouslyBilled = new Decimal(poItem.billedQty || '0');
      const cumulativeBilled = previouslyBilled.plus(totalQty);
      const totalDelivered = deliveredByItem.get(poItem.itemId) || new Decimal(0);
      const orderedQty = new Decimal(poItem.orderedQty || '0');

      if (cumulativeBilled.gt(totalDelivered)) {
        orderQtyOk = false;
        const shortQty = cumulativeBilled.minus(totalDelivered);
        const valuePaise = shortQty.times(poItem.unitPricePaise).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
        problems.push({
          code: 'QTY_EXCEEDS_RECEIVED',
          severity: 'serious',
          title: 'Billed beyond received quantity',
          detail: `${poItem.description}: received ${totalDelivered.toString()}, cumulative billed ${cumulativeBilled.toString()} (${shortQty.toString()} extra)`,
          extraPaise: valuePaise,
        });
      }
      if (cumulativeBilled.gt(orderedQty)) {
        orderQtyOk = false;
        const overQty = cumulativeBilled.minus(orderedQty);
        problems.push({
          code: 'QTY_EXCEEDS_ORDERED',
          severity: 'serious',
          title: 'Billed beyond ordered quantity',
          detail: `${poItem.description}: ordered ${orderedQty.toString()}, cumulative billed ${cumulativeBilled.toString()}`,
          extraPaise: overQty.times(poItem.unitPricePaise).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber(),
        });
      }
    }

    checkedItems.push({
      id: 'order-items',
      label: 'Items on order',
      status: orderItemsOk ? 'ok' : problems.some((p) => p.code === 'ITEM_NOT_ON_ORDER') ? 'serious' : 'check',
      statusText: orderItemsOk ? 'OK' : problems.some((p) => p.code === 'ITEM_NOT_ON_ORDER') ? 'Serious' : 'Check',
      detail: orderItemsOk
        ? `All items found on ${matchedOrder.poNumber}`
        : 'See flagged item match notes',
    });
    checkedItems.push({
      id: 'order-price',
      label: 'Order price',
      status: orderPriceOk ? 'ok' : 'serious',
      statusText: orderPriceOk ? 'OK' : 'Serious',
      detail: orderPriceOk ? `Matched item prices against ${matchedOrder.poNumber}` : 'Price overcharge found',
    });
    checkedItems.push({
      id: 'goods-received',
      label: 'Delivery quantity',
      status: orderQtyOk ? 'ok' : 'serious',
      statusText: orderQtyOk ? 'OK' : 'Serious',
      detail: orderQtyOk ? 'Within delivered & ordered quantity' : 'Exceeds delivered or ordered quantity',
    });
  }

  // 8. High-value advisory check (internal only — never emailed to supplier)
  if (settings.highValueThresholdPaise > 0 && extracted.totalPaise >= settings.highValueThresholdPaise) {
    problems.push({
      code: 'HIGH_VALUE_REVIEW',
      severity: 'check',
      title: `High-value invoice (above ${formatPaise(settings.highValueThresholdPaise, sym)})`,
      detail: 'Give this invoice a quick human look before approving payment',
      extraPaise: 0,
    });
  }

  // Sort ALL problems by importance: serious first, then highest extraPaise
  problems.sort((a, b) => {
    const rankDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (rankDiff !== 0) return rankDiff;
    return b.extraPaise - a.extraPaise;
  });

  const extraPaise = problems.reduce((max, p) => Math.max(max, p.extraPaise), 0);
  const topProblem = problems[0];
  const severity: Severity = topProblem ? topProblem.severity : 'ok';

  let headline = 'All checked details look good';
  let headlineNote = 'no problems found in checked items';
  let shortSummary = 'Ready for approval';
  let comparisonTitle = 'Invoice total breakdown';
  let expectedLabel = 'Subtotal + tax';
  let expectedValue = formatPaise(extracted.subtotalPaise + effectiveTaxPaise, sym);
  let actualLabel = 'Invoice total';
  let actualValue = formatPaise(extracted.totalPaise, sym);

  const topPriceProblem = problems.find((p) => p.code === 'PRICE_OVERCHARGE');
  if (topPriceProblem && (!isInvoiceTotalWrong(problems) || topProblem?.code === 'PRICE_OVERCHARGE')) {
    const priceMatch = matchedOrder
      ? extracted.lineItems
          .map((li) => {
            const m = findOrderItemMatch(li.description, matchedOrder.items, confirmedItemMatches);
            if (!m) return null;
            const gap = li.unitPricePaise - m.item.unitPricePaise;
            const qty = new Decimal(li.qty || '0');
            const lost = qty.gt(0) && gap > 0 ? qty.times(gap).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber() : 0;
            return lost > 0
              ? {
                  desc: m.item.description,
                  orderUnitPaise: m.item.unitPricePaise,
                  billedUnitPaise: li.unitPricePaise,
                  lost,
                }
              : null;
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
          .sort((a, b) => b.lost - a.lost)[0]
      : null;

    if (priceMatch) {
      comparisonTitle = `Price check — ${priceMatch.desc}`;
      expectedLabel = 'Order price';
      expectedValue = formatPaise(priceMatch.orderUnitPaise, sym);
      actualLabel = 'Billed price';
      actualValue = formatPaise(priceMatch.billedUnitPaise, sym);
    }
  }

  if (topProblem) {
    headline = topProblem.title;
    headlineNote = topProblem.detail;
    shortSummary = topProblem.title;
    if (problems.length > 1) {
      headlineNote = `${topProblem.detail} (+${problems.length - 1} more ${problems.length - 1 === 1 ? 'issue' : 'issues'})`;
    }
  } else if (!matchedOrder) {
    headline = 'Price and delivery not checked';
    headlineNote = 'Add the purchase order and delivery records to compare prices and quantities';
    shortSummary = 'Price and delivery not checked';
  }

  const status: 'needs_check' | 'waiting_approval' =
    problems.length > 0 ? 'needs_check' : 'waiting_approval';

  // Supplier-facing email: ONLY problems the supplier can fix!
  // NEVER include review limits, AI warnings, fraud checks, duplicates, or saved bank details.
  const SUPPLIER_FIXABLE_CODES = new Set<VerificationProblem['code']>([
    'PRICE_OVERCHARGE',
    'ITEM_NOT_ON_ORDER',
    'ITEM_MATCH_UNCERTAIN',
    'QTY_EXCEEDS_RECEIVED',
    'QTY_EXCEEDS_ORDERED',
    'GST_AMOUNT_MISMATCH',
    'GST_RATE_DISALLOWED',
    'GST_RATE_ORDER_MISMATCH',
    'TAX_TYPE_MISMATCH',
    'TOTAL_MATH_MISMATCH',
    'SUBTOTAL_MISMATCH',
    'LINE_ITEM_MATH_ERROR',
    'INVALID_GSTIN',
    'MISSING_REQUIRED_FIELDS',
    'MISSING_LINE_DETAILS',
    'ORDER_SUPPLIER_MISMATCH',
  ]);
  const supplierProblems = problems.filter((p) => SUPPLIER_FIXABLE_CODES.has(p.code));
  const bankChangeCallNotice = hasBankIssue
    ? 'Do not email about a bank account change. Call the supplier on the saved phone number to confirm.'
    : '';

  const emailIssues = supplierProblems
    .map((p, idx) => `${idx + 1}. ${p.title}: ${p.detail}`)
    .join('\n');

  const emailDraft = emailIssues
    ? `Hi ${extracted.supplierName || 'Supplier'},\n\nWe checked invoice ${extracted.invoiceNumber || ''} (total ${formatPaise(extracted.totalPaise, sym)}) and found these items to correct:\n\n${emailIssues}\n\nPlease share a corrected invoice.\n\nThank you.`
    : hasBankIssue
      ? ''
      : `Hi ${extracted.supplierName || 'Supplier'},\n\nCould you please confirm the details on invoice ${extracted.invoiceNumber || ''} (total ${formatPaise(extracted.totalPaise, sym)})?\n\nThank you.`;

  return {
    status,
    severity,
    extraPaise,
    problems,
    checkedItems,
    notCheckedItems,
    headline,
    headlineNote,
    shortSummary,
    comparisonTitle,
    expectedLabel,
    expectedValue,
    actualLabel,
    actualValue,
    linkedOrderId: matchedOrder?.id || '',
    matchedSupplierId: matchedSupplier?.id || '',
    matchedAllocations,
    promptInjectionDetected,
    emailDraft: emailDraft.slice(0, 3000),
    bankChangeCallNotice: bankChangeCallNotice || undefined,
  };
}
