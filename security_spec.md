# BillCheck Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. Every invoice, purchase order, supplier, and member belongs to exactly one `companyId` under `/companies/{companyId}/...`.
2. A user can only read/list company records if they are a current member in `/companies/{companyId}/members/{request.auth.uid}` with `email_verified == true`.
3. A user's `/users/{userId}` document contains PII (`email`) and is strictly private to `request.auth.uid == userId`.
4. Users cannot self-assign `owner` role inside an existing company they do not own.
5. `ownerUid`, `createdAt`, `uploadedBy`, and `companyId` are immutable after document creation.
6. Timestamps (`createdAt`, `updatedAt`, `joinedAt`) must equal `request.time`.
7. Team invites in `/invites/{inviteId}` are only readable by the company's members or the exact verified recipient email (`request.auth.token.email == resource.data.email && request.auth.token.email_verified == true`).
8. Bank change confirmation and company settings updates require `owner` role.
9. Viewers can read company data but cannot create/update invoices, orders, suppliers, or invites.
10. Unbounded arrays are prohibited; `checkedItems <= 12`, `notCheckedItems <= 10`, `lineItems <= 50`.
11. Document IDs must match `^[a-zA-Z0-9_\\-]+$` and stay `<= 128` characters.
12. All writes reject unknown/shadow fields via `keys().hasOnly(...)` on create and `affectedKeys().hasOnly(...)` on update.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. Unauthenticated read of `/companies/comp1/invoices/inv1`.
2. Authenticated user from Company A reading `/companies/compB/invoices/invB`.
3. Authenticated user with `email_verified: false` creating a company or invoice.
4. Shadow field injection: creating an invoice with extra field `{ isAdmin: true }`.
5. Identity spoofing: creating an invoice with `uploadedBy: "other-uid"`.
6. Timestamp spoofing: creating a company with client `createdAt` instead of server `request.time`.
7. Role escalation: reviewer updating their own member doc to `{ role: "owner" }`.
8. Non-member reading `/users/other-uid` PII (`email`).
9. Poisoned document ID: creating `/companies/a$$$invalid!!!...` (>128 chars or invalid chars).
10. Viewer approving or sending back an invoice.
11. Non-owner changing company `requireOwnerForBankChange` settings or confirming a bank account change.
12. Blanket list query on `/invites` without filtering to `email == request.auth.token.email`.
