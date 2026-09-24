# RsPos Web — JSX/React Conversion: Status

Converting the original no-bundler, vanilla-JS multi-page app (35 HTML
pages, 53 JS modules, ~8,360 lines) into a single-page React app, in
phases. Firebase/Firestore stays as the backend, unchanged, per the
project's own architecture (SRS 2.x) — only the frontend is being rebuilt.

## ✅ Phase 1 — Foundation (this delivery)

- **Build tooling**: Vite + React 18 + react-router-dom, replacing the
  original's bundler-free `<script type="module">` + gstatic-CDN-import
  setup. `npm install && npm run dev` to run it.
- **Firebase wiring** (`src/firebase.js`): ported from
  `src/config/firebase-config.js` — same project config, same
  offline-persistent Firestore cache setup, just importing from the
  `firebase` npm package instead of the CDN.
- **Core lib**, each a faithful port of its `src/js/core/*.js` counterpart:
  - `src/lib/permissions.js` — pure logic, ported unchanged.
  - `src/lib/tenantDb.js` — pure Firestore helpers, ported unchanged.
  - `src/lib/session.jsx` — kept the original's imperative `Session`
    singleton (tenantDb.js and other non-component code needs synchronous
    access to "the current session"), and added `SessionProvider` /
    `useSession()` as a React binding on top of it.
  - `src/lib/ui.jsx` — `Toast` became `ToastProvider` + `useToast()`
    (React state instead of manual DOM nodes). `Modal.open(bodyHtml)`
    became a `<Modal>` component that takes real JSX children — every
    module that used the old HTML-string API gets rewritten to this, not
    1:1 ported, when that module's phase lands.
- **Routing & chrome**:
  - `src/components/RequireAuth.jsx` — ported from `require-auth.js`;
    `location.href` redirects became `<Navigate>`.
  - `src/components/Shell.jsx` — ported from `shell.js`'s `mountShell()`;
    imperative DOM building became JSX, same nav sections/role filtering/
    sync strip/branch switcher/header-color logic.
  - `src/App.jsx` — one `<Route>` per original page, all 35 pages present.
- **Fully converted pages**: Login, Password Reset, Access Denied, Company
  Switch, **Dashboard** (all KPI logic ported from `dashboard.js`).
- **Placeholder pages**: the other 29 modules render `<ComingSoon>` — same
  `RequireAuth`/`Shell`/role/permission gating as the real page will have,
  page body is a stand-in. Swap the route's `element` in `App.jsx` for the
  real component as each phase lands; no route/nav changes needed.

## ✅ Phase 3+4 — Purchasing, Inventory & Accounting (this delivery)

Ported from the `Purchasing-Accounting-Update` vanilla-JS delivery,
following the Dashboard conversion's reference pattern (`requireAuth` →
`mountShell` → `TenantDB.watchDocs`/`listDocs` → DOM render, now
`RequireAuth` → `Shell` → `useEffect`+`useState` → JSX). Every
`Modal.open(bodyHtml)` call site was rewritten to the real `<Modal>`
component with controlled JSX form fields, not mechanically ported, per
the phase-1 note on that API's shape change.

- **`Suppliers.jsx`** — CRUD, outstanding-balance display, "Record
  payment", links to New PO / New invoice pre-filled with the supplier.
- **`Inventory.jsx`** — all 5 original tabs: Stock levels (search +
  CSV export + manual adjust), History, Batches & expiry (receive batch,
  expiry warnings), Serial numbers (per-product list, add/mark sold),
  Transfers (branch-to-branch custody log — still company-wide stockQty,
  same limitation the original called out).
- **`PurchaseOrders.jsx`** — create PO with dynamic line items, view,
  and "Mark received" (the same `runTransaction` restock + inventory
  movement + GRN-creation logic, ported verbatim since it's pure Firestore
  logic with no DOM).
- **`Grn.jsx`** — read-only GRN list/view; "Raise invoice" link into
  Supplier Invoices for any not-yet-invoiced GRN.
- **`SupplierInvoices.jsx`** — new-invoice modal (optionally matched to
  a GRN, auto-filling the amount), the 3-way-match transaction, mark-paid.
