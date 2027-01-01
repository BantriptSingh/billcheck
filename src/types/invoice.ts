import type {
  CheckingStepRecord,
  CompanySettingsV2,
  InvoiceLineItemV2,
  InvoiceStatusV2,
  InvoiceV2,
  MemberRole,
  OrderDeliveryV2,
  OrderItemV2,
  OrderV2,
  Severity,
  SourceType,
  SupplierV2,
  VerificationProblem,
} from '../../shared/verification';

export { DEFAULT_COMPANY_SETTINGS, OFFICIAL_GST_RATES_INDIA } from '../../shared/verification';

export type ThemeMode = 'clear' | 'genz';

export type ScreenName =
  | 'invoices'
  | 'payments'
  | 'suppliers'
  | 'summary'
  | 'checking'
  | 'result'
  | 'team'
  | 'settings'
  | 'unreadable';

export type {
  CheckingStepRecord,
  CompanySettingsV2,
  InvoiceLineItemV2,
  InvoiceStatusV2,
  InvoiceV2,
  MemberRole,
  OrderDeliveryV2,
  OrderItemV2,
  OrderV2,
  Severity,
  SourceType,
  SupplierV2,
  VerificationProblem,
};

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  companyId: string;
  role: MemberRole | 'none';
  theme: ThemeMode;
}

export interface Company extends CompanySettingsV2 {
  id: string;
  name: string;
  ownerUid: string;
  gstin: string;
  memberCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CompanyMember {
  uid: string;
  companyId: string;
  email: string;
  displayName: string;
  role: MemberRole;
  invitedBy: string;
  inviteId: string;
  joinedAt?: string;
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

export interface InvoiceRecord extends InvoiceV2 {
  fileMimeType?: string;
  fileSizeBytes?: number;
  pageCount?: number;
  bankConfirmedBy?: string;
  bankConfirmedAt?: string;
  decidedAt?: string;
  sessionPreviewUrl?: string;
}
