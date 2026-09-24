# Customers Module Update

Rebuilds the Customers page from a 135-line real-CRUD stub into the full
module described in the PRD's Customers section tree (dashboard KPIs,
Individual/Business types, groups, credit management, bulk actions,
profile, reports). See the header comment in `src/js/customers/customers.js`
for the complete design rationale, field notes, and what was deliberately
scoped out.

## Files changed

- `firebase/firestore.rules` — added `customerGroups` and
  `creditTransactions` collections. Fixed one self-caught bug during
  review: `creditTransactions` originally granted `accountant`/`auditor`
  read access copied from `supplierPayments`, but their `ROLE_BASELINE` in
  `permissions.js` has no `customers` page at all — landed on a combined
  read list (customers-page roles + reports-page roles) instead.
- `firebase/firestore.indexes.json` — one new composite index
  (`creditTransactions` by `customerId`+`createdAt`). The `sales` index
  the Customer Profile's purchase history needs already existed.
- `src/js/customers/customers.js` — full rewrite. KPI strip, Individual/
  Business types with the full field set, managed Customer Groups,
  filters/pills, extended search, Credit Management (payment/adjustment
  via a Firestore transaction, not read-then-write, so it can't race a
  concurrent POS credit sale), tabbed Customer Profile, Bulk Actions
  (export/import/change group/activate/deactivate/delete/print QR labels).
- `src/pages/customers.html` — KPI grid, group filter, Groups/Import/Add
  toolbar, pills row, bulk-action bar, extended table columns.
- `src/js/lib/print.js` — added `printCustomerLabels()` (QR label
  printing via the qrcodejs CDN, since the existing `printBarcodeLabels`
  only does 1D/linear codes).
- `src/css/base.css` — added `.bulk-bar` (new UI surface — no prior
  multi-select bulk-action bar existed anywhere in this codebase to
  reuse).
- `src/js/reports/reports.js` + `src/pages/reports.html` — added a
  "Customers" tab with a `[data-cview]` sub-view picker (List / New /
  Ranking / Credit & Outstanding / Birthday / Inactive) rather than six
  more top-level tabs, since `#rp-tabs` has no `flex-wrap` and already
  carries six.

## Bugs caught and fixed during self-review

Flagging these explicitly rather than letting them pass silently:

1. **Modal never closed on save.** An early draft left a dead
   `closeModal()` stub in the editor's save handler. Fixed by passing
   `close` through `onMount` like every other modal in the file already
   does.
2. **Severed docblock.** A `str_replace` while adding `printCustomerLabels`
   cut the opening `/**` off `printDayClosingReport`'s comment. Caught on
   re-view, restored.
3. **Permissions mismatch.** See firestore.rules note above.
4. **`.spacer` scoping.** `.spacer`'s `flex: 1` rule in `base.css` is
   scoped to `.toolbar .spacer`, not bare `.spacer` — the new bulk-action
   bar needed its own `.bulk-bar .spacer` rule or its spacer would have
   silently done nothing.
5. **Type-switch data loss.** Switching Individual ↔ Business mid-form
   re-rendered from the original (stale) customer object, discarding
   whatever the person had already typed into shared fields (name, phone,
   email, group, credit limit, etc.). Fixed by snapshotting live DOM
   values before the switch and seeding the re-render with those instead.
6. **Credit balance could go invisible.** Unchecking "Credit customer"
   while a balance was still owed would hide that debt from both the
   table and the dashboard KPI (both filter on `isCreditCustomer`)
   without clearing it in Firestore. Added a guard requiring the balance
   to be settled via Record payment first.
7. **Reports pills would only work once.** The Customers tab's
   `[data-cview]` sub-view pills are recreated by `renderTable`'s
   `innerHTML` on every load; a direct `querySelectorAll` binding (like
   `#rp-tabs` uses) would only catch the first render. Used event
   delegation on `bodyEl` instead.

## Deliberately not built in this pass

See the customers.js header comment for full reasoning:

- Reward Catalogue, point redemption, Bonus Campaigns, Birthday Rewards
  automation — these are new loyalty *engine* features belonging to
  `loyalty.js`'s own next slice, not a Customers-page gap.
- Duplicate Detection / Required Fields / Number Format as configurable
  Settings — duplicate checking and code format are hard-coded behavior
  today; making them admin-configurable is new Settings surface.
- A company-wide combined credit ledger across all customers — the
  Profile's own Credit tab and the new Reports > Customers > Credit &
  Outstanding view cover this at the per-customer and aggregate levels
  respectively; a single ledger table spanning every customer is left for
  reports.js's own next pass.
