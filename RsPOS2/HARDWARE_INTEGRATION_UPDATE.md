# Hardware Integration + Crash Reporting — Update

Central Hardware Manager (PRD section 7) plus a weighing-scale workflow
(PRD section 6) and, alongside it, an app-wide crash-reporting layer.
Neither had an update doc when this delivery landed — this backfills one,
matching the format the rest of this project's update docs use.

## What changed

- **New `src/lib/hardwareManager.js`** — one `localStorage`-backed config +
  status record per device type (`scanner`, `receiptPrinter`, `cashDrawer`,
  `labelPrinter`, `scale`), a pub/sub so any component re-renders live on a
  connect/disconnect, and a uniform `testDevice(type)` entry point the
  Test Center and each device card's "Test" button both call. Deliberately
  per-browser/per-till, not synced through TenantDB/Firestore — a till's
  hardware is physically attached to that till, not to a company or user
  account.
- **New `src/pages/Hardware.jsx`** — Settings → Hardware & Devices: one
  card per device type (status, Configure, Test), wired into
  `permissions.js` (`PAGE_KEYS`, owner/manager role default) and
  `Shell.jsx` nav.
- **New `src/lib/scale.js`** — Web Serial scale integration. Reads the raw
  serial stream and extracts a weight via a configurable regex "protocol
  preset" (generic ASCII CAS/Toledo-style, plain-number) rather than
  hard-coding one scale brand, per the PRD's explicit "do not hard-code a
  specific scale brand." `streamWeight()` for live reads,
  `readStableWeight()` for a one-shot settled reading. Chromium-only
  (`isSupported()` gate, same pattern as `cashDrawer.js`'s WebUSB check).
- **New `src/lib/weightBarcode.js`** — decodes/encodes GS1-style variable-
  measure barcodes (PLU + weight-in-grams or PLU + price-in-cents) against
  a configurable prefix/digit-width preset, same "configurable, not
  hard-coded" approach as `scale.js`. Does not validate the EAN-13 check
  digit — a label-printer rounding quirk shouldn't hard-fail at the till
  when manual entry is always the fallback.
- **New `src/components/WeighModal.jsx`** — "place on scale → read →
  confirm" flow for weight-priced products: live reading with a stable/
  settling badge, manual-kg fallback always available, and a "Print
  weighed label" action that encodes the live weight into a scannable
  label via `weightBarcode.js` + `print.js`'s label pipeline. Wired into
  `Pos.jsx` for weight-unit products.
- **Crash reporting (new — not in the original vanilla-JS app):**
  - `src/lib/crashReporter.js` — `window.onerror`,
    `window.unhandledrejection`, and React render errors (via
    `ErrorBoundary`) all funnel into one `logCrash()` that writes to a
    new platform-level `crashLogs` Firestore collection. Per-session
    signature dedupe + a 20-report cap so a crash loop can't turn into a
    Firestore-write loop. Never throws — a logging failure falls back to
    `console.error` instead of becoming a second crash.
  - `src/components/ErrorBoundary.jsx` — wraps the whole app in
    `main.jsx` (outside `BrowserRouter`/`SessionProvider`), so a render
    crash gets a "Reload" screen instead of a blank white page.
  - `src/pages/CrashLogs.jsx` + `src/components/SuperadminShell.jsx` —
    superadmin-only console (`/superadmin/crash-logs`) over the log
    collection: unresolved/resolved/all filter, expandable stack traces,
    resolve/delete, CSV export.
  - `firebase/firestore.rules` — new `crashLogs` match block, deliberately
    NOT nested under `companies/{companyId}` (a crash can happen before a
    company session exists, and stack traces can leak internal file
    paths/variable names a company owner shouldn't see even for their own
    crashes). Read/update/delete are superadmin-only; create is open to
    any signed-in client, since the client reporting on itself can't first
    prove itself trustworthy.

## Cleanup — orphaned `Checkout.jsx`

`CONVERSION_STATUS.md`'s "Checkout: auto-print + auto-return" entry says
`Checkout.jsx`/`/checkout` was removed and its import deleted. The route
and import were gone, but the file itself shipped in this zip anyway —
dead code nothing referenced. Deleted to match what the status doc already
claims.

## Known gap — pre-login crashes can't actually be logged

`crashReporter.js`'s own comment says the `crashLogs` collection is
un-nested specifically because *"a crash can happen before a company
session even exists (e.g. on the login screen)."* But the Firestore rule
is `allow create: if isSignedIn() && ...`, and nothing in the app signs a
visitor in (anonymously or otherwise) before they submit credentials on
the Login page. Since `ErrorBoundary` wraps the app above
`SessionProvider`/routing, a render crash on the Login screen itself is
exactly the case the design note calls out — and that write will be
rejected by the rules and silently fall back to `console.error`, never
reaching the superadmin console. Two ways to close this, not picked here
since it's a product call (anonymous auth adds an auth-state case
everywhere else checks `request.auth`; a rules exception keyed on
`request.resource.data` shape only needs a rules change):
- add Firebase anonymous sign-in before the crash reporter installs, or
- loosen `crashLogs`' create rule to not require `isSignedIn()`, relying
  on the existing shape checks + per-session cap instead.

## ~~Known bug — `plu4-weight5-grams` preset digit-width mismatch~~ (fixed)

**Fixed in the hardware fixes update:** the preset is now 2-digit prefix +
4-digit PLU + 1 verification digit + 5-digit weight + check digit (13
digits), the common scale-label layout. See `HARDWARE_SETUP.md`.


In `weightBarcode.js`, the `plu4-weight5-grams` preset is labeled
*"2-digit prefix + 4-digit PLU + 5-digit weight in grams"* but its
`valueDigits` is set to `6`, not `5`. A company that picks this preset by
its label will get 13-digit codes that don't match what the label
describes (2+4+6+1 checksum digit = 13, which happens to still total 13 —
so it "works" arithmetically — but decodes one digit wider than the label
promises, e.g. a printed label meant to read as `01234` grams could
instead decode as a 6-digit value). Needs a decision on which is actually
right (5-digit value truncated to fit, or the label corrected to say
6-digit) before a company relies on this preset.

## Not covered by this delivery

**Update:** direct printing (QZ Tray, WebUSB and Web Serial ESC/POS), drawer
kicks over those connections, and offline barcode/QR rendering were added
later. See `HARDWARE_SETUP.md`.

- Receipt/label printer and cash-drawer/scanner connectivity itself route
  through the browser print dialog / WebUSB, unchanged from before this
  pass — `hardwareManager.js` only centralizes config/status/testing
  around them, it doesn't add new transport layers.
- No server-side device/terminal registry (already called out as
  out-of-scope in `CONVERSION_STATUS.md`) — hardware config here stays
  per-browser `localStorage`, same limitation as the pre-existing
  `cashDrawer.js` WebUSB grant.
