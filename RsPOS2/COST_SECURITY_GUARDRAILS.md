# RsPOS2 Cost & Security Guardrails

This branch adds low-cost safety controls without changing the existing tenant model.

## Implemented
- Cursor pagination is capped at 200 documents per page in `TenantDB.listPage`.
- Repeated list reads/realtime listeners use the existing short-lived cache/share layer.
- Firebase App Check can be enabled with `VITE_FIREBASE_APPCHECK_SITE_KEY`; it auto-refreshes tokens and remains optional for local development.
- Callable Functions have lightweight in-memory burst limits. This adds no Firestore reads/writes and therefore no quota-document billing hotspot.
- e-Invoice and QZ signing operations are rate limited before expensive provider/API work.
- Existing Firestore rules remain the authoritative tenant/role security boundary; client-side permissions are not treated as security.

## Required production configuration
1. Configure a Firebase App Check reCAPTCHA v3 site key and set `VITE_FIREBASE_APPCHECK_SITE_KEY` in the production hosting environment.
2. Keep Firestore/Storage rules deployed from `RsPOS2/firebase/`.
3. Keep provider secrets in Secret Manager/private company documents only; never in Vite env variables.
4. Monitor Cloud Functions and Firestore usage after rollout.

## Next hardening work
- Convert remaining large collection reads in Inventory, Sales, Dashboard and Reports to branch-scoped cursor pagination or server-side summaries.
- Add exact indexed lookup paths for barcode/SKU/customer code/QR so pagination never limits operational lookup.
- Add branch-aware authorization to data whose records are explicitly assigned to a branch, while preserving legacy records without a branch.
- Replace dashboard/report full-history aggregation with small summary/read-model documents where exact totals are required.
- Add idempotency keys to external payment/webhook flows before enabling live payment providers.

No destructive data migration is required by these guardrails.
