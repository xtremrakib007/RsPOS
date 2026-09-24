// einvoice.js — client-side wrapper around the two Cloud Functions callables
// this feature needs (functions/einvoice.js). Kept deliberately thin: no
// MyInvois API knowledge lives here, only in the Cloud Function, for the
// same reason a MyInvois client secret can never live in Firestore or this
// bundle — see EINVOICE_SST_UPDATE.md's "why a Cloud Function" note.
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase.js";
import { Session } from "./session.jsx";

/** Saves (or clears, if clientSecret is empty) this company's MyInvois
 * client credentials. Never returns the secret back — only whether it's
 * now configured — since the whole point is that the browser shouldn't
 * hold onto it any longer than the one submit. */
export async function saveEinvoiceCredentials({ clientId, clientSecret, environment }) {
  const companyId = Session.get()?.companyId;
  const fn = httpsCallable(functions, "saveEinvoiceCredentials");
  const res = await fn({ companyId, clientId, clientSecret, environment });
  return res.data; // { configured: boolean }
}

/** Submits one completed sale to LHDN via MyInvois. Safe to call again on
 * a sale whose einvoiceStatus is 'rejected' or 'pending' (a stuck/failed
 * prior attempt) — the Cloud Function re-reads the sale fresh each time
 * rather than assuming anything about a previous call. Throws (with a
 * user-facing message on err.message) on any failure; the sale's
 * einvoiceStatus/einvoiceError are updated server-side either way, so the
 * caller can also just re-read the sale doc instead of relying on this
 * promise if it wants to reflect a mid-flight status.
 * @param {string} saleId
 * @returns {Promise<{status: string, uuid?: string, longId?: string, error?: string}>}
 */
export async function submitEInvoice(saleId) {
  const companyId = Session.get()?.companyId;
  const fn = httpsCallable(functions, "submitEInvoice");
  const res = await fn({ companyId, saleId });
  return res.data;
}

export const EINVOICE_STATUS_LABELS = {
  not_required: "Not required",
  pending: "Not yet submitted",
  submitted: "Submitted — awaiting validation",
  validated: "Validated by LHDN",
  rejected: "Rejected — needs retry",
};

export const EINVOICE_STATUS_BADGE = {
  not_required: "badge-muted",
  pending: "badge-warn",
  submitted: "badge-warn",
  validated: "badge-ok",
  rejected: "badge-bad",
};
