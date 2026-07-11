# RsPos — Android Native POS App

Kotlin + Jetpack Compose + Material 3 + MVVM + Clean Architecture + Hilt + Coroutines/StateFlow + Navigation Compose + Room + Firebase.

## Structure
```
app/src/main/java/com/rspos/
  core/           navigation, theme, shared util (Result wrapper)
  domain/         model, repository interfaces, use cases  (pure Kotlin, no Android deps)
  data/           Room entities/DAO, Firebase-backed repository impls, mappers
  di/             Hilt modules (Database, Firebase, Repository bindings)
  presentation/   Compose screens + ViewModels, one package per feature
```

Layers only point inward: `presentation -> domain <- data`. `domain` has zero Android/Firebase/Room imports.

## Setup
1. Open in Android Studio (Koala+ recommended).
2. Create a Firebase project, add an Android app with package `com.rspos`, download `google-services.json` into `app/`. It's gitignored on purpose — never commit it.
3. In Firestore, seed a `products` collection (`sku`, `name`, `price`, `stockQty`, `category`, `imageUrl`) and a `users` collection (`role`: OWNER/ADMIN/CASHIER, `displayName`) keyed by Firebase Auth UID.
4. Enable Email/Password sign-in in Firebase Auth.
5. Sync Gradle, run on device/emulator (minSdk 24).

## What's wired up in Step 1
- Hilt DI graph (Application, DB, Firebase, Repository bindings)
- Room DB (`products` table) as offline-first local cache
- Firestore sync (`ProductRepository.syncFromRemote`)
- Firebase Auth login flow (`AuthRepository` + `LoginUseCase` + `LoginViewModel`)
- Navigation Compose graph: Splash → Login → Products → Cart → Checkout → History, plus Settings
- Material 3 theme with dynamic color (Android 12+) and light/dark schemes
- Clean separation: domain use cases return a sealed `Result<T>`, ViewModels expose `StateFlow`

## What's wired up in Step 2 — Firebase Configuration
See `firebase/STEP2_SETUP.md`. Auth, Firestore (offline persistence), Storage, and FCM
are all connected; `dev`/`prod` product flavors point at separate Firebase projects.

## What's wired up in Step 3 — Multi-Tenant Architecture
See `firebase/STEP3_4_SETUP.md` for the full design writeup. In short: one Firebase
project (per environment) hosts unlimited companies under `companies/{companyId}/...`.
A user's own `users/{uid}` doc is the single source of truth for which `companyId`
they belong to, and every Firestore/Storage rule checks that field before allowing
access — there is no path, query, or guessable ID that crosses tenants. The local
Room cache is tenant-tagged too (`ProductEntity.companyId`) and wiped on logout.

## What's wired up in Step 4 — Authentication
Splash (real auto-login, not a timer) → Company Code verification → Login, with
Company Registration and Forgot Password as siblings off that flow. `SessionManager`
(DataStore) caches the last verified session for instant/offline-tolerant boot;
`AuthRepository` is the fail-closed source of truth that re-validates company
membership and active status on every login and auto-login. Logout clears the
session cache, the local product cache, and unsubscribes the device's FCM topic
for that company.

## Next steps (not yet built)
- Cart state management (in-memory or Room-backed cart table)
- Order/transaction Room entity + Firestore write-back with offline queue (rules are
  already staged for `companies/{companyId}/orders`)
- Receipt printing (Bluetooth ESC/POS)
- Role-based navigation gating (OWNER/ADMIN/CASHIER) within the authenticated app
- Product search/filter, barcode scanning
- Staff management screen (invite/deactivate users within a company)

## Git
```
cd RsPos
git init
git add .
git commit -m "Step 1: project scaffold — Clean Architecture + Hilt + Room + Firebase + Compose Nav"
```
`google-services.json` and keystores are gitignored — add them locally per environment.
