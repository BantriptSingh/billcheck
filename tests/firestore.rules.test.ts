/**
 * Firestore Security Rules Tests (Emulator ONLY).
 * Run with: npm run test:rules
 * NEVER runs against the live billcheck-64bf9 database.
 */
import fs from 'fs';
import path from 'path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { getIsolatedTestDbConfig } from './test-db-guard';

let testEnv: RulesTestEnvironment;

async function setup() {
  const testCfg = getIsolatedTestDbConfig();
  if (!testCfg.emulatorHost) {
    throw new Error(
      'SAFETY BLOCK: FIRESTORE_EMULATOR_HOST is not set. Run via `npm run test:rules` (firebase emulators:exec).'
    );
  }

  const [host, portStr] = testCfg.emulatorHost.split(':');
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

  testEnv = await initializeTestEnvironment({
    projectId: testCfg.projectId,
    firestore: {
      host,
      port: Number(portStr) || 8080,
      rules,
    },
  });

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'users/owner-a'), {
      uid: 'owner-a',
      email: 'owner@companya.test',
      displayName: 'Owner A',
      companyId: 'co-a',
      role: 'owner',
      theme: 'clear',
    });
    await setDoc(doc(db, 'users/reviewer-a'), {
      uid: 'reviewer-a',
      email: 'reviewer@companya.test',
      displayName: 'Reviewer A',
      companyId: 'co-a',
      role: 'reviewer',
      theme: 'clear',
    });
    await setDoc(doc(db, 'companies/co-a'), {
      id: 'co-a',
      name: 'Company A',
      ownerUid: 'owner-a',
      gstin: '27AAAAA0000A1Z5',
    });
    await setDoc(doc(db, 'companies/co-a/members/owner-a'), {
      uid: 'owner-a',
      companyId: 'co-a',
      role: 'owner',
      email: 'owner@companya.test',
    });
    await setDoc(doc(db, 'companies/co-a/members/reviewer-a'), {
      uid: 'reviewer-a',
      companyId: 'co-a',
      role: 'reviewer',
      email: 'reviewer@companya.test',
    });
    await setDoc(doc(db, 'companies/co-a/suppliers/sup-1'), {
      id: 'sup-1',
      companyId: 'co-a',
      name: 'Acme Traders',
      bankAccountLast4: '1234',
      bankAccountHmac: 'hmac-abc',
    });
    await setDoc(doc(db, 'companies/co-a/orders/ord-1'), {
      id: 'ord-1',
      companyId: 'co-a',
      poNumber: 'PO-1',
      supplierName: 'Acme Traders',
    });
    await setDoc(doc(db, 'companies/co-a/invoices/inv-1'), {
      id: 'inv-1',
      companyId: 'co-a',
      uploadedBy: 'reviewer-a',
      status: 'needs_check',
      totalPaise: 10000,
      problems: [{ code: 'PRICE_OVERCHARGE', severity: 'serious', title: 'Overcharge' }],
      bankAccountLast4: '1234',
      bankAccountHmac: 'hmac-abc',
      bankChangeConfirmed: false,
    });
    await setDoc(doc(db, 'companies/co-a/auditLogs/aud-1'), {
      id: 'aud-1',
      companyId: 'co-a',
      actorUid: 'owner-a',
      action: 'COMPANY_CREATED',
      summary: 'Created company',
    });

    // Second company for cross-tenant isolation tests
    await setDoc(doc(db, 'companies/co-b'), {
      id: 'co-b',
      name: 'Company B',
      ownerUid: 'owner-b',
    });
    await setDoc(doc(db, 'companies/co-b/members/owner-b'), {
      uid: 'owner-b',
      companyId: 'co-b',
      role: 'owner',
      email: 'owner@companyb.test',
    });
    await setDoc(doc(db, 'companies/co-b/invoices/inv-b1'), {
      id: 'inv-b1',
      companyId: 'co-b',
      status: 'waiting_approval',
      totalPaise: 50000,
    });
  });
}