- **`PurchaseReturns.jsx`** — new-return modal scoped to received POs,
  per-line cap at (received − already returned), the restock/ledger
  transaction.
- **`CustomerLedger.jsx`** / **`SupplierLedger.jsx`** — merged
  chronological statements with running balance + CSV export, same
  derivation logic as the originals.
- **`CashBook.jsx`** — derived cash-in/cash-out view over sales/expenses/
  supplier-payments/petty-cash-topups for a date range, unchanged logic.
- **`PettyCash.jsx`** — append-only ledger, top-up/expense modals,
  derived tin balance.
- **`Expenses.jsx`** — full expense list with date-range filter, category
  breakdown, payment-method-aware petty-cash sync, owner/manager-only
  edit/delete.

Wired into `App.jsx` in place of their `<ComingSoon>` placeholders; no
other routes or nav changed. `npm run build` passes clean with these
pages included.

## ✅ Phase 2 — POS core (this delivery)

Ported from the `RsPos-Web-Purchasing-Accounting-Update` vanilla-JS
delivery, which despite its name carried the money-path updates this
phase needed: `POS_TILL_GUARD_UPDATE.md` (branch-scoped till gating, now
enforced consistently across New Sale *and* Refunds — the original had a
gap where Refunds had no till check at all) and
`POS_SALES_QUICK_ACTIONS_UPDATE.md` (No Sale, Calculator, Price Checker).
Same conversion pattern as Phase 3+4: `requireAuth` → `mountShell` →
`TenantDB.watchDocs`/`listDocs` → DOM render, now `RequireAuth` → `Shell`
→ `useEffect`+`useState` → JSX; every `Modal.open(bodyHtml)` call site
(variant picker, not-found flow, calculator, price checker, camera
scanner, WhatsApp receipt) rewritten to a real `<Modal>` component with
controlled JSX, not mechanically ported.

- **`lib/cart.jsx`** — the active-cart singleton + `useCart()` hook,
  same shape as `session.jsx`'s Session/`useSession()` pairing (pure
  logic outside render, reactive binding inside it). sessionStorage
  persistence kept from the original's mid-project fix, so a refresh
  mid-sale doesn't silently lose the cart.
- **`lib/tillGuard.jsx`** — `useOpenTill()` + `<TillGuardBlock>`, the one
  place that answers "is there an open till for this branch right now?"
  Both `Pos.jsx` and `Refunds.jsx` call this now — closing the gap where
  refunds previously had no till check.
- **`lib/checkout.js`** — `completeCheckout()`/`refundSale()`, the atomic
  `runTransaction` logic (variant-aware stock decrement, loyalty accrual,
  credit-limit enforcement, auto-resolving a missing branchId). Pure
  Firestore logic, ported with import-source changes only.
