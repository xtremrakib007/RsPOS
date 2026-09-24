# RsPos — Firebase Rebuild: Status

This replaces the old `rspos-web` demo (pure `localStorage`, fake "cloud sync",
no real auth) with a real Firebase-backed foundation matching the SRS
architecture. Given the size of the original spec (24 chapters / ~18 modules),
this pass fully rebuilt the **foundation and one complete vertical slice**,
and leaves the remaining feature modules to be ported using the identical,
now-established pattern. This file is the honest map of what's real vs still
templated — treat it as the next engineer's starting checklist.

## ✅ Fully rebuilt and production-grade

- **Firebase project wiring**: `firebase/firebase.json`, `firestore.rules`,
  `storage.rules`, `firestore.indexes.json` — real role-based security rules
  (owner/manager/cashier/storekeeper), tenant isolation enforced *at the
  database layer*, not just in the UI.
- **Auth**: real email/password sign-up, sign-in, password reset
  (`src/js/auth/*`) — no more "pick a name from a dropdown."
- **Company registration**: atomic batched write creates company + owner
  membership + first branch + a human-readable company code in one shot
  (`register-company.js`), matching the "must work in under 2 minutes" goal.
- **Session/tenancy core**: `src/js/core/session.js` resolves which company
  and role the signed-in user is acting as; `src/js/core/tenant-db.js` is the
  **single choke point** for all Firestore reads/writes — it auto-stamps
  `companyId`/`createdBy`/`updatedAt` and writes an audit-log entry on every
  create/update/delete, so no feature module can accidentally read/write
  outside its own tenant or skip the audit trail.
- **Offline persistence**: Firestore IndexedDB cache with multi-tab sync is
  enabled in `firebase-config.js` — reads are instant from cache, writes
  queue automatically when offline and replay in order on reconnect. This
  replaces the demo's fake `setTimeout`-based "sync."
- **PWA shell**: `manifest.json` + `service-worker.js` (installable,
  cache-first app shell, network passthrough for Firebase/gstatic traffic).
- **Products module** (`src/js/products/`): full realtime CRUD via
  `tenant-db`, low-stock highlighting.
- **Customers module** (`src/js/customers/`): full realtime CRUD.
- **Dashboard**: real KPIs computed from actual `sales`/`products` data.
- **POS checkout — the critical money path** (`src/js/pos/cart.js` +
  `checkout.js`): sale creation, stock decrement, and inventory-movement
  logging happen inside a single Firestore `runTransaction`. If two cashiers
  try to sell the last unit at once, exactly one succeeds; the loser gets an
  "insufficient stock" error instead of the two silently corrupting each
  other's data (which the old read-then-write demo code could do).

## 🚧 Scaffolded pattern, not yet ported (next steps)

Every module below should be built the same way as `products.js`/
`customers.js`: a `requireAuth({roles:[...]})` guard, `TenantDB.watchDocs`
for the list, `TenantDB.createDoc`/`updateDocById`/`deleteDocById` for
writes, and a matching `.html` page. None of these currently exist in this
delivery — porting them is mechanical, but real work:

- Suppliers & purchase orders (Ch. 8)
- Inventory movements viewer / manual stock adjustments (Ch. 7)
- Cash register open/close sessions, cash drawer reconciliation (Ch. 12)
- Employees & role management UI (invite flow, deactivate, reset role)
- Branches management UI (registration already creates one branch; needs
  add/edit/switch-branch UI)
- Loyalty program rules + point accrual on checkout (currently `loyaltyPoints`
  exists on the customer doc but nothing increments it yet)
- Accounting/reports module (P&L, sales-by-category, exports to
  CSV/PDF/Excel)
- Notifications (low-stock alerts, FCM push)
- Settings screen (tax rate, currency, receipt template, branch defaults)
- Barcode scanner (HID keyboard-wedge listener — no special hardware SDK
  needed, but needs an input-buffering handler) and printer output (browser
  print vs. ESC/POS via WebUSB/WebBluetooth — the SRS specifies actual
  hardware printer support, which needs a design decision on which protocol
  to target)
- Multi-company switcher UI (a user who's a member of >1 company) — the
  `Session.resolveMemberships()` helper is stubbed with a note on the
  correct Firestore query shape (`where(documentId(), '==', uid)` on the
  `members` collection group) but isn't wired to a UI yet.

## ⚠️ Before you deploy

1. **Replace the placeholder values in `src/config/firebase-config.js`**
   with your real Firebase project config (Project settings → General →
   Your apps).
2. Create the Firebase project, enable Email/Password auth, then deploy
   rules/indexes:
   ```
   firebase deploy --only firestore:rules,firestore:indexes,storage
   ```
3. Add real icon assets to `public/icons/` (192/512/512-maskable) — referenced
   by `manifest.json` but not generated here.
4. Set up Firebase Hosting (or any static host) pointing at this `src/` +
   `public/` tree; update `firebase.json`'s `hosting.public` path once you
   decide on a build step (this delivery ships as plain ES modules with no
   bundler, matching the SRS's "no build step" preference, but you may want
   to add one for minification later).
5. Decide the printer/scanner hardware protocol (see above) before building
   those two modules — it changes the module's architecture, not just its UI.
6. Load-test the checkout transaction under concurrent writes before go-live;
   the logic is correct but hasn't run against production traffic patterns.

## Why not "just patch the old files"

The old `rspos-web` had no backend at all — patching it can't add real
multi-user auth, tenant isolation, or offline sync; those require a genuine
data layer underneath, which is what this rebuild adds. Treat the old zip's
UI/HTML as a design reference only; the JS underneath it should not be reused.
