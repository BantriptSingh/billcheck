# BillCheck Security Specification

## 1. Data & Server-Authoritative Invariants
1. Every invoice, purchase order, delivery, supplier, audit log, and member belongs to exactly one `companyId` under `/companies/{companyId}/...` in the default Firestore database on `billcheck-64bf9`.
2. **Browser reads**: A signed-in, email-verified user can read/list company records only if they have a current membership document at `/companies/{companyId}/members/{request.auth.uid}`. Internal server collections (`uniqueOrders`, `uniqueApprovals`, `uploadLocks`, `aiUsage`, `idempotency`) deny all client reads and writes.
3. **Browser writes**: `firestore.rules` denies **all** direct browser writes across the entire database, except a signed-in user updating their own `theme` (`'clear' | 'genz'`) and `updatedAt` on `/users/{request.auth.uid}`.
4. **Server writes**: Every business mutation goes through `/server/app.ts` using `firebase-admin`, verifying Firebase ID token (`email_verified`), company membership, role, input validation, and writing the mutation plus an immutable `auditLogs` entry in one Firestore transaction.
5. **No self-approval / editor-approval**: Neither the uploader nor anyone who edited an invoice (`lastEditedBy` / `editedByUids`) can approve it, unless they are an `owner` and the **only real member** (verified by counting live member docs in the transaction) and provide a `decisionReason` (min 5 chars).
6. **Second-person bank confirmation**: Unconfirmed bank account changes block approval until confirmed by a second team member (or an owner if `requireOwnerForBankChange` is enabled; solo owner allowed only when real member count is 1).
7. **Secrets & hashing**: `FIREBASE_SERVICE_ACCOUNT_JSON` and `BANK_HMAC_SECRET` are strictly required with no fallback secret. `/api/bank/hmac` is removed; bank accounts are hashed strictly inside server actions.
8. **Team invites**: Readable only by the company's members or the exact verified recipient email (`request.auth.token.email == resource.data.email && request.auth.token.email_verified == true`). All invite creates, accepts, and revokes go through the server.
9. **User PII**: `/users/{userId}` is strictly private to `request.auth.uid == userId`.

## 2. Emulator Rules Tests (All Must Fail with PERMISSION_DENIED)
1. Unauthenticated read of `/companies/comp1/invoices/inv1`.
2. Member of Company A reading `/companies/compB/invoices/invB` (or any Company B subcollection).
3. Member directly approving an invoice (`status: "approved"`).
4. Member directly clearing or editing `problems` on an invoice.
5. Member directly changing `bankAccountLast4` / `bankAccountHmac` on a supplier or invoice.
6. Member directly creating or modifying an order.
7. Member directly creating, updating, or deleting an audit log.
8. Member escalating their own role (`role: "owner"`) or modifying company settings directly.
9. Non-member reading `/users/other-uid` PII.
10. User updating fields other than `theme` (e.g., `role`, `companyId`) on `/users/{uid}`.
11. Reading internal server lock/quota collections (`uniqueApprovals`, `aiUsage`, `uploadLocks`).
12. Allowed positive case: signed-in user updating only `theme` (`'clear' | 'genz'`) on their own `/users/{uid}` document.
