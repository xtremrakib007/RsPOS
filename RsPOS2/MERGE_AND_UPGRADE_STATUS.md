# RsPos Web — Merge & Upgrade Status

This merges `rspos-web` (the original feature-broad prototype — localStorage
only, no real backend) into the architecture of `rspos-firebase-rebuild`
(the real Firebase foundation — auth, tenant-scoped Firestore, one vertical
slice) and upgrades the result against `RS_POS_System_Production_PRD_and_Planner.md`.
The prototype's JS was **not** reused (per `MIGRATION_STATUS.md`'s own note —
it has no real backend to port); its UI/CSS/feature set was used as a design
and requirements reference, then rebuilt on the real architecture.

Same ground rule as last time: everything below marked done is wired to
real Firestore reads/writes and real security rules, not placeholder UI.

## What's fully wired now

**Core POS (previously had zero UI — cart.js/checkout.js logic existed with
nothing to drive them):**
- `pos.html` — scan-to-cart (USB/Bluetooth keyboard-wedge + camera via
  BarcodeDetector), search, category filter, variant picker, barcode-not-found
  flow (create product / retry / manual search)
- `checkout.html` — cash / card / e-wallet / credit / split payment, live
  tax-inclusive total, change due, receipt printing
- `held-sales.html` — hold and resume a cart, persisted (survives reload)
- `refunds.html` — full refund (variant-aware restock, reverses loyalty
  points and credit balance) and a refund-then-rebuy exchange shortcut

**Settings & structure (previously no way to configure these at all):**
- `settings.html` — company profile, **tax rate** (checkout could only ever
  compute zero tax before this existed), currency, logo, receipt/printer prefs
- `branches.html` — add/edit branches, switch the active till

**Newly ported from the prototype's feature set, rebuilt on real Firestore:**
- `suppliers.html`, `purchase-orders.html` (receiving restocks + updates the
  supplier ledger atomically), `inventory.html` (stock levels + manual
  adjustment + movement history), `employees.html` (staff roster + invite
  flow + role/deactivate), `register-staff.html` (invite acceptance),
  `cash-register.html` (session open/close, cash in/out, reconciliation,
  expenses), `loyalty.html` (earn-rate config + accrual, wired into
  checkout), `reports.html` (Sales/Inventory/Purchases/Finance/Tax/Branch,
  CSV+Excel+PDF export), `notifications.html` (live low-stock), `audit-log.html`
  (reads the activity log every write already produced), `barcode-labels.html`
  (real browser-print label sheets), `company-switch.html` (multi-company)

**Upgraded existing modules:**
- Products: added brand/unit/tax-override/supplier/image, and **variants**
  (Size/Colour/Weight/Pack Size/Carton/Unit, each with its own barcode and
  stock) — checkout and inventory are variant-aware throughout
- Customers: credit limit + live credit balance, purchase history view
- Dashboard: added profit, stock value, top sellers, top customers
- A real sidebar/topbar navigation shell now ties all 26 pages together
  (there was none before — every page stood alone)

## Design decisions made along the way

- **Visual identity**: carried the prototype's teal/paper/Fraunces+Inter+
  IBM Plex Mono system forward into the production app in place of the
  rebuild's placeholder dark tokens — it was already a considered, on-brand
  system (receipt-tape motif, mono treatment for codes), not a fresh
  invention.
- **Receipt/label printing**: browser print (`window.print()`), not raw
  ESC/POS over WebUSB/WebBluetooth. Works today on any thermal or regular
  printer already set up on the device, with zero pairing flow; the
  tradeoff is the OS print dialog always appears once and there's no
  cash-drawer-kick byte sequence. A real ESC/POS path is a legitimate next
  step but is a hardware-protocol decision, not a UI change.
- **PDF/Excel export**: PDF via print-to-PDF (same pipeline as receipts);
  Excel via SheetJS loaded from CDN only when clicked (keeps pages light by
  default) — both genuinely produce the file format, not a renamed CSV.
