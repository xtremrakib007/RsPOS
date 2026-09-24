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
- **Async validation polling.** The current flow treats MyInvois's
  synchronous submission response as final (`submitted` if accepted,
  `rejected` if not). LHDN's actual validation can complete asynchronously
  after submission — a scheduled Cloud Function polling submission status
  and flipping `submitted` → `validated` would close this gap; not built.
- **Consolidated e-Invoice for B2C.** Small, frequent walk-in sales are
  typically batched into one periodic consolidated e-Invoice rather than
  submitted individually — this delivery submits every sale on its own,
  which will hit LHDN's rate limits fast for a busy till. Worth revisiting
  before enabling this for a high-volume retail company.
- **Reports.jsx tax tab** only breaks out Sales Tax vs Service Tax totals
  — it doesn't yet cross-reference e-Invoice status (e.g., "tax collected
  on sales still pending submission"). Reasonable next addition, not
  built here to keep this delivery scoped to what the roadmap asked for.

## Before you deploy

1. `cd functions && npm install`, then `firebase deploy --only functions,firestore:rules`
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
