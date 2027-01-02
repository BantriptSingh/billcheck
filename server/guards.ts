import crypto from 'crypto';
import type { MemberRole } from '../shared/verification.js';

export const CHECKING_STUCK_MS = 3 * 60 * 1000; // 3 minutes

export class HttpGuardError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'HttpGuardError';
    this.statusCode = statusCode;
  }
}

export interface InvoiceStateSnapshot {
  status: string;
  archived?: boolean;
  updatedAt?: string;
  createdAt?: string;
}

export function assertInvoiceMutable(inv: InvoiceStateSnapshot): void {
  if (inv.archived) {
    throw new HttpGuardError(409, 'Archived invoices cannot be changed.');
  }
  if (inv.status === 'approved' || inv.status === 'sent_back') {
    throw new HttpGuardError(409, 'This invoice has already been decided and cannot be changed.');
  }
}

export function assertSendBackAllowed(inv: InvoiceStateSnapshot): void {
  assertInvoiceMutable(inv);
  if (inv.status === 'checking') {
    throw new HttpGuardError(409, 'Wait for invoice checking to finish before sending it back.');
  }
}

export function assertApprovalAuthorAllowed(params: {
  actorUid: string;
  actorRole: MemberRole;
  realMemberCount: number;
  uploadedBy: string;
  lastEditedBy?: string;
  editedByUids?: string[];
  reason: string;
}): { isSoloOwnerSelfApproval: boolean } {
  const { actorUid, actorRole, realMemberCount, uploadedBy, lastEditedBy, editedByUids, reason } = params;
  const isUploader = uploadedBy === actorUid;
  const isEditor =
    Boolean(lastEditedBy && lastEditedBy === actorUid) ||
    Boolean(Array.isArray(editedByUids) && editedByUids.includes(actorUid));

  if (!isUploader && !isEditor) {
    return { isSoloOwnerSelfApproval: false };
  }

  const isSoloOwner = actorRole === 'owner' && realMemberCount === 1;
  if (!isSoloOwner) {
    if (isEditor && !isUploader) {
      throw new HttpGuardError(
        403,
        'You edited this invoice, so a second team member must approve it.'
      );
    }
    throw new HttpGuardError(
      403,
      'You uploaded this invoice, so a second team member must approve it.'
    );
  }

  if (reason.trim().length < 5) {
    throw new HttpGuardError(
      400,
      'Please enter a short reason (at least 5 characters) for solo-owner approval.'
    );
  }

  return { isSoloOwnerSelfApproval: true };
}

export function assertBankConfirmAuthorAllowed(params: {
  actorUid: string;
  actorRole: MemberRole;
  requireOwnerForBankChange: boolean;
  realMemberCount: number;
  uploadedBy: string;
  lastEditedBy?: string;
  editedByUids?: string[];
}): { isSoloOwnerSelfConfirm: boolean } {
  const {
    actorUid,
    actorRole,
    requireOwnerForBankChange,
    realMemberCount,
    uploadedBy,
    lastEditedBy,
    editedByUids,
  } = params;

  if (requireOwnerForBankChange && actorRole !== 'owner') {
    throw new HttpGuardError(403, 'A company owner must confirm this bank account change.');
  }

  const isUploader = uploadedBy === actorUid;
  const isEditor =
    Boolean(lastEditedBy && lastEditedBy === actorUid) ||
    Boolean(Array.isArray(editedByUids) && editedByUids.includes(actorUid));

  if (!isUploader && !isEditor) {
    return { isSoloOwnerSelfConfirm: false };
  }

  const isSoloOwner = actorRole === 'owner' && realMemberCount === 1;
  if (!isSoloOwner) {
    throw new HttpGuardError(
      403,
      'A second team member must confirm this bank account before it can be saved.'
    );
  }

  return { isSoloOwnerSelfConfirm: true };
}

export function isInvoiceCheckingStuck(inv: InvoiceStateSnapshot, nowMs = Date.now()): boolean {
  if (inv.status !== 'checking') return false;
  const stamp = inv.updatedAt || inv.createdAt || '';
  const ts = Date.parse(stamp);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts > CHECKING_STUCK_MS;
}

export function normalizeRequestKey(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/[^a-zA-Z0-9._:-]/g, '').slice(0, 128);
}

export function buildUploadCheckLockKey(
  fileFingerprint: string,
  requestKey?: string
): { fileLockKey: string; requestLockKey: string } {
  const cleanFp = String(fileFingerprint || '').trim();
  const fileHash = crypto.createHash('sha256').update(cleanFp).digest('hex').slice(0, 32);
  const cleanReq = normalizeRequestKey(requestKey);
  const requestHash = cleanReq
    ? crypto.createHash('sha256').update(cleanReq).digest('hex').slice(0, 32)
    : '';
  return {
    fileLockKey: `up_${fileHash}`,
    requestLockKey: requestHash ? `chk_${requestHash}` : '',
  };
}

/**
 * In-memory idempotency helper used by unit tests to verify concurrent double-tap behavior.
 */
export function createInMemoryIdempotencyStore() {
  const entries = new Map<string, Promise<unknown>>();
  return {
    async run<T>(key: string, fn: () => Promise<T>): Promise<{ replayed: boolean; result: T }> {
      if (entries.has(key)) {
        const result = (await entries.get(key)) as T;
        return { replayed: true, result };
      }
      const p = fn();
      entries.set(key, p);
      try {
        const result = await p;
        return { replayed: false, result };
      } catch (err) {
        entries.delete(key);
        throw err;
      }
    },
  };
}

/**
 * In-memory upload-check coordinator mirroring the Firestore transaction lock on BOTH
 * file fingerprint and requestKey so double taps and repeated uploads only run once.
 */
export function createUploadCheckCoordinator() {
  const byFile = new Map<string, Promise<unknown>>();
  const byRequest = new Map<string, Promise<unknown>>();
  return {
    async acquireAndRun<T>(fileFingerprint: string, requestKey: string, fn: () => Promise<T>): Promise<T> {
      const { fileLockKey, requestLockKey } = buildUploadCheckLockKey(fileFingerprint, requestKey);
      if (byFile.has(fileLockKey)) {
        return (await byFile.get(fileLockKey)) as T;
      }
      if (requestLockKey && byRequest.has(requestLockKey)) {
        return (await byRequest.get(requestLockKey)) as T;
      }
      const p = fn();
      byFile.set(fileLockKey, p);
      if (requestLockKey) {
        byRequest.set(requestLockKey, p);
      }
      try {
        return await p;
      } catch (err) {
        byFile.delete(fileLockKey);
        if (requestLockKey) byRequest.delete(requestLockKey);
        throw err;
      }
    },
  };
}
