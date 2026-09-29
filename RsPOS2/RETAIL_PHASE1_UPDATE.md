# Retail Phase 1 — grocery, minimarket, pasaraya and wholesale

Nine features Malaysian grocery / minimarket / pasaraya / wholesale shops
expect from a POS. What each does, where to find it, and what to set up.

## 1. Cash rounding to 5 sen

Cash bills are rounded to the nearest 5 sen (Bank Negara rounding: .01/.02
down, .03/.04 up to .05, .06/.07 down to .05, .08/.09 up). Card,
e-wallet, DuitNow and credit stay exact.

- Checkout shows **Rounding Adj.** and the rounded total when Cash is picked;
  the sale stores `roundingAdj`.
- Receipts (browser and thermal), WhatsApp receipts and the X/Z reports show
  the adjustment; expected cash in the drawer uses the rounded totals.
- Partial cash refunds of a rounded sale are paid in 5-sen steps; the last
  refund always closes the sale exactly.
- e-Invoice: the individual e-invoice carries `PayableRoundingAmount`.
- **Setting:** Settings → Company profile → "Round cash bills to the nearest
  5 sen" (on by default for MYR).

## 2. Packs and cartons at the till

Products → Edit → **Packs & cartons**: e.g. "Carton = 24 pcs" with its own
barcode and price (blank = unit price × 24) and an optional wholesale pack
price. Tick "Sell this pack at the till".

- Scanning the carton barcode adds "Carton (24 pcs)" at the carton price;
  picking the product by name offers piece / pack / carton.
- Stock is always counted in pieces: a carton takes 24 out, a refund puts 24
  back, the cost recorded is 24 × cost price.
- The same packs are still used to receive deliveries by the carton.

## 3. Extra barcodes

Products → Edit → **Extra barcodes** (one per line) for the same item from
another supplier or in old packaging. Every barcode (main, extra, variant,
pack) must be unique across products — the form says which product already
uses a clashing code. Import column: `altBarcodes` (separated by `|`).

## 4. Price levels and quantity prices

- Products: **Member / Wholesale / Dealer** prices. Customers → Pricing →
  **Price level** picks which one a customer pays (blank price = normal price).
- **Quantity prices**: "buy at least 12 → RM 1.10 each". The till reprices a
  line automatically as its quantity goes up or down; a lower level price
  still wins.
- Customer-specific negotiated prices still take priority.
- Import columns: `memberPrice`, `dealerPrice` (plus `wholesalePrice`).

## 5. Stock take

Inventory → **Stock take** → New stock take (branch, optionally one category).

- Scan items (a carton scan counts 24), set "Qty per scan", or type counts;
  counts are saved as you go, so several people can count at once.
- The screen shows counted / not counted / items with a difference / value
  difference at cost. Export CSV any time.
- **Review & post** adjusts stock by each difference, optionally setting
  uncounted items to 0. Selling can continue while counting: each item's
  system count is taken when it's first counted, and posting applies
  counted − system count to the current stock, so sales made meanwhile
  aren't wiped out.
- Stock movements are logged as type `stocktake`; a posted count can't be
  changed. Roles: owner, manager, storekeeper, supervisor.

## 6. Manager PIN approvals

Settings → **Till approvals** (owner): require an owner / manager /
supervisor PIN when a cashier removes an item or lowers a quantity, voids
the sale, changes a price, gives a discount above a limit (default 10%) or
opens the drawer without a sale. **Off by default.**

- Approvers set their own 4–8 digit PIN: Settings → Till approvals, or Cash
  Register → **My approval PIN** (for supervisors).
- Approvers act without a PIN themselves.
- Approvals are saved on the sale (`approvals`, and `priceApprovedBy` on a
  repriced line); removed items and voided sales are logged as `voidEvents`,
  no-sale drawer openings as `noSaleEvents` with who approved them.
- PINs are stored as salted PBKDF2 hashes readable by the company's members,
  so tills can check them offline; the approval window locks for a minute
  after 5 wrong PINs. It's a till control, not a password.

## 7. Quick items and open price

- Products → Edit → **Show as a quick button on the till** puts the product
  in POS → **Quick items**, grouped by category — for vegetables, bread and
  anything without a barcode.
- **Open price** products ask the cashier for the price (and an optional
  description, e.g. "Sawi 500g") each time; each entry is its own line and is
  never blocked by stock.

## 8. Bahasa Malaysia and Chinese

- Language picker on the sign-in page and in the menu (English / Bahasa
  Melayu / 中文), saved per device. Menu, POS, checkout, approvals and sign-in
  are translated; other screens stay in English for now.
- Receipt language: Settings → Printer & appearance → **Receipt language**
  (English, Bahasa Melayu, or both). Thermal receipts stay plain ASCII, so
  Chinese isn't printed on them.

## 9. e-Invoice refund notes

A refund on a sale that's already on an e-invoice — the customer's own, or a
month already consolidated — needs an LHDN refund note (type 04).

- Sent automatically after the refund when the MyInvois API is set up
  (`submitRefundNote`), referring to the original e-invoice's UUID; buyer is
  the customer, or General Public for a consolidated sale.
- E-Invoice → **Refund notes** lists every refund that needs one, with Send /
  Retry / Check status, or **Record** a refund note issued in the MyInvois
  Portal by its UUID.
- Refunds before a month is consolidated need nothing — they're netted off
  the consolidated e-invoice.

## QR code on every receipt

Every receipt now prints a QR code (browser and thermal), whether or not
e-Invoice is on. It opens that receipt's own page:

- the digital receipt — items, total, how it was paid, any refund;
- while e-Invoice is on and the receipt can still be claimed, "Need an
  e-Invoice? Scan to request" and the request form;
- after it's issued or consolidated, the e-Invoice status.

Owner can switch the QR off in Settings → E-Invoice (LHDN). Receipts from
before this update have no QR (they have no receipt link).

## Also fixed

- Refunding a later item of a receipt before an earlier one failed
  ("Unsupported field value: undefined" — a gap in `refundedQty`).
- Stock take count boxes didn't refresh after scanning the same item again.
- Recording a supplier return for a purchase order with no supplier failed
  ("Invalid document reference").

## Deploy

```
firebase deploy --only functions,firestore:rules,hosting
```

Rules add `stockTakes` (+ `lines`), `approvalPins`, `voidEvents`; functions add
`submitRefundNote` and `checkRefundNote`.

## Tests

End-to-end against the Firebase emulators (fake MyInvois server for LHDN):
rounding 9/9, packs/barcodes/price levels 19/19, stock take 11/11,
approvals 16/16, quick items & open price 9/9, languages 10/10, refund notes
8/8, plus the earlier suites (see the PR for the regression run).
