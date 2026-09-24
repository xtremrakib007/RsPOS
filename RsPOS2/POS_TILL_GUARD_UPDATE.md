# Shift Open/Close Gate on Sales & Refunds — Update

`cash-register.js` already implemented Open Day / Close Day in full (see
`OPEN_DAY_CLOSE_DAY_UPDATE.md`), and `pos-screen.js` already blocked
**New Sale** until a till was open. This pass closes the gaps around that:
the check only lived in one page, wasn't branch-aware, and didn't cover
refunds.

## What changed

- **New `src/js/lib/till-guard.js`**: pulled the "is there an open till right
  now?" check out of `pos-screen.js` into one shared module — `getOpenTill()`
  returns the open `cashRegisterSessions` doc (or `null`), and
  `guardOpenTill(rootEl, { action })` renders the blocking "Open the till
  first" card and returns `true` if the page should stop initializing.
- **Branch-scoped**: the check now matches the open session's `branchId`
  against the current user's active branch (`Session.get().branchId`).
  Previously it was `status == "open"` with no branch filter at all, so at a
  multi-branch company, one branch opening its till silently unlocked sales
  at every other branch too. Sessions from before this change have no
  `branchId` stamped on them — those still count as open for whichever
  branch is currently active, so no existing open session gets invalidated.
- **Refunds now gated too** (`refunds.js`): refunding a completed sale moves
  cash back out of the drawer exactly like a sale moves it in, but the page
  had no till check at all — a manager could process a refund against a
  drawer nobody had opened or counted. It now uses the same
  `guardOpenTill(..., { action: "refund" })` call `pos-screen.js` uses.
- `pos-screen.js` itself is otherwise unchanged in behavior — its own inline
  check was replaced with a call to the shared module.

## Fix — branch match was too strict and blocked checkout

The first version of `getOpenTill()` required the checking user's
`Session.get().branchId` to exactly equal the open session's `branchId`.
That broke checkout in the most common real setup: `branchId` is only ever
populated on a user's session when they explicitly visit **Branches** and
click "switch branch" (`branches.js`); it's never stamped at login or onto
the member doc otherwise, and a cashier's normal path (`landingPageFor`
sends cashiers straight to **New Sale**) never passes through that page. So
a manager could open the till after picking a branch, and every cashier
selling at that branch would still carry `branchId: null` — an exact-match
check rejected that as a mismatch and showed "Open the till first" even
though the till was genuinely open.

Fixed: a missing `branchId` on either side (the till, or the person
checking) is now treated as "no scoping conflict," not a mismatch. The
branch filter only actually excludes a till when both sides have a real,
different branch selected — which today mostly won't happen until branch
assignment is wired more deeply (see below), so this fix effectively
restores pre-branch-scoping behavior while leaving the scoping in place for
when it's needed.

### Real follow-up this points to

Branch assignment isn't actually threaded through the account model yet —
nothing ever writes `branchId` onto a member/employee doc, so "which branch
does this cashier belong to" only exists transiently, per-tab, via
`Session.setBranch()` after a manual switch. A proper fix would have
`employees.js` capture an assigned branch per staff member and
`admin-create-account.js`/`session.js`'s `activateCompany()` stamp it at
login the way `m.branchId` is already read (but never written). That's a
real feature on its own, not a one-line change — noted here rather than
attempted as part of this fix.

- **Cash reconciliation doesn't yet account for refunds processed mid-session**:
  `expectedCashFor()` in `cash-register.js` sums cash sales with
  `status == "completed"`; a sale refunded during the same session flips to
  `status == "refunded"` and drops out of that sum entirely, but the cash
  actually handed back to the customer at refund time is never subtracted.
  Net effect: the "expected cash" figure can be overstated by the refunded
  amount whenever a refund happens between Open Day and Close Day. Gating
  refunds on an open till (this pass) makes this more likely to surface, not
  less — worth fixing next by having `expectedCashFor` also pull
  `refundedAt >= session.createdAt` docs and subtract the cash portion of
  each.
- **Held-sales and checkout pages weren't touched**: `held-sales.js` always
  redirects to `pos.html` before a resumed sale can be completed, and
  `checkout.js`'s cart is in-memory-only (never persisted across a page
  load), so a direct visit to `checkout.html` always finds an empty cart and
  bounces back to `pos.html`. Both already funnel through the gate that's
  now shared, so neither needed its own copy of the check.

## Fix — Close Day (and cash in/out) rejected by Firestore rules

`firestore.rules`'s `cashRegisterSessions` **update** rule accidentally
reused `stampedOnCreate()`, a helper meant only for create rules. It
requires `request.resource.data.createdBy == request.auth.uid` — correct
for "the person creating this doc must be who they say they are," wrong
for an update, where `createdBy` never changes and instead silently means
"only the exact account that opened the day is allowed to touch it again."

Effect: Cash In / Cash Out entries and Close Day all go through
`updateDoc()`, so any of them done by someone other than the original
opener — a manager closing a cashier's till, or a shift handover to a
different cashier, which is the normal case, not an edge case — got
rejected outright with a Firestore permission-denied error. This is almost
certainly what "Open Day / Close Day not working" was: it works fine when
the same account opens and closes (nothing exposed the bug), and fails for
everyone else.

