// paymentsFns.js — payments.js wired to Cloud Functions (see SELLING_RSPOS.md).
//   startPayment   callable, the shop owner
//   payApi         https: /billplz (Billplz callback), /stripe (Stripe webhook),
//                  /platform (the STSB platform, shared secret)
//   billingDaily   every morning: Billplz renewal bills
//
// Secrets (firebase functions:secrets:set NAME): set the ones you don't use to
// "not-configured". Without real keys the "Pay online" buttons say paying
// online is not open yet, and bank transfer keeps working.
"use strict";

const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret, defineString } = require("firebase-functions/params");
const { getFirestore, Timestamp, FieldValue } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");
const crypto = require("crypto");
const { create, UserError } = require("./payments.js");
const { createCompanyDocs, USERNAME_RE, CURRENCIES } = require("./signup.js");
const prices = require("./prices.json");

const SECRETS = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "BILLPLZ_API_KEY", "BILLPLZ_X_SIGNATURE", "RSPOS_PLATFORM_SECRET"].map((n) => defineSecret(n));
const BILLPLZ_COLLECTION_ID = defineString("BILLPLZ_COLLECTION_ID", { default: "" });
const BILLPLZ_SANDBOX = defineString("BILLPLZ_SANDBOX", { default: "false" });
const PAY_API_URL = defineString("PAY_API_URL", { default: "" });

/** Firestore in the small shape payments.js uses. */
function store() {
  const fs = getFirestore();
  return {
    get: async (p) => { const d = await fs.doc(p).get(); return d.exists ? { id: d.id, ...d.data() } : null; },
    merge: (p, v) => fs.doc(p).set(v, { merge: true }),
    find: async (col, field, value) => { const q = await fs.collection(col).where(field, "==", value).limit(1).get(); return q.empty ? null : { id: q.docs[0].id, ...q.docs[0].data() }; },
    all: async (col) => (await fs.collection(col).get()).docs.map((d) => ({ id: d.id, ...d.data() })),
  };
}
async function http(url, { method = "GET", headers = {}, body } = {}) {
  const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(20000) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
}

/** The RsPOS shop of a company that buys RsPOS with its STSB plan. Its owner
 * sets a password with "Forgot password" on the RsPOS sign-in page. */
async function createPlatformCompany({ platformCompany, companyName, ownerName, email, phone, currency, plan, trialEndsAt, logoUrl = null, shortName = "" }) {
  const auth = getAuth();
  const db = getFirestore();
  let user;
  try { user = await auth.getUserByEmail(email); } catch (e) {
    if (e.code !== "auth/user-not-found") throw e;
    user = await auth.createUser({ email, password: crypto.randomBytes(24).toString("base64url"), displayName: ownerName });
  }
  const already = await db.collectionGroup("members").where("uid", "==", user.uid).limit(1).get();
  if (!already.empty) throw new UserError("This email already belongs to an RsSmart POS shop.");
  // The username is the STSB company id (what the sign-up page tells the owner), else "<id>-pos".
  const names = [platformCompany, `${platformCompany}-pos`, ...Array.from({ length: 4 }, () => `${platformCompany}-${crypto.randomInt(100, 9999)}`)];
  for (const username of names) {
    if (!USERNAME_RE.test(username)) continue;
    try {
      const { companyId } = await createCompanyDocs(db, {
        uid: user.uid, email, username, companyName, ownerName, phone, currency: CURRENCIES.includes(currency) ? currency : "MYR",
        subscription: { status: "trial", plan, trialEndsAt: Timestamp.fromDate(trialEndsAt), startedAt: Timestamp.now(), billedBy: "platform", platformCompany },
        createdVia: "platform", extra: { platformCompany, ownerUsername: username, platformCreatedAt: FieldValue.serverTimestamp(), logoUrl, ...(shortName ? { shortName } : {}) },
      });
      // The sign-in page's look for <RsPOS>/login?c=<platformCompany> (public: name and logo only).
      await db.doc(`brands/${platformCompany}`).set({ name: companyName, logoUrl, shortName, updatedAt: FieldValue.serverTimestamp() });
      return { companyId, username, email };
    } catch (e) {
      if (e.code !== "already-exists") throw e;
    }
  }
  throw new Error("Could not find a free username");
}

function handlers() {
  const env = Object.fromEntries(SECRETS.map((s) => [s.name, s.value()]));
  const project = process.env.GCLOUD_PROJECT || JSON.parse(process.env.FIREBASE_CONFIG || "{}").projectId || "";
  env.BILLPLZ_COLLECTION_ID = BILLPLZ_COLLECTION_ID.value();
  env.BILLPLZ_SANDBOX = BILLPLZ_SANDBOX.value();
  env.PAY_API_URL = PAY_API_URL.value() || `https://us-central1-${project}.cloudfunctions.net/payApi`;
  return create({ db: store(), http, env, prices, createCompany: createPlatformCompany });
}

exports.startPayment = onCall({ secrets: SECRETS, timeoutSeconds: 60 }, async (request) => {
  try {
    return await handlers().startPayment(request.auth?.uid, request.data || {});
  } catch (e) {
    if (e instanceof UserError) throw new HttpsError("failed-precondition", e.message);
    console.error("[startPayment]", e);
    throw new HttpsError("internal", "Could not start the payment — please try again later.");
  }
});

exports.payApi = onRequest({ secrets: SECRETS, timeoutSeconds: 120 }, async (req, res) => {
  const send = (r) => (r.json ? res.status(r.status).json(r.json) : res.status(r.status).send(r.text || ""));
  try {
    if (req.method !== "POST") return res.status(405).send("POST only");
    const h = handlers();
    if (req.path === "/billplz") return send(await h.billplzCallback(req.body || {}));
    if (req.path === "/stripe") return send(await h.stripeWebhook(req.rawBody ? req.rawBody.toString("utf8") : "", req.get("stripe-signature") || ""));
    if (req.path === "/platform") return send(await h.platform(req.body || {}, req.get("x-rspos-platform-secret") || ""));
    return res.status(404).send("Not found");
  } catch (e) {
    if (e instanceof UserError) return res.status(409).json({ error: e.message });
    console.error("[payApi]", e);
    return res.status(500).json({ error: "Something went wrong" });
  }
});

exports.billingDaily = onSchedule({ schedule: "20 9 * * *", timeZone: "Asia/Kuala_Lumpur", secrets: SECRETS, timeoutSeconds: 300 }, async () => {
  const done = await handlers().renewals();
  console.log(`[billingDaily] Billplz renewal bills: ${done.length ? done.join(", ") : "none"}`);
});
