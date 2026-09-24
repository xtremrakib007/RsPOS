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
