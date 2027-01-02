# BillCheck

**Live App:** [https://billcheck-indol.vercel.app](https://billcheck-indol.vercel.app)

BillCheck checks supplier invoices against your purchase orders, received deliveries, GST rules, past invoices, and saved supplier bank accounts before you pay.

## Architecture
- **Frontend**: React + TypeScript + Tailwind CSS (Vite + `vite-plugin-pwa`, self-hosted `@fontsource/roboto-slab`, `@fontsource/lato`, and `@fontsource/bricolage-grotesque`).
- **Server-Authoritative API**: Express (`/server/app.ts`) mounted by both `server.ts` (`dist-server/server.mjs` for `npm start`) and `api/index.ts` (Vercel serverless via `/api/(.*)`).
- **Database & Auth**: Firebase Authentication (Google Sign-In) and Cloud Firestore `(default)` database on project `billcheck-64bf9`.
- **No Firebase Storage**: Compact previews (`<= 650 KB`) are stored in `companies/{companyId}/invoiceFiles/{invoiceId}`. When a file cannot store a preview (such as Excel/Word files or oversized previews), BillCheck records that clearly on the invoice.
- **File Support**: PDF (up to 5 pages), photos (JPG/PNG/WebP/HEIC, compressed before upload), Excel (`.xlsx`), CSV (`.csv`), and Word (`.docx`) — all capped at **3 MB** after compression.

## How BillCheck Works (Full Flowcharts)

### 1. Full Frontend & Backend Architecture
```mermaid
flowchart TB
  subgraph FE["Frontend — React + Vite PWA (Clear & Gen Z Modes)"]
    AUTH["Google Sign-In<br/>(Firebase Auth)"]
    TABS["App Workspace Tabs<br/>Invoices · Orders · Suppliers · Team & Settings"]
    UPLOAD["Add Invoice Modal<br/>1. Upload PDF (main)<br/>2. Choose a photo (client-compressed)<br/>3. Excel or Word (.xlsx, .csv, .docx)<br/>4. Take a photo"]
    RESULT["Invoice Review Screen<br/>Document Preview + Non-overlapping Stamp<br/>Checks List · Line Items · Order vs Billed Price<br/>Due Date · Paid Status · Payout CSV Export"]
    READ["Live Read-Only Sync<br/>Firestore onSnapshot + Cursor Paging"]
    THEME["Display Theme Only<br/>Users may update own theme field only"]
  end

  subgraph BE["Server-Authoritative Backend — Express (/server/app.ts)<br/>Mounted by server.ts (Node) & api/index.ts (Vercel)"]
    GUARD["Auth & Role Middleware<br/>Verify Firebase Bearer ID Token<br/>Check Company Membership & Role<br/>Idempotency-Key Guard"]
    VALIDATE["File & Document Engine<br/>Magic-Byte Check · 3 MB Cap · PDF <= 5 pages<br/>In-Memory Parsers (.xlsx via JSZip, .csv, .docx via Mammoth)"]
    AI["Gemini Extraction<br/>Atomic Daily Quota (aiUsage)<br/>@google/genai Interactions API"]
    VERIFY["Deterministic Verification Engine<br/>Integer Paise Money · decimal.js Qty · YYYY-MM-DD<br/>GSTIN · Official GST Slabs · Totals<br/>Indexed Duplicate Check · PO & Delivery Match<br/>Bank Account HMAC-SHA256 Check"]
    TX["Atomic Firestore Admin Transactions<br/>All Writes + Immutable auditLogs"]
  end

  subgraph DB["Firebase (Project: billcheck-64bf9 · default Firestore DB)"]
    RULES["firestore.rules<br/>Company-Isolated Reads Only<br/>All Browser Writes Denied (except user theme)"]
    COLLS["Company Collections<br/>members · invites · invoices · invoiceFiles<br/>orders · deliveries · suppliers · auditLogs"]
    LOCKS["Server-Only Collections (Client Denied)<br/>uniqueApprovals · uniqueOrders<br/>uploadLocks · aiUsage · idempotency"]
  end

  AUTH -->|"Firebase ID Token (Bearer)"| GUARD
  TABS -->|"Actions & Inputs Only (POST/PATCH/DELETE)"| GUARD
  UPLOAD -->|"Base64 File <= 3 MB + Compact Preview <= 650 KB"| GUARD
  RESULT -->|"Edit · Link PO · Confirm Match/Bank · Approve · Pay"| GUARD

  GUARD --> VALIDATE
  VALIDATE --> AI
  AI --> VERIFY
  VERIFY --> TX

  TX -->|"firebase-admin"| COLLS
  TX -->|"firebase-admin"| LOCKS

  COLLS -->|"Verified Member Read"| RULES
  RULES --> READ
  READ --> TABS
  READ --> RESULT
  THEME -->|"Own theme: clear or genz"| RULES
```

### 2. Invoice Upload & Automatic Checking Pipeline
```mermaid
flowchart TD
  START["User clicks Add Invoice<br/>PDF · Photo · Excel/CSV/Word · Camera"]
  COMPRESS["Client Pre-Processing<br/>Compress photos (max 2500px)<br/>Build compact preview <= 650 KB (if supported)<br/>Reject if > 3 MB after compression"]
  POST["POST /api/invoices/check<br/>Requires writer role (owner or reviewer)"]
  FILECHK["Server File Validation<br/>Check magic bytes / ZIP structure<br/>Verify size <= 3 MB & PDF <= 5 pages"]
  LOCKQ["Atomic Reservation Transaction<br/>1. Lock duplicate in-flight upload (uploadLocks)<br/>2. Reserve user & company daily AI quota (aiUsage)<br/>3. Create invoice doc (status: checking)"]
  BRANCH{"File Type?"}
  DOCPARSE["Parse .xlsx / .csv / .docx in memory<br/>Extract structured text"]
  GEM_TXT["Gemini Extraction (Text Mode)"]
  GEM_BIN["Gemini Extraction (PDF / Image Mode)"]
  CHECKS["Run Deterministic Checks (/shared/verification.ts)<br/>• Math & Totals (integer paise; total red only if total is wrong)<br/>• GSTIN checksum & state code + Official GST slabs<br/>• Indexed Duplicate Lookup (never scans all invoices in browser)<br/>• Match Supplier & Active Purchase Order<br/>• Compare Order Price vs Billed Price & Remaining Qty<br/>• Compare against Recorded Deliveries<br/>• Compute Bank HMAC-SHA256 & Detect Bank Change"]
  SAVE["Save Results Transaction<br/>Store compact preview in invoiceFiles (or mark no preview saved)<br/>Set status: needs_check (if issues) or waiting_approval (if clean)<br/>Write immutable auditLogs entry"]
  STUCK["Safety Net on GET /api/companies/:id/invoices<br/>Any invoice stuck in checking > 3 min<br/>auto-recovers to 'Could not finish checking'"]

  START --> COMPRESS --> POST --> FILECHK --> LOCKQ --> BRANCH
  BRANCH -->|".xlsx / .csv / .docx"| DOCPARSE --> GEM_TXT --> CHECKS
  BRANCH -->|"PDF / Photo"| GEM_BIN --> CHECKS
  CHECKS --> SAVE
  LOCKQ -.->|"If Gemini/network fails"| STUCK
```

### 3. Human-in-the-Loop Review, Approval & Payment Flow
```mermaid
flowchart TD
  OPEN["Open Invoice Result Screen<br/>Status: needs_check or waiting_approval"]

  subgraph FIX["Review & Human-in-the-Loop Actions"]
    EDIT["Edit Misread Fields & Recheck<br/>POST /api/invoices/:id/edit<br/>Server re-runs all checks"]
    LINK["Link or Change Purchase Order<br/>POST /api/invoices/:id/link-order<br/>POST /api/invoices/:id/recheck"]
    ITEM["Confirm Uncertain PO Item Match<br/>POST /api/invoices/:id/confirm-item-match<br/>Server recalculates price & qty checks"]
    BANK["Bank Account Changed?<br/>Call supplier using saved phone number<br/>POST /api/invoices/:id/confirm-bank<br/>2nd person required (or solo owner + reason)"]
    DUE["Set / Update Due Date<br/>POST /api/invoices/:id/due-date"]
  end

  DECIDE{"Final Decision?"}

  SENDBACK["Send Back to Supplier<br/>POST /api/invoices/:id/send-back<br/>Status -> sent_back · Copy clear WhatsApp/email note"]

  APPROVE["POST /api/invoices/:id/approve<br/>Single Atomic Firestore Transaction"]
  GUARDS["Server Approval Guards (All Must Pass)<br/>1. Invoice not already approved/sent_back/archived<br/>2. Approver != Uploader & != Last Editor<br/>   (Exception: Solo Owner verified by real member count + reason >= 5 chars)<br/>3. Lock key valid (requires Invoice Number) & uniqueApprovals unused<br/>4. Any bank change confirmed by 2nd person (or solo owner)<br/>5. Billed qty <= remaining ordered/received qty<br/>6. If any flagged problem exists -> decisionReason >= 5 chars"]

  APPROVED["Status -> approved<br/>• Create uniqueApprovals lock (supplier__FY__invoiceNo)<br/>• Increment cumulative billedQty on linked PO items<br/>• Stamp invoice APPROVED (non-overlapping header)<br/>• Write immutable auditLogs entry"]

  PAYOUT["Payment Handoff<br/>• Export NEFT / RTGS Bank Payout CSV<br/>• Mark Paid (POST /api/invoices/:id/mark-paid)<br/>• Owner Archive (POST /api/invoices/:id/archive — never deleted)"]

  OPEN --> EDIT --> OPEN
  OPEN --> LINK --> OPEN
  OPEN --> ITEM --> OPEN
  OPEN --> BANK --> OPEN
  OPEN --> DUE --> OPEN

  OPEN --> DECIDE
  DECIDE -->|"Reject / Ask Correction"| SENDBACK
  DECIDE -->|"Approve for Payment"| APPROVE --> GUARDS --> APPROVED --> PAYOUT
```

### 4. Purchase Orders, Deliveries, Suppliers & Team Features
```mermaid
flowchart LR
  subgraph PO["Purchase Orders & Deliveries"]
    NEWPO["Create Purchase Order<br/>POST /api/orders (Idempotency-Key)<br/>Enforces uniqueOrders per supplier"]
    DELIV["Record Goods Received<br/>POST /api/orders/:id/deliveries<br/>Tracks received qty per PO line item"]
    NEWPO --> DELIV
  end

  subgraph SUP["Suppliers Directory"]
    CONTACT["Save Supplier Phone & Notes<br/>POST /api/suppliers/contact<br/>Used for bank-change callbacks"]
    MERGE["Detect Similar Suppliers & Merge<br/>POST /api/suppliers/merge (Owner only)<br/>Relinks invoices, POs & bank history transactionally"]
  end

  subgraph TEAM["Company, Roles & Settings"]
    COMP["Create Company<br/>POST /api/companies (Idempotency-Key)<br/>Starts empty — zero sample data"]
    INVITE["Invite & Manage Members<br/>POST /api/invites · accept · revoke<br/>PATCH/DELETE members<br/>Roles: owner · reviewer · viewer"]
    SETT["Company Settings (Owner)<br/>PATCH /api/companies/:id/settings<br/>GST slabs · price/qty tolerances · daily limits"]
    COMP --> INVITE
    COMP --> SETT
  end
```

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
   - `billcheck-indol.vercel.app`
   - `ais-dev-ccnm4cxoulibiwcje256j4-6607773966.asia-southeast1.run.app`
   - `ais-pre-ccnm4cxoulibiwcje256j4-6607773966.asia-southeast1.run.app`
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
