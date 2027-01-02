import crypto from 'crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';

export type AuditAction =
  | 'COMPANY_CREATED'
  | 'INVITE_CREATED'
  | 'INVITE_ACCEPTED'
  | 'INVITE_REVOKED'
  | 'MEMBER_ROLE_UPDATED'
  | 'MEMBER_REMOVED'
  | 'SETTINGS_UPDATED'
  | 'ORDER_CREATED'
  | 'DELIVERY_RECORDED'
  | 'INVOICE_UPLOADED'
  | 'INVOICE_CHECKED'
  | 'INVOICE_CHECK_FAILED'
  | 'INVOICE_CHECK_TIMED_OUT'
  | 'INVOICE_EDITED'
  | 'INVOICE_RECHECKED'
  | 'ITEM_MATCH_CONFIRMED'
  | 'INVOICE_APPROVED'
  | 'INVOICE_SOLO_APPROVED'
  | 'INVOICE_SENT_BACK'
  | 'INVOICE_ARCHIVED'
  | 'INVOICE_PAID'
  | 'INVOICE_DUE_DATE_UPDATED'
  | 'BANK_CONFIRMED'
  | 'SUPPLIER_CREATED'
  | 'SUPPLIER_UPDATED'
  | 'SUPPLIERS_MERGED';

export interface AuditEntryInput {
  companyId: string;
  actorUid: string;
  action: AuditAction;
  targetType: 'company' | 'invite' | 'member' | 'order' | 'delivery' | 'invoice' | 'supplier' | 'settings';
  targetId: string;
  summary: string; // Never include raw bank numbers, tokens, or secrets
}

export function writeAuditLogInTx(
  tx: Transaction,
  db: Firestore,
  entry: AuditEntryInput
): void {
  const id = `aud-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const ref = db.collection('companies').doc(entry.companyId).collection('auditLogs').doc(id);
  tx.set(ref, {
    id,
    companyId: entry.companyId,
    actorUid: entry.actorUid,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary.slice(0, 300),
    createdAt: new Date().toISOString(),
  });
}

export async function writeAuditLog(db: Firestore, entry: AuditEntryInput): Promise<void> {
  const id = `aud-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await db
    .collection('companies')
    .doc(entry.companyId)
    .collection('auditLogs')
    .doc(id)
    .set({
      id,
      companyId: entry.companyId,
      actorUid: entry.actorUid,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      summary: entry.summary.slice(0, 300),
      createdAt: new Date().toISOString(),
    });
}