Fixed with a new `preservesAuditFields()` helper that checks the audit
fields (`companyId`, `createdBy`, `createdAt`) aren't being rewritten by
the update, without requiring the updater to be the original creator.
Applied to `cashRegisterSessions`'s update rule; this was the only place in
the file `stampedOnCreate` was (mis)used on an `allow update` rather than
an `allow create`.

**This needs a rules redeploy to take effect** — a JS-only fix would not
have helped here:
```
firebase deploy --only firestore:rules
```

## The real reason both fixes "didn't work" — stale service worker cache

`service-worker.js` cached static JS/CSS **cache-first**, on the stated
assumption that "they're versioned by deploy, not by request." That's not
true here: every JS file is served from the same fixed URL on every deploy
(no content hash, no `?v=` query string), so cache-first meant that once a
browser had fetched, say, `checkout.js` or `cash-register.js` once, it kept
serving that exact cached copy on every future visit and **never checked
the network again** — regardless of how many times the underlying file
changed on the server, until `CACHE_NAME` was bumped by hand. That's the
actual explanation for "still not working, both features": the till-guard
fix, the checkout branch-matching fix, and the firestore.rules fix were all
real and all shipped, but already-installed clients kept running whatever
JS they'd cached from before any of this work started.

Fixed two ways:
1. **`CACHE_NAME` bumped to `v7`** — forces `activate` to delete every
   previously cached entry once, unsticking any device currently serving
   stale files.
2. **Static assets switched to stale-while-revalidate** — a cached copy is
   still served instantly (keeps the app fast/offline-capable), but every
   request also fires a background fetch that overwrites the cache with
   whatever the server currently has. This is the part that actually fixes
   the underlying problem: from now on, a deploy reaches an
   already-installed client after one extra page load, with no more manual
   `CACHE_NAME` bumps required per release.

**After deploying this**, users may need to fully close and reopen the
app (or do one hard refresh) once, so the browser picks up this very
service-worker.js update itself — a service worker update always requires
at least one reload to take control. After that one time, this class of
"I deployed but nothing changed" problem shouldn't recur.

## The actual bug behind "checkout refreshes and clears the cart"

None of the previous three fixes (branch scoping, firestore rules,
service-worker caching) were this bug — they were real, but this is what
was actually causing the reported symptom, and it's architectural, not a
typo.

`pos.html` and `checkout.html` are separate HTML documents in this
multi-page app — each one loads its own fresh copies of every JS module.
`cart.js` kept its `lines`/`customerId` in plain module-level variables with
no persistence. Clicking **Checkout** on the POS screen does
`location.href = "/src/pages/checkout.html"` — a full page navigation,
which wipes all JS memory, cart included. `checkout-screen.js`'s `init()`
then correctly found an empty cart (because the page had just reloaded)
and immediately bounced back to `pos.html`. From the outside that entire
round trip looks exactly like "I click checkout, the page refreshes, and
the cart is gone" — because that is precisely what was happening. The same
thing happened in reverse on "Back to cart," and — separately discovered
while tracing this — on **Resume** in Held Sales, which calls
`Cart.loadLines()` and then also navigates to `pos.html`.

Fixed in `cart.js`: cart state now mirrors into `sessionStorage` on every
change and hydrates from it on load. `sessionStorage`, not `localStorage`,
on purpose — this is a live, unsaved till transaction that should survive
the ordinary page hops within one checkout attempt, but should NOT
reappear days later after the tab/app was closed and a different session
started.

## Shift Management & Sales Screen checklist — audit + gaps closed

Went through the requested list against the actual codebase. Most of it was
already built; three real gaps got closed this pass.

**1. Shift Management**
- Mandatory open shift — ✅ already built (`lib/till-guard.js`, this doc).
- Opening cash count by denomination — ✅ already built (`lib/cash-count.js`).
  **Default RM200, configurable** — the "configurable" half was missing:
  `OPENING_FLOAT_TARGET` was a hardcoded constant, and — worse —
  `firestore.rules` hardcoded the same `200` in the create rule, so even a
  client-side config field would have been silently rejected server-side.
  Fixed: added `openingFloatTarget` to Settings > Company profile
  (`settings.js`), `cash-register.js` reads it (default 200 if unset), and
  the Firestore rule now reads it via `get()` on the company doc instead of
  comparing to a literal `200`.
- **Auto branch from logged-in user** — was a real gap: nothing ever wrote
  `branchId` onto a member/employee doc (see the branch-scoping fix earlier
  in this doc); `Session.get().branchId` only ever got set by manually
  visiting Branches and clicking "switch till." Fixed in `employees.js`:
  create-user and edit-access panels now have a Branch dropdown that stamps
  `branchId`/`branchName` onto the member doc — `session.js` already reads
  `m.branchId` at login (it just had nothing to read before), so this is
  what actually makes "auto branch from logged-in user" true.
