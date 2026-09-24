# Feature Gap Roadmap — vs. an ideal distributor/retail POS

Companion to `CONVERSION_STATUS.md`'s own "not built anywhere" list.
Ordered by how much each gap costs Sairah Trading if left unaddressed,
not by build effort. Each phase assumes the previous one is done.

## Phase A — Compliance (do first; has a deadline, not just a nice-to-have)

**Status: built, with real gaps — see `EINVOICE_SST_UPDATE.md`.** Both
items below shipped in one delivery; the e-Invoice piece specifically
still needs a digital certificate + signing before Production is usable
(sandbox works today) — that update doc's "Known gap" sections are the
authoritative list of what's left, not this one.

- ~~**LHDN e-Invoice (MyInvois) integration.**~~ Every completed sale (at
  minimum B2B invoices, depending on Sairah Trading's revenue-tier
  mandate date) needs to be submitted to LHDN and get back a validated
  QR/UIN before it's a legally complete invoice. Needs: a MyInvois API
  client (likely a small Cloud Function, since this app is otherwise
  client-only — see `HARDWARE_INTEGRATION_UPDATE.md`'s note on why the
  WhatsApp reminder stayed manual for the same reason), a
  `einvoiceStatus` field on sales/GRNs, and a retry/resubmit UI for
  rejections. Built in `functions/` + `src/lib/einvoice.js` +
  `OrderHistory.jsx`; digital signature (required for Production) not
  finished — see `EINVOICE_SST_UPDATE.md`.
- ~~**SST-aware tax model.**~~ Current tax is one company-wide rate
  (`Settings.jsx` → Company profile). Needs per-product taxable/exempt
  flags and separate sales-tax vs service-tax handling if Sairah Trading
  sells anything that splits across those categories. Built in
  `src/lib/taxEngine.js` — Settings now has Sales Tax / Service Tax
  rates, and `Products.jsx` has a per-product tax category.

## Phase B — Pricing & promotions engine

**Status: built, with real gaps — see `PRICING_PROMOTIONS_LOYALTY_UPDATE.md`.**
All three items below shipped in one delivery; bundle pricing and
refund/redemption reversal are the two pieces still open — that update
doc's "Not covered" / "Known gap" notes are the authoritative list.

- ~~**Price lists / tiers.**~~ A wholesale price, a retail price, and
  per-customer negotiated prices, selected automatically by customer type
  at the POS/quotation line level — `cart.jsx` currently only has a
  single `price` per line plus a manual `discountPct`. Built in
  `src/lib/pricing.js` — `Products.jsx` has a wholesale price field,
  `Customers.jsx` has a price tier + per-product negotiated price editor.
- ~~**Promotions.**~~ Coupon codes, time-boxed sales, "buy X get Y."
  Built in `src/lib/promotions.js` + `Promotions.jsx`. Bundle pricing
  specifically not built — see the update doc for why it needed its own
  pass rather than a compressed one here.
- ~~**Loyalty redemption.**~~ Points accrue (`Loyalty.jsx`) but there's no
  reward catalogue or redemption flow yet — already flagged as
  out-of-scope in `CONVERSION_STATUS.md`. Built: a reward catalogue in
  `Loyalty.jsx` and a redeem-at-checkout flow in `checkout.js` /
  `CheckoutModal.jsx`. Refunding a sale that redeemed points doesn't
  currently restore them — see the update doc.

## Phase C — Inventory & sourcing

- **Reorder automation.** `Notifications.jsx` already computes low-stock
  alerts from stock vs. reorder level; nothing acts on them yet. Turn
  that into a "generate draft PO" action.
- **True branch-level stock.** Transfers are logged, but the underlying
  `stockQty` is still company-wide — a known, documented limitation, not
  a bug, but worth scheduling if multi-branch stock accuracy matters.
- **Landed cost.** Freight/duty allocated into unit cost on GRN receipt —
  relevant for a trading company that imports.
- **Costing method visibility.** Confirm/expose whether Reports/Finance
  COGS uses FIFO, weighted-average, or just current unit cost.

## Phase D — Payments & operations

- **Real payment gateway/terminal integration**, replacing DuitNow QR's
  current reference-capture-only flow, so settlement can reconcile
  automatically against the bank feed instead of a cashier's manual
  confirmation.
- **Gift cards / store credit** as a distinct liability instrument
  (separate from the existing customer credit ledger).
- **Offline conflict resolution** for a sale completed while offline and
  synced later — confirm what currently happens beyond the read-cache
  Firestore persistence already in place.

## Phase E — Channel & experience (lowest urgency for this business)

- Customer-facing second display at the till.
- Self-checkout/kiosk mode.
- Automated (non-click-to-chat) WhatsApp receipts/reminders — could reuse
  the `functions/` Cloud Functions project Phase A's e-Invoice work set
  up, so worth
  building once, for both.

## Explicitly not in this roadmap

Anything already called out as a deliberate scope decision in
`CONVERSION_STATUS.md` (Bonus Campaigns, Birthday Rewards automation,
Settings-level Duplicate Detection/Required Fields/Number Format,
server-side terminal registry) stays deferred unless you want it pulled
forward — it's a decision already made, not a gap this doc is re-raising.
