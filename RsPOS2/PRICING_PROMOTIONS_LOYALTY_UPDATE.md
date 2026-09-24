# Pricing Tiers, Promotions & Loyalty Redemption — Update

Phase B of FEATURE_GAP_ROADMAP.md's Pricing & promotions engine section:
price lists/tiers, a promotions (coupon/automatic discount) engine, and
loyalty redemption. Matches the format the rest of this project's update
docs use — see EINVOICE_SST_UPDATE.md for Phase A's equivalent.

## What changed

**Price lists / tiers:**

- **New `src/lib/pricing.js`** — `resolveUnitPrice()`, the one place a
  line's price gets resolved from a product + optional variant + optional
  customer, in this precedence: a customer's negotiated price for that
  exact product, then the wholesale tier (if the customer is tagged
  wholesale and the product has a wholesale price set), then a variant's
  own `priceOverride` (pre-existing), then plain retail `price`.
- **`src/pages/Products.jsx`** — new **Wholesale price** field (blank =
  no wholesale tier for that product; a wholesale-tier customer still
  pays retail for it rather than the field silently meaning "free").
- **`src/pages/Customers.jsx`** — new **Pricing** section: a Price tier
  selector (Retail/Wholesale) and a per-product negotiated-price editor
  (search a product, set a specific price for that one customer).
- **`src/lib/cart.jsx`** — `addItem` now resolves price through the
  selected customer at add-time; `setCustomer(id, repriceFn)` can
  re-price every line already in the cart when the customer changes
  mid-sale (switching a walk-in to a wholesale customer, or back).
- **`src/pages/Pos.jsx`** — wired that repricing into `addToCart`,
  `selectCustomer`, and the "walk-in/cash" button, so a price-tier or
  negotiated-price customer prices correctly however the sale is built.
- **`src/pages/Quotations.jsx`** — a quotation now prices its lines the
  same way when a customer is selected.
- **Known limitation:** scale-weighed items (`Cart.addWeighedItem`, fed
  by a weight-embedded barcode or the manual weigh dialog) keep taking an
  explicit unit price as before — tier/negotiated pricing doesn't apply
  to them, since a barcode-encoded price and a customer's negotiated
  price aren't reconcilable without a product-specific rule this delivery
  doesn't have a real example to model. Worth revisiting if Sairah
  Trading actually sells scale-weighed goods at wholesale.

**Promotions (coupon codes / automatic discounts):**

- **New `src/lib/promotions.js`** — pure evaluation, same shape as
  Phase A's `taxEngine.js`. Three types: percent off, amount off, and
  "buy X get Y free" (BOGO), each either cart-wide or scoped to specific
  products, with an optional start/end window and minimum-subtotal gate.
  A promotion with no code auto-applies to every qualifying cart (and
  automatic promotions stack); a promotion with a code needs a cashier to
  type it — only one code applies per sale, the common single-coupon
  rule. `linesWithPromotions()` folds a promotion's discount into an
  extra synthetic per-line `discountPct` (layered on top of whatever
  discount a cashier already set), so `taxEngine.computeTax()` taxes the
  post-promotion amount — same principle as Phase A's tax-on-discounted-
  amount handling, now applied to this discount too.
- **New `src/pages/Promotions.jsx`** — admin page: list + create/edit,
  owner/manager only to write, every member can read (an automatic
  promotion has to be visible to a cashier's POS screen to apply itself).
- **`firebase/firestore.rules`** — new `promotions` match block,
  member-read / owner-manager-write.
- **`src/lib/permissions.js` / `Shell.jsx` / `App.jsx`** — new
  `promotions` page key and nav entry, wired the same way every other
  page is.
- **`src/pages/Pos.jsx`** — shows automatic-promotion discount live in
  the totals card (no code entry on this screen — that's checkout-time).
- **`src/pages/CheckoutModal.jsx`** — full applied-promotions list plus a
  "Promo code" field to enter/clear a code, with the total recomputed
  live.
- **`src/lib/checkout.js`** — both the transactional and quick-sale paths
  fetch the company's promotions, compute what applies (auto + any
  entered code), tax the discounted amount, and record `promotions`
  (which ones applied and for how much), `promoDiscount` (the total), and
  `couponCode` on the sale.
- **`src/lib/print.js`** — receipts, the WhatsApp receipt text, and (for
  tax purposes) quotations show each applied promotion as its own line.
- **Not covered:** bundle pricing ("buy this set together for a fixed
  price") from the original roadmap wording — scoped out. Unlike
  percent/amount/BOGO, a bundle needs to reason about a *combination* of
  different products meeting quantity thresholds together, which is a
  meaningfully different evaluation shape from `evaluateOne()`'s
  per-promotion single-pass model; forcing it into that model would have
  produced something that looked implemented but was quietly wrong for
  a multi-product bundle in ways worth its own dedicated attention (and
  a dedicated admin UI for that shape wasn't feasible in the remaining
  time either). Worth its own pass rather than a compressed one here.

**Loyalty redemption:**

- **`src/pages/Loyalty.jsx`** — new **Reward catalogue** card: owner/
  manager define named rewards, each costing a fixed number of points for
  a fixed currency amount off (e.g. "500 pts → RM5 off"). Deliberately
  just that one shape — not a percent-off or free-product reward — see
  "Not covered" below.
- **`firebase/firestore.rules`** — new `loyaltyRewards` match block, same
  member-read / owner-manager-write split as promotions.
- **`src/lib/checkout.js`** — `completeCheckout(payment, redeemedReward)`
  takes an optional second argument now. Requires a selected customer
  (same requirement as `paymentMethod:'credit'`), checks the customer's
  points balance **as of before this sale** (so a customer can't redeem
  points this same sale is about to earn them), deducts the reward's
  point cost and applies its discount amount straight off the final
  total (after tax and promotions — points are being spent like cash at
  the register, not a price adjustment to the goods, so unlike a
  promotion this isn't folded into the taxable base). Recorded on the
  sale as `redeemedReward`.
- **`src/pages/CheckoutModal.jsx`** — when a selected customer has enough
  points for at least one reward, a "Redeem points" dropdown appears,
  showing only rewards they can currently afford; picking one updates
  the total live.
- **`src/lib/print.js`** — the redeemed reward, if any, shows as its own
  receipt/WhatsApp line.
- **Known gap — refunds don't reverse a redemption.** `refundSale()`
  already reverses points a sale *earned* (`sale.pointsAwarded`) back
  onto the customer, but does not restore points a sale *redeemed*
  (`sale.redeemedReward.pointsCost`) — refunding a sale that redeemed
  200 points for a discount doesn't give those 200 points back. This
  existed as an asymmetry the moment redemption was added and needs its
  own fix in `refundSale()`'s customer-patch block; not built here to
  keep this delivery scoped to what Phase B's checkout-time flow needed.
- **Not covered:** percent-off or free-product rewards, and redeeming
  more than one reward per sale — both straightforward extensions of the
  same `redeemedReward` shape if needed later, just not built now.

## Before you deploy

`firebase deploy --only firestore:rules` picks up the new `promotions`
and `loyaltyRewards` collections' rules — deploy that alongside these
code changes, the same as any other rules-affecting update in this
project. No Cloud Functions changes in this delivery (Phase A's
`functions/` is untouched).
