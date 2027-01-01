import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getIsolatedTestDbConfig } from './test-db-guard';
import { FileValidationError, validateInvoiceBuffer } from '../server/fileValidation';
import {
  assertInvoiceMutable,
  assertSendBackAllowed,
  buildUploadCheckLockKey,
  createUploadCheckCoordinator,
  isInvoiceCheckingStuck,
  CHECKING_STUCK_MS,
  createInMemoryIdempotencyStore,
} from '../server/guards';
import { assertValidCompanyStoragePath } from '../server/fileValidation';

getIsolatedTestDbConfig();

async function run() {
  // 1. Wrong file type must throw HTTP 400 (FileValidationError), never generic 500
  await assert.rejects(
    () => validateInvoiceBuffer(Buffer.from('not an image or pdf at all')),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 400,
    'Wrong file type must return 400'
  );

  // 2. Oversized file (> 10 MB) must throw HTTP 413
  await assert.rejects(
    () => validateInvoiceBuffer(Buffer.alloc(10 * 1024 * 1024 + 1)),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 413,
    'File over 10 MB must return 413'
  );

  // 3. Decided/archived invoices are locked inside transactions
  assert.throws(() => assertInvoiceMutable({ status: 'approved', archived: false }), /already been decided/i);
  assert.throws(() => assertInvoiceMutable({ status: 'sent_back', archived: false }), /already been decided/i);
  assert.throws(() => assertInvoiceMutable({ status: 'needs_check', archived: true }), /archived/i);
  assert.doesNotThrow(() => assertInvoiceMutable({ status: 'needs_check', archived: false }));

  // 4. send-back is NOT allowed while checking
  assert.throws(() => assertSendBackAllowed({ status: 'checking', archived: false }), /checking/i);
  assert.throws(() => assertSendBackAllowed({ status: 'approved', archived: false }), /already been decided/i);
  assert.doesNotThrow(() => assertSendBackAllowed({ status: 'needs_check', archived: false }));

  // 5. Invoices stuck in checking > 3 minutes are detected as stuck
  const now = Date.parse('2026-04-15T12:05:00.000Z');
  assert.equal(CHECKING_STUCK_MS, 3 * 60 * 1000);
  assert.equal(
    isInvoiceCheckingStuck({ status: 'checking', updatedAt: '2026-04-15T12:01:59.000Z' }, now),
    true
  );
  assert.equal(
    isInvoiceCheckingStuck({ status: 'checking', updatedAt: '2026-04-15T12:03:00.000Z' }, now),
    false
  );
  assert.equal(
    isInvoiceCheckingStuck({ status: 'needs_check', updatedAt: '2026-04-15T11:00:00.000Z' }, now),
    false
  );

  // 6. Double-tap idempotency prevents duplicate creation
  const store = createInMemoryIdempotencyStore();
  let createCalls = 0;
  const runOnce = async (key: string) =>
    store.run(key, async () => {
      createCalls += 1;
      return { id: `ord-${createCalls}` };
    });
  const [first, second] = await Promise.all([runOnce('req-abc'), runOnce('req-abc')]);
  assert.equal(createCalls, 1, 'Double tap with same request key must only create once');
  assert.equal(first.result.id, second.result.id);

  // 7. storage.rules denies ALL direct browser access (no (default) Firestore lookup!)
  const storageRules = fs.readFileSync('storage.rules', 'utf8');
  assert.ok(!storageRules.includes('databases/(default)'), 'storage.rules must not reference (default) Firestore DB');
  assert.ok(/allow\s+read,\s*write:\s*if\s*false/.test(storageRules), 'storage.rules must deny all direct browser access');

  // 8. Vercel uses single api/index.ts with /api/(.*) rewrite (not api/[...slug].ts)
  const vercelCfg = JSON.parse(fs.readFileSync('vercel.json', 'utf8')) as {
    rewrites?: Array<{ source: string; destination: string }>;
  };
  assert.equal(fs.existsSync('api/index.ts'), true, 'api/index.ts must exist');
  assert.equal(fs.existsSync('api/[...slug].ts'), false, 'api/[...slug].ts must be removed');
  assert.ok(
    vercelCfg.rewrites?.some((r) => r.source === '/api/(.*)' && r.destination === '/api/index'),
    'vercel.json must rewrite /api/(.*) to /api/index'
  );

  // 9. Double-tap upload / repeated storagePath creates only ONE invoice and uses AI quota ONCE
  const coordinator = createUploadCheckCoordinator();
  let aiCalls = 0;
  let invoicesCreated = 0;
  const storagePath = 'companies/co-a/invoices/up-1/bill.jpg';
  const lockA = buildUploadCheckLockKey(storagePath, 'req-1');
  const lockSameFileDifferentKey = buildUploadCheckLockKey(storagePath, 'req-2');
  assert.equal(
    lockA.storageLockKey,
    lockSameFileDifferentKey.storageLockKey,
    'Same storagePath must share the same upload lock even with a different request key'
  );
  assert.notEqual(lockA.requestLockKey, lockSameFileDifferentKey.requestLockKey);

  const checkAttempt = async (reqKey: string) =>
    coordinator.acquireAndRun(storagePath, reqKey, async () => {
      aiCalls += 1;
      invoicesCreated += 1;
      return { invoiceId: `inv-${invoicesCreated}` };
    });

  const [r1, r2, r3] = await Promise.all([
    checkAttempt('req-1'),
    checkAttempt('req-1'),
    checkAttempt('req-2'),
  ]);
  assert.equal(invoicesCreated, 1, 'Double tap and repeated storagePath must only create one invoice');
  assert.equal(aiCalls, 1, 'AI limit / Gemini call must only happen once per uploaded file');
  assert.equal(r1.invoiceId, r2.invoiceId);
  assert.equal(r1.invoiceId, r3.invoiceId);

  // 10. Company A vs Company B storagePath isolation
  assert.doesNotThrow(() =>
    assertValidCompanyStoragePath('co-a', 'companies/co-a/invoices/up-1/bill.jpg')
  );
  assert.throws(
    () => assertValidCompanyStoragePath('co-a', 'companies/co-b/invoices/up-1/bill.jpg'),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 403,
    'Company A must never access Company B invoice files'
  );
  assert.throws(
    () => assertValidCompanyStoragePath('co-a', 'companies/co-a/../co-b/invoices/up-1/bill.jpg'),
    FileValidationError,
    'Path traversal between companies must be rejected'
  );

  console.log('ALL SERVER GUARD TESTS PASSED (10/10)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
