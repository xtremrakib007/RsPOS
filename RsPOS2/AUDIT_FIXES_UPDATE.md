# Audit Fixes — Update

Follow-up to `HARDWARE_SETUP.md`. An end-to-end audit of the web app, run
against the Firebase Emulator Suite with the real security rules, real
Cloud Functions, and the app driven in Chromium at phone, tablet and desktop
sizes. Everything below was found by actually running the flow, then fixed
and re-run.

## Hardware connector

- **`functions/qzSign.js` didn't load.** A later edit used `await` inside a
  non-async handler (a SyntaxError that also stopped the e-Invoice functions
  from deploying) and looked members up by document id across a collection
  group, which can't match. Now async, and checks for an active member via
  the `uid` field (plus superadmins). Verified in the Functions emulator:
  members get a valid SHA512 signature; non-members, signed-out callers and
  oversized requests are refused.
- The 42 hardware checks (printer, drawer, scanner, scale) still pass.

## Selling, cash-up and refunds

- **Weight-label sales always failed at checkout** ("only 0 left"): the
  label line's internal id was treated as a product variant. They now sell
  from the product's own stock.
- **Stock was wrong when a product appeared on two lines** (e.g. two packs
  of rice): each line's write overwrote the other. Checkout, refunds,
  purchase-order receiving and purchase returns now make one combined
  update per product.
- **A barcode starting with "20"** (common for in-store codes) was treated
  as a weight label and showed "Not found" instead of the product; the
  normal barcode lookup is now tried first.
- **Expected cash counted every till in the company.** Sales are now
  stamped with their till session, register and terminal, and Cash
  Register / X / Z figures count only that till's sales (older sales fall
  back to branch + opening hours).
- **A cashier in one branch was shown, and could close, another branch's
  open till.** POS and Cash Register now pick this terminal's session, then
  this device's register, then this branch — never another branch.
- **Refunds didn't give back redeemed loyalty points** and ignored the
  credit part of split payments; both fixed. Cash handed back for a sale
  from an earlier session is recorded as a cash-out on the current drawer.
- **Split receipts** printed only "SPLIT"; each payment part is now listed.

## Offline

