// qzSign.js — signs QZ Tray requests so the till's QZ Tray app trusts
// this site without prompting the cashier on every print (see
// src/lib/qzTray.js and ../HARDWARE_SETUP.md). The private key never
// reaches the browser: it lives in Secret Manager as QZ_PRIVATE_KEY and
// only this function reads it. Only an active member of some company (or
// a superadmin) can get a signature.
"use strict";

const crypto = require("crypto");
const { enforceRateLimit } = require("./rateLimit");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getFirestore } = require("firebase-admin/firestore");
const { enforceRateLimit } = require("./rateLimit");

const QZ_PRIVATE_KEY = defineSecret("QZ_PRIVATE_KEY");

/** True when `uid` is an active member of at least one company. Member
 * docs live at companies/{companyId}/members/{uid} and carry their own
 * uid as a field (the same collection-group lookup src/lib/session.jsx
 * uses at login). */
async function isActiveMember(uid) {
  const db = getFirestore();
  const [members, superAdmin] = await Promise.all([
    db.collectionGroup("members").where("uid", "==", uid).get(),
    db.doc(`superAdmins/${uid}`).get(),
  ]);
  return superAdmin.exists || members.docs.some((d) => d.data()?.active === true);
}

exports.qzSign = onCall({ secrets: [QZ_PRIVATE_KEY] }, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  try { enforceRateLimit(request.auth.uid, "qzSign", 20); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; }
  if (!(await isActiveMember(request.auth.uid))) {
    throw new HttpsError("permission-denied", "Active company membership required.");
  }
  const toSign = request.data?.request;
  if (typeof toSign !== "string" || !toSign || toSign.length > 65536) {
    throw new HttpsError("invalid-argument", "Missing request to sign.");
  }
  const key = QZ_PRIVATE_KEY.value();
  if (!key) throw new HttpsError("failed-precondition", "QZ_PRIVATE_KEY secret is not set.");
  const signer = crypto.createSign("SHA512");
  signer.update(toSign);
  return { signature: signer.sign(key.replace(/\\n/g, "\n"), "base64") };
});
