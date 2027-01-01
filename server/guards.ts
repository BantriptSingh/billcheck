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
