# POS Sales — Gap-Closing Update

Fills the gaps identified against the POS Sales workflow tree: DuitNow QR,
WhatsApp Receipt, Quotation, quick actions (No Sale / Calculator / Price
Checker), and a named X Report (the Z Report already existed, just wasn't
called that in the UI). Everything here is wired to real Firestore reads/
writes and real security rules, same ground rule as the prior passes.

## Files changed

- `src/js/lib/qr-inline.js` — **new**. Renders a QR code directly into the
  page (not a print popup) via the same qrcodejs CDN `printCustomerLabels`
  already uses, lazy-loaded once. Used by the DuitNow QR payment step.
- `src/js/lib/print.js` — added `sendWhatsAppReceipt()` (builds a plain-text
  receipt and opens a `wa.me` click-to-chat link), `printShiftReadingReport()`
  (the X Report), and `printQuotation()`.
- `src/js/pos/checkout.js` — doc comment only; `duitnow` needs no special
  transaction logic, it's fully-paid-up-front like card/ewallet.
- `src/js/pos/checkout-screen.js` — added DuitNow QR as a payment method
  (live QR + transaction-reference field) and a "WhatsApp receipt" button
  on the post-sale screen (prompts for a phone number, prefilled from the
  selected customer if there was one).
- `src/js/pos/order-history.js` — added the same WhatsApp option to a past
  sale's receipt view.
- `src/js/cash-register/cash-register.js` — added "Print X Report" to the
  open-session view, using the same live sales/expected-cash figures the
  screen already computes.
- `src/js/pos/pos-screen.js` + `src/pages/pos.html` — added a Quick Actions
  row: No Sale (kicks the drawer via the existing WebUSB path, and logs its
  own `noSaleEvents` doc so it's a reviewable event rather than an
  unrecorded drawer-pop), Calculator (self-contained, no Firestore), and
  Price Checker (reuses the page's own product list/search, never touches
  the cart).
- `src/js/quotations/quotations.js` + `src/pages/quotations.html` — **new**
  module. List with status filter (draft/sent/converted/expired — expired
  is derived client-side from `validUntil`, not stored), a builder modal
  (pick a customer or type a walk-in name, search-and-add products, set a
  validity date, notes), Print, Mark Sent, Delete, and Convert to Sale.
  Convert to Sale hands the quote's lines to the same `Cart` the POS screen
  uses and sends the cashier to checkout.html — this page never creates a
  sale itself, so stock decrement/credit checks/loyalty accrual all still
  go through checkout.js's one transaction, not a second copy of that logic.
- `src/js/core/permissions.js` — added `quotations` to `PAGE_KEYS`/
  `PAGE_LABELS` and to the manager/supervisor/cashier/sales_rep baselines
  (matching exactly who `firestore.rules` already let create one).
- `src/js/core/shell.js` — added the Quotations nav link under "Sell".
- `firebase/firestore.rules` — added a rule for the new `noSaleEvents`
  collection (append-only, create by any selling role, read owner/manager/
  supervisor). Also fixed a real gap in the existing `quotations` rule: it
  only allowed owner/manager to *update* a quotation, which would have
  blocked the cashier/sales_rep who's allowed to *create* one from ever
  marking it sent or converting it — there was no way for them to advance
  their own quote. Added a field-scoped exception (same `onlyTouches`
  pattern used elsewhere in this file) so those roles can patch
  `status`/`convertedAt` only; full edits (line items, customer, validity)
  stay owner/manager.
- `src/css/base.css` — added `.calc-display`/`.calc-grid`/`.calc-key` for
  the Calculator modal.

## Design decisions

- **DuitNow QR has no real PayNet acquiring integration.** A client-only
  app has no way to hold merchant-acquiring credentials for that — this
  renders a scannable QR (amount + a generated reference) for the customer
  to pay with their own banking/e-wallet app, and the cashier records the
  bank's confirmation reference, same trust model as a card slip. A real
  acquiring integration is a legitimate next step but is a payment-gateway
  decision, not a UI change.
- **WhatsApp Receipt is a click-to-chat link (`wa.me`), not the WhatsApp
  Business API.** No credentials to hold for that either. The cashier still
  taps Send themselves — this is not silent/automatic delivery.
- **X Report vs. Z Report** are deliberately separate functions in
  `print.js`. An open session has no `closingCountedAmount`/`variance` yet,
  so X Report omits that whole section rather than printing blank or
  misleading figures for it.
- **"Park Sale"** from the original flowchart is the same feature as the
  already-existing Hold/Resume Sale — not rebuilt separately, since building
  a second parallel "park" mechanism next to Hold would just fragment the
  same held-sale list into two places.
- **Quotation status "expired"** is computed client-side from `validUntil`
  at render time, not written back to Firestore — avoids needing a
  scheduled function just to flip a status flag on a date.

## Not built in this pass

- Real DuitNow/PayNet merchant-acquiring integration (see above).
- WhatsApp Business API (template messages, delivery receipts) — the
  click-to-chat link covers the "send a receipt" need without it.
- Line-level exchanges, Master Admin panel, per-branch delegated staff
  management — unchanged from the prior pass's scoped-out list.