- **Roles**: expanded from 4 (owner/manager/cashier/storekeeper) to the
  PRD's role list — owner, manager, supervisor, cashier, storekeeper,
  sales_rep, delivery_driver, accountant, auditor, viewer. Regional vs.
  Branch Manager both map to `manager` for now rather than adding two more
  role keys with no behavioral difference yet. **Master Admin** (a
  cross-company platform role) is explicitly out of scope here — the rules
  already had a `superAdmins` collection stubbed "managed out-of-band only,"
  and building that whole surface is a separate admin app, not a page.
- **Role-sensitive actions**: inviting/changing roles/deactivating a
  teammate, and editing company profile/tax/currency, are owner-only (both
  in the UI and in `firestore.rules`) — a manager can see these screens but
  not act on them. This was already the rules' intent before this pass; the
  UI now matches it instead of showing buttons that would 403.
- **Employees vs. members**: kept as two collections on purpose — `employees`
  is the HR roster (everyone, including staff like a delivery driver who
  may never log in), `members` is login+role (only staff who need system
  access). Inviting someone creates a single-use `invites` token; they
  create their own Firebase Auth account via the link (a client app can't
  create an account on someone else's behalf without the Admin SDK).

## Security rules — read this before deploying

**A real gap was found and fixed, not just extended.** The inherited
`members/{uid}` create rule was `isSignedIn() && request.auth.uid == uid` —
no check tying it to an actual invite or to having created the company. That
allowed any signed-in user to grant themselves membership, at any role
including owner, in any company whose ID they knew. It's fixed now to
require one of: (a) bootstrapping a company you just created, as owner only,
verified against the company doc's `createdBy`, or (b) accepting a pending
invite whose email/role match. Everything else in `firestore.rules` was
extended (10-role model, field-scoped exceptions so a cashier's checkout
transaction or a storekeeper's goods-receiving transaction can patch the
specific fields they need without a blanket grant) rather than loosened.

New indexes were added for the queries this needed (`sales` by
status+createdAt, `sales` by customerId+createdAt, and a **collection-group**
index on `members.uid` — required for the multi-company switcher, and itself
fixing a second dormant bug: `Session.resolveMemberships()` was querying
`where(documentId(), '==', uid)` against a collection-group, which can never
match anything, since `documentId()` resolves to each doc's full path in
that context, not its bare ID. It now queries a real `uid` field instead,
which every member doc writes going forward.

## Before you deploy

1. Fill in real values in `src/config/firebase-config.js` (still placeholder).
2. `firebase deploy --only firestore:rules,firestore:indexes,storage`
3. `firebase deploy --only hosting` — **note:** `firebase.json`'s hosting
   config was also broken (`public` pointed at a `public_dist` build
   directory that doesn't exist, and a catch-all rewrite sent every URL to a
   nonexistent `index.html` — this is a plain multi-page app with no build
   step, so every direct page URL would have 404'd). Both are fixed now:
   `public` points at the project root and the only rewrite is `/` → login.
4. PWA icons didn't exist in either source zip (same class of gap as the
   Android app's missing launcher icon, previously) — placeholder teal/"R"
   icons are now generated and wired into the manifest; swap in real brand
   artwork before a store/production listing.
5. Load-test checkout under concurrent writers — the transaction logic is
   correct (verified read-before-write ordering, variant-aware stock,
   field-scoped rules) but hasn't been exercised against real traffic.

## Scoped out of this pass (noted, not silently dropped)

- **Quotations/Proforma Invoice**: rules/collection exist, no page yet.
- **Exchanges** are refund + new sale, not a line-level item swap.
- **Delivery Driver** is a selectable role with basic access; no dedicated
  delivery-tracking workflow exists in the PRD to build against yet.
- **Master Admin** cross-company panel — separate app surface, see above.
- Per-branch delegated user management (letting a branch manager manage
  only their own branch's staff) — currently owner-only company-wide.
