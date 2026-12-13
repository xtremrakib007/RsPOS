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
- Payment can be **online** (below) or by bank transfer / DuitNow, recorded
  by you with *Record payment*.

## Paying online (Billplz and Stripe)
- **Settings → Account & plan** (owner): pick a plan, monthly or yearly, and
  press *Pay … online*. A shop whose currency is **MYR pays through Billplz**
  (FPX online banking or card); **SGD, IDR, USD pay by card through Stripe**
  (renews by itself every period).
- Plans and prices: `functions/prices.json` (**placeholders — set your real
  prices**). The app shows the same file, so the price shown is the price charged.
- When the money arrives, `payApi` (`functions/payments.js`) marks the plan
  **active, paid until** the end of the period. Paying early adds on to the
  current period (a trial included). Nobody records anything by hand.
- **Billplz renewals:** every morning (`billingDaily`), a shop paying by
  Billplz whose period ends within 7 days gets a new bill. Its owner sees
  *Pay now* in the banner and in Settings.
- **Stripe:** a failed card payment shows *Pay now* (Stripe's invoice page).
  The usual 7 days' grace apply before the till stops.
- Payment ids are kept in `billing/{companyId}`, which no Firestore rule
  opens (server only).

### Setting up online payments
1. **Secrets** (from `RsPOS2/`; set the ones you don't use to `not-configured`):
   ```
   firebase functions:secrets:set BILLPLZ_API_KEY
   firebase functions:secrets:set BILLPLZ_X_SIGNATURE     # Billplz → Settings → Keys & Integration → X Signature (turn it on)
   firebase functions:secrets:set STRIPE_SECRET_KEY
   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
   firebase functions:secrets:set RSPOS_PLATFORM_SECRET   # see "Sold with STSB" below; at least 24 characters
   ```
2. **Settings** in `functions/.env` (not secret):
   ```
   BILLPLZ_COLLECTION_ID=<your collection id>
   BILLPLZ_SANDBOX=true     # while testing; false when live
   ```
   `PAY_API_URL` is worked out by itself (`https://us-central1-<project>.cloudfunctions.net/payApi`); set it
   only if the function lives elsewhere.
3. **Stripe webhook:** add an endpoint `https://us-central1-<project>.cloudfunctions.net/payApi/stripe`
   with the events `checkout.session.completed`, `invoice.paid`,
   `invoice.payment_failed`, `customer.subscription.deleted`. Billplz needs
   nothing: each bill carries its own callback address.
   One Stripe account can serve both RsPOS and the STSB platform: each side
   handles only its own payments (RsPOS's carry `product: rspos`).
4. Deploy the functions (`firebase deploy --only functions,firestore:rules`).
5. Test with Stripe's test keys and the Billplz sandbox first.

Without the keys the *Pay online* button says online payment isn't open yet,
and bank transfer keeps working.

## Sold with STSB (one sign-up and one console)
RsPOS is also sold with the STSB Sales App + ERP (repository `sts`, `saas/`):
- On the STSB sign-up page a company can add **RsPOS** to its plan. The
  platform then creates its RsPOS shop through `payApi/platform` (action
  `create`). The shop's subscription has `billedBy: "platform"`: it is paid
  with the STSB plan, every STSB payment carries over (`paidUntil`), and
  the owner sees "paid together with your STSB plan" instead of *Pay online*.
- The owner's RsPOS **username is the STSB company id** (or `<id>-pos` if
  that was taken; the console shows it). The first time, they set a password with
  **Forgot password** on the sign-in page, using their sign-up email.
- To join the STSB stock, link the shop in ERP → Settings → RsPOS (`ERP_LINK.md`).
- The STSB **owner console** lists every RsPOS shop and can extend a trial,
  record a payment, suspend or reactivate it (action `set`).
- `RSPOS_PLATFORM_SECRET` here must equal the STSB repository's secret of the
  same name. Calls without it are refused.

**Their own name and logo.** A shop made by the STSB platform keeps the
company's name, short name and logo, saved in `companies/{id}` and in
`brands/{platformCompany}`. Only the server writes `brands`, and anyone can read
one by its id.
- The sidebar and the tab title show the company's name, with "POS · RsPos"
  under it.
- The sign-in page shows them at `/login?c=<STSB company id>`.

Shops that sign up on their own keep the RsPos look. Linked companies also open
RsPOS straight from the ERP (see `ERP_LINK.md`, *One login from the ERP*).

### Fill in before launch
- `functions/prices.json`: plan prices (placeholders now).
- `src/lib/subscription.js` → `BILLING`: bank / DuitNow details, billing
  email, WhatsApp number (for paying by bank transfer).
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
Adds the `createMyCompany`, `startPayment`, `payApi` and `billingDaily`
functions; rules add the subscription gate on sales and lock `subscription` /
`legal` / `createdVia` / `platformCompany` against owners.

Merges to `main` deploy all of this by themselves: the web app through
`rspos-web.yml`, and the functions and rules through `rspos-backend.yml`. The
backend workflow first needs some roles and secrets set up once; see
`DEPLOY_BACKEND.md`.
