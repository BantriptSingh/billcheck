# BillCheck

BillCheck checks supplier invoices against your purchase orders, received deliveries, GST rules, past invoices, and saved supplier bank accounts before you pay.

## Architecture
- **Frontend**: React + TypeScript + Tailwind CSS (Vite + `vite-plugin-pwa`, self-hosted `@fontsource/roboto-slab`, `@fontsource/lato`, and `@fontsource/bricolage-grotesque`).
- **Server-Authoritative API**: Express (`/server/app.ts`) mounted by both `server.ts` (`dist-server/server.mjs` for `npm start`) and `api/index.ts` (Vercel serverless via `/api/(.*)`).
- **Database & Auth**: Firebase Authentication (Google Sign-In) and Cloud Firestore `(default)` database on project `billcheck-64bf9`.
- **No Firebase Storage**: Compact previews (`<= 650 KB`) are stored in `companies/{companyId}/invoiceFiles/{invoiceId}`. When a file cannot store a preview (such as Excel/Word files or oversized previews), BillCheck records that clearly on the invoice.
- **File Support**: PDF (up to 5 pages), photos (JPG/PNG/WebP/HEIC, compressed before upload), Excel (`.xlsx`), CSV (`.csv`), and Word (`.docx`) — all capped at **3 MB** after compression.

## Required Server Secrets
Set these in your deployment environment (AI Studio Secrets, Vercel Environment Variables, or local `.env` — never commit secrets):

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Yes | Single-line Firebase Admin service account JSON for `billcheck-64bf9`. Server refuses API actions if missing. |
| `BANK_HMAC_SECRET` | Yes | Secret key (`openssl rand -hex 32`) for HMAC-SHA256 hashing of supplier bank account numbers. No fallback secret. |
| `GEMINI_API_KEY` | Yes | Google Gemini API key for invoice extraction (`@google/genai`). |

## Firebase Project Setup (`billcheck-64bf9`)
1. **Authorized domains** (Firebase Console → Authentication → Settings → Authorized domains):
   - `localhost`
   - `ais-dev-ccnm4cxoulibiwcje256j4-6607773966.asia-southeast1.run.app`
   - `ais-pre-ccnm4cxoulibiwcje256j4-6607773966.asia-southeast1.run.app`
   - Your production/custom domain (for example, your `*.vercel.app` or custom domain).
2. **Deploy Firestore rules and indexes**:
   ```bash
   firebase login
   firebase deploy --only firestore:rules,firestore:indexes --project billcheck-64bf9
   ```

## Local Development & Verification
```bash
npm install
npm run lint        # TypeScript type check
npm test            # Verification & server guard unit tests (in-memory, never touches live DB)
npm run build       # Vite PWA build + esbuild server bundle + leak guard
npm start           # Run production server (dist-server/server.mjs) on port 3000
```

### Security Rules Validation
```bash
npx eslint firestore.rules
npm run test:rules  # Requires Java and Firebase CLI emulator
```
