# Step 3 & 4 — Multi-Tenant Architecture + Authentication

## Data model

```
companyCodes/{CODE}            -- public lookup: { companyId, companyName, active }
companies/{companyId}          -- { name, code, ownerUid, active, createdAt }
companies/{companyId}/products/{productId}
companies/{companyId}/orders/{orderId}     -- rule staged, not yet written by client
users/{uid}                    -- { companyId, companyCode, companyName, role,
                                     displayName, email, active, fcmToken, createdAt }
```

`users/{uid}` is top-level (not a subcollection of `companies`) because Firebase Auth's
uid namespace is global to the project — one uid maps to exactly one company. Every
rule that scopes access to a company reads this doc's `companyId` field and compares
it against the path being accessed. That single check is the entire isolation
boundary: no query, subcollection, or storage path exists outside `companies/{companyId}/...`,
so there's nothing to accidentally expose even if a companyId leaks.

`companyCodes` exists only so the Company Code screen can resolve a human-typed code
to a companyId *before* the user is signed in, and so registration can check "is this
code taken" without needing to enumerate `companies` (which requires membership).

## Why the Company Code screen exists even though `companyId` is fixed per uid

Once a user is created, their `companyId` never changes — so technically email+password
alone is enough to resolve who they are. The Company Code step is a deliberate second
factor of *intent*: it stops a cashier from one company mistakenly authenticating
into a different company's context on a shared/misconfigured device, and it fails
loudly (`AuthRepositoryImpl.loadAndVerifySession`) rather than silently if the two
ever disagree — signing the user back out immediately.

## Registration flow (`CompanyRepositoryImpl.registerCompany`)

1. Pre-check `companyCodes/{CODE}` doesn't exist (fail fast, avoid orphaning an Auth account).
2. `createUserWithEmailAndPassword` — this both creates and signs in the new user,
   which is required because the writes in step 3 need `request.auth.uid` to already
   be set for the rules to allow them.
3. One Firestore transaction: re-check the code (closes the race window), then create
   `companies/{companyId}`, `companyCodes/{CODE}`, and `users/{uid}` together. If any
   part fails, nothing is written.
4. If step 3 throws, the just-created Auth account is deleted (`currentUser.delete()`)
   so a failed registration never permanently claims an email address.

## Session lifecycle

- **Login**: `AuthRepositoryImpl.login(companyId, email, password)` signs in, then
  routes through `loadAndVerifySession` with the company ID the user just verified.
  Mismatch or inactive account → sign back out, return an error.
- **Auto-login (Splash)**: `AutoLoginUseCase` checks `isSignedIn()` (local, free) then
  `currentSession()`, which re-reads `users/{uid}` fresh from Firestore — this is what
  catches an account being deactivated between sessions. If that fails but a
  `SessionManager` cache from a previous successful login exists, Splash opens
  optimistically (handles "genuinely offline at launch") rather than force-logging-out
  a legitimate user for a network hiccup.
- **Logout**: `LogoutUseCase` signs out of Firebase Auth, unsubscribes the FCM topic
  for that company, and wipes the *entire* local product cache (not just that
  company's rows) — deliberately conservative for shared/kiosk devices.

## Testing checklist

1. Register Company A (code `ACME`), confirm you land in Products as OWNER.
2. Log out. Company Code screen → enter `ACME` → Login → sign in with the same
   credentials → should succeed.
3. Register Company B (code `WIDGET`) from a second device/emulator (or after logging
   out of A). Add a product to B's catalog via the Firebase Console under
   `companies/{B's id}/products`.
4. On device A, verify the product from B never appears — `syncFromRemote()` only
   ever reads `companies/{A's id}/products`.
5. In the Firebase Console, try manually editing a Company A user's `companyId` to
   point at Company B's ID, then log in — should fail with "isn't registered under
   that company code" and sign back out. Revert the edit afterward.
6. Set a Company A user's `active` field to `false`, try logging in — should fail
   with "account has been disabled".
7. Forgot Password → enter a real account's email → confirm the reset email arrives.
8. Try registering with an already-taken company code — should fail before creating
   an orphaned Auth account (check the Firebase Auth console to confirm no stray user
   was left behind).
