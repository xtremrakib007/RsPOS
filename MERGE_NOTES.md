# RsPos — Merge Notes

This project merges five separate deliverables into one Android Studio project under a single
package, `com.rspos`. It is a **source merge**, not a compiled build — there's no Android SDK
in the environment that did the merge, so you'll need to open this in Android Studio, sync
Gradle, and build the APK yourself. Read this file before you do.

## What was merged, and where it landed

| Source zip | Original package | Landed at | Contents |
|---|---|---|---|
| `RsPos.zip` | `com.rspos` | *(base project)* | Auth flow (splash, company code, login, registration, forgot password), multi-tenant `companies/{companyId}/...` structure, Hilt/Room/Firebase scaffolding |
| `STFMPos_Step11_Step12.zip` | `com.sairah.stfmpos` | `com.rspos.pos`, `com.rspos.receipt` | Full POS screen, cart, discounts, split payment, hold/resume, returns/refunds, barcode + Bluetooth scanning, ESC/POS printing, PDF invoices |
| `pos-app-step6.zip` | `com.yourpos.app` | `com.rspos.offline` | An **earlier/simpler** Room offline-cache layer for products & sales. Its UI screens and scanner were dropped — STFMPos's versions are more complete and became canonical. |
| `pos-steps13-15.zip` | `com.pos` | `com.rspos.reports`, `com.rspos.branch`, `com.rspos.export`, `com.rspos.notifications`, `/functions` | Reports & analytics, branch management, expenses, settings, CSV/Excel/PDF export, Cloud Functions |
| `pos-sync-admin-module.zip` | `com.possync` | `com.rspos.sync`, `com.rspos.superadmin`, `com.rspos.security` | Offline sync queue + WorkManager, Super Admin dashboard/subscriptions, encryption, crash handler |

## Important: this is 5 independently-generated codebases, not 5 modules of one app

Each zip defined its **own** `Product`, `Sale`, `Company`, etc. — because each was built in a separate
session with no visibility into the others. I renamed the obvious collisions so nothing shadows
silently, but I did **not** unify them into one canonical model — that requires real design decisions
only you can make. Specifically:

- **Four different "Product" concepts** exist: `domain.model.Product` (canonical, used by the
  working product list/cart screens), `pos.model.Product`, `offline.model.OfflineProductEntity`
  (renamed from `Product`), `reports.ReportsModels.Product`.
- **Four different "Sale" concepts**: `pos.model.SaleTransaction` (richest — discounts, tax, returns),
  `offline.model.OfflineSaleEntity` (renamed from `Sale`), `sync.data.local.entities.SaleEntity`,
  `reports.ReportsModels.Sale`.
- `superadmin.domain.SuperAdminCompanyView` (renamed from `Company`) is a platform-wide view with
  subscription tiers/limits — conceptually an extension of `domain.model.Company`, not a separate
  entity. Consider merging fields into one model.
- Two Room databases now exist side by side: the original `data.local.PosDatabase` (products only)
  and the newly-added `offline.local.OfflineSalesDatabase` + `sync.data.local.SyncCacheDatabase`.
  Having three `RoomDatabase` classes works, but isn't ideal — plan to consolidate into one `@Database`
  with all entities/DAOs before shipping.

