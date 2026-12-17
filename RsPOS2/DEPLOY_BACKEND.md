# Deploying RsPOS's functions and rules

The workflow `.github/workflows/rspos-backend.yml` ("RsPOS: deploy functions
and rules") deploys these to `rs-pos-sls`:
- the Cloud Functions;
- the Firestore rules and indexes;
- the Storage rules.

The web app is deployed separately, by `rspos-web.yml`.

**When it runs**
- **By itself** on every merge to `main` that changes `RsPOS2/functions/`,
  `RsPOS2/firebase/` or `RsPOS2/firebase.json`.
- **By hand:** Actions → *RsPOS: deploy functions and rules* → Run workflow.
  Choose *all*, *functions* or *rules*.

**What it does**
1. Lints the functions.
2. Runs the unit tests (`mathtest erplink payments sso`) and the security rules
   tests (`rules-test rules-sub`). It deploys nothing if one fails.
3. Checks that the functions' secrets exist (see below), and stops with their
   names if any are missing.
4. Runs `firebase deploy`. It never uses `--force`, so it stops instead of
   deleting a live function.

## One-time setup

### 1. Roles for the deploy key
The workflow uses the repository secret **`FIREBASE_SERVICE_ACCOUNT`**, the
same key the web deploy uses. That key was made for hosting only.

In Google Cloud → IAM for `rs-pos-sls`, give its service account these roles:

| Role | Why |
|---|---|
| Cloud Functions Admin | deploy functions |
| Cloud Run Admin | 2nd-gen functions run on Cloud Run |
| Cloud Scheduler Admin | `billingDaily` and the other scheduled functions |
| Eventarc Admin | Firestore-triggered functions |
| Artifact Registry Administrator | function images |
| Cloud Build Editor | building the functions |
| Service Account User | functions run as the project's service accounts |
| Secret Manager Viewer | the secret check, and binding secrets to functions |
| Firebase Rules Admin | Firestore and Storage rules |
| Cloud Datastore Index Admin | Firestore indexes |
| Firebase Extensions Viewer | the CLI checks extensions on every deploy |
| Service Usage Viewer | the CLI checks the APIs it needs are on (Storage rules stop with a 403 "Permission denied to get service" without it; Service Usage Consumer is not enough) |

### 2. Secrets
The functions read six secrets from Secret Manager. Set each one once:

```
firebase functions:secrets:set STRIPE_SECRET_KEY     --project rs-pos-sls
firebase functions:secrets:set STRIPE_WEBHOOK_SECRET --project rs-pos-sls
firebase functions:secrets:set BILLPLZ_API_KEY       --project rs-pos-sls
firebase functions:secrets:set BILLPLZ_X_SIGNATURE   --project rs-pos-sls
firebase functions:secrets:set RSPOS_PLATFORM_SECRET --project rs-pos-sls
firebase functions:secrets:set QZ_PRIVATE_KEY        --project rs-pos-sls
```

If you don't use a payment provider, give its secrets any text, such as
`unused`. `RSPOS_PLATFORM_SECRET` must be at least 24 characters, and the same
as the secret of that name in the `sts` repository (see `SELLING_RSPOS.md`).

### 3. One login from the ERP
`redeemSsoTicket` signs custom tokens. Give the functions' runtime service
account the role **Service Account Token Creator** (see `ERP_LINK.md`).

The optional settings `BILLPLZ_COLLECTION_ID`, `BILLPLZ_SANDBOX` and
`PAY_API_URL` have defaults. To set them, put them in
`RsPOS2/functions/.env.rs-pos-sls`; they are not secrets.
