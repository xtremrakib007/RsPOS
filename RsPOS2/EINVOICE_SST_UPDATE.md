# SST-Aware Tax Model + LHDN e-Invoice (MyInvois) — Update

Phase A of FEATURE_GAP_ROADMAP.md's Compliance section: an SST-aware tax
model (Sales Tax vs Service Tax, not one flat company-wide rate) and an
LHDN e-Invoice submission pipeline via MyInvois. Matches the format the
rest of this project's update docs use.

## What changed

**SST-aware tax model:**

- **New `src/lib/taxEngine.js`** — the one place `salesTaxRate`/
  `serviceTaxRate`/per-line tax get computed, shared by `checkout.js`,
  `Pos.jsx`'s live cart total, `CheckoutModal.jsx`, `Quotations.jsx`, and
  `print.js`'s receipt/quotation rendering, so none of them can drift out
  of sync with what a sale actually charges. Found and fixed a real gap in
  the process: `Products.jsx` has had a "Tax % override" field since the
  original conversion, but `checkout.js` only ever applied one flat
  company-wide `taxRate` to the whole subtotal — the override was captured
  on every product and never once read at checkout.
- **`src/pages/Products.jsx`** — new **Tax category** field (Sales tax /
  Service tax / Exempt), alongside the existing override. A product
  created before this update defaults to "Sales tax" (the common case for
  a goods-trading business), so nothing silently becomes untaxed.
- **`src/lib/cart.jsx`** — `addItem`/`addWeighedItem` now snapshot a
  line's `taxCategory`/`taxRateOverride` at add-time, same reasoning as
  the existing price snapshot: a rate change mid-sale (or while a held
  sale sits parked) shouldn't retroactively reprice a line already in the
  cart.
- **`src/lib/checkout.js`** — `completeCheckout`/quick-sale now compute
  `taxBreakdown: { salesTax, serviceTax }` per line via `taxEngine.js`
  instead of one flat calculation, and store each line's resolved
  `taxRate`/`taxAmount` on the sale (used by the e-Invoice document
  builder below, and available to any future report). `tax` (the combined
  figure) is kept for every existing call site that only ever needed one
  number.
- **`src/pages/Settings.jsx`** — Company profile's single "Tax rate" field
  is now two: **Sales tax rate** and **Service tax rate**. A company
  saved before this update (only has the old `taxRate` field) keeps
  working via `taxEngine.js`'s `resolveCompanyTax()`, which treats a
  legacy `taxRate` as the Sales Tax rate until an owner explicitly sets
  both — no migration script needed, and nothing breaks for an existing
  company on first load after this update.
- **`src/pages/Reports.jsx`** — Tax report now breaks out Sales Tax vs
  Service Tax collected, falling back to counting a pre-update sale's
  combined `tax` entirely as Sales Tax (the only tax type that existed
  before Service Tax was a separate concept), so historical totals don't
  silently drop out of the report.
- **`src/lib/print.js`** — receipts, the WhatsApp receipt text, and
  quotations now show Sales Tax / Service Tax as separate lines when
  both apply, falling back to a single "Tax" line for anything without a
  `taxBreakdown` (older sales, or a quotation that predates this update).

**LHDN e-Invoice (MyInvois):**

- **New `functions/` — first Cloud Functions in this project.** Two
  callables: `saveEinvoiceCredentials` and `submitEInvoice`. See "Why a
  Cloud Function" below for why this couldn't be client-only like
  everything else in this app.
- **New `functions/myinvois.js`** — the actual MyInvois API client:
  `/connect/token` OAuth2 client_credentials login, a UBL 2.1 JSON
  invoice document builder, and `/api/v1.0/documentsubmissions/`
  submission. Endpoint paths and the OAuth/submission response shape
  (accepted/rejected documents, each with a `uuid` + `longId`) were
  checked against LHDN's SDK docs and published integration guides as of
  this delivery — **diff this file against sdk.myinvois.hasil.gov.my
  before a production cutover**, not just before first sandbox use;
  LHDN's schema has been revised before (currently at Guideline v4.6) and
  isn't something this delivery can keep in sync with after the fact.
- **New `src/lib/einvoice.js`** — thin client wrapper (`httpsCallable`)
  around the two functions above. Deliberately knows nothing about the
  MyInvois API itself.
- **`src/lib/checkout.js`** — every completed sale gets a new
  `einvoiceStatus` field: `'not_required'` if the company hasn't enabled
  e-Invoice, `'pending'` if it has. Submission is a separate, retryable
  step — not part of the checkout transaction — since LHDN's API is an
  external network call the atomic stock/loyalty/credit transaction
  should never block on.