**Recommended next step:** pick `pos.model.SaleTransaction` and `domain.model.Product` as your
canonical models (they're the richest and already wired into the working screens), then rewrite
`offline`, `sync`, and `reports` to map to/from those instead of keeping their own copies.

## Renames made to avoid confusion (no compile errors, but same-concept name collisions)

- `offline.model.Product` → `OfflineProductEntity`, `Sale` → `OfflineSaleEntity`, `CartItem` →
  `OfflineCartItem`, `PaymentSplit` → `OfflinePaymentSplit`
- `offline.local.AppDatabase` → `OfflineSalesDatabase`
- `sync.data.local.AppDatabase` → `SyncCacheDatabase`
- `superadmin.domain.Company` → `SuperAdminCompanyView`
- `com.pos.notifications.PosFirebaseMessagingService` was **not** merged — RsPos already registers
  its own FCM service (`data/remote/PosFirebaseMessagingService.kt`) in the manifest. The other one
  is kept as `notifications/PosFirebaseMessagingService_REFERENCE_ONLY.kt.txt` (not compiled — `.txt`
  extension is intentional) in case you want to port logic from it by hand.

## What still needs manual work before this builds cleanly

1. **`google-services.json`** — not included (gitignored on purpose in the original RsPos). Drop
   your dev/prod files into `app/src/dev/` and `app/src/prod/` per `app/src/dev/README.md`.
2. **Hilt wiring for the newly-added repositories** — `ReportsRepository`, `BranchRepository`,
   `ExpenseRepository`, `NotificationRepository`, `SettingsRepository` all take
   `FirebaseFirestore = FirebaseFirestore.getInstance()` as a **default parameter**, so they compile
   and run without a Hilt module (just `= ReportsRepository()`), but they aren't yet provided via
   `@Inject` the way the rest of the app is. Add bindings in `di/RepositoryModule.kt` if you want
   consistency. `SyncRepository`, `SuperAdminRepository`, and `FirestoreSaleService` already use
   `@Inject constructor` and just need their dependencies bound in a Hilt module (see
   `sync/di/SyncDatabaseModule.kt` for the DB half; the Firestore/network half isn't wired).
3. **Firestore security rules** — `firebase/firestore.rules` (from RsPos) only covers what the auth
   flow needs. The `pos-steps13-15` and `pos-sync-admin-module` READMEs each shipped their own rule
   snippets for `suppliers`, `purchaseOrders`, `expenses`, `auditLogs`, etc. — merge those in by hand;
   they weren't combined automatically.
4. **Navigation** — `core/navigation/PosNavGraph.kt` and `Screen.kt` only route through the
   auth flow + a stub product/cart/checkout. None of the newly merged screens (`pos/ui/PosScreen.kt`,
   `superadmin/ui/SuperAdminDashboardScreen.kt`, reports UI, etc.) are wired into navigation yet —
   there's no reports or export UI at all, only the repository/export logic. You'll need to add
   `Screen` entries and `composable(...)` routes for each.
5. **Cloud Functions** (`functions/index.js`) — copied in as-is from `pos-steps13-15`; it's a
   standalone Node project, not part of the Gradle build. Deploy separately with `firebase deploy
   --only functions` after `npm install` inside `functions/`.
6. **New Gradle dependencies were added** for everything the merged code actually imports: CameraX,
   ML Kit barcode scanning, WorkManager (+ Hilt-Work), Paging3, `androidx.security-crypto`, and
   Apache POI (`poi-ooxml`, for Excel export — it's a large library; consider a lighter CSV-only
   fallback if APK size matters). No dependency was added for anything not actually imported by the
   merged source (e.g. no SQLCipher, despite being mentioned in `pos-sync-admin`'s README, since the
   code that shipped didn't end up using it).
7. **Manifest** — added `BLUETOOTH_SCAN`/`BLUETOOTH_ADMIN` permissions, camera/USB/Bluetooth
   `<uses-feature>` declarations (all `required="false"` so it still installs on devices without
   them), and a `FileProvider` (`res/xml/file_paths.xml`) for sharing generated receipts/exports.
8. **Testing** — nothing in this merge has been run or compiled (no Android SDK available in the
   merge environment). Expect at least a few import/signature mismatches on first Gradle sync —
   most likely around the newly-added dependencies' exact API surface (ML Kit, CameraX, and POI
   APIs shift between versions; pin versions if Android Studio suggests different ones).

## Update: POS flow is now wired into navigation (as of this revision)

The gap described in the original "What still needs manual work" item #4 is now closed for the
core POS loop:

- `ProductListScreen`'s cart icon now opens **`Screen.Pos`** (the real `PosScreen`), not the old
  stub `Cart`/`Checkout` screens. Those two stub screens are still registered in the graph but
  nothing navigates to them anymore — safe to delete once you're happy with `PosScreen` replacing
  them, or repurpose them later.
- Added `FirestoreProductRepository` and `FirestoreSalesRepository` (`pos/repository/`) — real
  implementations of the interfaces STFMPos shipped with no backing implementation at all. They
  read/write `companies/{companyId}/products`, `companies/{companyId}/taxRules`, and
  `companies/{companyId}/sales` / `.../returns`. Bound via `pos/di/PosModule.kt`.
- `PosViewModel` was converted to Hilt **assisted injection** (`@AssistedInject`/`@AssistedFactory`)
  so its two runtime-only params (`outletId`, `cashierId`) can be supplied at the nav-graph call
  site while `productRepository`/`salesRepository` are still Hilt-injected normally. `outletId` is
  currently just `session.companyId` — there's no separate outlet/branch selection yet (single
  outlet per company assumed). Once `branch` module has a picker, replace that.
- `Screen.CameraScanner` and `Screen.BluetoothScannerPicker` are scoped to the **same** `PosViewModel`
  instance as `Screen.Pos` (via `navController.getBackStackEntry(Screen.Pos.route)` as the
  ViewModelStoreOwner) — otherwise a scanned barcode would land in a throwaway ViewModel instance
  instead of the visible cart. If you add more scanner-adjacent screens, scope them the same way.
- `Screen.Returns` calls `PosViewModel.processReturn(...)` (already existed, handles exchange-value
  netting correctly) rather than writing to Firestore directly.
- Added `SessionHolderViewModel` and `SalesRepositoryHolder` (`pos/viewmodel/`) — thin Hilt-injected
  wrappers that exist only to pull `SessionManager`/`SalesRepository` into composables that need a
  synchronous value or a constructor param, respectively.

**Still not wired:** `reports`, `branch`, `export`, `sync`, `superadmin` have no UI routes at all —
only `SuperAdminDashboardScreen` exists as a composable with no navigation entry pointing to it, and
reports/branch have no screens, only repositories. Same pattern as above (route + screen +
repository already Hilt-bound where applicable) applies when you're ready to wire those in.

## Second merge: Steps 19-20 + Phases 4-8 (Inventory, Sales v2, Cash, Employee, Accounting, Loyalty, Reports v2)

A separate deliverable (`merged_step19_20_phases4-8.zip`, originally package `com.pos`)
was merged in on top of everything above. It landed as:

| Original package | Landed at | Contents |
|---|---|---|
| `com.pos.util` | `com.rspos.util` | Shared `AppResult`/`AppError` (a **different** result type from `core.util.Result` - not unified, see below) |
| `com.pos.inventory.*` | `com.rspos.inventory.*` | Stock movements, batch/FEFO expiry, purchase orders, goods receiving, stock adjustments/transfers, low-stock alerts, `InventorySweepWorker` |
| `com.pos.sales.*` | `com.rspos.sales.*` | `SaleRepository`/`ReturnsRepository` (a **5th** Sale concept), credit sales, quotations, QR payments, Bluetooth/camera barcode scanning |
| `com.pos.integration.*` | `com.rspos.integration.*` | `RealInventoryStockPort` - the sales↔inventory glue, already implemented upstream |
| `com.pos.cash.*` | `com.rspos.cash.*` | Cash drawer sessions, cash in/out movements, drawer/EOD reports |
| `com.pos.employee.*` | `com.rspos.employee.*` | Employee profiles, attendance, leave, shift scheduling, commissions, permissions, performance reports |
| `com.pos.accounting.*` | `com.rspos.accounting.*` | Income/expense ledgers (a **3rd** Expense concept, alongside `branch.ExpenseRepository`), cash book, sales ledger, receivables/payables, bank accounts, P&L, cash flow |
| `com.pos.loyalty.*` | `com.rspos.loyalty.*` | Memberships, points, coupons, gift cards, promotional pricing, customer rewards |
| `com.pos.reports.*` | **`com.rspos.opsreports.*`** (renamed) | Phase 8 reports + CSV/PDF/Excel export. Renamed because `com.rspos.reports` already exists from the first merge (steps13-15) with an unrelated, differently-shaped report model - these are two independent reporting subsystems, not duplicates of each other. |

### What I fixed while merging (this pass, not upstream)

1. **Package rewrite**: every `package`/`import` and every fully-qualified
   in-code reference (`com.pos.foo.Bar` used inline, not just in imports) was
   rewritten to `com.rspos.*`. Verified with a script that cross-checks every
   `com.rspos.*` import actually resolves to a declared class in that package
   - no leftover unresolved references.
2. **Hilt wiring** (`di/MergedInventorySalesModule.kt`): all ~35 repositories
   from this batch are now provided through Hilt, same treatment as
   `MergedRepositoryModule.kt` from the first merge. `InventoryStockPort` is
   bound to `RealInventoryStockPort` via `@Binds`; `SaleRepository`,
   `ReturnsRepository`, and `QuotationRepository` (whose constructors require
   `InventoryStockPort`/`SaleRepository` with **no default**, unlike everything
   else in this batch) are wired explicitly.
3. **Firestore rules**: this whole batch reads/writes
   `companies/{companyId}/branches/{branchId}/<collection>` - a path
   `firestore.rules` had zero coverage for. Added one rule for the whole
   `branches/{branchId}/**` subtree (company-membership gated) rather than 30
   near-identical per-collection blocks; tighten individual collections
   (payroll/permissions probably want OWNER/ADMIN-only writes) once there's a
   UI actually exercising them.
4. **Gradle**: added `org.apache.xmlbeans:xmlbeans:5.2.0`, an explicit pin the
   batch's own README called for. WorkManager, CameraX, and ML Kit barcode
   scanning were already present from the first merge, so nothing else needed
   adding.

### What I deliberately left alone

- **A third Firestore path convention now exists.** Core app:
  `companies/{companyId}/<collection>` (no branch level). First merge's
  `com.rspos.branch`: root-level `branches`/`inventory`/`sales` collections
  (no company scoping at all). This merge:
  `companies/{companyId}/branches/{branchId}/<collection>`. Reconciling these
  into one convention is a real data-model decision - flagging it, not fixing
  it.
- **Two incompatible "Result" types**: `core.util.Result` (3-case, has
  `Loading`, used by existing ViewModels) and the new `util.AppResult`
  (`Success`/`Error(AppError)`, richer typed-error hierarchy). Left both
  standing rather than picking one and rewriting call sites.
- **No UI at all for any of this** - same as reports/branch/export/sync/
  superadmin from the first merge, every repository here is reachable via
  Hilt but has zero `Screen`/`composable` route. The batch's own README lists
  "cross-phase wiring" call sites (e.g. call `CashMovementRepository.recordSaleCash`
  right after `SaleRepository.completeSale()`) that only matter once a
  ViewModel layer exists to make those calls - worth reading before building
  screens against this.
- **Model proliferation continues**: this adds a 5th "Sale" concept
  (`sales.model.Sale`) and a 3rd "Expense" concept
  (`accounting.repository.ExpenseRepository`'s model vs `branch.ExpenseRepository`'s).
  Same recommendation as before: pick canonical models before shipping, don't
  let more accumulate.

## Third pass: audit against the 7-point production checklist

The person asked me to verify: (1) all modules reachable from UI, (2) real
offline-first Room storage, (3) Bluetooth/USB/Wi-Fi printer hardware, (4)
Firestore rules per collection, (5) end-to-end sales flow testing, (6)
automated backups/crash reporting/error handling, (7) large-dataset
performance. I checked each against the actual code rather than assuming;
results below.

### Bugs found and fixed this pass

- **`ReceiptViewModel` could never be constructed.** It had no `@Inject`
  constructor and depended on `PrinterRepository`, which had **zero**
  implementations anywhere in the codebase. The entire printer feature
  (`BluetoothPrinterConnection`/`UsbPrinterConnection`/`WifiPrinterConnection`,
  `PrinterSettingsScreen`, `ReceiptPreviewScreen`) was unreachable dead code,
  not just unwired navigation. Added `PrinterRepositoryImpl` (Firestore-backed,
  `companies/{companyId}/printers` + `.../settings/receipt`), made
  `ReceiptViewModel` a proper `@HiltViewModel`, bound it in `RepositoryModule`,
  and wired `PrinterSettingsScreen` into nav from Settings.
- **`CrashHandler.install()` and `SyncWorker.schedulePeriodic()` were both
  defined but never called anywhere.** Crashlytics was never actually
  receiving crash reports; the offline sales sync queue never ran on a
  schedule. Both are now called from `PosApplication.onCreate()`.
- **WorkManager had no `HiltWorkerFactory` configured.** `SyncWorker` is
  `@HiltWorker`-annotated, but without `Configuration.Provider` supplying
  Hilt's factory (and removing the default `WorkManagerInitializer`, which
  conflicts with a custom one), WorkManager would crash at runtime trying to
  construct it via reflection. Fixed in `PosApplication` + `AndroidManifest.xml`.