async function runTests() {
  await setup();

  const ownerA = testEnv
    .authenticatedContext('owner-a', { email: 'owner@companya.test', email_verified: true })
    .firestore();
  const reviewerA = testEnv
    .authenticatedContext('reviewer-a', { email: 'reviewer@companya.test', email_verified: true })
    .firestore();
  const ownerB = testEnv
    .authenticatedContext('owner-b', { email: 'owner@companyb.test', email_verified: true })
    .firestore();
  const unauth = testEnv.unauthenticatedContext().firestore();

  // 1. Member reads own company data; cannot read another company; unauthenticated denied
  await assertSucceeds(getDoc(doc(ownerA, 'companies/co-a')));
  await assertSucceeds(getDoc(doc(reviewerA, 'companies/co-a/invoices/inv-1')));
  await assertFails(getDoc(doc(ownerA, 'companies/co-b')));
  await assertFails(getDoc(doc(ownerA, 'companies/co-b/invoices/inv-b1')));
  await assertFails(getDoc(doc(ownerB, 'companies/co-a/invoices/inv-1')));
  await assertFails(getDoc(doc(unauth, 'companies/co-a')));

  // 2. Member CANNOT approve an invoice directly from the browser
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/invoices/inv-1'), {
      status: 'approved',
      decisionBy: 'owner-a',
    })
  );
  await assertFails(
    updateDoc(doc(reviewerA, 'companies/co-a/invoices/inv-1'), {
      status: 'approved',
    })
  );

  // 3. Member CANNOT edit problems directly from the browser
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/invoices/inv-1'), {
      problems: [],
      status: 'waiting_approval',
    })
  );

  // 4. Member CANNOT change bank details directly on invoice or supplier
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/invoices/inv-1'), {
      bankChangeConfirmed: true,
      bankAccountHmac: 'forged-hmac',
      bankAccountLast4: '9999',
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/suppliers/sup-1'), {
      bankAccountHmac: 'forged-hmac',
      bankAccountLast4: '9999',
    })
  );

  // 5. Member CANNOT create, update, or delete orders directly from the browser
  await assertFails(
    setDoc(doc(ownerA, 'companies/co-a/orders/ord-new'), {
      id: 'ord-new',
      companyId: 'co-a',
      poNumber: 'PO-999',
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/orders/ord-1'), {
      poNumber: 'PO-TAMPERED',
    })
  );
  await assertFails(deleteDoc(doc(ownerA, 'companies/co-a/orders/ord-1')));

  // 6. Member CANNOT create, edit, or delete audit logs directly from the browser
  await assertFails(
    setDoc(doc(ownerA, 'companies/co-a/auditLogs/aud-fake'), {
      id: 'aud-fake',
      companyId: 'co-a',
      actorUid: 'owner-a',
      action: 'INVOICE_APPROVED',
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'companies/co-a/auditLogs/aud-1'), {
      summary: 'Tampered',
    })
  );
  await assertFails(deleteDoc(doc(ownerA, 'companies/co-a/auditLogs/aud-1')));

  // 7. Member CANNOT tamper with company settings, members, or server-only lock collections
  await assertFails(updateDoc(doc(ownerA, 'companies/co-a'), { name: 'Hacked' }));
  await assertFails(updateDoc(doc(ownerA, 'companies/co-a/members/reviewer-a'), { role: 'owner' }));
  await assertFails(getDoc(doc(ownerA, 'companies/co-a/uniqueApprovals/lock-1')));

  // 8. Signed-in user CAN update ONLY their own display theme ('clear' | 'genz')
  await assertSucceeds(
    updateDoc(doc(ownerA, 'users/owner-a'), {
      theme: 'genz',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'users/owner-a'), {
      theme: 'invalid-theme',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'users/owner-a'), {
      companyId: 'co-b',
      role: 'owner',
      updatedAt: serverTimestamp(),
    })
  );
  await assertFails(
    updateDoc(doc(ownerA, 'users/reviewer-a'), {
      theme: 'genz',
      updatedAt: serverTimestamp(),
    })
  );

  // 9. Removed member immediately loses read access
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await deleteDoc(doc(ctx.firestore(), 'companies/co-a/members/reviewer-a'));
  });
  await assertFails(getDoc(doc(reviewerA, 'companies/co-a')));
  await assertFails(getDoc(doc(reviewerA, 'companies/co-a/invoices/inv-1')));

  await testEnv.cleanup();
  console.log('ALL FIRESTORE RULES EMULATOR TESTS PASSED.');
}

runTests().catch(async (err) => {
  console.error('FIRESTORE RULES TEST FAILED:', err);
  if (testEnv) await testEnv.cleanup();
  process.exit(1);
});
