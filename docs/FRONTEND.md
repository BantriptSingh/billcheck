# BillCheck Frontend Design Specification

Follow this specification on every screen. Before building or changing any screen, confirm:
1. **Its one job**
2. **What the eye sees first, second, and third**
3. **Its one main action**

---

## Look
- **Two modes, same layout and exact same words**:
  - **Clear**: khaki paper `#EBDCBD`, paper surface `#F6ECD6`, navy ink `#26324A`, `Roboto Slab` headings, `Lato` body, thin ruled lines (`1px`).
  - **Gen Z**: warm cream `#F7F0E4`, crisp card `#FFFDF8`, black ink `#1D1C17`, marigold `#F7A823`, light pink `#FFB3C7`, `Bricolage Grotesque` headings, `Lato` body, thick outlines (`2px` borders + hard offset shadow).
- **Accent colour means "tap here"**: Never use the accent colour (`#26324A` in Clear, `#F7A823` in Gen Z) as decoration.
- **Visual hierarchy**: The main message is the largest thing on screen. Empty space makes the main button stand out — not extra size or decorative colour.
- **Ruled lines over nested cards**: Use typography size, spacing, and hairline/ruled dividers before boxes. Never put cards inside cards.
- **No clutter**: No gradients, glass effects, stock pictures, emojis, rows of identical icon cards, pulsing status dots, or filler text.
- **Signature moment**: The invoice is real paper. On a decision (`approved` or `sent_back`), a bold rubber stamp lands in a dedicated stamp header on the invoice paper — `"APPROVED"` or `"SENT BACK"` — in under 250ms, never covering item names or amounts. Nothing else competes with it.

## Phone First
- Design at **360px**, then **390px**, then **1280px**. Desktop is a proper multi-column layout, never a stretched phone.
- **Bottom tabs (4)**: `Invoices`, `Payments`, `Suppliers`, `Summary`.
- **Profile menu**: Holds `Team`, `Settings`, `Theme mode (Clear / Gen Z)`, `Install app`, and `Sign out`.
- **Main action within thumb reach**: Above the phone's bottom bar, never covering content or comparison values.
- **Buttons**: At most 2 main buttons. Fully rounded (`rounded-full`), `52px` tall (`min-h-[52px]`), always with clear words. All touch areas at least `44px × 44px`.
- **Inputs**: `16px` text minimum (`text-[16px]`) to avoid iOS auto-zoom, with the right keyboard (`inputMode`, `type`). Ask for as little typing as possible.
- **Details**: Open as bottom sheets on phones and side panels on desktop. The browser Back button always closes sheets/details and returns cleanly.
- **Money & dates**: Tabular numerals (`tabular-nums`), never wraps badly or overflows — even at `₹99,99,99,999`. Show the invoice total in red only when the total itself is wrong (for a price mismatch, compare `Order price` vs `Billed price`). Display dates like `28 Dec 2026`.
- **Add invoice order**: `Upload PDF` (main button), `Choose a photo`, `Excel or Word` (`.xlsx`, `.csv`, `.docx`), `Take a photo`. Limit files to 3 MB after photo compression.
- **Tables**: Collapse to simple ruled rows on phones.

## Feel
- **Honest progress only**: Use skeletons while loading — never blank screens or fake timers.
- **Motion**: Explains a change, takes under `250ms`, and turns off with `prefers-reduced-motion: reduce`.
- **Complete states on every screen**: Every screen has designed `empty`, `loading` (skeleton), `error`, `offline`, and `no-permission` states, each with one clear next step.
- **Touch parity**: Nothing important depends on hover. Hidden actions need a visible clue.
- **Plain words**: Say `"Billed twice?"`, never `"Duplicate exception"`.

## Quality
- **Fast on 4G**: Main content visible within 2.5 seconds on a mid-range Android on 4G. Lazy-load non-active tabs (`Payments`, `Suppliers`, `Summary`, `Team`, `Settings`) on demand.
- **Self-hosted assets**: Self-host all fonts (`@fontsource/roboto-slab`, `@fontsource/lato`, `@fontsource/bricolage-grotesque`) and SVG icons (`lucide-react`). Zero third-party font/icon CDNs.
- **Accessibility**: Minimum `4.5:1` text contrast across both modes. Full keyboard navigation and screen reader landmarks/labels.

---

## Screen Blueprints (Group 0)

| Screen | One Job | Eye Sees 1st → 2nd → 3rd | One Main Action |
| :--- | :--- | :--- | :--- |
| **Landing** | Let a company sign in with Google | 1. Headline ("Check supplier invoices before you pay") → 2. Three ruled steps → 3. Primary button | `Continue with Google` |
| **Onboarding** | Name the company or accept a team invite | 1. Heading ("Set up your company") → 2. Company name input → 3. Primary button | `Start checking invoices` |
| **Invoices** | Show which bills need a decision right now | 1. Count headline ("2 invoices need you" / "No invoices yet") → 2. Ruled invoice rows with plain summary + total → 3. Thumb-zone primary button | `Add invoice` |
| **Checking** | Show real server steps while checking runs | 1. "Checking invoice" heading → 2. Real step checklist → 3. Cancel / try again on failure | `Cancel` / `Back to invoices` |
| **Invoice Result** | Decide whether to approve or send back | 1. Main verdict headline + total → 2. Real invoice paper (with rubber stamp on decision) & comparison → 3. Clear checked/not-checked lists + thumb action bar | `Send back` (if problems) or `Approve invoice` (if clear) |
| **Send Back Sheet** | Prepare a supplier-safe email or call notice | 1. Sheet heading ("Email to supplier" / "Call supplier first") → 2. Editable message or bank-call warning → 3. Primary button | `Copy email and send back` |
| **Payments** | Track approved bills ready for payment | 1. Total approved to pay → 2. Ruled list of approved invoices → 3. Tap any invoice to view paper + stamp | `Open invoice` (or `Go to invoices` when empty) |
| **Suppliers** | Review saved suppliers and verified bank status | 1. Supplier count heading → 2. Ruled supplier rows (name, GSTIN, verified bank last 4) → 3. Tap for details | `Add invoice` (when empty) |
| **Summary** | Show totals caught and checked | 1. Headline total saved / checked → 2. Ruled metric rows → 3. Recent breakdown | Review totals |
| **Team & Settings** (Profile menu) | Manage roles, invites, and check rules | 1. Section heading → 2. Clean 16px form/member rows → 3. Save / Invite button | `Send invite` / `Save settings` |
