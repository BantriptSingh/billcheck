import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import JSZip from 'jszip';
import type { Firestore } from 'firebase-admin/firestore';
import { getIsolatedTestDbConfig } from './test-db-guard';
import { createApiApp } from '../server/app';
import type { VerifiedUser } from '../server/firebaseAdmin';
import type { ExtractedInvoiceV2 } from '../shared/verification';

getIsolatedTestDbConfig();

// ---------------------------------------------------------------------------
// Strict In-Memory Firestore (enforces read-before-write in transactions,
// tx.create conflict, tx.update missing-doc error, where/orderBy/startAfter/limit)
// ---------------------------------------------------------------------------

type DocMap = Map<string, Record<string, unknown>>;

function deepClone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

class FakeDocSnapshot {
  constructor(
    public readonly id: string,
    public readonly ref: FakeDocRef,
    private readonly _data: Record<string, unknown> | undefined
  ) {}
  get exists(): boolean {
    return this._data !== undefined;
  }
  data(): Record<string, unknown> | undefined {
    return this._data ? deepClone(this._data) : undefined;
  }
}

class FakeQuerySnapshot {
  constructor(public readonly docs: FakeDocSnapshot[]) {}
  get size(): number {
    return this.docs.length;
  }
  get empty(): boolean {
    return this.docs.length === 0;
  }
}

class FakeDocRef {
  constructor(
    private readonly store: DocMap,
    public readonly path: string
  ) {}

  get id(): string {
    const parts = this.path.split('/');
    return parts[parts.length - 1];
  }

  collection(name: string): FakeCollectionRef {
    return new FakeCollectionRef(this.store, `${this.path}/${name}`);
  }

  async get(): Promise<FakeDocSnapshot> {
    const d = this.store.get(this.path);
    return new FakeDocSnapshot(this.id, this, d);
  }

  async set(data: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void> {
    if (opts?.merge && this.store.has(this.path)) {
      this.store.set(this.path, { ...this.store.get(this.path)!, ...deepClone(data) });
    } else {
      this.store.set(this.path, deepClone(data));
    }
  }

  async update(patch: Record<string, unknown>): Promise<void> {
    const existing = this.store.get(this.path);
    if (!existing) throw new Error(`NOT_FOUND: ${this.path}`);
    this.store.set(this.path, { ...existing, ...deepClone(patch) });
  }

  async delete(): Promise<void> {
    this.store.delete(this.path);
  }
}

interface FilterClause {
  field: string;
  op: string;
  value: unknown;
}

class FakeQuery {
  constructor(
    protected readonly store: DocMap,
    protected readonly colPath: string,
    protected readonly filters: FilterClause[] = [],
    protected readonly orderSpec: { field: string; dir: 'asc' | 'desc' } | null = null,
    protected readonly startAfterSnap: FakeDocSnapshot | null = null,
    protected readonly limitCount: number | null = null
  ) {}

  where(field: string, op: string, value: unknown): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colPath,
      [...this.filters, { field, op, value }],
      this.orderSpec,
      this.startAfterSnap,
      this.limitCount
    );
  }

  orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colPath,
      this.filters,
      { field, dir },
      this.startAfterSnap,
      this.limitCount
    );
  }

  startAfter(snap: FakeDocSnapshot): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colPath,
      this.filters,
      this.orderSpec,
      snap,
      this.limitCount
    );
  }

  limit(n: number): FakeQuery {
    return new FakeQuery(
      this.store,
      this.colPath,
      this.filters,
      this.orderSpec,
      this.startAfterSnap,
      n
    );
  }

  async get(): Promise<FakeQuerySnapshot> {
    const prefix = `${this.colPath}/`;
    const prefixDepth = this.colPath.split('/').length + 1;
    let items: FakeDocSnapshot[] = [];

    for (const [docPath, data] of this.store.entries()) {
      if (!docPath.startsWith(prefix)) continue;
      if (docPath.split('/').length !== prefixDepth) continue;

      let match = true;
      for (const f of this.filters) {
        const val = data[f.field];
        if (f.op === '==' && val !== f.value) match = false;
      }
      if (match) {
        const ref = new FakeDocRef(this.store, docPath);
        items.push(new FakeDocSnapshot(ref.id, ref, data));
      }
    }

    if (this.orderSpec) {
      const { field, dir } = this.orderSpec;
      items.sort((a, b) => {
        const av = String(a.data()?.[field] ?? '');
        const bv = String(b.data()?.[field] ?? '');
        return dir === 'desc' ? bv.localeCompare(av) : av.localeCompare(bv);
      });
    }

    if (this.startAfterSnap) {
      const idx = items.findIndex((d) => d.id === this.startAfterSnap!.id);
      if (idx >= 0) items = items.slice(idx + 1);
    }

    if (this.limitCount !== null) {
      items = items.slice(0, this.limitCount);
    }

    return new FakeQuerySnapshot(items);
  }
}

