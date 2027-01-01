export type ThemeMode = 'clear' | 'genz';

export type ScreenName =
  | 'invoices'
  | 'checking'
  | 'result'
  | 'summary'
  | 'team'
  | 'settings'
  | 'unreadable';

export type Severity = 'ok' | 'check' | 'serious';

export type IssueType =
  | 'Price'
  | 'Quantity'
  | 'GST'
  | 'GSTIN'
  | 'Duplicate'
  | 'Bank change'
  | 'Math'
  | 'None';

export type InvoiceStatus = 'pending' | 'approved' | 'sent_back';

export type MemberRole = 'owner' | 'reviewer' | 'viewer';

export type SourceType = 'camera' | 'photo' | 'pdf';

export interface CheckItem {
  id: string;
  label: string;
  status: Severity;
  statusText: string;
  detail: string;
}

export interface NotCheckedItem {
  id: string;
  label: string;
  reason: string;
}

export interface InvoiceLineItem {
  description: string;
  qty: string;
  rate: string;
  amount: string;
  numericQty: number;
  numericRate: number;
  numericAmount: number;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  companyId: string;
  role: MemberRole | 'none';
  theme: ThemeMode;
}

export interface CompanySettings {
  roundingTolerance: number;
  priceTolerancePct: number;
  highValueThreshold: number;
  requireOwnerForBankChange: boolean;
  defaultGstRate: number;
}

export interface Company {
  id: string;
  name: string;
  ownerUid: string;
  gstin: string;
  roundingTolerance: number;
  priceTolerancePct: number;
  highValueThreshold: number;
  requireOwnerForBankChange: boolean;
  defaultGstRate: number;
}

export interface CompanyMember {
  uid: string;
  companyId: string;
  email: string;
  displayName: string;
  role: MemberRole;
  invitedBy: string;
  inviteId: string;
}

export interface TeamInvite {
  id: string;
  companyId: string;
  companyName: string;
  email: string;
  role: MemberRole;
  status: 'pending' | 'accepted' | 'revoked';
  createdBy: string;
}

export interface SupplierRecord {
  id: string;
  companyId: string;
  name: string;
  normalizedName: string;
  gstin: string;
  bankName: string;
  bankAccountLast4: string;
  bankAccountHash: string;
  bankIfsc: string;
  bankConfirmedBy: string;
  bankConfirmedNote: string;
}

export interface PurchaseOrder {
  id: string;
  companyId: string;
  poNumber: string;
  supplierName: string;
  normalizedSupplier: string;
  itemDescription: string;
  orderedQty: number;
  receivedQty: number;
  unitPrice: number;
  gstRate: number;
  createdBy: string;
}

export interface InvoiceRecord {
  id: string;
  companyId: string;
  uploadedBy: string;
  sourceType: SourceType;
  supplierName: string;
  normalizedSupplier: string;
  supplierGstin: string;
  invoiceNumber: string;
  normalizedInvoiceNumber: string;
  poNumber: string;
  invoiceDate: string;
  currencySymbol: string;
  subtotalAmount: number;
  taxAmount: number;
  taxRate: number;
  taxLabel: string;
  totalAmount: number;
  extraAmount: number;
  bankName: string;
  bankAccountLast4: string;
  bankAccountHash: string;
  bankIfsc: string;
  bankChangeConfirmed: boolean;
  severity: Severity;
  issueType: IssueType;
  shortSummary: string;
  headline: string;
  headlineNote: string;
  comparisonTitle: string;
  expectedLabel: string;
  expectedValue: string;
  actualLabel: string;
  actualValue: string;
  linkedOrderId: string;
  checkedItems: CheckItem[];
  notCheckedItems: NotCheckedItem[];
  lineItems: InvoiceLineItem[];
  emailDraft: string;
  status: InvoiceStatus;
  handledBy: string;
  createdAtMs?: number;
  sessionPreviewUrl?: string;
}

export interface ExtractedInvoiceData {
  readable: boolean;
  unreadableReason?: string;
  supplierName: string;
  supplierGstin: string;
  invoiceNumber: string;
  poNumber: string;
  invoiceDate: string;
  currencySymbol: string;
  subtotalAmount: number;
  taxAmount: number;
  taxRate: number;
  taxLabel: string;
  totalAmount: number;
  bankName: string;
  bankAccountLast4: string;
  bankAccountHash: string;
  bankIfsc: string;
  lineItems: InvoiceLineItem[];
}

export interface CheckingStep {
  id: string;
  label: string;
  doneStatus: Severity;
  doneText: string;
}

export const DEFAULT_COMPANY_SETTINGS: CompanySettings = {
  roundingTolerance: 2,
  priceTolerancePct: 0,
  highValueThreshold: 50000,
  requireOwnerForBankChange: true,
  defaultGstRate: 18,
};
