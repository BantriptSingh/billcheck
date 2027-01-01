# AGENTS.md — BillCheck Architecture & Engineering Rules

BillCheck is a production web app for real companies to check supplier invoices before paying.

## Non-Negotiable Rules
1. **No fake data or demo mode**: Zero sample invoices, fake totals, example companies, `"try a sample"` buttons, or `"e.g."` example hints anywhere in `src/`. New companies start empty.
2. **Never import `/examples` or `/tests` into app code**: Example invoices live in `/examples` (with `README.md`). Automated tests live in `/tests`. `scripts/check-build.ts` runs as part of `npm run build` and fails if either folder or marker leaks into `dist/`.
3. **Never run tests against the live database**: Unit tests (`npm test`) run purely in memory. Firestore rules tests (`npm run test:rules`) run against the local Firebase Emulator only. `src/lib/firebase.ts` must never call `testConnection()`.
4. **The server decides everything**: All writes, checks, approvals, bank confirmations, orders, deliveries, suppliers, invites, and settings go through `/server/app.ts` using `firebase-admin`. Browser Firestore writes are denied everywhere in `firestore.rules` except a signed-in user updating their own `theme` field (`'clear' | 'genz'`).
5. **Single shared server codebase**: Both `server.ts` (bundled to `dist-server/server.mjs` for `npm start`) and `api/index.ts` (Vercel serverless with `/api/(.*)` rewrite in `vercel.json`) mount `createApiApp()` from `/server/app.ts`. Never duplicate backend logic.
6. **Secrets stay server-side**: Never commit service account keys. Required server secrets:
   - `GEMINI_API_KEY` (Gemini extraction via `@google/genai`)
   - `BANK_HMAC_SECRET` (keyed HMAC for bank account numbers; only HMAC + last 4 digits are stored)
   - `FIREBASE_SERVICE_ACCOUNT_JSON` (JSON string for `firebase-admin`; falls back to ADC if absent)
   Never log invoice details or bank account numbers.
7. **Money, quantities, dates**:
   - Money is stored and calculated as **integer paise**.
   - Quantities use **`decimal.js`** decimal strings.
   - Dates are **`YYYY-MM-DD`**.
8. **Files & checking**:
   - Client shrinks photos to max `2500px` longest edge, requests a short-lived V4 signed upload URL from `POST /api/invoices/upload-url`, uploads directly to Firebase Storage via `PUT`, and sends ONLY the `storagePath` to `POST /api/invoices/check`.
   - `storage.rules` denies all direct browser access. Bucket CORS is configured via `storage-cors.json` and `scripts/set-storage-cors.ts`.
   - `/api/invoices/check` atomically locks by both `Idempotency-Key` and `storagePath` (`uploadLocks`) alongside `aiUsage` and `tx.create`, so double taps or repeated uploads create only one invoice and use the AI limit once. Its error handler only modifies the invoice created by that same request.
   - Server validates real magic bytes (`file-type`), size (`10 MB`), and PDF pages (`5` via `pdf-lib`), returning clear `4xx` errors (never `500`).
   - Invoices stuck in `checking` for over 3 minutes become `"Could not finish checking"` lazily on `GET /api/invoices`.
   - Invoice files are served only through `GET /api/invoices/:id/file?companyId=...` after checking company membership.
   - Daily AI usage limits are enforced atomically per user and per company in `aiUsage/{YYYY-MM-DD}`.
9. **Decisions & audit trail**:
   - Statuses: `checking`, `needs_check`, `waiting_approval`, `approved`, `sent_back`. `confirm-bank`, `recheck`, `send-back`, and `archive` read status inside the Firestore transaction and lock decided/archived invoices. `send-back` is rejected while `checking`.
   - `Idempotency-Key` headers prevent duplicate companies, invites, orders, deliveries, and invoice checks on double taps. PO numbers are unique per supplier via `uniqueOrders`.
   - Invoices are never deleted — owners can archive (`archived: true`). Approved invoices **always** count in duplicate checks even when archived.
   - Lists load newest-first with cursor paging (`GET /api/invoices`, `GET /api/orders`).
   - Uploader cannot approve their own invoice or perform second-person bank confirmation.
   - Approving despite flagged problems requires a `decisionReason` (min 5 chars).
   - Approval runs inside one Firestore transaction: re-runs checks, updates cumulative `billedQty`, writes unique lock document `uniqueApprovals/{supplier__FY__invoiceNumber}`, and writes an immutable `auditLogs` entry.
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
- `storage.rules` denies all direct browser access so no rule ever reads `(default)` instead of the named Firestore database (`ai-studio-33d88f49-e61d-49a1-8142-3cbb06bd23d2`). All uploads use short-lived server-issued V4 signed URLs and all reads go through `GET /api/invoices/:id/file`.
