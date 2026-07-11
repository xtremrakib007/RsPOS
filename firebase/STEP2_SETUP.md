# Step 2 — Firebase Configuration

What changed in code (already done):
- `app/build.gradle.kts` — `dev`/`prod` product flavors (flavor dimension `environment`),
  each with its own `applicationId` suffix, `BuildConfig.ENVIRONMENT`, and
  `BuildConfig.FCM_TOPIC_ALL`. Added `firebase-messaging-ktx`.
- `di/FirebaseModule.kt` — provides `FirebaseAuth`, `FirebaseFirestore` (persistent
  cache in release, memory-only cache in debug), `FirebaseStorage`, `FirebaseMessaging`.
- `data/remote/PosFirebaseMessagingService.kt` — new FCM service: refreshes the stored
  token on rotation, shows a notification for foreground/background pushes.
- `AuthRepositoryImpl.updateFcmToken()` — syncs the device token to `users/{uid}.fcmToken`
  right after login and whenever FCM rotates the token.
- `AndroidManifest.xml` — `POST_NOTIFICATIONS` permission, FCM service registration,
  default notification channel/icon metadata.
- `MainActivity.kt` — requests the Android 13+ notification permission at launch and
  subscribes the device to the environment-scoped broadcast topic.
- `firebase/firestore.rules` and `firebase/storage.rules` — starter rules matching the
  `users/{uid}.role` field the auth flow already reads.

## Console setup (do this once per environment)

You need **two separate Firebase projects** — one for dev, one for prod — so a bug in
a debug build can never touch real inventory/sales data.

For **each** project (`rspos-dev` and `rspos-prod`, or your own naming):

1. **Create the project** at console.firebase.google.com.
2. **Add an Android app**:
   - Dev project → package name `com.rspos.dev`
   - Prod project → package name `com.rspos`
   - Download the resulting `google-services.json` into:
     - `app/src/dev/google-services.json` (dev project)
     - `app/src/prod/google-services.json` (prod project)
3. **Authentication** → Sign-in method → enable **Email/Password**. Manually create
   your first OWNER user here, then add a matching `users/{uid}` Firestore doc
   (`role: "OWNER"`, `displayName: "..."`) — there's no self-signup flow yet.
4. **Firestore Database** → Create database → start in production mode → paste
   `firebase/firestore.rules` into the Rules tab → Publish. Seed a `products` doc or
   two so `ProductRepositoryImpl.syncFromRemote()` has something to pull.
5. **Storage** → Get started → paste `firebase/storage.rules` into the Rules tab →
   Publish.
6. **Cloud Messaging** → nothing to enable manually; it activates automatically once
   `google-services.json` is in place and the app calls `FirebaseMessaging.getInstance()`.
   To test a push: Firebase Console → Cloud Messaging → "Send test message" using the
   topic `rspos_dev_all` (dev) or `rspos_prod_all` (prod) — the app auto-subscribes
   to whichever matches its flavor on launch.

## Build variants

Android Studio's **Build Variants** panel now shows four combinations
(`devDebug`, `devRelease`, `prodDebug`, `prodRelease`). Use `devDebug` for daily
development against the dev project; ship `prodRelease` to the Play Store / your MDM.

## Not yet done (flagged, not silently skipped)
- The notification icon currently reuses `@mipmap/ic_launcher`. Android wants a flat
  white silhouette for the status bar icon — swap in a proper one before shipping.
- No Cloud Functions/backend triggers pushes yet — sending a push today means using
  the Console's "Send test message" or calling the Admin SDK from wherever your ERP
  backend lives.
- Firestore/Storage rules cover `users` and `products`; the `orders` rule is staged
  ahead of the cart/checkout write-back work mentioned in the README's "Next steps".