- **`src/pages/Settings.jsx`** — new **E-Invoice (LHDN)** tab: enable
  toggle, Environment (Sandbox/Production), TIN, ID type/value, MSIC
  code (all ordinary company-profile fields, owner-only `updateDoc`) and
  a separate MyInvois Client ID/Secret form that goes through
  `saveEinvoiceCredentials` instead — see "Why a Cloud Function."
- **`src/pages/OrderHistory.jsx`** — an e-Invoice status column plus,
  inside a sale's detail modal, the status + a "Submit to LHDN" /
  "Retry submission" button for anything `pending` or `rejected`. This is
  the "retry/resubmit UI for rejections" the roadmap called for.
- **`src/lib/print.js`** — the printed receipt now shows a one-line
  e-Invoice status (validated/submitted/rejected/not yet submitted) when
  the company has e-Invoice enabled.
- **`firebase/firestore.rules`** — new `companies/{companyId}/private/{docId}`
  match block, `allow read, write: if false` on every operation. This is
  where the MyInvois client secret lives (`private/einvoice`) —
  unreadable by any client SDK call, including the owner's own, by
  design.
- **`firebase.json`** — added a `functions` block (source `functions/`,
  default codebase) and a functions emulator port, so `firebase emulators:start`
  picks the new functions up alongside the existing ones.

## Follow-up — monthly consolidated e-Invoice + receipt QR requests

The first version submitted **every** sale to LHDN on its own. That's not
how a retail POS is meant to work under LHDN's rules, and it would hit
rate limits on a busy till. Sales now flow like this:

| `einvoiceStatus` | Meaning |
|---|---|
| `not_required` | e-Invoice was off when the sale was made |
| `pending` | walk-in sale — goes into the month's **consolidated** e-Invoice |
| `requested` | the customer asked for their own e-Invoice; not accepted by LHDN yet |
| `submitted` / `validated` / `rejected` | the customer's own e-Invoice at LHDN |
| `consolidated` | included in a monthly consolidated e-Invoice |

- **Receipt QR.** With e-Invoice on, each sale gets a random
  `einvoiceToken` and the receipt (browser print and direct ESC/POS, which
  prints a native printer QR) carries a *"Need an e-Invoice? Scan to
  request"* QR code → `/e-invoice?c=…&s=…&t=…`. That public page
  (`src/pages/EInvoiceRequest.jsx`, no sign-in) shows the receipt and a
  buyer form (name, MyKad/passport/BRN, TIN, SST no., address, email,
  phone). The `einvoiceRequest` callable checks the token, validates the
  details, and — when the company has MyInvois API credentials — issues
  the customer's e-Invoice straight away. Individuals without a TIN use
  LHDN's general TIN `EI00000000010` with their MyKad/passport number.
  Once a receipt is in a consolidated e-Invoice the page says so instead.
  Toggle: Settings → E-Invoice → "Print a Request e-Invoice QR code".
- **At the counter.** Order History → a sale → *Customer wants an
  e-Invoice* takes the same details (`submitEInvoice` with `buyer`).
- **E-Invoice page** (`/einvoice`, Accounting menu; owner, manager,
  accountant, auditor):
  - *Monthly consolidated*: pick a month; it shows the receipts to
    consolidate (net of refunds; receipts refunded in full are left out),
    amount before tax, tax, total, the due date (7 days after month end)
    and any customer requests from that month still outstanding (those are
    **not** consolidated). **Submit to LHDN** (`consolidateEInvoices`)
    sends one consolidated document per 300 receipts — buyer *General
    Public* / `EI00000000010`, classification `004`, one line per receipt,
    invoice period = the month — and marks the receipts `consolidated`.
    The month's record lives in `companies/{id}/einvoiceConsolidations/{YYYY-MM}`.
    **Check status with LHDN** (`checkEInvoiceStatus`) reads validation
    results; a document LHDN rejects puts its receipts back to `pending`
    so the month can be resubmitted (it gets the next number,
    `CONS-YYYYMM-02`). A month can only be submitted after it has ended.
  - *Without the API*: **Download CSV** gives the figures; submit the
    consolidated e-Invoice in the MyInvois Portal and use **Record MyInvois
    Portal submission** with the UUID it gives you.
  - *Customer requests*: everyone waiting for their own e-Invoice, with
    their details, **Send to LHDN / Retry / Check status**, or record one
    issued in the Portal by its UUID.
- **Supplier details.** Settings → E-Invoice now also takes the SST no.,
  business activity description, registered address, city, postcode,
  state, email and phone that LHDN's supplier block needs.
- **Rules.** `einvoiceConsolidations` is readable by members and writable
  by owner/manager (for Portal records); the Cloud Functions write it for
  API submissions.