class FakeCollectionRef extends FakeQuery {
  constructor(store: DocMap, colPath: string) {
    super(store, colPath);
  }

  doc(id?: string): FakeDocRef {
    const docId = id || `auto_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    return new FakeDocRef(this.store, `${this.colPath}/${docId}`);
  }
}

class FakeTransaction {
  private hasWritten = false;
  private ops: Array<() => void> = [];

  constructor(private readonly store: DocMap) {}

  async get(target: FakeDocRef | FakeQuery): Promise<FakeDocSnapshot | FakeQuerySnapshot> {
    if (this.hasWritten) {
      throw new Error('Firestore transactions require all reads to be executed before all writes.');
    }
    return target.get();
  }

  create(ref: FakeDocRef, data: Record<string, unknown>): this {
    this.hasWritten = true;
    this.ops.push(() => {
      if (this.store.has(ref.path)) {
        throw new Error(`ALREADY_EXISTS: ${ref.path}`);
      }
      this.store.set(ref.path, deepClone(data));
    });
    return this;
  }

  set(ref: FakeDocRef, data: Record<string, unknown>, opts?: { merge?: boolean }): this {
    this.hasWritten = true;
    this.ops.push(() => {
      if (opts?.merge && this.store.has(ref.path)) {
        this.store.set(ref.path, { ...this.store.get(ref.path)!, ...deepClone(data) });
      } else {
        this.store.set(ref.path, deepClone(data));
      }
    });
    return this;
  }

  update(ref: FakeDocRef, patch: Record<string, unknown>): this {
    this.hasWritten = true;
    this.ops.push(() => {
      const existing = this.store.get(ref.path);
      if (!existing) throw new Error(`NOT_FOUND: ${ref.path}`);
      this.store.set(ref.path, { ...existing, ...deepClone(patch) });
    });
    return this;
  }

  delete(ref: FakeDocRef): this {
    this.hasWritten = true;
    this.ops.push(() => {
      this.store.delete(ref.path);
    });
    return this;
  }

  commit(): void {
    // Atomic commit via snapshot rollback on failure
    const backup = new Map<string, Record<string, unknown>>();
    for (const [k, v] of this.store.entries()) backup.set(k, deepClone(v));
    try {
      for (const op of this.ops) op();
    } catch (err) {
      this.store.clear();
      for (const [k, v] of backup.entries()) this.store.set(k, v);
      throw err;
    }
  }
}

function createFakeFirestore() {
  const store: DocMap = new Map();
  const db = {
    collection(name: string) {
      return new FakeCollectionRef(store, name);
    },
    async runTransaction<T>(fn: (tx: FakeTransaction) => Promise<T>): Promise<T> {
      const tx = new FakeTransaction(store);
      const res = await fn(tx);
      tx.commit();
      return res;
    },
  };
  return { db: db as unknown as Firestore, store };
}

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------

const USERS: Record<string, VerifiedUser> = {
  owner: { uid: 'uid-owner', email: 'owner@acme.in', name: 'Owner One' },
  reviewer: { uid: 'uid-reviewer', email: 'reviewer@acme.in', name: 'Reviewer Two' },
  viewer: { uid: 'uid-viewer', email: 'viewer@acme.in', name: 'Viewer Three' },
  outsider: { uid: 'uid-outsider', email: 'stranger@other.in', name: 'Outsider' },
};

function makeExtracted(overrides: Partial<ExtractedInvoiceV2> = {}): ExtractedInvoiceV2 {
  return {
    readable: true,
    supplierName: 'Apex Hardware Pvt Ltd',
    supplierGstin: '27AABCU9603R1ZN',
    invoiceNumber: 'INV-2026-001',
    poNumber: 'PO-100',
    invoiceDate: '2026-12-28',
    dueDate: '2027-01-15',
    currencySymbol: '₹',
    placeOfSupplyStateCode: '27',
    lineItems: [
      {
        description: 'Steel Bolt',
        qty: '10',
        unitPricePaise: 10000,
        amountPaise: 100000,
        gstRate: 18,
      },
    ],
    subtotalPaise: 100000,
    cgstPaise: 9000,
    sgstPaise: 9000,
    igstPaise: 0,
    taxPaise: 18000,
    taxRate: 18,
    totalPaise: 118000,
    bankName: 'HDFC Bank',
    bankAccountNumber: '123456789012',
    bankIfsc: 'HDFC0001234',
    suspiciousInstructions: [],
    ...overrides,
  };
}

async function makeXlsxBase64(label: string): Promise<string> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="Invoice" sheetId="1"/></sheets></workbook>'
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8"?><sst><si><t>${label}</t></si></sst>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'
  );
  return (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64');
}

async function makeDocxBase64(text: string): Promise<string> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
  );
  return (await zip.generateAsync({ type: 'nodebuffer' })).toString('base64');
}

async function run() {
  const { db, store } = createFakeFirestore();
  let nextExtracted: ExtractedInvoiceV2 = makeExtracted();
  let geminiCallCount = 0;

  const app = createApiApp({
    getDb: () => db,
    checkCoreSecrets: () => {},
    getMissingSecrets: () => [],
    hasGeminiKey: () => true,
    verifyUser: async (authHeader) => {
      if (!authHeader || !authHeader.startsWith('Bearer ')) throw new Error('UNAUTHORIZED');
      const token = authHeader.slice('Bearer '.length).trim();
      const user = USERS[token];
      if (!user) throw new Error('UNAUTHORIZED');
      return user;
    },
    hashBankAccount: (raw) => {
      const norm = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
      if (!norm) return { last4: '', hmac: '' };
      return {
        last4: norm.slice(-4),
        hmac: crypto.createHmac('sha256', 'unit-test-hmac-secret').update(norm).digest('hex'),
      };
    },
    extractBinary: async () => {
      geminiCallCount += 1;
      return nextExtracted;
    },
    extractText: async () => {
      geminiCallCount += 1;
      return nextExtracted;
    },
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  async function api(
    method: string,
    path: string,
    opts: { user?: keyof typeof USERS; body?: unknown; idemKey?: string } = {}
  ) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.user) headers.Authorization = `Bearer ${opts.user}`;
    if (opts.idemKey) headers['Idempotency-Key'] = opts.idemKey;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, data };
  }

  try {
    // 1. Health, 401 guard, removed /api/bank/hmac
    const health = await api('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.configured, true);

    const noAuth = await api('GET', '/api/me');
    assert.equal(noAuth.status, 401);

    const removedHmac = await api('POST', '/api/bank/hmac', { user: 'owner', body: { account: '1234' } });
    assert.equal(removedHmac.status, 404);

    // 2. GET /api/me (new user)
    const meNew = await api('GET', '/api/me', { user: 'owner' });
    assert.equal(meNew.status, 200);
    assert.equal(meNew.data.company, null);

    // 3. POST /api/companies + idempotency double-tap
    const co1 = await api('POST', '/api/companies', {
      user: 'owner',
      idemKey: 'co-req-1',
      body: { name: 'Acme Traders', gstin: '27AABCU9603R1ZN', theme: 'clear' },
    });
    assert.equal(co1.status, 201);
    const companyId = (co1.data.company as { id: string }).id;
    assert.ok(companyId.startsWith('co-'));

    const co1Replay = await api('POST', '/api/companies', {
      user: 'owner',
      idemKey: 'co-req-1',
      body: { name: 'Acme Traders', gstin: '27AABCU9603R1ZN', theme: 'clear' },
    });
    assert.equal(co1Replay.status, 201);
    assert.equal((co1Replay.data.company as { id: string }).id, companyId);

    const coDup = await api('POST', '/api/companies', {
      user: 'owner',
      idemKey: 'co-req-2',
      body: { name: 'Second Company', gstin: '' },
    });
    assert.equal(coDup.status, 409);

    // 4. PATCH /api/companies/:id/settings
    const setRes = await api('PATCH', `/api/companies/${companyId}/settings`, {
      user: 'owner',
      body: { roundingTolerancePaise: 200, dailyAiLimitPerUser: 10, dailyAiLimitPerCompany: 20 },
    });
    assert.equal(setRes.status, 200);
    assert.equal((setRes.data.company as { roundingTolerancePaise: number }).roundingTolerancePaise, 200);

    // 5. Solo owner flow BEFORE anyone else joins (realMemberCount === 1)
    nextExtracted = makeExtracted({
      invoiceNumber: 'SOLO-001',
      poNumber: '',
      lineItems: [
        {
          description: 'Copper Cable',
          qty: '20',
          unitPricePaise: 10000,
          amountPaise: 200000,
          gstRate: 18,
        },
      ],
      subtotalPaise: 200000,
      cgstPaise: 18000,
      sgstPaise: 18000,
      taxPaise: 36000,
      totalPaise: 236000,
    });
    const soloUpload = await api('POST', '/api/invoices/check', {
      user: 'owner',
      idemKey: 'solo-upload-1',
      body: {
        companyId,
        fileBase64: Buffer.from('Supplier,Total\nApex Hardware,1180\n').toString('base64'),
        fileName: 'solo.csv',
        declaredMimeType: 'text/csv',
        sourceType: 'spreadsheet',
        previewDataUrl: '',
      },
    });
    assert.equal(soloUpload.status, 201);
    const soloInv = soloUpload.data.invoice as { id: string; previewSaved: boolean; invoiceDate: string };
    assert.equal(soloInv.previewSaved, false);
    assert.equal(soloInv.invoiceDate, '2026-12-28');

    // Solo owner MUST provide reason >= 5 chars to self-approve
    const soloApproveNoReason = await api('POST', `/api/invoices/${soloInv.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'ok' },
    });
    assert.equal(soloApproveNoReason.status, 400);

    // Solo owner confirms first-time bank account, then approves with reason
    const soloBankConfirm = await api('POST', `/api/invoices/${soloInv.id}/confirm-bank`, {
      user: 'owner',
      body: { companyId, note: 'Called supplier director on saved number' },
    });
    assert.equal(soloBankConfirm.status, 200);

    const soloApproveOk = await api('POST', `/api/invoices/${soloInv.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'Solo owner checked signed bill' },
    });
    assert.equal(soloApproveOk.status, 200);
    assert.equal((soloApproveOk.data.invoice as { status: string }).status, 'approved');

    // Cannot approve already decided invoice again
    const soloApproveTwice = await api('POST', `/api/invoices/${soloInv.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'Try again' },
    });
    assert.equal(soloApproveTwice.status, 409);

    // 6. Due date + Mark Paid on approved invoice
    const dueRes = await api('POST', `/api/invoices/${soloInv.id}/due-date`, {
      user: 'owner',
      body: { companyId, dueDate: '2027-01-20' },
    });
    assert.equal(dueRes.status, 200);
    assert.equal((dueRes.data.invoice as { dueDate: string }).dueDate, '2027-01-20');

    const paidRes = await api('POST', `/api/invoices/${soloInv.id}/mark-paid`, {
      user: 'owner',
      body: { companyId, paidAt: '2027-01-19', paymentReference: 'UTR99887766' },
    });
    assert.equal(paidRes.status, 200);
    assert.equal((paidRes.data.invoice as { paymentReference: string }).paymentReference, 'UTR99887766');

    const dueAfterPaid = await api('POST', `/api/invoices/${soloInv.id}/due-date`, {
      user: 'owner',
      body: { companyId, dueDate: '2027-01-25' },
    });
    assert.equal(dueAfterPaid.status, 409);

    // 7. Invites, Accept, Revoke, Role updates, Outsider blocked
    const revInvite = await api('POST', '/api/invites', {
      user: 'owner',
      idemKey: 'inv-rev-1',
      body: { companyId, email: 'reviewer@acme.in', role: 'reviewer' },
    });
    assert.equal(revInvite.status, 201);
    const revInviteId = (revInvite.data.invite as { id: string }).id;

    // Replay same invite idempotency key returns same invite
    const revInviteReplay = await api('POST', '/api/invites', {
      user: 'owner',
      idemKey: 'inv-rev-1',
      body: { companyId, email: 'reviewer@acme.in', role: 'reviewer' },
    });
    assert.equal((revInviteReplay.data.invite as { id: string }).id, revInviteId);

    // Wrong email cannot accept
    const wrongAccept = await api('POST', `/api/invites/${revInviteId}/accept`, {
      user: 'outsider',
      body: { theme: 'clear' },
    });
    assert.equal(wrongAccept.status, 403);

    // Reviewer accepts invite -> realMemberCount is now 2!
    const revAccept = await api('POST', `/api/invites/${revInviteId}/accept`, {
      user: 'reviewer',
      body: { theme: 'genz' },
    });
    assert.equal(revAccept.status, 200);

    // Invite viewer & accept -> realMemberCount is 3!
    const viewInvite = await api('POST', '/api/invites', {
      user: 'owner',
      body: { companyId, email: 'viewer@acme.in', role: 'viewer' },
    });
    assert.equal(viewInvite.status, 201);
    const viewAccept = await api('POST', `/api/invites/${(viewInvite.data.invite as { id: string }).id}/accept`, {
      user: 'viewer',
      body: { theme: 'clear' },
    });
    assert.equal(viewAccept.status, 200);

    // Create & revoke an extra invite
    const extraInv = await api('POST', '/api/invites', {
      user: 'owner',
      body: { companyId, email: 'temp@acme.in', role: 'viewer' },
    });
    const revokeRes = await api('POST', `/api/invites/${(extraInv.data.invite as { id: string }).id}/revoke`, {
      user: 'owner',
      body: { companyId },
    });
    assert.equal(revokeRes.status, 200);

    // Cannot demote the only owner; reviewer cannot update settings; viewer cannot upload
    const demoteLastOwner = await api('PATCH', `/api/companies/${companyId}/members/uid-owner`, {
      user: 'owner',
      body: { role: 'reviewer' },
    });
    assert.equal(demoteLastOwner.status, 400);

    const revSettings = await api('PATCH', `/api/companies/${companyId}/settings`, {
      user: 'reviewer',
      body: { name: 'Hacked' },
    });
    assert.equal(revSettings.status, 403);

    const viewerUpload = await api('POST', '/api/invoices/check', {
      user: 'viewer',
      body: {
        companyId,
        fileBase64: Buffer.from('Item,Total\nX,100\n').toString('base64'),
        fileName: 'viewer.csv',
        declaredMimeType: 'text/csv',
        sourceType: 'spreadsheet',
      },
    });
    assert.equal(viewerUpload.status, 403);

    // 8. Orders + uniqueOrders lock + Deliveries + Idempotency
    const ordRes = await api('POST', '/api/orders', {
      user: 'owner',
      idemKey: 'ord-100',
      body: {
        companyId,
        poNumber: 'PO-100',
        supplierName: 'Apex Hardware Pvt Ltd',
        supplierGstin: '27AABCU9603R1ZN',
        items: [
          {
            itemId: 'item-bolt',
            description: 'Steel Bracket',
            orderedQty: '10',
            unitPricePaise: 10000,
            gstRate: 18,
          },
        ],
        deliveredItems: [{ itemId: 'item-bolt', deliveredQty: '6' }],
      },
    });
    assert.equal(ordRes.status, 201);
    const orderId = (ordRes.data.order as { id: string }).id;

    // Duplicate PO for same supplier blocked 409
    const dupOrd = await api('POST', '/api/orders', {
      user: 'owner',
      idemKey: 'ord-100-dup',
      body: {
        companyId,
        poNumber: 'PO-100',
        supplierName: 'Apex Hardware Pvt Ltd',
        supplierGstin: '27AABCU9603R1ZN',
        items: [
          {
            itemId: 'item-bolt',
            description: 'Steel Bracket',
            orderedQty: '10',
            unitPricePaise: 10000,
            gstRate: 18,
          },
        ],
        deliveredItems: [],
      },
    });
    assert.equal(dupOrd.status, 409);

    // Record second delivery (6 + 4 = 10 delivered)
    const delRes = await api('POST', `/api/orders/${orderId}/deliveries`, {
      user: 'reviewer',
      idemKey: 'del-2',
      body: {
        companyId,
        receivedDate: '2026-12-27',
        items: [{ itemId: 'item-bolt', deliveredQty: '4' }],
      },
    });
    assert.equal(delRes.status, 201);

    // 9. Upload .xlsx invoice as reviewer with uncertain item name ("Steel brackets") + changed bank account + missing invoice number!
    const xlsxB64 = await makeXlsxBase64('Apex Hardware Invoice');
    nextExtracted = makeExtracted({
      invoiceNumber: '', // missing initially!
      poNumber: '',
      lineItems: [
        {
          description: 'Steel brackets', // singular/plural uncertain match!
          qty: '10',
          unitPricePaise: 10000,
          amountPaise: 100000,
          gstRate: 18,
        },
      ],
      bankAccountNumber: '999988887777', // changed bank!
    });

    const geminiBefore = geminiCallCount;
    const xlsxCheck = await api('POST', '/api/invoices/check', {
      user: 'reviewer',
      idemKey: 'xlsx-1',
      body: {
        companyId,
        fileBase64: xlsxB64,
        fileName: 'bill.xlsx',
        sourceType: 'spreadsheet',
        previewDataUrl: '',
      },
    });
    assert.equal(xlsxCheck.status, 201);
    assert.equal(geminiCallCount, geminiBefore + 1);
    const inv2 = xlsxCheck.data.invoice as { id: string; problems: Array<{ code: string }> };
    assert.ok(inv2.problems.some((p) => p.code === 'BANK_ACCOUNT_CHANGED'));

    // Double-tap same file deduplicates without calling Gemini again!
    const xlsxReplay = await api('POST', '/api/invoices/check', {
      user: 'reviewer',
      idemKey: 'xlsx-1-second-tap',
      body: {
        companyId,
        fileBase64: xlsxB64,
        fileName: 'bill.xlsx',
        sourceType: 'spreadsheet',
        previewDataUrl: '',
      },
    });
    assert.equal(xlsxReplay.status, 200);
    assert.equal(xlsxReplay.data.deduplicated, true);
    assert.equal(geminiCallCount, geminiBefore + 1);

    // Link order -> detects ITEM_MATCH_UNCERTAIN
    const linkRes = await api('POST', `/api/invoices/${inv2.id}/link-order`, {
      user: 'reviewer',
      body: { companyId, orderId },
    });
    assert.equal(linkRes.status, 200);
    assert.ok(
      ((linkRes.data.invoice as { problems: Array<{ code: string }> }).problems || []).some(
        (p) => p.code === 'ITEM_MATCH_UNCERTAIN'
      )
    );

    // Confirm uncertain item match
    const matchRes = await api('POST', `/api/invoices/${inv2.id}/confirm-item-match`, {
      user: 'reviewer',
      body: { companyId, invoiceItemDesc: 'Steel brackets', orderItemId: 'item-bolt' },
    });
    assert.equal(matchRes.status, 200);
    assert.ok(
      !((matchRes.data.invoice as { problems: Array<{ code: string }> }).problems || []).some(
        (p) => p.code === 'ITEM_MATCH_UNCERTAIN'
      )
    );

    // Approve refuses because invoice number is missing!
    const approveNoNum = await api('POST', `/api/invoices/${inv2.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'Trying without number' },
    });
    assert.equal(approveNoNum.status, 400);
    assert.match(String(approveNoNum.data.error), /invoice number/i);

    // Reviewer edits invoice to add invoiceNumber -> reviewer is both uploader AND editor
    const editRes = await api('POST', `/api/invoices/${inv2.id}/edit`, {
      user: 'reviewer',
      body: {
        companyId,
        supplierName: 'Apex Hardware Pvt Ltd',
        supplierGstin: '27AABCU9603R1ZN',
        invoiceNumber: 'INV-2026-002',
        invoiceDate: '2026-12-28',
        dueDate: '2027-01-15',
        poNumber: 'PO-100',
        subtotalPaise: 100000,
        cgstPaise: 9000,
        sgstPaise: 9000,
        igstPaise: 0,
        taxPaise: 18000,
        taxRate: 18,
        totalPaise: 118000,
        lineItems: [
          {
            description: 'Steel brackets',
            qty: '10',
            unitPricePaise: 10000,
            amountPaise: 100000,
            gstRate: 18,
          },
        ],
      },
    });
    assert.equal(editRes.status, 200);
    assert.equal((editRes.data.invoice as { lastEditedBy: string }).lastEditedBy, 'uid-reviewer');

    // Approve refuses because bank account change is NOT confirmed yet!
    const approveUnconfirmedBank = await api('POST', `/api/invoices/${inv2.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'Trying before bank confirm' },
    });
    assert.equal(approveUnconfirmedBank.status, 409);
    assert.match(String(approveUnconfirmedBank.data.error), /bank/i);

    // Reviewer (uploader) CANNOT confirm bank change (must be second person + owner!)
    const selfBankConfirm = await api('POST', `/api/invoices/${inv2.id}/confirm-bank`, {
      user: 'reviewer',
      body: { companyId, note: 'I uploaded it myself' },
    });
    assert.equal(selfBankConfirm.status, 403);

    // Owner (second person!) confirms bank change
    const ownerBankConfirm = await api('POST', `/api/invoices/${inv2.id}/confirm-bank`, {
      user: 'owner',
      body: { companyId, note: 'Verified new HDFC account by phone callback' },
    });
    assert.equal(ownerBankConfirm.status, 200);
    assert.equal(
      (ownerBankConfirm.data.invoice as { status: string }).status,
      'waiting_approval',
      `Expected waiting_approval, got problems: ${JSON.stringify((ownerBankConfirm.data.invoice as { problems?: unknown }).problems)}`
    );

    // Reviewer (uploader/editor) CANNOT approve own invoice when team has >1 member
    const selfApproveBlocked = await api('POST', `/api/invoices/${inv2.id}/approve`, {
      user: 'reviewer',
      body: { companyId, reason: 'Trying to approve my own upload' },
    });
    assert.equal(selfApproveBlocked.status, 403);

    // Owner (second person!) approves -> updates billedQty on order & creates uniqueApprovals lock!
    const ownerApprove = await api('POST', `/api/invoices/${inv2.id}/approve`, {
      user: 'owner',
      body: { companyId, reason: '' },
    });
    assert.equal(ownerApprove.status, 200);
    assert.equal((ownerApprove.data.invoice as { status: string }).status, 'approved');

    // Verify order billedQty updated to '10'
    const storedOrder = store.get(`companies/${companyId}/orders/${orderId}`) as {
      items: Array<{ billedQty: string }>;
    };
    assert.equal(storedOrder.items[0].billedQty, '10');

    // 10. Upload .docx invoice billing MORE than remaining order qty (10 already billed!) -> approve refuses!
    const docxB64 = await makeDocxBase64('Invoice INV-2026-003 for PO-100');
    nextExtracted = makeExtracted({
      invoiceNumber: 'INV-2026-003',
      poNumber: 'PO-100',
      bankAccountNumber: '999988887777',
      lineItems: [
        {
          description: 'Steel Bracket',
          qty: '1',
          unitPricePaise: 10000,
          amountPaise: 10000,
          gstRate: 18,
        },
      ],
      subtotalPaise: 10000,
      cgstPaise: 900,
      sgstPaise: 900,
      taxPaise: 1800,
      totalPaise: 11800,
    });
    const docxCheck = await api('POST', '/api/invoices/check', {
      user: 'reviewer',
      body: {
        companyId,
        fileBase64: docxB64,
        fileName: 'bill.docx',
        sourceType: 'document',
      },
    });
    assert.equal(docxCheck.status, 201);
    const inv3Id = (docxCheck.data.invoice as { id: string }).id;

    // Approve refuses because billed quantity exceeds remaining ordered/delivered quantity!
    const overQtyApprove = await api('POST', `/api/invoices/${inv3Id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'Even with a reason this must be blocked' },
    });
    assert.equal(overQtyApprove.status, 409);
    assert.match(String(overQtyApprove.data.error), /exceeds/i);

    // Send back inv3 succeeds; archiving decided inv3 is refused 409
    const sendBackRes = await api('POST', `/api/invoices/${inv3Id}/send-back`, {
      user: 'owner',
      body: { companyId, emailDraft: 'Please correct billed quantity.' },
    });
    assert.equal(sendBackRes.status, 200);
    assert.equal((sendBackRes.data.invoice as { status: string }).status, 'sent_back');

    const archiveDecided = await api('POST', `/api/invoices/${inv3Id}/archive`, {
      user: 'owner',
      body: { companyId },
    });
    assert.equal(archiveDecided.status, 409);

    // 11. Editor cannot approve even if someone else uploaded it!
    const csvEditorB64 = Buffer.from('Item,Qty,Price\nNut,5,100\n').toString('base64');
    nextExtracted = makeExtracted({
      invoiceNumber: 'INV-2026-004',
      poNumber: '',
      bankAccountNumber: '999988887777',
    });
    const inv4Res = await api('POST', '/api/invoices/check', {
      user: 'reviewer',
      body: {
        companyId,
        fileBase64: csvEditorB64,
        fileName: 'inv4.csv',
        declaredMimeType: 'text/csv',
        sourceType: 'spreadsheet',
      },
    });
    assert.equal(inv4Res.status, 201);
    const inv4Id = (inv4Res.data.invoice as { id: string }).id;

    // Owner edits inv4 (even though reviewer uploaded it)
    const ownerEditInv4 = await api('POST', `/api/invoices/${inv4Id}/edit`, {
      user: 'owner',
      body: {
        companyId,
        supplierName: 'Apex Hardware Pvt Ltd',
        supplierGstin: '27AABCU9603R1ZN',
        invoiceNumber: 'INV-2026-004-FIXED',
        invoiceDate: '2026-12-28',
        dueDate: '2027-01-20',
        poNumber: '',
        subtotalPaise: 100000,
        cgstPaise: 9000,
        sgstPaise: 9000,
        igstPaise: 0,
        taxPaise: 18000,
        taxRate: 18,
        totalPaise: 118000,
        lineItems: [
          { description: 'Steel Bolt', qty: '10', unitPricePaise: 10000, amountPaise: 100000, gstRate: 18 },
        ],
      },
    });
    assert.equal(ownerEditInv4.status, 200);

    // Owner CANNOT approve inv4 because owner edited it!
    const editorApproveBlocked = await api('POST', `/api/invoices/${inv4Id}/approve`, {
      user: 'owner',
      body: { companyId, reason: 'I edited it' },
    });
    assert.equal(editorApproveBlocked.status, 403);
    assert.match(String(editorApproveBlocked.data.error), /edited/i);

    // Owner CAN archive open inv4 (reviewer cannot)
    const revArchive = await api('POST', `/api/invoices/${inv4Id}/archive`, {
      user: 'reviewer',
      body: { companyId },
    });
    assert.equal(revArchive.status, 403);
    const ownerArchive = await api('POST', `/api/invoices/${inv4Id}/archive`, {
      user: 'owner',
      body: { companyId },
    });
    assert.equal(ownerArchive.status, 200);

    // 12. Stuck-checking > 3 min lazily marked "Could not finish checking" on GET /api/companies/:id/invoices
    const stuckId = 'inv-stuck-001';
    store.set(`companies/${companyId}/invoices/${stuckId}`, {
      id: stuckId,
      companyId,
      uploadedBy: 'uid-owner',
      status: 'checking',
      archived: false,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });
    const listRes = await api('GET', `/api/companies/${companyId}/invoices?limit=25`, { user: 'owner' });
    assert.equal(listRes.status, 200);
    const listed = listRes.data.invoices as Array<{ id: string; status: string; headline: string }>;
    const stuckOut = listed.find((i) => i.id === stuckId);
    assert.ok(stuckOut);
    assert.equal(stuckOut!.status, 'needs_check');
    assert.equal(stuckOut!.headline, 'Could not finish checking');

    // 13. Supplier contact create/update & supplier merge
    const supA = await api('POST', '/api/suppliers/contact', {
      user: 'owner',
      body: {
        companyId,
        name: 'Bharat Steel Traders',
        gstin: '27AAACB1234F1Z5',
        phone: '+91 98200 11111',
      },
    });
    assert.equal(supA.status, 200);
    const supAId = (supA.data.supplier as { id: string }).id;

    const supB = await api('POST', '/api/suppliers/contact', {
      user: 'reviewer',
      body: {
        companyId,
        name: 'M/s Bharat Steel Trader',
        gstin: '',
        phone: '+91 98200 22222',
      },
    });
    assert.equal(supB.status, 200);
    const supBId = (supB.data.supplier as { id: string }).id;

    // Reviewer cannot merge suppliers (owner-only)
    const revMerge = await api('POST', '/api/suppliers/merge', {
      user: 'reviewer',
      body: { companyId, primaryId: supAId, duplicateId: supBId },
    });
    assert.equal(revMerge.status, 403);

    const ownerMerge = await api('POST', '/api/suppliers/merge', {
      user: 'owner',
      body: { companyId, primaryId: supAId, duplicateId: supBId },
    });
    assert.equal(ownerMerge.status, 200);
    assert.equal(
      (store.get(`companies/${companyId}/suppliers/${supBId}`) as { mergedIntoSupplierId: string })
        .mergedIntoSupplierId,
      supAId
    );

    // Re-merging already merged supplier fails 409
    const mergeAgain = await api('POST', '/api/suppliers/merge', {
      user: 'owner',
      body: { companyId, primaryId: supAId, duplicateId: supBId },
    });
    assert.equal(mergeAgain.status, 409);

    // 14. Remove member & verify audit trail exists for mutations
    const rmViewer = await api('DELETE', `/api/companies/${companyId}/members/uid-viewer`, {
      user: 'owner',
    });
    assert.equal(rmViewer.status, 200);

    const auditCount = Array.from(store.keys()).filter((k) =>
      k.startsWith(`companies/${companyId}/auditLogs/`)
    ).length;
    assert.ok(auditCount >= 15, `Expected comprehensive audit trail (>=15 entries), got ${auditCount}`);

    console.log(`ALL BACKEND E2E ROUTE TESTS PASSED (24 routes exercised, ${auditCount} audit logs verified)`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
