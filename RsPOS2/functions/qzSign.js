// qzSign.js — signs QZ Tray requests so the till's QZ Tray app trusts
// this site without prompting the cashier on every print (see
// src/lib/qzTray.js and ../HARDWARE_SETUP.md). The private key never
// reaches the browser: it lives in Secret Manager as QZ_PRIVATE_KEY and
// only this function reads it. Only signed-in users can get a signature.
"use strict";

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getFirestore } = require("firebase-admin/firestore");

const QZ_PRIVATE_KEY = defineSecret("QZ_PRIVATE_KEY");
const db = getFirestore();

exports.qzSign = onCall({ secrets: [QZ_PRIVATE_KEY] }, (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const uid = request.auth.uid;
  const membershipSnap = await db.collectionGroup("members").where("__name__", "==", uid).limit(1).get();
  const member = membershipSnap.docs.find((doc) => doc.data()?.active === true);
  if (!member) throw new HttpsError("permission-denied", "Active company membership required.");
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
