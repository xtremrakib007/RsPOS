# Selling RsPOS — sign-up, trials, plans, legal, Play Store

What's in place to sell RsPOS to shops, and what you (the operator) still
need to fill in before launch.

## Self sign-up with a free trial
- `/signup` (linked from the sign-in page, "Start a free 14-day trial"):
  shop name, type of business, owner name, mobile, email, username and
  password, and agreement to the Terms and Privacy Notice (marketing opt-in
  is separate and optional).
- The browser creates the owner's login; the `createMyCompany` Cloud
  Function (`functions/signup.js`) creates the company, owner membership,
  username and main branch, with a 14-day trial and the terms acceptance
  recorded. One company per login; usernames are unique.
- The owner lands in the **setup wizard** (`/setup`): business details (SSM,
  address, phone) → SST and 5-sen rounding → first products (with barcode,
  price, cost, opening stock) → receipt message and language → next steps
  (staff, products import, hardware, open the till). Every step can be
  skipped and changed later.

## Plans, trial end and suspension
- `companies/{id}.subscription`: `trial` (until `trialEndsAt`), `active`
  (optionally until `paidUntil`), or `suspended`. Companies created before
  this have none and are treated as active.
- After the trial / paid period there are **7 days of grace** (warning
  banner for everyone), then the till stops taking new sales. Reports,
  settings and data export keep working. Firestore rules enforce the same
  on new sales, so it can't be bypassed from the browser, and the owner
  can't change their own subscription.
- **Superadmin → Companies & plans** (`/superadmin/companies`): every company
  with its status, plan and end date; *+14 days trial*, *Record payment*
  (months + plan → paid until), *Suspend* / *Reactivate*, CSV export, and
  closure requests.
- **Settings → Account & plan** (owner): status, plans and prices, how to pay,
  data export (Backup), request account closure, legal links.
- Payment is manual for now (bank transfer / DuitNow, then record it). When
  you choose a gateway (e.g. Billplz, ToyyibPay, Stripe, iPay88), a webhook
  Cloud Function can set the same `subscription` fields automatically.

### Fill in before launch
- `src/lib/subscription.js` → `BILLING`: plan prices, bank / DuitNow details,
  billing email, WhatsApp number.
- `src/pages/Legal.jsx` → `LEGAL_ENTITY`: your company name, SSM number,
  address, support contact. Have a lawyer review the Terms and Privacy
  Notice (starting text for a Malaysian POS subscription under the PDPA
  2010; not legal advice).

## Legal and PDPA
- Public `/terms` and `/privacy` (PDPA notice with a Bahasa Melayu summary),
  linked from sign-in, sign-up and Settings.
- Consent recorded at sign-up (`companies/{id}.legal`: version, time, who,
  marketing consent).
- Data export: Backup & Restore (owner). Deletion: Settings → Account &
  plan → *Request account closure* (shows on the superadmin list).

## Google Play
See `PLAY_STORE.md` (Trusted Web Activity with Bubblewrap; asset links
served from `public/assetlinks.json` at `/.well-known/assetlinks.json`).

## Deploy
```
firebase deploy --only functions,firestore:rules,firestore:indexes,hosting
```
Adds the `createMyCompany` function; rules add the subscription gate on
sales and lock `subscription` / `legal` / `createdVia` against owners.
