# Publishing RsPOS on Google Play (Trusted Web Activity)

The Play Store app is a thin Android wrapper (Trusted Web Activity, TWA)
around the web app you already deploy to Firebase Hosting: one codebase,
updates go live when you deploy the website, and it runs in full-screen
Chrome with camera, USB, Bluetooth and printing exactly like the browser.

> The Kotlin project at the repository root (`app/`, package `com.rspos`) is
> a separate, older native prototype with its own data model. The TWA uses
> a different package name (`com.rspos.pos`) so the two never clash.

## 1. Before you start
- The site must be live on your own domain over HTTPS (e.g. `https://pos.yourdomain.my`), deployed with `npm run build && firebase deploy --only hosting`.
- `https://<domain>/manifest.json` loads, and Lighthouse → PWA shows it installable.
- A Google Play developer account (one-time USD 25) and a **privacy policy URL**: use `https://<domain>/privacy` (fill in your company details in `src/pages/Legal.jsx` first).

## 2. Build the Android wrapper with Bubblewrap
```bash
npm i -g @bubblewrap/cli
mkdir rspos-twa && cd rspos-twa
bubblewrap init --manifest https://<domain>/manifest.json
#   Application ID: com.rspos.pos     Display mode: standalone
#   Orientation: any                  Status bar colour: #ffffff
#   Signing key: let it create one, and BACK IT UP (with its passwords)
bubblewrap build          # → app-release-bundle.aab (+ a test APK)
```

## 3. Digital Asset Links (removes the browser address bar)
1. Upload the `.aab` in Play Console → your app → Release → Testing → Internal testing.
2. Play Console → Setup → **App signing**: copy the *App signing key* **SHA-256** fingerprint.
3. Put it in `public/assetlinks.json` (replace `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT`; add your upload key's fingerprint too if you sideload test builds), then redeploy hosting.
4. Check `https://<domain>/.well-known/assetlinks.json` returns that JSON (served by the rewrite in `firebase.json`, because Hosting skips dot-folders).

## 4. Store listing checklist
- App name "RsPOS — POS for Malaysian shops", short and full description (BM + English), category **Business**.
- Icon 512×512 (`public/icons/icon-512.png`), feature graphic 1024×500, at least 2 phone and 1 tablet screenshots (POS, Inventory, Reports).
- Data safety form: collects name, email, phone (account); purchase history and customer info (app functionality); encrypted in transit; users can request deletion (Privacy Notice / Settings → Account).
- Content rating questionnaire; target audience 18+ (business app).
- Sign-in for reviewers: create a demo shop via `/signup` and give the username/password in *App access*.

## 5. Updates
Web changes need no new Play release — deploy hosting. Only rebuild the
`.aab` (bump `appVersionCode` in `twa-manifest.json`) when the wrapper
itself changes (icon, name, colours, package settings).
