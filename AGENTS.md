# AGENTS.md — BillCheck Architecture & Engineering Rules

BillCheck is a production web app for real companies to check supplier invoices before paying.

## Non-Negotiable Rules
1. **No fake data or demo mode**: Zero sample invoices, fake totals, example companies, `"try a sample"` buttons, or `"e.g."` example hints anywhere in `src/`. New companies start empty.
2. **Never import `/examples` or `/tests` into app code**: Example invoices live in `/examples` (with `README.md`). Automated tests live in `/tests`. `scripts/check-build.ts` runs as part of `npm run build` and fails if either folder or marker leaks into `dist/`.
3. **Never run tests against the live database**: Unit tests (`npm test`) run purely in memory. Firestore rules tests (`npm run test:rules`) run against the local Firebase Emulator only. `src/lib/firebase.ts` must never call `testConnection()`.
4. **Security & enforcement split (Option A — Starter Tier compatible)**:
   - Firestore reads and atomic writes run through the authenticated Firebase Web SDK (`src/lib/firestoreService.ts`) and are strictly enforced by hardened `firestore.rules` (default-deny catch-all, email-verified membership, owner/reviewer/viewer RBAC, terminal lock on `approved`/`sent_back`/`archived` invoices, no self-approval, no self bank-confirmation, immutable audit logs, atomic `uniqueApprovals`/`uniqueOrders`/`uploadLocks`, monotonic `aiUsage`, strict schema allowlists, and `request.time` timestamp validation).
   - Sensitive compute stays on the stateless server (`/server/app.ts`), which verifies Firebase ID tokens without GCP IAM (`initializeApp({ projectId })` + `verifyIdToken(token, false)`), validates file magic bytes / size / PDF page count, runs Gemini invoice extraction (`POST /api/invoices/extract`), and computes keyed HMACs for bank account numbers (`POST /api/bank/hmac`).
5. **Single shared server codebase**: Both `server.ts` (bundled to `dist-server/server.mjs` for `npm start`) and `api/index.ts` (Vercel serverless with `/api/(.*)` rewrite in `vercel.json`) mount `createApiApp()` from `/server/app.ts`. Never duplicate backend logic.
6. **Secrets stay server-side**: Never commit service account keys. Required server secrets:
   - `GEMINI_API_KEY` (Gemini extraction via `@google/genai`)
   - `BANK_HMAC_SECRET` (keyed HMAC for bank account numbers; only HMAC + last 4 digits are stored; raw account numbers are stripped before returning from `/api/invoices/extract`)
   Never log invoice details or bank account numbers.
7. **Money, quantities, dates**:
   - Money is stored and calculated as **integer paise**.
   - Quantities use **`decimal.js`** decimal strings.
   - Dates are **`YYYY-MM-DD`**.
8. **Files & checking**:
   - Client shrinks photos to max `2500px` longest edge (`src/lib/storageUpload.ts`), computes a SHA-256 content hash for atomic `uploadLocks` deduplication, and sends the file to `POST /api/invoices/extract`.
   - Server validates real magic bytes (`file-type`), size (`10 MB`), and PDF pages (`5` via `pdf-lib`), returning clear `4xx` errors (never `500`), then extracts fields with Gemini and hashes bank account numbers with `BANK_HMAC_SECRET`.
   - Compact preview snapshots (`<= 700 KB`) are stored in a dedicated subcollection `companies/{companyId}/invoiceFiles/{invoiceId}` (protected by `isMember(companyId)`) so list queries stay lightweight and invoice photos reopen after refresh without requiring GCP Storage IAM.
   - `checkAndSaveInvoice` atomically creates `uploadLocks/{key}`, increments `aiUsage/{YYYY-MM-DD}`, and creates `invoices/{invoiceId}` in a single Firestore transaction so double taps or repeated uploads create only one invoice and consume the AI limit once. Its error handler only modifies the invoice created by that same request.
   - Invoices stuck in `checking` for over 3 minutes become `"Could not finish checking"` lazily when loaded.
   - Daily AI usage limits are enforced atomically per user and per company in `aiUsage/{YYYY-MM-DD}`.
9. **Decisions & audit trail**:
   - Statuses: `checking`, `needs_check`, `waiting_approval`, `approved`, `sent_back`. `confirmBankAccountChange`, `recheckInvoiceWithOrder`, `sendBackInvoiceRecord`, and `archiveInvoiceRecord` verify status inside Firestore transactions and are enforced by `firestore.rules` to lock decided/archived invoices permanently. `send_back` is rejected while `checking`.
   - Deterministic keys and transactions prevent duplicate orders (`uniqueOrders`), duplicate invoice uploads (`uploadLocks`), and duplicate approvals (`uniqueApprovals`).
   - Invoices are never deleted — owners can archive (`archived: true`). Approved invoices **always** count in duplicate checks even when archived.
   - Lists load newest-first with cursor paging (`fetchInvoicesPage`, `fetchOrdersPage`).
   - Uploader cannot approve their own invoice or perform second-person bank confirmation (enforced in both UI/transactions and `firestore.rules`).
   - Approving despite flagged problems requires a `decisionReason` (min 5 chars).
   - Approval runs inside one Firestore transaction: updates cumulative `billedQty`, writes unique lock document `uniqueApprovals/{supplier__FY__invoiceNumber}`, updates invoice status to `approved`, and writes an immutable `auditLogs` entry.
10. **Official GST rates**:
    - Default allowed slabs follow the 56th GST Council meeting (effective Sept 22, 2025): `[0, 0.25, 3, 5, 18, 40]` (editable in company settings).
11. **Frontend Design Specification**:
    - Every screen must follow [`docs/FRONTEND.md`](./docs/FRONTEND.md) (mobile-first 360px/390px/1280px, Clear & Gen Z modes with identical words/layout, self-hosted fonts & icons, rubber stamp signature moment, bottom tabs + profile menu, PWA installability).

## Key Commands
- `npm run build` — Vite production build (with PWA service worker + manifest) + esbuild server bundle (`dist-server/server.mjs`) + `scripts/check-build.ts` leak guard.
- `npm start` — Run production bundled server (`node dist-server/server.mjs`).
- `npm test` — Run deterministic verification & server guard unit tests (`tests/verification.test.ts`, `tests/server-guards.test.ts`).
- `npm run test:rules` — Run Firestore rules tests against the local emulator (requires Java).
- `npx eslint firestore.rules` — Lint Firestore security rules.

## Known Platform Note
- On AI Studio Starter Tier projects (such as `plated-era-h3zd3`), `firebase-admin` has no GCP IAM permission to read/write Firestore or Storage. Therefore `server/firebaseAdmin.ts` initializes `firebase-admin` strictly with `{ projectId }` for IAM-free `verifyIdToken(token, false)`, while Firestore data access runs through the authenticated Web SDK guarded by `firestore.rules` on the named database (`ai-studio-33d88f49-e61d-49a1-8142-3cbb06bd23d2`). `storage.rules` denies all direct browser access.