- **`lib/cashDrawer.js`** — WebUSB drawer-kick, ported verbatim (no DOM).
- **`lib/barcode.jsx`** — `attachWedge()` (unchanged) + `<CameraScannerModal>`
  (was `openCameraScanner()`'s manual DOM wiring, now a real component).
- **`lib/qrInline.jsx`** — `<QrInline>`, renders the DuitNow QR in-page.
- **`lib/managerApproval.js`** — credential-check function ported ahead of
  `cash-register.jsx` (Phase 4 remainder), since till-guard's blocking
  card links to Close Day; ready for that page to call when it lands.
- **`lib/print.js`** — `printReceipt()` + `sendWhatsAppReceipt()` only
  (the two Phase 2 needs); X/Z Report, barcode/customer labels, and
  quotation printing stay in the vanilla source until their own phases.
- **`Pos.jsx`** — combined barcode/QR-or-name search (products *and*
  customers in one dropdown — picking a customer makes it a credit sale),
  cart with qty stepper, hold sale, No Sale/Calculator/Price Checker quick
  actions, variant picker and not-found flows.
- **`Checkout.jsx`** — cash/card/ewallet/DuitNow QR/credit/split payment,
  receipt step with print + WhatsApp send.
- **`HeldSales.jsx`** — resume (replaces current cart, with a confirm if
  one's in progress) or discard.
- **`OrderHistory.jsx`** — the general sales ledger, status/receipt-ID
  filtering, view/print/WhatsApp any past receipt.
- **`Refunds.jsx`** — full-sale refund (transactional restock + loyalty/
  credit reversal) and exchange (refund + start a new sale prefilled with
  the same customer). Line-level partial refunds noted as a reasonable
  next step rather than half-built.

Wired into `App.jsx` in place of their `<ComingSoon>` placeholders; no
other routes, nav, or `permissions.js` changes needed — those were already
in place from Phase 1.

## ✅ Phase 3 remainder, Phase 4 remainder, Phase 5, Phase 6 — everything else (this delivery)

All previously-remaining pages are now real components, wired into
`App.jsx` in place of their `<ComingSoon>` placeholders. `App.jsx`'s
`<ComingSoon>` import itself was removed — nothing references it anymore.

- **`Products.jsx`** — full CRUD (variants, unit conversions, tax
  override, supplier, image upload, camera-scan barcode) + CSV/Excel bulk
  import (new `lib/spreadsheetImport.js`, ported from
  `spreadsheet-import.js`).
- **`BarcodeLabels.jsx`** — price-tag label printing, wired to the new
  `printBarcodeLabels()` added to `lib/print.js`.
- **`CashRegister.jsx`** — full Open Day/Close Day flow: opening float
  count against the company's configurable target, cash in/out, X Report
  (mid-shift) and Z Report (day-closing) printing, manager-approval gate
  on over-tolerance variance. New `lib/cashCount.jsx` (`<CashCountTable>`,
  ported from `cash-count.js`'s DOM-string version) and `lib/terminal.js`
  (device/business-date/shift detection, ported unchanged).
- **`Customers.jsx`** — the full Customer Module: KPI bar, Individual/
  Business types with the full field set, managed Customer Groups,
  filters + bulk actions (export, change group, activate/deactivate,
  delete, print QR labels), Credit Management (transactional payment/
  adjustment against an append-only ledger), tabbed Customer Profile
  (Overview/Purchase history/Credit ledger), and CSV/Excel bulk import.
- **`Employees.jsx`** — staff roster CRUD + Team access (direct account
  creation via `lib/adminCreateAccount.js`, role changes, per-person page-
  access overrides on top of the role default).
- **`Loyalty.jsx`** — earn-rate config (read by checkout.js), top-members
  list, manual point adjustment.
- **`Branches.jsx`** — branch CRUD, switch-active-till, per-branch
  register management.
- **`Quotations.jsx`** — draft/send/convert-to-sale/print quotation flow;
  "Convert to Sale" hands lines to the shared `Cart` and routes to `/pos`
  so checkout.js's one transaction still owns stock/credit/loyalty.
- **`Reports.jsx`** — all 8 tabs (Sales, Inventory, Purchases, Finance/
  P&L, Tax, Branch comparison, Cashier performance, Customers sub-views)
  behind one shared CSV/Excel/PDF export pipeline. New `lib/xlsxExport.js`
  (ported from `xlsx-export.js`, lazy-loaded SheetJS CDN).
- **`Notifications.jsx`** — live low-stock alerts computed from real
  product stock vs. reorder level.
- **`AuditLog.jsx`** — read-only view over the `activityLogs` collection
  every TenantDB write already populates.
- **`Settings.jsx`** — Company profile (incl. logo upload, tax rate,
  opening-float target), Printer & appearance (incl. cash-drawer WebUSB
  connect/test), Role permissions defaults editor.
- **`BackupRestore.jsx`** — full-tenant JSON export across every
  TenantDB-scoped collection, and upsert-only restore-from-file.
- **`Superadmin.jsx`** — company + first-admin-owner creation, the only
  path new companies get created. `RequireSuperAdmin` in `RequireAuth.jsx`
  was upgraded from a session-only stub to actually check the
  `superAdmins/{uid}` doc, matching the original `requireSuperAdmin()`.

**Every page in the original app now has a real JSX counterpart.** No
`<ComingSoon>` routes remain in `App.jsx`.

## Post-delivery fix — Close Day's "count the drawer first" guard

Found during review, not introduced by this delivery: `lib/cash-count.js`'s
`renderCashCount()` called its own `recompute()` once immediately after
wiring up the row listeners, which fired `onChange(0, {})` before the
cashier had touched a single field. In `cash-register.js`'s Close Day tab,
that same `onChange` is what flips the local `counted` flag that guards
the Close Day button ("Count the drawer first.") — so in the original,
that flag (and guard) was always `true` regardless of what got counted.

`lib/cashCount.jsx`'s `<CashCountTable>` only calls `onChange` from a real
edit (`setQty`), never on mount, so `CashRegister.jsx`'s `counted` flag —
and the guard built on it — now actually requires the drawer to be
counted before Close Day can proceed. This is a deliberate behavior
change from the ported source, made because it's what the guard was
clearly trying to enforce; flagging it here per this project's own
practice of writing these decisions down rather than letting them pass
silently (see `CUSTOMERS_MODULE_UPDATE.md`'s "Bugs caught and fixed"
section for the precedent). No other call site of `<CashCountTable>`
(Open Day's opening-float count) was affected — that one already checked
the counted *total* against a target, so an unwanted `onChange(0, {})`
firing early cannot make it pass a check that requires the total to be
exactly `openingFloatTarget`.

## Post-delivery update — Sale-page search, Expenses edit, credit-limit warning/request flow, WhatsApp reminders

Four changes, none introduced by the original conversion — new work on top of
the already-complete port.

- **`Pos.jsx` — search dropdown vs. Enter conflict.** The combined product/
  customer search wired two competing paths to the same input: `onChange`
  drove the floating dropdown (fuzzy name/SKU/phone match), while
  `attachWedge`'s Enter handler always did a literal barcode/phone lookup —
  regardless of whether the dropdown right below it had matches. Typing a
  product's name and pressing Enter (the ordinary "type, Enter, next"
  cashier motion, not just a scanner) fell straight through to the "Not
  found" modal. Enter now prefers whatever's highlighted in the dropdown;
  added arrow-key (↑/↓) navigation and mouse-hover highlight. A real
  scanner's exact barcode still won't fuzzy-match a name/SKU, so
  scan-then-Enter falls through to the barcode/phone lookup exactly as
  before — this only fixes the case where the dropdown already had the
  answer.
- **`Expenses.jsx` — edit for owner/manager.** Delete already existed
  behind the owner/manager gate; there was no edit. Added
  `EditExpenseModal` (same fields/validation as the New Expense modal,
  patches in place via `updateDocById`), and kept the linked
  `pettyCashTransactions` entry in sync if the payment method or amount
  changes on save — the original create-time sync (`Expenses.jsx`'s own
  header comment) only ever ran once, at creation.
- **Credit-limit warning + request-increase flow (new — no vanilla-JS
  original).** `checkout.js`'s transaction was already the sole
  *authoritative* gate (throws if a credit sale would exceed the limit,
  checked against the live balance inside the transaction) — but nothing
  surfaced a warning *before* that point, and a cashier/sales_rep hitting
  the limit had no path to ask for more room beyond telling a manager in
  person. New `lib/creditLimit.jsx` (pure math + the shared
  `RequestIncreaseModal`, following `managerApproval.js`'s
  "small, multi-page-shared lib" shape) and a new `creditLimitRequests`
  collection:
  - `Pos.jsx` shows a warning banner when the selected credit customer is
    at/near/over their limit (90% threshold, matching the flag
    `Customers.jsx`'s list view already had — now the one place that
    number lives), with a "Request higher limit" action.
  - `Customers.jsx`'s Customer Profile carries the same request button for
    cashier/sales_rep, and reuses the shared `creditStatus()` for its list
    view's over-limit flag instead of its own inline calc.
  - `Notifications.jsx` gains a "Credit limit requests" section, visible to
    owner/manager/supervisor (the approver roles), to Approve (writes the
    new `creditLimit` onto the customer doc) or Decline.
  - `firestore.rules`: new `creditLimitRequests` match block (requester
    roles create/read own; approver roles get a status-only field-scoped
    update, same `onlyTouches` shape as `quotations`' status transitions).
    The existing `customers` update rule's field-scoped exception (till now
    cashier/sales_rep/supervisor patching `loyaltyPoints`/`creditBalance`
    only) had to grow a `creditLimit`-inclusive variant for supervisor
    specifically, narrowly scoped to those same fields — not general edit
    rights — so a supervisor's Approve action can actually write the new
    limit; without it the button would fail at the rules layer even though
    the UI allowed the click. New composite index (`status` +
    `createdAt`) alongside it.
  - Deliberately advisory only: nothing here bypasses or duplicates
    `checkout.js`'s own check — the banner and the request are both
    upstream of it, never a second gate that could disagree with the real
    one.
- **WhatsApp payment reminder (new — no vanilla-JS original).** No server,
  Cloud Function, or WhatsApp Business/SMS API exists anywhere in this
  client-only app (confirmed against `firebase/firebase.json` and
  `package.json` — hosting + Firestore/Storage rules only), so a
  genuinely automatic/background reminder isn't buildable here without new
  paid infrastructure. Added `sendWhatsAppPaymentReminder` to `print.js`,
  same `wa.me` click-to-chat pattern `sendWhatsAppReceipt` already used for
  receipts (pre-fills the message, opens the chat, a person still taps
  Send) — wired into `Customers.jsx`'s Customer Profile and
  `CustomerLedger.jsx`, wherever an outstanding balance is already shown.

No routes, nav, or `permissions.js` PAGE_KEYS changes needed — everything
above lives on pages that were already reachable by the roles that now see
these features. `npm run build` passes clean with all of it included.

- Read the target module's original `.js` + `.html` pair before converting;
  most modules follow the same shape (`requireAuth` → `mountShell` →
  `TenantDB.watchDocs`/`listDocs` → DOM render).
- `Modal.open(bodyHtml)` call sites need a real rewrite to `<Modal>` +
  JSX, not a mechanical port.
- Keep the `page` key passed to `<RequireAuth>` in sync with
  `permissions.js`'s `PAGE_KEYS` — that's what the merged-permissions
  gate keys off.
- Firestore rules/indexes are unchanged and live in `/firebase` — no
  backend changes needed for the frontend rebuild.
- Not built anywhere in the app (noted in the original's own scoping
  docs, not a gap introduced by this conversion): Reward Catalogue/point
  redemption, Bonus Campaigns, Birthday Rewards automation, a
  company-wide combined credit ledger across all customers, Settings-
  level Duplicate Detection/Required Fields/Number Format configuration,
  and a server-side device/terminal registry (Branches > Manage registers
  covers named tills; the terminal identity itself is still client-local).

## Post-delivery update — Checkout: auto-print + auto-return, old page removed

Two changes to close the gap between "checkout is inline on one page" as a
design intent and what a cashier actually had to do:

- **`CheckoutModal.jsx` — no more manual receipt step.** Completing a sale
  used to set a `result` and render a separate "Sale complete" screen
  inside the same modal, requiring a "Print receipt" tap and then a
  "Start new sale" tap to get back to selling. Both are now automatic:
  `printReceipt()` fires the moment `completeCheckout()` resolves (a toast
  with the receipt number confirms it instead of an on-screen step, and a
  failed print surfaces as a toast rather than blocking anything), and the
  modal closes back to the sales screen immediately after — no clicks
  in between. Reprinting or WhatsApp-sending that sale afterward is still
  available from Order History, unchanged.
- **`Checkout.jsx` / `/checkout` removed.** This standalone full-page
  checkout predated `CheckoutModal.jsx` and had already been fully
  superseded by it — unreachable from the sidebar nav (`Shell.jsx`) and
  not navigated to from anywhere in the app — but it was still sitting in
  `App.jsx`'s route table as a second, divergent implementation of the
  same screen. Removed the file and its import; `/checkout` now redirects
  to `/pos` (in case it was bookmarked) instead of rendering the old page.

`npm run build` passes clean with these changes.
