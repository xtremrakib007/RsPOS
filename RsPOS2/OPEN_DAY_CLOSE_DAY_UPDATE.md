# Open Day / Close Day — Updated Business Rules

Brings `cash-register.js` (Login → Open Day → Sales → Close Day) in line with
the updated flowchart and business rules. The existing implementation already
had most of the skeleton (opening-float form, cash in/out, closing count,
variance calc, Z-report print, sales-lock-until-open); this pass closes the
specific gaps against the new rules.

## What changed

- **Auto-detect block on Open Day** (`cash-register.js`): Outlet, POS
  Terminal, Cashier, Shift, and Date are now shown and stamped onto the
  session automatically — cashier doesn't type any of it.
- **POS Terminal identity** (new `lib/terminal.js`): a persistent per-device
  ID, generated once and kept in `localStorage`. No server-side terminal
  registry exists yet (see Scoped out).
- **Shift auto-detect**: purely time-of-day (Morning 6–14, Afternoon 14–22,
  Night 22–6). No shift-schedule module exists to detect an actual assigned
  shift.
- **Opening float now must equal exactly RM200**, not just meet a minimum —
  changed in both `cash-register.js` and `firestore.rules` (was `>= 200`, now
  `== 200`) so a modified client can't bypass it.
- **One Open Day per terminal per business day**: checked against this
  terminal's ID + today's date before showing the Open Day form; blocks
  re-opening on the same device the same day.
- **Remarks (optional)** field added to Open Day.
- **Manager approval gate on Close Day**: if `|variance| > RM10`, Close Day
  is blocked until an owner/manager enters their own username + password in
  an approval modal (new `lib/manager-approval.js`). Verified via a
  throwaway second Firebase App instance (same pattern already used by
  `admin-create-account.js`) so the approving manager's check never signs
  the cashier out. Approver's name is stored on the session and printed on
  the Z Report.
- **Z Report labeling**: the printed closing report now says "Z Report — Day
  Closing" and includes Terminal, Shift, Business date, Remarks, and
  "Variance approved by" when present.
- Session history table now shows Terminal and Shift columns, and flags
  approved variances.
- `core/ui.js`'s `Modal.open` gained an optional `onClose` callback (fires
  once, however the modal closes) — needed so the approval modal can resolve
  its promise on cancel, not just on success. Existing `Modal.open` callers
  are unaffected (parameter is optional).

## Scoped out (noted, not silently dropped)

- **Terminal registry / naming**: terminals are anonymous device IDs
  (`T-XXXXXX`), not named/managed entities. A `terminals.html` admin page to
  register, name, and deactivate physical tills is a real feature on its
  own — not built here.
- **Configurable opening-float target and variance tolerance**: both are
  hardcoded constants (`OPENING_FLOAT_TARGET = 200`, `VARIANCE_TOLERANCE =
  10`) in `cash-register.js`, matching the stated rules exactly. Making
  these per-company Settings fields is a natural follow-up but would also
  require the Firestore rule (currently hardcoded to `== 200`) to read from
  a settings doc via `get()`, which is a bigger change than this pass.
- **True end-of-day cutoff for "business day"**: `todayBusinessDate()` uses
  the device's local calendar date. A shop trading past midnight with a
  configurable rollover hour (e.g. day ends at 2am) isn't handled — a session
  opened at 1am counts as the previous night's calendar date, not the
  business owner's intended "day."
- **One-Open-Day-per-terminal enforced at the database/rules level**:
  currently checked client-side against the last 100 loaded sessions
  (`watchDocs(..., limit(100))`), not as a Firestore security rule. A
  bypass would require a modified client deliberately racing the check; a
  hardened version would need a `get()`-based rule keyed on
  `terminalId + businessDate`, which needs a composite index and is a
  follow-up, not built here.
