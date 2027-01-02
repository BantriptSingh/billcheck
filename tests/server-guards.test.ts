import assert from 'node:assert/strict';
import fs from 'node:fs';
import JSZip from 'jszip';
import { getIsolatedTestDbConfig } from './test-db-guard';
import {
  FileValidationError,
  MAX_INVOICE_FILE_BYTES,
  validateInvoiceBuffer,
} from '../server/fileValidation';
import {
  HttpGuardError,
  assertApprovalAuthorAllowed,
  assertBankConfirmAuthorAllowed,
  assertInvoiceMutable,
  assertSendBackAllowed,
  buildUploadCheckLockKey,
  createUploadCheckCoordinator,
  isInvoiceCheckingStuck,
  CHECKING_STUCK_MS,
  createInMemoryIdempotencyStore,
} from '../server/guards';
import {
  MissingServerSecretError,
  getAdminApp,
  hmacBankAccount,
} from '../server/firebaseAdmin';

getIsolatedTestDbConfig();

async function buildSampleXlsxBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="Invoice" sheetId="1"/></sheets></workbook>'
  );
  zip.file(
    'xl/sharedStrings.xml',
    '<?xml version="1.0" encoding="UTF-8"?><sst><si><t>Supplier</t></si><si><t>Apex Hardware</t></si><si><t>Total</t></si></sst>'
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    '<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1180</v></c></row></sheetData></worksheet>'
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function buildSampleDocxBuffer(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  );
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Invoice INV-777 Apex Hardware Total 1180</w:t></w:r></w:p></w:body></w:document>'
  );
  return zip.generateAsync({ type: 'nodebuffer' });
}