- **`timber.log.Timber` was imported in `CrashHandler.kt` with no Timber
  dependency in Gradle** - an unresolved-reference compile error. Added.
- `SuperAdminDashboardScreen`/`AnalyticsScreen` wired into nav, gated behind
  an OWNER-role button in Settings. Caveat: this reuses the company `OWNER`
  role, not a true platform-operator permission - Firestore rules still scope
  every read to the caller's own `companyId`, so an owner using this screen
  only ever sees their own company's data. It's reachable now, not
  re-designed into real cross-tenant super-admin auth.

### Answers to each checklist item

1. **UI coverage - still incomplete, now accurately mapped.** Only the
   original auth → product list → POS → checkout → receipt-none-yet →
   history → settings flow is reachable, plus printer settings and
   owner-gated super admin (both fixed above). **Zero UI exists** for
   inventory, sales v2, cash register, employee management, accounting,
   loyalty/promotions, opsreports, or the branch/export/notifications module
   from the first merge - their repositories are Hilt-wired and callable, but
   there is not one `Screen`/`composable` for any of them. Building that UI is
   new feature work (dozens of screens), not a wiring fix.
2. **Room / true offline-first - not actually connected to the live flow.**
   Three separate Room databases exist (`data.local.PosDatabase`,
   `offline.local.OfflineSalesDatabase`, `sync.data.local.SyncCacheDatabase`),
   plus a full offline-sync architecture (`SyncRepository`, retry/backoff,
   conflict resolution) - but `FirestoreSalesRepository.saveSale()`, the
   function the live checkout screen actually calls, writes straight to
   Firestore and never touches any of them. The only offline capability the
   real flow gets is Firestore's own SDK-level disk cache, which is enabled
   only in **prod** builds (`FirebaseModule` uses `memoryCacheSettings` in
   debug) and does queue offline writes automatically, but invisibly and with
   no UI feedback if a sync fails. Making this "true offline-first" end to end
   means rewiring `PosViewModel`/`FirestoreSalesRepository` to write through
   `SyncCacheDatabase` first and let `SyncWorker` push to Firestore - a real
   architecture change I did not make without being able to compile and test
   it.
