// sso.js — one login with the STSB Sales App + ERP.
//
// A company whose ERP is linked to RsPOS (erpLinks/{companyId}, see
// ERP_LINK.md) opens RsPOS from the ERP without signing in again:
//   1. The ERP (its /api/rspos-sso) checks the person's own login there and
//      writes a one-time ticket to ssoTickets/{ticket} in this project. No
//      Firestore rule opens ssoTickets: only server code reads or writes it.
//   2. The ERP opens <RsPOS>/sso#t=<ticket> (the ticket never reaches a server
//      log: it is in the URL fragment, and the page removes it at once).
//   3. redeemSsoTicket uses the ticket up and signs the person in as their
//      RsPOS account: the member of that company with the same email, or the
//      shop's owner for the ERP's owner (super_admin).
// Without a matching RsPOS account nobody is signed in: the owner adds the
// person in RsPOS → Employees with the same email first.
//
// Pure logic tested in tests/unit/sso.cjs.
"use strict";

const TICKET = /^[a-f0-9]{64}$/;
const COMPANY = /^[\w-]{6,128}$/;

/** Why the ticket cannot be used, or "". */
function ticketProblem(t, now = Date.now()) {
  if (!t) return "This sign-in link was already used or is not valid. Open RsSmart POS from the ERP again.";
  if (!(Number(t.expiresAtMs) > now)) return "This sign-in link has expired. Open RsSmart POS from the ERP again.";
  if (!COMPANY.test(String(t.companyId || ""))) return "This sign-in link is not for an RsSmart POS shop.";
  return "";
}

const norm = (e) => String(e || "").trim().toLowerCase();

/**
 * The RsPOS member to sign in: same email (active), else the owner for the
 * ERP's owner. null when there is none.
 * @param {Array<{uid:string, email?:string, role?:string, active?:boolean}>} members
 * @param {{email?:string, stsbRole?:string}} t the ticket
 */
function pickMember(members, t) {
  const active = (members || []).filter((m) => m && m.uid && m.active !== false);
  const email = norm(t.email);
  if (email) {
    const same = active.filter((m) => norm(m.email) === email);
    if (same.length) return same.find((m) => m.role === "owner") || same[0];
  }
  if (t.stsbRole === "super_admin") return active.find((m) => m.role === "owner") || null;
  return null;
}

module.exports = { TICKET, ticketProblem, pickMember };

// ───────── The callable ─────────
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");
const { getAuth } = require("firebase-admin/auth");

module.exports.redeemSsoTicket = onCall({ timeoutSeconds: 30 }, async (request) => {
  const ticket = String((request.data && request.data.ticket) || "");
  if (!TICKET.test(ticket)) throw new HttpsError("invalid-argument", "This sign-in link is not valid.");
  const db = getFirestore();
  const ref = db.doc(`ssoTickets/${ticket}`);
  // Used up at once, whatever happens next: a ticket works one time only.
  const t = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) return null;
    tx.delete(ref);
    return s.data();
  });
  const problem = ticketProblem(t);
  if (problem) throw new HttpsError("failed-precondition", problem);
  const link = (await db.doc(`erpLinks/${t.companyId}`).get()).data();
  if (!link || link.enabled !== true) throw new HttpsError("failed-precondition", "This shop is not linked to the ERP any more.");
  const members = (await db.collection(`companies/${t.companyId}/members`).get()).docs.map((d) => ({ uid: d.id, ...d.data() }));
  const m = pickMember(members, t);
  if (!m) throw new HttpsError("permission-denied", `There is no RsSmart POS account for ${t.email || "you"} in this shop. Ask the owner to add you in RsSmart POS → Employees with this email.`);
  return { token: await getAuth().createCustomToken(m.uid, { stsbSso: true }), companyId: t.companyId };
});