- **Register assignment** — was missing entirely: `terminal.js` only ever
  gave a *device* a random local ID, with no admin-visible, nameable
  "register" concept to assign it to. Added a `registers` subcollection
  (per branch), managed from Branches > "Manage registers"
  (`branches.js`), and Open Day (`cash-register.js`) now has a required-if-
  available Register dropdown, remembered per device in `localStorage` and
  stamped onto the session (`registerId`/`registerName`), shown on the open
  session card and in session history.
- Close shift with cash reconciliation — ✅ already built.
- X & Z Reports — ✅ already built (`lib/print.js`'s
  `printShiftReadingReport` / `printDayClosingReport`, wired to "Print X
  Report" and the Close Day flow).

**2. Professional Sales Screen**
- Hold/Resume/Park Sale — ✅ already built, and Resume's cart-wipe bug is
  fixed earlier in this doc.
- Split payments — ✅ already built (`checkout-screen.js`'s split rows UI).
- Manager approval workflow — ✅ already built (`lib/manager-approval.js`,
  gates Close Day past the variance tolerance).
- Offline support — ✅ already built for the core data layer: Firestore is
  initialized with `persistentLocalCache`/`persistentMultipleTabManager`
  (IndexedDB-backed reads/writes that queue offline and replay on
  reconnect). Not built: an explicit "you're offline" UI indicator — the
  underlying capability exists, but nothing currently surfaces connection
  state to the cashier. Worth adding if offline use is common enough that
  cashiers need to *see* it's happening, not just have it work silently.
- Optimized cashier layout — not touched this pass; existing layout wasn't
  flagged as broken, so left as-is rather than redesigned speculatively.

## Correction to the previous entry

The previous entry in this doc said there was no offline UI indicator. That
was wrong — `shell.js` already has a live "Online / Offline — queued
locally" strip (`renderSyncStrip`, styled in `base.css`, wired to the
browser's `online`/`offline` events) in the topbar of every page. Offline
support, including the visible indicator, was already complete. No code
change needed here; flagging the correction so this doc stays accurate.

## Inventory checklist — a critical checkout blocker found along the way, plus the requested features

**Found while building this — a live checkout blocker, fixed immediately:**
`checkout.js` had `if (!branchId) throw new Error("No active branch selected
for this register")`. Since `session.branchId` is null for most cashiers by
default (see the branch-scoping notes earlier in this doc), this would have
hard-failed checkout for most companies the moment the earlier cart-persistence
bug stopped masking it. Fixed: if there's no branchId, and the company has
zero or exactly one branch, it's resolved automatically (and remembered on
the session) instead of failing — only genuinely ambiguous cases (no
branchId assigned, AND more than one branch exists) still stop with a clear
message telling someone to assign a branch. **Test checkout again after this
one** — it's a bigger deal than anything below.

**Batch/Lot tracking + Expiry dates** — new `stockBatches` collection.
Inventory > "Batches & Expiry": receive a batch (product, batch/lot number,
expiry date, quantity, cost), which adds to `stockQty` exactly like a manual
stock-in always has — this adds traceability on top of the existing number,
it doesn't replace it. Expired / expiring-within-30-days counts shown as
badges at the top.

**Serial numbers** — new `productSerials` collection. A product gets a
"Track by serial number" checkbox in Products; Inventory > "Serial numbers"
lets you paste in serials (one per line) to add to stock, and mark
individual ones sold/returned. **Not wired into POS** — checkout.js's cart
has no concept of "which specific unit," only quantities. Making a cashier
pick an exact serial at sale time means touching the product picker, cart
line schema, and the checkout transaction together — flagged as a real
follow-up, not attempted here given how sensitive checkout.js has already
proven to be this session.

**Multi-unit support** — added `unitConversions` to the product schema
(e.g. "Carton = 24 pcs"). Hooked into batch receiving: pick "Carton" and
enter 5, and it adds 120 base units to stock automatically. **Not** wired
into the POS sell-side (selling "by the carton" at checkout) — that would
require each variant's stock to derive from one shared base-unit pool
instead of each having its own independent count, which is a real
restructuring of `checkout.js`'s stock deduction, not a bolt-on. Scoped out
for the same reason as serials above.

**Stock transfers** — new `stockTransfers` collection, a log of stock
moving custody between branches (product, quantity, from/to branch, note).
**Real limitation, not a bug**: `product.stockQty` is one company-wide
number, not split per branch anywhere in this codebase — so a transfer here
is a paperwork/audit trail, not an actual move of stock out of one branch's
count into another's, because no separate per-branch counts exist to move
between. Building real per-branch stock (a `stockByBranch` map, plus
updating checkout.js, cash-register.js, and reports to read from it) is a
bigger, cross-cutting change on its own — this is flagged rather than
half-built in a way that would make the company-wide stock figure wrong.

**Stock adjustments** — already existed; added a reason-category dropdown
(Damaged, Recount/stock take, Shrinkage, Theft/loss, Return to stock, Other)
alongside the free-text note, matching the pattern already used for
Expenses, instead of a single free-text field.