- **Selling offline.** Checkout used a Firestore transaction, which can't
  run without a connection. When offline it now saves the sale locally
  (stock via `increment()`, terminal-scoped receipt numbers like
  `R-T-AB12CD-0001`) and Firestore syncs it on reconnect. Credit sales and
  point redemptions are refused offline (balances can't be checked).
- **The app itself now loads offline.** The React app never registered a
  service worker; a new one precaches every file of the build (list written
  at build time by a small Vite plugin), so the till reloads and opens any
  page with no connection.
- The install manifest pointed at an old page and wrong icon paths; fixed,
  so "Add to home screen" opens the app.

## Security rules

- **Open Day was impossible for a new company**: the rule read
  `openingFloatTarget`, which doesn't exist until Settings is saved, and a
  missing field is an error in rules. Now defaults to RM200.
- **Company switcher never worked**: the "which companies am I in?" lookup
  had no rule; a user may now read only their own member records.
- Cashiers' stock-only product edits may only **lower** stock; sales must be
  recorded under the cashier's own id, as completed, with a non-negative
  total; the receipt counter can only step forward by one.

## Screens on every device

- Earlier responsive work edited the old pre-React stylesheet, which the
  app never loads. The real stylesheets now adapt: compact top bar,
  scrolling tab rows, bottom-sheet dialogs, two-up KPI tiles, finger-sized
  controls on touch screens, 16px inputs (no iOS zoom), safe-area padding.
- POS on phones: cart first, keypad hidden (the phone keyboard does the
  same), and a fixed **Total / Pay** bar at the bottom.
- The POS action tiles, keypad and Total button — and red "danger" buttons
  app-wide — rendered white because a generic button rule out-ranked them;
  fixed.
- Checked all 31 pages at 320, 375, 768, 1024 and 1440 px: nothing scrolls
  sideways.

## Smaller fixes

- The search dropdown re-opened over the cart after every scan.
- The sidebar now highlights the current page.
- Staff's branch showed "No branch" after login.
- Receipt numbers (not internal ids) in Reports, Order History, Cash Book
  and Customer Ledger; Order History search finds receipt numbers.
- Login background image path broken in production builds.
- `—` / `…` shown literally on the Dashboard and Company Switch.
- Purchase-order receiving now updates cost price as a weighted average.
- POS "Exchange" opens Refunds (where Exchange lives) instead of a notice.

## Follow-up — partial refunds and variant receiving

- **Partial refunds.** Refunds → Refund (or Exchange) now opens a window
  listing each item with how many are left to refund; set the quantities
  and it shows the money back per payment method before confirming. A sale
  stays "completed" (shown as *part-refunded*) until every unit is back.
  Each unit's refund value includes its share of promotions, tax and any
  points discount, so refunding everything always adds up exactly to what
  was paid. Earned points are reversed in proportion; points spent on a
  reward come back when the sale is fully refunded. Credit sales lower the
  customer's balance. Cash refunded in the sale's own till session lowers
  that session's expected cash; from a later session it's recorded as a
  cash-out on the current drawer. Reports, Dashboard, Customers, Cash
  Book and Customer Ledger all use net-of-refund figures (shared helpers
  in `src/lib/saleMath.js`); Cash Book and Customer Ledger also show the
  refunds themselves, and Cash Book now counts the cash part of splits.
- **Cost at time of sale.** Each sale line records its unit cost, so
  Profit & Loss and the Dashboard's gross profit don't shift when a
  product's cost price changes later.
- **Purchase orders into variants.** PO lines for products with variants
  pick the size/colour, and receiving and supplier returns update that
  variant's stock. Quantities can be decimals (12.5 kg). Supplier returns
  track what's left per product *and* variant, and can't return more than
  is in stock.

## Follow-up — per-branch stock

Each product (and each variant) now has its own count per branch
(`branchStock`), with the company total (`stockQty`) kept as the sum in the
same write, so anything that only needs a total keeps working
(`src/lib/stock.js`).

- **Existing stock** is assigned to the company's home branch — the one the
  owner's company started with (the oldest branch). This happens once,
  automatically, the first time an owner or manager opens Inventory, and a
  notice says so; the home branch is saved on the company. Use Inventory →
  Transfers to move stock to other branches.
- **Where stock moves:** a sale takes stock from the till's branch (a branch
  can't sell what it doesn't hold); a refund puts goods back at the branch
  doing the refund; a purchase order has a *Deliver to branch* and receives
  there; supplier returns leave from that branch; adjustments, batch and
  serial receiving pick a branch.
- **Transfers now move stock** between branches in one transaction (they
  used to be a paper record only), and can't take more than a branch holds.
- **Inventory → Stock levels** shows one branch (yours by default) or all
  branches side by side; variants can now be adjusted there too (they
  couldn't before), and quantities can be decimals.
- **POS** shows and checks this branch's stock. **Low-stock alerts**
  (Notifications, Dashboard) are per branch; the Inventory report has a
  column per branch.
- **Safer edits:** Inventory adjustments are transactional (two people
  adjusting at once no longer overwrite each other), and saving a product
  keeps its current stock instead of the numbers from when the form was
  opened. Stock is changed from Inventory, not the product form (opening
  stock for a new product or variant goes to your branch).
- Offline sales still work: they lower the branch count with merge-safe
  increments that sync later.

## Still open

- Checkout runs in the browser by choice (keeps offline selling); the rules
  above limit abuse. A server-checked path could be added later.
- Home Delivery tile, e-Invoice signing and the other items listed in
  `FEATURE_GAP_ROADMAP.md` / `EINVOICE_SST_UPDATE.md`.