3. **Printer hardware - code looks complete, cannot be tested here.** Bluetooth
   SPP, USB bulk-OUT, and Wi-Fi (raw ESC/POS over TCP:9100) connections are all
   implemented, and are now actually reachable via a working `PrinterRepository`
   (see above). I have no physical printers, Bluetooth/USB hardware, or a
   device to run this on - this needs testing on real hardware by someone who
   has it. I can review the code further for correctness if useful, but can't
   substitute for a live test.
4. **Firestore rules per collection - patched what was missing, not
   individually hardened.** I enumerated every `.collection("...")` call in
   the codebase (65 distinct names) and closed the gaps that would otherwise
   hit permission-denied at runtime: `sales`/`returns`/`taxRules` (previous
   pass), the whole `companies/{companyId}/branches/{branchId}/**` subtree
   (previous pass), and now `printers`/`settings` under each company. What's
   *not* done: individually tightening each of those ~30 branch-subtree
   collections (e.g. restricting `permissions`/payroll-adjacent writes to
   OWNER/ADMIN specifically) - right now they all share one company-membership
   check. Also still unresolved: the root-level, un-scoped collections from
   the first merge (`branches`, `inventory`, `sales`, `stockTransfers`,
   `expenses`, `settings`, `deviceTokens`, `notifications` at the top level,
   not under `companies/`) have deliberately been left with no rule at all
   (Firestore denies by default) rather than bolted-on permissive rules,
   since they have no company scoping to check against yet - see "third
   Firestore path convention" above.
