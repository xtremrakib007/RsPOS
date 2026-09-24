// einvoice.js — the two callable Cloud Functions the client (src/lib/einvoice.js)
// calls. Both use the Admin SDK, which bypasses firestore.rules entirely —
// that's the point: a MyInvois client secret needs a place to live that
// firestore.rules can't accidentally expose to a signed-in company member,
// and only server code with the Admin SDK qualifies. See
// ../EINVOICE_SST_UPDATE.md for the full design writeup.
"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { submitDocument } = require("./myinvois");

function db() {
  return getFirestore();
}

/** Same "is this uid the owner of this company" check firestore.rules'
 * isOwner() does client-side — re-implemented here because Admin SDK
 * calls don't go through firestore.rules at all, so a callable touching
 * company-scoped data has to enforce this itself or it's an open door. */
async function requireOwner(companyId, uid) {
  if (!companyId || !uid) throw new HttpsError("invalid-argument", "Missing companyId/uid.");
  const memberSnap = await db().doc(`companies/${companyId}/members/${uid}`).get();
  const superAdminSnap = await db().doc(`superAdmins/${uid}`).get();
  const isOwner = memberSnap.exists && memberSnap.data().active === true && memberSnap.data().role === "owner";
  if (!isOwner && !superAdminSnap.exists) {
    throw new HttpsError("permission-denied", "Only the company owner can manage e-Invoice settings.");
  }
}

/** Saves this company's MyInvois client ID/secret into a Firestore path
 * ordinary clients can never read or write (see firestore.rules'
 * `private/{docId}` deny-all block) — the Admin SDK write here is the
 * only way anything ever lands there. Also mirrors a non-secret
 * `einvoice.credentialsConfigured` boolean onto the public company doc,
 * so Settings.jsx can show "Credentials saved" without a second callable
 * round-trip and without the secret ever coming back to the browser.
 * Passing an empty clientSecret clears the stored credentials (and flips
 * credentialsConfigured back to false) rather than being rejected — the
 * UI's "Disconnect" action uses this, not a separate function. */
exports.saveEinvoiceCredentials = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const { companyId, clientId, clientSecret, environment } = request.data || {};
  await requireOwner(companyId, uid);

  const env = environment === "production" ? "production" : "sandbox";
  const privateRef = db().doc(`companies/${companyId}/private/einvoice`);
  const companyRef = db().doc(`companies/${companyId}`);

  if (!clientSecret) {
    await privateRef.set({ clientId: null, clientSecret: null, environment: env, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await companyRef.set({ einvoice: { credentialsConfigured: false, environment: env } }, { merge: true });
    return { configured: false };
  }

  if (!clientId) throw new HttpsError("invalid-argument", "Client ID is required alongside a client secret.");
  await privateRef.set({ clientId, clientSecret, environment: env, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid }, { merge: true });
  await companyRef.set({ einvoice: { credentialsConfigured: true, environment: env } }, { merge: true });
  return { configured: true };
});

/** Submits one sale to LHDN via MyInvois, and writes the result straight
 * onto the sale doc (einvoiceStatus/einvoiceUuid/einvoiceLongId/
 * einvoiceError/einvoiceSubmittedAt) so Order History reflects it on its
 * next snapshot without the client needing to relay anything back. Never
 * leaves a sale's einvoiceStatus stuck on "pending" after this returns —
 * either it becomes "submitted"/"validated" or "rejected" with a reason,
 * even on an unexpected error, so a retry always has something concrete
 * to show instead of a silent no-op. */
exports.submitEInvoice = onCall(async (request) => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const { companyId, saleId } = request.data || {};
  if (!companyId || !saleId) throw new HttpsError("invalid-argument", "companyId and saleId are required.");

  const memberSnap = await db().doc(`companies/${companyId}/members/${uid}`).get();
  if (!memberSnap.exists || memberSnap.data().active !== true) {
    throw new HttpsError("permission-denied", "Not a member of this company.");
  }

  const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
  const [saleSnap, companySnap, credSnap] = await Promise.all([
    saleRef.get(),
    db().doc(`companies/${companyId}`).get(),
    db().doc(`companies/${companyId}/private/einvoice`).get(),
  ]);
  if (!saleSnap.exists) throw new HttpsError("not-found", "Sale not found.");
  const sale = { id: saleSnap.id, ...saleSnap.data() };
  const company = companySnap.data() || {};
  const creds = credSnap.data() || {};

  if (!company.einvoice?.enabled) {
    await saleRef.update({ einvoiceStatus: "not_required" });
    return { status: "not_required" };
  }
  if (!creds.clientId || !creds.clientSecret) {
    throw new HttpsError("failed-precondition", "MyInvois credentials aren't configured yet — set them in Settings > E-Invoice (LHDN).");
  }

  try {
    const result = await submitDocument({
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      environment: creds.environment || "sandbox",
      sale, company,
      // Digital signature is a real gap, not simulated here — see
      // EINVOICE_SST_UPDATE.md. Sandbox accepts unsigned (v1.0)
      // documents for integration testing; production will reject them.
      // Plug a real signer in before pointing `environment` at
      // "production".
      sign: null,
    });

    if (result.status === "rejected") {
      await saleRef.update({ einvoiceStatus: "rejected", einvoiceError: result.error, einvoiceSubmittedAt: FieldValue.serverTimestamp() });
      return result;
    }

    await saleRef.update({
      einvoiceStatus: "submitted",
      einvoiceUuid: result.uuid || null,
      einvoiceLongId: result.longId || null,
      einvoiceError: null,
      einvoiceSubmittedAt: FieldValue.serverTimestamp(),
    });
    return result;
  } catch (err) {
    // Never rethrow without first leaving the sale in a state a cashier/
    // owner can see and retry from — an uncaught error here would
    // otherwise leave einvoiceStatus stuck on "pending" with no visible
    // explanation of what happened.
    await saleRef.update({ einvoiceStatus: "rejected", einvoiceError: String(err.message || err).slice(0, 500), einvoiceSubmittedAt: FieldValue.serverTimestamp() });
    throw new HttpsError("internal", err.message || "e-Invoice submission failed.");
  }
});