async function run() {
  // 1. Wrong file type must throw HTTP 400 (FileValidationError), never generic 500
  await assert.rejects(
    () => validateInvoiceBuffer(Buffer.from('not an image or pdf at all')),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 400,
    'Wrong file type must return 400'
  );

  // 2. Oversized file (> 3 MB) must throw HTTP 413
  assert.equal(MAX_INVOICE_FILE_BYTES, 3 * 1024 * 1024);
  await assert.rejects(
    () => validateInvoiceBuffer(Buffer.alloc(3 * 1024 * 1024 + 1)),
    (err: unknown) => err instanceof FileValidationError && err.statusCode === 413,
    'File over 3 MB must return 413'
  );

  // 3. Server reads .xlsx, .csv, and .docx safely
  const xlsxBuf = await buildSampleXlsxBuffer();
  const parsedXlsx = await validateInvoiceBuffer(xlsxBuf, { fileName: 'invoice.xlsx' });
  assert.equal(parsedXlsx.kind, 'text');
  assert.ok(parsedXlsx.extractedText?.includes('Apex Hardware'));
  assert.ok(parsedXlsx.extractedText?.includes('1180'));

  const parsedCsv = await validateInvoiceBuffer(
    Buffer.from('Item,Qty,Price\nSteel Bolt,10,100\n', 'utf8'),
    { fileName: 'invoice.csv', declaredMimeType: 'text/csv' }
  );
  assert.equal(parsedCsv.kind, 'text');
  assert.ok(parsedCsv.extractedText?.includes('Steel Bolt,10,100'));

  const docxBuf = await buildSampleDocxBuffer();
  const parsedDocx = await validateInvoiceBuffer(docxBuf, { fileName: 'invoice.docx' });
  assert.equal(parsedDocx.kind, 'text');
  assert.ok(parsedDocx.extractedText?.includes('INV-777'));

  // 4. Missing required secrets fail loudly with MissingServerSecretError (NO fallback bank secret!)
  const prevBankSecret = process.env.BANK_HMAC_SECRET;
  const prevSaJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  try {
    delete process.env.BANK_HMAC_SECRET;
    assert.throws(
      () => hmacBankAccount('123456789012'),
      (err: unknown) => err instanceof MissingServerSecretError && err.secretName === 'BANK_HMAC_SECRET',
      'Missing BANK_HMAC_SECRET must fail with clear MissingServerSecretError (no fallback secret)'
    );

    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    assert.throws(
      () => getAdminApp(),
      (err: unknown) =>
        err instanceof MissingServerSecretError && err.secretName === 'FIREBASE_SERVICE_ACCOUNT_JSON',
      'Missing FIREBASE_SERVICE_ACCOUNT_JSON must fail with clear MissingServerSecretError'
    );
  } finally {
    if (prevBankSecret !== undefined) process.env.BANK_HMAC_SECRET = prevBankSecret;
    else delete process.env.BANK_HMAC_SECRET;
    if (prevSaJson !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevSaJson;
    else delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  }

  // 5. /api/bank/hmac must NOT exist anywhere in server/app.ts
  const serverAppSrc = fs.readFileSync('server/app.ts', 'utf8');
  assert.ok(
    !serverAppSrc.includes('/api/bank/hmac'),
    '/api/bank/hmac must be removed; bank accounts are hashed only inside server actions'
  );

  // 6. Decided/archived invoices are locked inside transactions
  assert.throws(() => assertInvoiceMutable({ status: 'approved', archived: false }), /already been decided/i);
  assert.throws(() => assertInvoiceMutable({ status: 'sent_back', archived: false }), /already been decided/i);
  assert.throws(() => assertInvoiceMutable({ status: 'needs_check', archived: true }), /archived/i);
  assert.doesNotThrow(() => assertInvoiceMutable({ status: 'needs_check', archived: false }));

  // 7. send-back is NOT allowed while checking
  assert.throws(() => assertSendBackAllowed({ status: 'checking', archived: false }), /checking/i);
  assert.throws(() => assertSendBackAllowed({ status: 'approved', archived: false }), /already been decided/i);
  assert.doesNotThrow(() => assertSendBackAllowed({ status: 'needs_check', archived: false }));

  // 8. Uploader and editor approval guards (real member count + solo owner exception with reason)
  assert.throws(
    () =>
      assertApprovalAuthorAllowed({
        actorUid: 'u1',
        actorRole: 'owner',
        realMemberCount: 2,
        uploadedBy: 'u1',
        reason: 'Valid reason here',
      }),
    (err: unknown) => err instanceof HttpGuardError && err.statusCode === 403,
    'Uploader cannot approve when another team member exists'
  );
  assert.throws(
    () =>
      assertApprovalAuthorAllowed({
        actorUid: 'u2',
        actorRole: 'owner',
        realMemberCount: 2,
        uploadedBy: 'u1',
        lastEditedBy: 'u2',
        editedByUids: ['u2'],
        reason: 'Valid reason here',
      }),
    (err: unknown) => err instanceof HttpGuardError && err.statusCode === 403,
    'Anyone who edited an invoice cannot approve it when another member exists'
  );
  assert.throws(
    () =>
      assertApprovalAuthorAllowed({
        actorUid: 'u1',
        actorRole: 'owner',
        realMemberCount: 1,
        uploadedBy: 'u1',
        reason: 'ok',
      }),
    (err: unknown) => err instanceof HttpGuardError && err.statusCode === 400,
    'Solo owner self-approval requires a reason of at least 5 characters'
  );
  assert.deepEqual(
    assertApprovalAuthorAllowed({
      actorUid: 'u1',
      actorRole: 'owner',
      realMemberCount: 1,
      uploadedBy: 'u1',
      lastEditedBy: 'u1',
      editedByUids: ['u1'],
      reason: 'Verified against signed delivery slip',
    }),
    { isSoloOwnerSelfApproval: true },
    'Solo owner (realMemberCount === 1) with reason may approve own/edited invoice'
  );
  assert.throws(
    () =>
      assertApprovalAuthorAllowed({
        actorUid: 'u1',
        actorRole: 'reviewer',
        realMemberCount: 1,
        uploadedBy: 'u1',
        reason: 'Verified against signed delivery slip',
      }),
    (err: unknown) => err instanceof HttpGuardError && err.statusCode === 403,
    'Only an owner can use the solo-member approval exception'
  );
  assert.throws(
    () =>
      assertBankConfirmAuthorAllowed({
        actorUid: 'u1',
        actorRole: 'owner',
        requireOwnerForBankChange: true,
        realMemberCount: 2,
        uploadedBy: 'u1',
      }),
    (err: unknown) => err instanceof HttpGuardError && err.statusCode === 403,
    'Bank change requires a second team member when team has >1 member'
  );

  // 9. Invoices stuck in checking > 3 minutes are detected as stuck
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

  // 10. Double-tap idempotency prevents duplicate creation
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

  // 11. Firebase Storage is removed and firestore.rules denies all browser writes except user theme
  assert.equal(fs.existsSync('storage.rules'), false, 'storage.rules must be removed (no Firebase Storage)');
  const firestoreRules = fs.readFileSync('firestore.rules', 'utf8');
  assert.ok(
    /match \/companies\/\{companyId\}[\s\S]*allow list, create, update, delete: if false;/.test(firestoreRules),
    'firestore.rules must deny all browser writes on companies/{companyId}'
  );
  assert.ok(
    /match \/invoices\/\{invoiceId\}[\s\S]*allow create, update, delete: if false;/.test(firestoreRules),
    'firestore.rules must deny all browser writes on companies/{companyId}/invoices/*'
  );
  assert.ok(
    firestoreRules.includes("hasOnly(['theme', 'updatedAt'])"),
    'firestore.rules must allow browser write only for user display theme'
  );

  // 12. Vercel uses single api/index.ts with /api/(.*) rewrite
  const vercelCfg = JSON.parse(fs.readFileSync('vercel.json', 'utf8')) as {
    rewrites?: Array<{ source: string; destination: string }>;
  };
  assert.equal(fs.existsSync('api/index.ts'), true, 'api/index.ts must exist');
  assert.equal(fs.existsSync('api/[...slug].ts'), false, 'api/[...slug].ts must be removed');
  assert.ok(
    vercelCfg.rewrites?.some((r) => r.source === '/api/(.*)' && r.destination === '/api/index'),
    'vercel.json must rewrite /api/(.*) to /api/index'
  );

  // 13. Double-tap upload / repeated file fingerprint creates only ONE invoice and uses AI quota ONCE
  const coordinator = createUploadCheckCoordinator();
  let aiCalls = 0;
  let invoicesCreated = 0;
  const fingerprint = 'sha256-sample-file-fingerprint-1';
  const lockA = buildUploadCheckLockKey(fingerprint, 'req-1');
  const lockSameFileDifferentKey = buildUploadCheckLockKey(fingerprint, 'req-2');
  assert.equal(
    lockA.fileLockKey,
    lockSameFileDifferentKey.fileLockKey,
    'Same file fingerprint must share the same upload lock even with a different request key'
  );
  assert.notEqual(lockA.requestLockKey, lockSameFileDifferentKey.requestLockKey);

  const checkAttempt = async (reqKey: string) =>
    coordinator.acquireAndRun(fingerprint, reqKey, async () => {
      aiCalls += 1;
      invoicesCreated += 1;
      return { invoiceId: `inv-${invoicesCreated}` };
    });

  const [r1, r2, r3] = await Promise.all([
    checkAttempt('req-1'),
    checkAttempt('req-1'),
    checkAttempt('req-2'),
  ]);
  assert.equal(invoicesCreated, 1, 'Double tap and repeated file must only create one invoice');
  assert.equal(aiCalls, 1, 'AI limit / Gemini call must only happen once per uploaded file');
  assert.equal(r1.invoiceId, r2.invoiceId);
  assert.equal(r1.invoiceId, r3.invoiceId);

  console.log('ALL SERVER GUARD TESTS PASSED (13/13)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
