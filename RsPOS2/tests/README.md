# RsPOS tests

Everything runs locally against the Firebase emulators with demo data. No
real Firebase project, no secrets, and nothing is sent to LHDN (a fake
MyInvois server stands in for it).

```bash
cd RsPOS2
npm ci && (cd functions && npm ci) && (cd tests && npm ci)
npx playwright@1.56.1 install chromium   # once
bash tests/run.sh                        # all suites (~30 min)
bash tests/run.sh sales b12 rules-sub    # only some
KEEP_RUNNING=1 bash tests/run.sh sales   # leave emulators + Vite up
```

Needs Node 20+ and Java 11+ (Firestore emulator). CI runs the same on every
pull request that touches `RsPOS2/` (`.github/workflows/rspos-web.yml`) and
uploads `tests/.logs/` when something fails.

`run.sh` starts the Auth / Firestore / Functions emulators (config from
`RsPOS2/firebase.json`), `support/fakeMyinvois.cjs` on :7788 and Vite on
:5199, then before each suite wipes the data and seeds it again:
`support/seed.cjs` (superadmin `sadmin`), `e2e/setup.mjs` (a company made
through the superadmin console: owner `owner1`), `support/seed2.cjs`
(branches KL and PJ, products, customer, `cashier1`, `cashier2`, `super1`,
`driver1`). All passwords are `Passw0rd!`.

## Suites

| Suite | Covers |
|---|---|
| `sales` | Cash / card / credit / split sales, weighed items, offline receipt numbers, refunds, till expected cash |
| `round` | 5-sen cash rounding, receipts, X/Z reports, partial refunds |
| `units` | Cartons / packs, extra barcodes, price levels, quantity prices |
| `quick` | Quick-item buttons, open-price items |
| `approvals` | Manager PIN approvals at the till |
| `partial`, `crosssession` | Line-level refunds, refunds across till sessions |
| `stocktake` | Stock take counting and posting |
| `lang` | Bahasa Melayu / 中文 screens and receipts |
| `qrall`, `einv`, `rnote` | Receipt QR, LHDN e-Invoice (individual, consolidated, requests), refund notes |
| `b12` | Invoices & aging, statements, A4 invoice / DO, home delivery, driver role |
| `b36` | Expiry alerts, reorder suggestions, profit by product, price changes, shelf labels |
| `b7` | Customer display, accounting export, back office translation |
| `c` | Self sign-up, setup wizard, trial / grace / expiry / suspension, superadmin plans, legal pages |
| `test`, `hwui`, `ble`, `blesale` | Hardware: serial / USB / Bluetooth printers, drawer, scale, scanner (faked devices; `fixtures/hwtest.html`) |
| `offline`, `closeday`, `emp`, `po`, `misc` | Offline selling, day close, employees, purchase orders, backup and misc |
| `povariants`, `branchstock` | Receiving into variants, per-branch stock (run on pre-branch data, `LEGACY_STOCK=1`) |
| `rules-test`, `rules-sub` | Firestore security rules (cashier limits, subscription gate) |
| `mathtest` | e-Invoice document arithmetic |

Each suite prints `PASS` / `FAIL` lines; a suite fails on any `FAIL`, a
non-zero exit, or no `PASS` at all.

A few suites continue from the data another leaves behind and run straight
after it, without reseeding: `closeday` after `sales` (closes the day that
`sales` opened), `crosssession` after `partial`. Asking for either one runs
the pair. `offline` runs against the **production build** (service worker,
obfuscated code): the runner builds it against the emulators and serves it
with `vite preview` on :4173.

## Writing a new suite
Copy an existing `e2e/*.mjs`: `launch()` / `login()` from `lib.mjs`, POS helpers
(`gotoPos`, `scan`, `pay`, `openDayIfNeeded`) from `pos.mjs`, and `ok()` / `q()`
(query Firestore with the admin SDK) from `p1lib.mjs`. Add its name to
`SUITES` in `run.sh`.