5. **End-to-end sales flow testing - not something I can run.** I have no
   Android SDK, emulator, or device in this sandbox (see earlier messages) -
   I can trace the code path (product search → cart → checkout → tax calc →
   `saveSale()` → Firestore write) and did so to find the bugs above, but that
   is static review, not an executed test. Once you have a build, the flow to
   exercise manually/with instrumented tests is: add items via barcode scan
   *and* search, apply a line + cart discount, hold and recall a sale, check
   out with split payment, confirm the sale document and stock levels, then
   run a return against it.
6. **Backups / crash reporting / error handling.**
   - Crash reporting: was completely disconnected (see above), now fixed.
   - Automated backups: **not present.** A `BackupRecord` data class exists in
     `branch/SettingsModels.kt` but nothing anywhere creates, lists, or
     restores one - no repository method, no scheduled job. This still needs
     to be built (e.g. a periodic `WorkManager` job exporting each company's
     key collections to Cloud Storage as JSON/Firestore export). I did not
     build this in this pass; flagging rather than claiming it's covered by
     `allowBackup="true"` in the manifest, which is a different, more limited
     thing (OS-level app-data restore on reinstall, not a business data
     backup).
   - Error handling: inconsistent rather than absent - there are now **two**
     parallel error-handling conventions in the app (`core.util.Result`, used
     by the original ViewModels, and `util.AppResult`/`AppError`, used by the
     second merge's repositories), and most repositories individually
     `runCatching`/`Result.success/failure` rather than funneling through
     either. Functional, but worth consolidating before this gets much bigger.
7. **Large-dataset performance - not tested; flagging the obvious risk areas**
   instead of guessing: `FirestoreProductRepository.search()` and the
   `opsreports`/`accounting` report repositories read full collections or
   unindexed queries in several places rather than paginating - fine at
   dozens-to-low-hundreds of documents, likely to get slow and Firestore-quota
   -expensive at "thousands of products/transactions" without pagination and
   composite indexes. No load testing was performed; I don't have a way to
   seed a large dataset and profile this without a running app.

## Suggested order of operations in Android Studio

1. Open the project, let Gradle sync fail, fix version pin mismatches it flags.
2. Add `google-services.json` for a dev Firebase project (prod's is already in place).
3. ~~Wire `pos/ui/PosScreen.kt` into `PosNavGraph.kt`~~ — done. Verify it: run the app, log in,
   tap the cart icon on the product list, and confirm `PosScreen` opens with working search.
4. Get one end-to-end flow working: login → product list → POS screen → checkout → receipt.
5. Then layer in reports, branch management, sync, and super admin — each is independently usable
   once its repository is wired to a screen and a nav route.
