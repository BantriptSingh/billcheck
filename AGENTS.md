# AGENTS.md — BillCheck Architecture & Engineering Rules

BillCheck is a production web app for real companies to check supplier invoices before paying.

## Non-Negotiable Rules
1. **No fake data or demo mode**: Zero sample invoices, fake totals, example companies, `"try a sample"` buttons, or `"e.g."` example hints anywhere in `src/`. New companies start empty.
2. **Never import `/examples` or `/tests` into app code**: Example invoices live in `/examples` (with `README.md`). Automated tests live in `/tests`. Never place screenshots in `public/`. `scripts/check-build.ts` runs as part of `npm run build` and fails if `/examples`, `/tests`, or `public/assets/aistudio` / screenshot files leak into `public/` or `dist/`.
3. **Never run tests against the live database**: Unit tests (`npm test`) run purely in memory. Firestore rules tests (`npm run test:rules`) run against the local Firebase Emulator only. `src/lib/firebase.ts` must never call `testConnection()`.
4. **The server decides everything**:
   - All mutations, invoice checks, edits, order linking, item-match confirmations, approvals, bank confirmations, send-back, archive, mark paid, due date updates, orders, deliveries, suppliers, supplier merges, invites, member roles, and company settings go through `/server/app.ts` using `firebase-admin` against the default Firestore database on project `billcheck-64bf9`.
   - Each route verifies Firebase ID token sign-in (`email_verified`), company membership and role, validates all inputs, computes verification status/problems/totals/bank details on the server, and commits the state change together with an immutable `auditLogs` entry inside one Firestore transaction.
   - Browser Firestore writes are denied everywhere in `firestore.rules`, except a signed-in user updating their own display `theme` field (`'clear' | 'genz'`) on `/users/{uid}`.
   - Members can read only their own company's data. Internal server lock/quota collections (`uniqueOrders`, `uniqueApprovals`, `uploadLocks`, `aiUsage`, `idempotency`) deny all client reads and writes.
5. **Single shared server codebase**: Both `server.ts` (bundled to `dist-server/server.mjs` for `npm start`) and `api/index.ts` (Vercel serverless with `/api/(.*)` rewrite in `vercel.json`) mount `createApiApp()` from `/server/app.ts`. Never duplicate backend logic.
6. **Secrets stay server-side (no fallbacks)**: Never commit service account keys. Required server secrets:
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (Firebase Admin service account JSON string for `billcheck-64bf9`)
   - `BANK_HMAC_SECRET` (keyed HMAC-SHA256 secret for supplier bank account numbers — no fallback secret; only HMAC + last 4 digits are stored, and bank accounts are hashed strictly inside server actions; `/api/bank/hmac` is not exposed)
   - `GEMINI_API_KEY` (Gemini extraction via `@google/genai`)
   If `FIREBASE_SERVICE_ACCOUNT_JSON` or `BANK_HMAC_SECRET` is missing, server actions refuse with a clear error message. Never log invoice details or bank account numbers.
7. **Money, quantities, dates**:
   - Money is stored and calculated as **integer paise**.
   - Quantities use **`decimal.js`** decimal strings.
   - Dates are stored as **`YYYY-MM-DD`** and displayed as **`28 Dec 2026`** (`formatDisplayDate`).
8. **Files & checking (No Firebase Storage)**:
   - Firebase Storage is not used.
   - Client compresses photos before upload and enforces a **3 MB** maximum file size after compression with a clear error message.
   - Supported files: PDF (`<= 5` pages), photos (JPG/PNG/WebP/HEIC), Excel (`.xlsx`), CSV (`.csv`), and Word (`.docx`). `.xlsx`, `.csv`, and `.docx` are parsed safely on the server and run through the exact same verification checks.
   - Checking an invoice requires a writer role (`owner` or `reviewer`). The server atomically creates `uploadLocks/{key}` and reserves both company and user daily AI limits in `aiUsage/{YYYY-MM-DD}` **before** calling Gemini.
   - Compact previews (`<= 650 KB`) are saved in `companies/{companyId}/invoiceFiles/{invoiceId}`. If a file has no saved preview (e.g., spreadsheets/Word docs or large files), `previewSaved: false` is recorded and stated clearly on the invoice.
   - Duplicate checks run via indexed Firestore queries on the server (never loading all invoices in the browser).
   - Invoices stuck in `checking` for over 3 minutes become `"Could not finish checking"` lazily when loaded.
9. **Decisions & audit trail**:
   - Statuses: `checking`, `needs_check`, `waiting_approval`, `approved`, `sent_back`. Decided (`approved` / `sent_back`) and `archived` invoices are locked inside transactions. `send-back` is rejected while `checking`.
   - Approval refuses when: already decided/archived/checking; supplier + financial year + invoice number lock already exists (or asks for missing invoice number if the key cannot be built); a bank change is not confirmed by a second person; billed quantity exceeds remaining ordered or received quantity; or problems exist without a `decisionReason` (min 5 chars).
   - Uploaders **and anyone who edited an invoice** (`lastEditedBy` / `editedByUids`) cannot approve it. The sole exception is an `owner` who is the **only real member** (counted from real member records inside the transaction, never a stored counter) providing a reason (min 5 chars).
   - Approval runs inside one Firestore transaction: re-runs checks, updates cumulative `billedQty`, creates `uniqueApprovals/{supplier__FY__invoiceNumber}`, sets `status: 'approved'`, and writes an immutable `auditLogs` entry.
   - `Idempotency-Key` headers prevent duplicate companies, invites, orders, deliveries, and invoice checks on double taps. PO numbers are unique per supplier via `uniqueOrders`.
   - Invoices are never deleted — owners can archive (`archived: true`). Approved invoices always count in duplicate checks even when archived.
10. **Official GST rates**:
    - Default allowed slabs follow the 56th GST Council meeting (effective Sept 22, 2025): `[0, 0.25, 3, 5, 18, 40]` (editable in company settings).
11. **Frontend Design Specification**:
    - Every screen follows [`docs/FRONTEND.md`](./docs/FRONTEND.md) (mobile-first 360px/390px/1280px, Clear & Gen Z modes with identical words/layout, self-hosted fonts & icons, non-overlapping rubber stamp on invoice paper, invoice total shown in red only when the total itself is wrong, bottom tabs + profile menu, PWA installability).

## Key Commands
- `npm install` — Install dependencies cleanly from `package.json` & lockfile.
- `npm run lint` — TypeScript type check (`tsc --noEmit`).
- `npm test` — Run deterministic verification & server guard unit tests (`tests/verification.test.ts`, `tests/server-guards.test.ts`).
- `npm run build` — Vite production build (with PWA service worker + manifest) + esbuild server bundle (`dist-server/server.mjs`) + `scripts/check-build.ts` leak guard.
- `npm start` — Run production bundled server (`node dist-server/server.mjs`).
- `npm run test:rules` — Run Firestore rules tests against the local Firebase Emulator (requires Java).
- `npx eslint firestore.rules` — Lint Firestore security rules.
