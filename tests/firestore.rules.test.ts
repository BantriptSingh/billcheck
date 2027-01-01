import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

async function main() {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: 'billcheck-rules-test',
    firestore: { rules },
  });

  try {
    // Seed fixtures bypassing security rules (simulates server firebase-admin writes)
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      await setDoc(doc(db, 'companies', 'co-a'), { id: 'co-a', name: 'Company A' });
      await setDoc(doc(db, 'companies', 'co-b'), { id: 'co-b', name: 'Company B' });
      await setDoc(doc(db, 'companies', 'co-a', 'members', 'uid-a-owner'), { uid: 'uid-a-owner', role: 'owner' });
      await setDoc(doc(db, 'companies', 'co-a', 'members', 'uid-a-reviewer'), { uid: 'uid-a-reviewer', role: 'reviewer' });
      await setDoc(doc(db, 'companies', 'co-a', 'members', 'uid-a-viewer'), { uid: 'uid-a-viewer', role: 'viewer' });
      await setDoc(doc(db, 'companies', 'co-b', 'members', 'uid-b-owner'), { uid: 'uid-b-owner', role: 'owner' });
      await setDoc(doc(db, 'companies', 'co-a', 'invoices', 'inv-a1'), { id: 'inv-a1', totalPaise: 10000 });
      await setDoc(doc(db, 'companies', 'co-b', 'invoices', 'inv-b1'), { id: 'inv-b1', totalPaise: 20000 });
      await setDoc(doc(db, 'companies', 'co-a', 'auditLogs', 'log-1'), { id: 'log-1', action: 'UPLOAD' });
      await setDoc(doc(db, 'users', 'uid-a-viewer'), {
        uid: 'uid-a-viewer',
        email: 'viewer@a.test',
        displayName: 'Viewer',
        companyId: 'co-a',
        role: 'viewer',
        theme: 'clear',
      });
    });

    const viewerA = testEnv.authenticatedContext('uid-a-viewer', { email_verified: true, email: 'viewer@a.test' });
    const reviewerA = testEnv.authenticatedContext('uid-a-reviewer', { email_verified: true, email: 'rev@a.test' });
    const ownerA = testEnv.authenticatedContext('uid-a-owner', { email_verified: true, email: 'owner@a.test' });
    const ownerB = testEnv.authenticatedContext('uid-b-owner', { email_verified: true, email: 'owner@b.test' });
    const removed = testEnv.authenticatedContext('uid-removed', { email_verified: true, email: 'old@a.test' });

    // Reads: company A members can read only company A
    await assertSucceeds(getDoc(doc(viewerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));
    await assertSucceeds(getDoc(doc(reviewerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));
    await assertSucceeds(getDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));

    // Cross-company isolation: A cannot read B, B cannot read A
    await assertFails(getDoc(doc(ownerA.firestore(), 'companies', 'co-b', 'invoices', 'inv-b1')));
    await assertFails(getDoc(doc(ownerB.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));

    // Removed member cannot read company A
    await assertFails(getDoc(doc(removed.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));

    // Deny ALL browser writes to company data (must go through server firebase-admin APIs)
    await assertFails(setDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-new'), { id: 'inv-new' }));
    await assertFails(updateDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1'), { totalPaise: 1 }));
    await assertFails(deleteDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1')));
    await assertFails(updateDoc(doc(reviewerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1'), { totalPaise: 1 }));
    await assertFails(updateDoc(doc(viewerA.firestore(), 'companies', 'co-a', 'invoices', 'inv-a1'), { totalPaise: 1 }));

    // Audit logs are strictly read-only for members and immutable for everyone
    await assertSucceeds(getDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'auditLogs', 'log-1')));
    await assertFails(updateDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'auditLogs', 'log-1'), { action: 'TAMPER' }));
    await assertFails(deleteDoc(doc(ownerA.firestore(), 'companies', 'co-a', 'auditLogs', 'log-1')));

    // Exception: user MAY update ONLY their own theme
    await assertSucceeds(updateDoc(doc(viewerA.firestore(), 'users', 'uid-a-viewer'), { theme: 'genz' }));
    await assertFails(updateDoc(doc(viewerA.firestore(), 'users', 'uid-a-viewer'), { role: 'owner' }));
    await assertFails(updateDoc(doc(ownerB.firestore(), 'users', 'uid-a-viewer'), { theme: 'genz' }));

    // Verify assertions completed cleanly
    assert.ok(true);
    console.log('ALL FIRESTORE EMULATOR RULES TESTS PASSED');
  } finally {
    await testEnv.cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
