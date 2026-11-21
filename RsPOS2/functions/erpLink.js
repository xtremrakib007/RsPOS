// erpLink.js — a company linked to an ERP (the STSB ERP's Settings → RsPOS)
// sells from the ERP's stock. The moment a till sale or refund is saved,
// this tells the ERP which stock movement to take off (or put back on) its
// stock. The ERP reads the movement from here itself and counts each one
// once; it also checks every two minutes for anything this missed (a till
// that was offline, or the ERP being unreachable for a moment).
//
// The ERP writes erpLinks/{companyId} = { enabled, url, secret } when it is
// linked. No Firestore rule opens erpLinks, so only server code reads it.
"use strict";

const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { getFirestore } = require("firebase-admin/firestore");

// The movements that change the ERP's stock (see the ERP's functions/rspos-link.js).
const POSTED_TYPES = new Set(["sale", "refund"]);

/** Whether a link record can be used. */
function usableLink(link) {
  return !!(link && link.enabled === true && typeof link.secret === "string" && link.secret.length >= 16 &&
    /^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9/_-]*$/.test(String(link.url || "")));
}

exports.usableLink = usableLink;
exports.POSTED_TYPES = POSTED_TYPES;

exports.erpLinkMovement = onDocumentCreated(
  { document: "companies/{companyId}/inventoryMovements/{movementId}", retry: false, timeoutSeconds: 30 },
  async (event) => {
    const m = event.data && event.data.data();
    if (!m || !POSTED_TYPES.has(m.type)) return;
    const { companyId, movementId } = event.params;
    const link = (await getFirestore().doc(`erpLinks/${companyId}`).get()).data();
    if (!usableLink(link)) return;
    try {
      const res = await fetch(link.url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-erp-link-secret": link.secret },
        body: JSON.stringify({ companyId, movementId }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) console.warn(`[erpLink] ${companyId}/${movementId}: ERP answered ${res.status} (it will pick this up within two minutes)`);
    } catch (e) {
      console.warn(`[erpLink] ${companyId}/${movementId}: ${e.message} (the ERP will pick this up within two minutes)`);
    }
  },
);