- **Tested** against the emulators with a fake MyInvois server that
  re-checks each document's hash and arithmetic (line sums, tax subtotals,
  inclusive/payable amounts): QR on the receipt, customer request with
  bad and good details, wrong token refused, counter request for a
  business buyer, month preview with a part-refunded and a fully refunded
  receipt, consolidated submission and validation, rejection → resubmit,
  Portal record + CSV, ESC/POS QR bytes, cashier blocked from writing a
  consolidation record — 28/28. Invoice maths with mixed Sales Tax /
  Service Tax / exempt lines, a promotion and a loyalty reward also
  checked separately.

## Why a Cloud Function

Every other feature in this app is client-only — the SRS's explicit
architecture, and it's held up fine because Firestore security rules can
express "a manager can update products but not delete a branch." Rules
can't express "hold this value but never let any client read it back,"
though, and a MyInvois client secret is exactly that kind of value: it
has to persist somewhere, but the moment it's a field on any doc a
company member's role permits reading, it's not actually secret anymore
— `firestore.rules`' read access is at the document level, not per-field.
A Cloud Function using the Admin SDK is the only piece of this stack that
bypasses `firestore.rules` entirely, which is what makes
`companies/{id}/private/einvoice` actually private instead of merely
inconvenient to find in the console.

## Known gap — digital signature (blocks production, not sandbox)

LHDN requires every e-Invoice to be digitally signed with a certificate
issued by IRBM (or, for an intermediary/solution-provider setup, the
provider's own certificate) before it's accepted in **production**.
`functions/myinvois.js`'s `submitDocument()` has a `sign` parameter for
exactly this, and `functions/einvoice.js` currently passes `sign: null`
— submissions go out as unsigned v1.0 documents, which **LHDN's sandbox
accepts for integration testing** but production will reject outright.

Finishing this needs, at minimum: procuring a digital certificate
(soft or roaming — LHDN's FAQ lists both, and a list of recognised
certificate authorities), a private-key-holding signer plugged into that
`sign` parameter (JWS/XAdES per LHDN's Signature guidance), and
end-to-end testing against the **v1.1** sandbox path before switching a
company's Environment setting to Production. None of that material exists
in this delivery — there was nothing to plug in without a real company's
actual LHDN registration. The Settings > E-Invoice tab's copy calls this
out explicitly so it isn't a silent surprise at go-live.

## Known gap — invoice document field coverage

`buildInvoiceDocument()` in `functions/myinvois.js` covers what every
invoice needs (supplier/buyer identification, line items, per-line and
document-level tax, monetary totals, currency/dates) but is **not** a
verified-complete mapping of LHDN's full 55-mandatory-field schema —
things like buyer TIN/ID-type handling across B2B vs B2B vs B2G, MSIC
classification at the line level vs invoice level, and delivery/shipping
details aren't populated, since they depend on data this app doesn't
currently collect (e.g., a customer's own TIN) or on choices specific to
a real company's registration. B2C/walk-in sales use LHDN's documented
generic buyer TIN (`EI00000000010`) rather than being left blank. Treat
this builder as the skeleton to extend against a specific company's
actual field requirements, not a certified-complete implementation.

## Not covered by this delivery

- **Cancellation / credit notes.** LHDN allows a supplier to cancel a
  validated document within 72 hours, and a buyer to reject one — neither
  is wired up. A refund processed through `Refunds.jsx` today has no
  effect on that sale's e-Invoice status; the two aren't linked yet.
- **Automatic validation polling.** Validation results are read when
  someone presses *Check status with LHDN* (E-Invoice page) or reopens the
  receipt QR link — there's no scheduled job doing it in the background.
- **Refunds after a month is consolidated.** A refund made after its sale
  went into a consolidated e-Invoice isn't turned into an LHDN refund
  note; record it in the MyInvois Portal.
- **Industries that may not consolidate** (e.g. cars, luxury goods and
  jewellery, construction materials) must issue every sale individually —
  use the counter request for every sale, or don't use consolidation.
- **Reports.jsx tax tab** only breaks out Sales Tax vs Service Tax totals
  — it doesn't yet cross-reference e-Invoice status (e.g., "tax collected
  on sales still pending submission"). Reasonable next addition, not
  built here to keep this delivery scoped to what the roadmap asked for.

## Before you deploy

1. `cd functions && npm install`, then `firebase deploy --only functions,firestore:rules,hosting`
   (the receipt QR page and the E-Invoice page need the new callables:
   `einvoiceRequest`, `consolidateEInvoices`, `checkEInvoiceStatus`)
   (functions and rules together — the rules change is what makes
   `private/einvoice` actually private, and functions is what writes to
   it).
2. In Settings > E-Invoice (LHDN), leave Environment on **Sandbox** and
   get a sandbox Client ID/Secret from the MyInvois developer portal to
   test the flow end-to-end before touching Production.
3. Read "Known gap — digital signature" above before ever switching a
   company to Production — an unsigned production submission will simply
   fail, not silently succeed, but there's no reason to find that out at
   a real go-live moment instead of here.
