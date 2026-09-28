# RsPos — Web (React/JSX rebuild)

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

## Project shape

- `src/firebase.js` — Firebase SDK init (ported from `src/config/firebase-config.js`)
- `src/lib/` — session, permissions, tenant-scoped Firestore helpers, UI helpers
- `src/components/` — `RequireAuth` (route guard), `Shell` (sidebar+topbar chrome)
- `src/pages/` — one component per route; `ComingSoon.jsx` stands in for
  modules not yet ported (see `CONVERSION_STATUS.md`)
- `firebase/` — Firestore/Storage security rules and indexes, unchanged
  from the original — no backend changes needed for this rebuild
