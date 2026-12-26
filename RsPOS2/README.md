# RsSmart POS (RsPos) — Web (React/JSX rebuild)

RsSmart POS is part of **RsSmart** by **RS SMART SOLUTIONS** (RsSmart Sales, RsSmart ERP, RsSmart POS, WhatsApp Automation). Code names (RsPOS2, rspos, RSPOS_*) stay as they are.

React + Vite rebuild of the original vanilla-JS multi-page RsPos web app.
Same Firebase/Firestore backend, same design tokens, same SRS-driven
architecture (tenant scoping, offline persistence, audit logging) — the
frontend is being ported to JSX in phases. See `CONVERSION_STATUS.md` for
what's converted vs still a placeholder.

## Run it

```bash
npm install
npm run dev
```

Opens on http://localhost:5173. Sign in with an existing RsPos username/
password (accounts are created by a superadmin/company owner — there's no
self-service signup, same as the original).

## Run it locally without a real Firebase project

Uses the Firebase Emulator Suite (needs Java 11+ and `npm i -g firebase-tools`):

```bash
firebase emulators:start --project demo-rspos --only auth,firestore,functions
# in another terminal:
VITE_USE_EMULATORS=true VITE_FIREBASE_API_KEY=demo VITE_FIREBASE_PROJECT_ID=demo-rspos npm run dev
```

With `VITE_USE_EMULATORS=true` the app talks to the local Auth, Firestore,
Storage and Functions emulators instead of a live project (never set it in a
production build). Create a first superadmin with the Admin SDK — an Auth
user plus `superAdmins/{uid}` and `usernames/{name}` docs — then sign in and
create a company from the Superadmin console.

## Build

```bash
npm run build
```

Outputs a static `dist/` folder — deploy anywhere that serves static files
(the included `_redirects` handles SPA routing on Netlify-style hosts;
for other static hosts, configure a catch-all rewrite to `/index.html`).

## Production build protection

`npm run build` makes the published app hard to read in the browser's
developer tools:

- no source maps are generated or deployed (`*.map` is also excluded from
  hosting);
- RsPos's own JavaScript is obfuscated (renamed identifiers, all text moved
  into an encoded table) — the React/Firebase library chunks are left as is;
- `debugger` statements, `console.log/info/debug` calls and comments are
  stripped;
- hosting sends security headers (no framing, no MIME sniffing, HSTS,
  permissions limited to camera / USB / serial / Bluetooth for the till).

What this can and can't do: code that runs in a browser can always be
downloaded, so obfuscation only makes it very hard to read or copy. Nothing
secret is in the app — the MyInvois client secret and QZ Tray private key
live only in Cloud Functions / Secret Manager, and every read/write is
checked by the Firestore security rules. The Firebase web config (API key,
project id) is public by design; lock the key to your domain in Google
Cloud Console → APIs & Services → Credentials, and consider Firebase App
Check for extra protection.

## Guides

- `HARDWARE_SETUP.md` — printers, scanners, drawers, scales
- `EINVOICE_SST_UPDATE.md` — LHDN e-Invoice and SST
- `RETAIL_PHASE1_UPDATE.md` — rounding, packs, price levels, stock take, approvals, BM/中文
- `RETAIL_PHASE2_UPDATE.md` — wholesale invoices, delivery, expiry, reorder, profit, customer display, accounting export
- `SELLING_RSPOS.md` — self sign-up, trials and plans, setup wizard, Terms / PDPA
- `PLAY_STORE.md` — publishing on Google Play (Trusted Web Activity)

## Project shape

- `src/firebase.js` — Firebase SDK init (ported from `src/config/firebase-config.js`)
- `src/lib/` — session, permissions, tenant-scoped Firestore helpers, UI helpers
- `src/components/` — `RequireAuth` (route guard), `Shell` (sidebar+topbar chrome)
- `src/pages/` — one component per route; `ComingSoon.jsx` stands in for
  modules not yet ported (see `CONVERSION_STATUS.md`)
- `firebase/` — Firestore/Storage security rules and indexes, unchanged
  from the original — no backend changes needed for this rebuild
