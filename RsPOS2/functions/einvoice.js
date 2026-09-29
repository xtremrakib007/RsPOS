// einvoice.js — LHDN e-Invoice (MyInvois) callables. All use the Admin
// SDK, which bypasses firestore.rules, so each enforces its own access
// check. The MyInvois client secret lives in companies/{id}/private/einvoice,
// which no browser can read.
//
// How sales flow (see EINVOICE_SST_UPDATE.md):
//   pending      walk-in sale, goes into the month's consolidated e-invoice
//   requested    the customer asked for their own e-invoice (receipt QR
//                or staff entry) and it hasn't been accepted by LHDN yet
//   submitted    sent to LHDN individually, awaiting validation
//   validated    LHDN validated the individual e-invoice
//   rejected     LHDN rejected the individual e-invoice (fix and retry)
//   consolidated included in a monthly consolidated e-invoice
"use strict";

const crypto = require("crypto");
const { enforceRateLimit } = require("./rateLimit");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const MyInvois = require("./myinvois");

function db() {
  return getFirestore();
}

async function memberRole(companyId, uid) {
  if (!companyId || !uid) return null;
  const [memberSnap, superAdminSnap] = await Promise.all([
    db().doc(`companies/${companyId}/members/${uid}`).get(),
    db().doc(`superAdmins/${uid}`).get(),
  ]);
  if (superAdminSnap.exists) return "owner";
  if (!memberSnap.exists || memberSnap.data().active !== true) return null;
  return memberSnap.data().role || null;
}

async function requireRole(request, companyId, roles, message) {
  const uid = request.auth?.uid;
  if (uid) { try { enforceRateLimit(uid, "createMyCompany", 5); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  if (!uid) throw new HttpsError("unauthenticated", "Sign in required.");
  const role = await memberRole(companyId, uid);
  if (!role || (roles && !roles.includes(role))) throw new HttpsError("permission-denied", message || "You don't have access to this.");
  return { uid, role };
}

async function loadCompany(companyId) {
  const [companySnap, credSnap] = await Promise.all([
    db().doc(`companies/${companyId}`).get(),
    db().doc(`companies/${companyId}/private/einvoice`).get(),
  ]);
  if (!companySnap.exists) throw new HttpsError("not-found", "Company not found.");
  const creds = credSnap.data() || {};
  return {
    company: companySnap.data(),
    creds,
    hasCreds: !!(creds.clientId && creds.clientSecret),
    environment: creds.environment || companySnap.data().einvoice?.environment || "sandbox",
  };
}

// ---- buyer details (receipt QR form / staff entry) ----------------------

const ID_TYPES = ["NRIC", "BRN", "PASSPORT", "ARMY"];
const STATE_CODES = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17"];

function clean(s, max = 200) {
  // eslint-disable-next-line no-control-regex -- strip control characters on purpose
  return String(s ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
}

/** Normalises and validates buyer details. Throws invalid-argument with
 * a message the customer can act on. */
function validateBuyer(input) {
  const b = input || {};
  const buyer = {
    name: clean(b.name, 150),
    tin: clean(b.tin, 20).toUpperCase().replace(/\s+/g, ""),
    idType: ID_TYPES.includes(b.idType) ? b.idType : "NRIC",
    idValue: clean(b.idValue, 30).toUpperCase().replace(/[\s-]+/g, ""),
    sstNo: clean(b.sstNo, 40),
    addressLine: clean(b.addressLine, 300),
    city: clean(b.city, 60),
    postcode: clean(b.postcode, 10),
    state: STATE_CODES.includes(b.state) ? b.state : "",
    email: clean(b.email, 120).toLowerCase(),
    phone: clean(b.phone, 20).replace(/[\s-]+/g, ""),
  };
  if (buyer.phone.startsWith("0")) buyer.phone = "+6" + buyer.phone;
  else if (buyer.phone.startsWith("60")) buyer.phone = "+" + buyer.phone;
  const problems = [];
  if (!buyer.name) problems.push("name");
  if (!buyer.idValue) problems.push(buyer.idType === "BRN" ? "business registration number" : "ID number");
  if (buyer.idType === "BRN" && !buyer.tin) problems.push("TIN (required for a business)");
  if (buyer.tin && !/^[A-Z]{1,2}\d{8,13}$/.test(buyer.tin)) problems.push("TIN (e.g. IG12345678901 or C1234567890)");
  if (buyer.idType === "NRIC" && !/^\d{12}$/.test(buyer.idValue)) problems.push("MyKad number (12 digits)");
  if (!buyer.addressLine) problems.push("address");
  if (!buyer.city) problems.push("city");
  if (!/^\d{5}$/.test(buyer.postcode)) problems.push("postcode (5 digits)");
  if (!buyer.state) problems.push("state");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(buyer.email)) problems.push("email");
  if (!/^\+?\d{8,15}$/.test(buyer.phone)) problems.push("phone number");
  if (problems.length) throw new HttpsError("invalid-argument", "Please check: " + problems.join(", ") + ".");
  return buyer;
}

// ---- individual e-invoice ----------------------------------------------

/** Submits `sale` to LHDN as its own e-invoice to `buyer`, and records the
 * outcome on the sale. Never leaves the sale without a visible status. */
async function submitIndividual(saleRef, sale, ctx, buyer) {
  try {
    const result = await MyInvois.submitDocument({
      clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret, environment: ctx.environment,
      sale, company: ctx.company, buyer, sign: null,
    });
    if (result.status === "rejected") {
      await saleRef.update({ einvoiceStatus: "rejected", einvoiceError: result.error, einvoiceSubmittedAt: FieldValue.serverTimestamp() });
      return result;
    }
    await saleRef.update({
      einvoiceStatus: "submitted", einvoiceUuid: result.uuid || null, einvoiceLongId: result.longId || null,
      einvoiceError: null, einvoiceEnvironment: ctx.environment, einvoiceSubmittedAt: FieldValue.serverTimestamp(),
    });
    return result;
  } catch (err) {
    const error = String(err.message || err).slice(0, 500);
    await saleRef.update({ einvoiceStatus: "rejected", einvoiceError: error, einvoiceSubmittedAt: FieldValue.serverTimestamp() });
    return { status: "rejected", error };
  }
}

/** Re-checks a submitted individual e-invoice with LHDN. */
async function refreshSale(saleRef, sale, ctx) {
  if (sale.einvoiceStatus !== "submitted" || !sale.einvoiceUuid || !ctx.hasCreds) return sale;
  const res = await MyInvois.getDocumentStatus({
    clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret,
    environment: sale.einvoiceEnvironment || ctx.environment, uuid: sale.einvoiceUuid,
  });
  if (res.status === "submitted") return sale;
  const patch = res.status === "validated"
    ? { einvoiceStatus: "validated", einvoiceLongId: res.longId || sale.einvoiceLongId || null, einvoiceError: null, einvoiceValidatedAt: FieldValue.serverTimestamp() }
    : { einvoiceStatus: "rejected", einvoiceError: res.error };
  await saleRef.update(patch);
  return { ...sale, ...patch };
}

exports.saveEinvoiceCredentials = onCall(async (request) => {
  const { companyId, clientId, clientSecret, environment } = request.data || {};
  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "saveEinvoiceCredentials", 10); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { uid } = await requireRole(request, companyId, ["owner"], "Only the company owner can manage e-Invoice settings.");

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

/** Staff: issue one sale as its own e-invoice (optionally saving the
 * buyer's details first), or retry a rejected one. A walk-in sale with no
 * buyer details belongs in the monthly consolidated e-invoice instead. */
exports.submitEInvoice = onCall(async (request) => {
  const { companyId, saleId, buyer: buyerInput } = request.data || {};
  if (!companyId || !saleId) throw new HttpsError("invalid-argument", "companyId and saleId are required.");
  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "submitEInvoice", 20); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { uid } = await requireRole(request, companyId, null, "Not a member of this company.");

  const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
  const [saleSnap, ctx] = await Promise.all([saleRef.get(), loadCompany(companyId)]);
  if (!saleSnap.exists) throw new HttpsError("not-found", "Sale not found.");
  const sale = { id: saleSnap.id, ...saleSnap.data() };

  if (!ctx.company.einvoice?.enabled) {
    await saleRef.update({ einvoiceStatus: "not_required" });
    return { status: "not_required" };
  }
  if (sale.einvoiceStatus === "consolidated") {
    throw new HttpsError("failed-precondition", "This sale is already in a monthly consolidated e-Invoice.");
  }
  if (sale.einvoiceStatus === "submitted" || sale.einvoiceStatus === "validated") {
    throw new HttpsError("failed-precondition", "This sale already has its own e-Invoice.");
  }
  let buyer = sale.einvoiceBuyer || null;
  if (buyerInput) {
    buyer = validateBuyer(buyerInput);
    await saleRef.update({ einvoiceBuyer: buyer, einvoiceStatus: "requested", einvoiceRequestedAt: FieldValue.serverTimestamp(), einvoiceRequestedBy: uid, einvoiceError: null });
  }
  if (!buyer) {
    throw new HttpsError("failed-precondition", "Enter the buyer's details first — a walk-in sale without them goes into the monthly consolidated e-Invoice.");
  }
  if (!ctx.hasCreds) {
    return { status: "requested", error: "Buyer details saved. MyInvois API isn't set up (Settings → E-Invoice), so issue this e-Invoice in the MyInvois Portal." };
  }
  return submitIndividual(saleRef, { ...sale, einvoiceBuyer: buyer }, ctx, buyer);
});

// ---- customer request from the receipt QR (no sign-in) -----------------

function tokenMatches(expected, given) {
  if (typeof expected !== "string" || typeof given !== "string" || !expected || expected.length !== given.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
}

function requestView(sale, ctx) {
  const status = sale.einvoiceStatus || "not_required";
  const fullyRefunded = sale.status === "refunded" || (Number(sale.total) > 0 && Number(sale.refundedTotal || 0) >= Number(sale.total) - 0.004);
  let canRequest = ["pending", "requested", "rejected"].includes(status) && !fullyRefunded;
  let reason = null;
  if (status === "not_required") reason = null; // just the digital receipt
  else if (status === "consolidated") reason = "This receipt has already been included in the shop's monthly e-Invoice to LHDN, so a separate e-Invoice can't be issued now. Please contact the shop.";
  else if (fullyRefunded) reason = "This sale was refunded.";
  else if (status === "submitted") reason = "Your e-Invoice has been sent to LHDN and is waiting for validation.";
  else if (status === "validated") reason = "Your e-Invoice has been validated by LHDN.";
  if (status === "submitted" || status === "validated") canRequest = false;
  const created = sale.createdAt?.toDate ? sale.createdAt.toDate() : null;
  return {
    companyName: ctx.company.name || "",
    receiptNo: sale.receiptNo || sale.id,
    date: created ? created.toISOString() : null,
    total: Number(sale.total) || 0,
    currency: ctx.company.currency || "MYR",
    // The digital receipt.
    lines: (sale.lines || []).map((l) => ({
      name: l.name, variantLabel: l.variantLabel || null, qty: Number(l.qty) || 0,
      total: Number(l.lineTotal ?? (Number(l.price || 0) * Number(l.qty || 0))),
    })),
    subtotal: Number(sale.subtotal) || 0,
    tax: Number(sale.tax) || 0,
    roundingAdj: Number(sale.roundingAdj) || 0,
    promoDiscount: Number(sale.promoDiscount) || 0,
    paymentMethod: sale.paymentMethod || null,
    refundedTotal: Number(sale.refundedTotal) || 0,

    status, canRequest, reason,
    error: status === "rejected" ? sale.einvoiceError || null : null,
    buyer: sale.einvoiceBuyer ? { name: sale.einvoiceBuyer.name, email: sale.einvoiceBuyer.email } : null,
    link: status === "validated" ? MyInvois.shareLink(sale.einvoiceEnvironment || ctx.environment, sale.einvoiceUuid, sale.einvoiceLongId) : null,
    uuid: sale.einvoiceUuid || null,
  };
}

/** Public callable behind the receipt QR code. data: { companyId, saleId,
 * token, action: "get" | "submit", buyer? }. The token printed on the
 * receipt is the only credential, so it must match the sale's. */
exports.einvoiceRequest = onCall(async (request) => {\n  const limiterKey = request.data?.companyId + ":" + request.data?.saleId;\n  try { enforceRateLimit(limiterKey || "public", "einvoiceRequest", 12); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; }
  const { companyId, saleId, token, action, buyer: buyerInput } = request.data || {};
  if (typeof companyId !== "string" || typeof saleId !== "string" || !companyId || !saleId || companyId.includes("/") || saleId.includes("/")) {
    throw new HttpsError("invalid-argument", "This link is incomplete — scan the QR code on your receipt again.");
  }
  const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
  const saleSnap = await saleRef.get();
  if (!saleSnap.exists || !tokenMatches(saleSnap.data().einvoiceToken, token)) {
    throw new HttpsError("not-found", "Receipt not found — scan the QR code on your receipt again.");
  }
  let sale = { id: saleSnap.id, ...saleSnap.data() };
  const ctx = await loadCompany(companyId);

  if (action !== "submit") {
    sale = await refreshSale(saleRef, sale, ctx).catch(() => sale);
    return requestView(sale, ctx);
  }

  const view = requestView(sale, ctx);
  if (!view.canRequest) throw new HttpsError("failed-precondition", view.reason || "An e-Invoice can't be requested for this receipt.");
  const buyer = validateBuyer(buyerInput);
  await saleRef.update({
    einvoiceBuyer: buyer, einvoiceStatus: "requested", einvoiceError: null,
    einvoiceRequestedAt: FieldValue.serverTimestamp(), einvoiceRequestedBy: "customer",
  });
  sale = { ...sale, einvoiceBuyer: buyer, einvoiceStatus: "requested", einvoiceError: null };
  if (ctx.company.einvoice?.enabled && ctx.hasCreds) {
    const result = await submitIndividual(saleRef, sale, ctx, buyer);
    sale = { ...sale, einvoiceStatus: result.status === "submitted" ? "submitted" : "rejected", einvoiceUuid: result.uuid || null, einvoiceLongId: result.longId || null, einvoiceError: result.error || null };
    if (result.status === "rejected") {
      // The shop fixes and resends it; the customer's request stands.
      await saleRef.update({ einvoiceStatus: "requested" });
      sale.einvoiceStatus = "requested";
    }
  }
  return requestView(sale, ctx);
});

// ---- monthly consolidated e-invoice -------------------------------------

const MYT_OFFSET_MS = 8 * 3600 * 1000; // Malaysia time, UTC+8
const LINES_PER_DOCUMENT = 300;         // keeps each document well under LHDN's 300 KB
const DOCUMENTS_PER_SUBMISSION = 10;    // and each submission under 5 MB

function monthRange(month) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ""));
  if (!m) throw new HttpsError("invalid-argument", "Month must look like 2026-09.");
  const y = Number(m[1]); const mo = Number(m[2]);
  if (mo < 1 || mo > 12) throw new HttpsError("invalid-argument", "Month must look like 2026-09.");
  const start = new Date(Date.UTC(y, mo - 1, 1) - MYT_OFFSET_MS);
  const end = new Date(Date.UTC(y, mo, 1) - MYT_OFFSET_MS);
  const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { start, end, periodStart: `${m[1]}-${m[2]}-01`, periodEnd: `${m[1]}-${m[2]}-${String(lastDay).padStart(2, "0")}` };
}

async function salesInMonth(companyId, range) {
  const snap = await db().collection(`companies/${companyId}/sales`)
    .where("createdAt", ">=", Timestamp.fromDate(range.start))
    .where("createdAt", "<", Timestamp.fromDate(range.end))
    .get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

async function commitInBatches(updates) {
  for (let i = 0; i < updates.length; i += 450) {
    const batch = db().batch();
    updates.slice(i, i + 450).forEach(([ref, patch]) => batch.update(ref, patch));
    await batch.commit();
  }
}

/** Submits the consolidated e-invoice for a month that has ended: every
 * "pending" sale of that month (Malaysia time), one line per receipt,
 * net of refunds. Safe to run again — only sales not yet consolidated are
 * sent, so a partly rejected month can be retried after fixing the cause.
 * data: { companyId, month: "YYYY-MM" } */
exports.consolidateEInvoices = onCall({ timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const { companyId, month } = request.data || {};
  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "consolidateEInvoices", 5); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { uid } = await requireRole(request, companyId, ["owner", "manager", "accountant"], "Only an owner, manager or accountant can submit the monthly e-Invoice.");
  const range = monthRange(month);
  if (Date.now() < range.end.getTime()) throw new HttpsError("failed-precondition", "This month hasn't ended yet — submit it after the last day of the month (within 7 days).");

  const ctx = await loadCompany(companyId);
  if (!ctx.company.einvoice?.enabled) throw new HttpsError("failed-precondition", "Turn on e-Invoice in Settings → E-Invoice (LHDN) first.");
  if (!ctx.hasCreds) throw new HttpsError("failed-precondition", "MyInvois API credentials aren't set up — submit it in the MyInvois Portal and record it here instead, or add the credentials in Settings.");

  const sales = await salesInMonth(companyId, range);
  const pending = sales.filter((s) => s.einvoiceStatus === "pending");
  const lines = pending.map(MyInvois.consolidatedLine).filter(Boolean);
  const skippedRefunded = pending.length - lines.length;

  const consRef = db().doc(`companies/${companyId}/einvoiceConsolidations/${month}`);
  const consSnap = await consRef.get();
  const prior = consSnap.exists ? consSnap.data() : {};
  const documents = Array.isArray(prior.documents) ? [...prior.documents] : [];
  const compactMonth = month.replace("-", "");
  let seq = documents.length;

  // Sales refunded in full never need a line; mark them done.
  const updates = pending.filter((s) => !lines.some((l) => l.saleId === s.id))
    .map((s) => [db().doc(`companies/${companyId}/sales/${s.id}`), { einvoiceStatus: "consolidated", einvoiceConsolidation: { month, codeNumber: null, note: "refunded in full" } }]);

  const chunks = [];
  for (let i = 0; i < lines.length; i += LINES_PER_DOCUMENT) chunks.push(lines.slice(i, i + LINES_PER_DOCUMENT));
  const planned = chunks.map((chunk) => {
    seq += 1;
    const codeNumber = `CONS-${compactMonth}-${String(seq).padStart(2, "0")}`;
    return {
      codeNumber, chunk,
      json: MyInvois.buildConsolidatedDocument({ id: codeNumber, lines: chunk, company: ctx.company, periodStart: range.periodStart, periodEnd: range.periodEnd }),
    };
  });

  const newDocs = [];
  for (let i = 0; i < planned.length; i += DOCUMENTS_PER_SUBMISSION) {
    const group = planned.slice(i, i + DOCUMENTS_PER_SUBMISSION);
    let results;
    try {
      results = await MyInvois.submitDocuments({
        clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret, environment: ctx.environment,
        docs: group.map((p) => ({ codeNumber: p.codeNumber, json: p.json })),
      });
    } catch (err) {
      results = group.map((p) => ({ codeNumber: p.codeNumber, status: "rejected", error: String(err.message || err).slice(0, 500) }));
    }
    results.forEach((res, j) => {
      const p = group[j];
      const total = p.chunk.reduce((s, l) => s + l.net, 0);
      const tax = p.chunk.reduce((s, l) => s + l.tax, 0);
      newDocs.push({
        codeNumber: p.codeNumber, status: res.status, uuid: res.uuid || null, longId: res.longId || null,
        error: res.error || null, saleCount: p.chunk.length, total: Math.round(total * 100) / 100, tax: Math.round(tax * 100) / 100,
        submittedAt: new Date().toISOString(),
      });
      if (res.status === "submitted") {
        p.chunk.forEach((l) => updates.push([db().doc(`companies/${companyId}/sales/${l.saleId}`), {
          einvoiceStatus: "consolidated",
          einvoiceConsolidation: { month, codeNumber: p.codeNumber, uuid: res.uuid || null },
        }]));
      }
    });
  }
  await commitInBatches(updates);

  const allDocs = [...documents, ...newDocs];
  const ok = allDocs.filter((d) => d.status !== "rejected");
  const summary = {
    month, method: "api", environment: ctx.environment,
    documents: allDocs,
    saleCount: ok.reduce((s, d) => s + d.saleCount, 0),
    total: Math.round(ok.reduce((s, d) => s + d.total, 0) * 100) / 100,
    tax: Math.round(ok.reduce((s, d) => s + d.tax, 0) * 100) / 100,
    status: allDocs.some((d) => d.status === "rejected") ? (ok.length ? "partly_rejected" : "rejected") : (allDocs.every((d) => d.status === "validated") ? "validated" : "submitted"),
    updatedAt: FieldValue.serverTimestamp(), updatedBy: uid,
    ...(consSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: uid }),
  };
  await consRef.set(summary, { merge: true });
  return {
    status: summary.status, submitted: newDocs.filter((d) => d.status === "submitted").length,
    rejected: newDocs.filter((d) => d.status === "rejected").map((d) => ({ codeNumber: d.codeNumber, error: d.error })),
    receipts: lines.length, refundedInFull: skippedRefunded,
  };
});

/** Re-checks LHDN validation for one sale ({ saleId }) or a month's
 * consolidated documents ({ month }). A consolidated document LHDN
 * rejects puts its receipts back to "pending" so the month can be resent. */
exports.checkEInvoiceStatus = onCall(async (request) => {\n  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "checkEInvoiceStatus", 20); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { companyId, saleId, month } = request.data || {};
  await requireRole(request, companyId, null, "Not a member of this company.");
  const ctx = await loadCompany(companyId);
  if (!ctx.hasCreds) throw new HttpsError("failed-precondition", "MyInvois API credentials aren't set up.");

  if (saleId) {
    const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
    const snap = await saleRef.get();
    if (!snap.exists) throw new HttpsError("not-found", "Sale not found.");
    const sale = await refreshSale(saleRef, { id: snap.id, ...snap.data() }, ctx);
    return { status: sale.einvoiceStatus, error: sale.einvoiceError || null };
  }

  monthRange(month);
  const consRef = db().doc(`companies/${companyId}/einvoiceConsolidations/${month}`);
  const consSnap = await consRef.get();
  if (!consSnap.exists) throw new HttpsError("not-found", "Nothing has been submitted for that month.");
  const cons = consSnap.data();
  const documents = [...(cons.documents || [])];
  for (let i = 0; i < documents.length; i++) {
    const d = documents[i];
    if (d.status !== "submitted" || !d.uuid) continue;
    const res = await MyInvois.getDocumentStatus({ clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret, environment: cons.environment || ctx.environment, uuid: d.uuid });
    if (res.status === "submitted") continue;
    documents[i] = { ...d, status: res.status, longId: res.longId || d.longId || null, error: res.error || null };
    if (res.status === "rejected") {
      const salesSnap = await db().collection(`companies/${companyId}/sales`).where("einvoiceConsolidation.codeNumber", "==", d.codeNumber).get();
      await commitInBatches(salesSnap.docs.map((s) => [s.ref, { einvoiceStatus: "pending", einvoiceConsolidation: FieldValue.delete() }]));
    }
  }
  const ok = documents.filter((d) => d.status !== "rejected");
  const status = documents.some((d) => d.status === "rejected") ? (ok.length ? "partly_rejected" : "rejected")
    : documents.every((d) => d.status === "validated") ? "validated" : "submitted";
  await consRef.update({
    documents, status,
    saleCount: ok.reduce((s, d) => s + d.saleCount, 0),
    total: Math.round(ok.reduce((s, d) => s + d.total, 0) * 100) / 100,
    tax: Math.round(ok.reduce((s, d) => s + d.tax, 0) * 100) / 100,
    checkedAt: FieldValue.serverTimestamp(),
  });
  return { status, documents: documents.map((d) => ({ codeNumber: d.codeNumber, status: d.status, error: d.error || null })) };
});

// ---- refund notes ------------------------------------------------------

/** The e-invoice a refund on `sale` corrects, or null when the sale isn't
 * on one yet (a walk-in refund before the monthly consolidation is simply
 * netted off the consolidated e-invoice — no note needed). */
function originalFor(sale) {
  if (["submitted", "validated"].includes(sale.einvoiceStatus) && sale.einvoiceUuid) {
    return { original: { codeNumber: sale.receiptNo || sale.id, uuid: sale.einvoiceUuid }, buyer: sale.einvoiceBuyer || null };
  }
  const c = sale.einvoiceConsolidation;
  if (sale.einvoiceStatus === "consolidated" && c?.uuid) {
    return { original: { codeNumber: c.codeNumber || "CONSOLIDATED", uuid: c.uuid }, buyer: null };
  }
  return null;
}

async function setRefundNote(saleRef, refundIndex, note) {
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(saleRef);
    const refunds = [...(snap.data().refunds || [])];
    if (!refunds[refundIndex]) return;
    refunds[refundIndex] = { ...refunds[refundIndex], einvoice: { ...(refunds[refundIndex].einvoice || {}), ...note, at: new Date().toISOString() } };
    tx.update(saleRef, { refunds });
  });
}

/** Sends LHDN a refund note (type 04) for one refund on a sale that has an
 * e-invoice. data: { companyId, saleId, refundIndex } */
exports.submitRefundNote = onCall(async (request) => {\n  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "submitRefundNote", 10); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { companyId, saleId, refundIndex } = request.data || {};
  await requireRole(request, companyId, ["owner", "manager", "supervisor", "accountant"], "Only an owner, manager, supervisor or accountant can send refund notes.");
  const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
  const [snap, ctx] = await Promise.all([saleRef.get(), loadCompany(companyId)]);
  if (!snap.exists) throw new HttpsError("not-found", "Sale not found.");
  const sale = { id: snap.id, ...snap.data() };
  const refund = (sale.refunds || [])[Number(refundIndex)];
  if (!refund) throw new HttpsError("not-found", "That refund doesn't exist.");
  if (["submitted", "validated", "recorded"].includes(refund.einvoice?.status)) return { status: refund.einvoice.status, uuid: refund.einvoice.uuid || null };
  const src = originalFor(sale);
  if (!src) throw new HttpsError("failed-precondition", "This sale isn't on an e-Invoice yet — the refund is netted off the monthly consolidated e-Invoice, so no refund note is needed.");
  if (!ctx.hasCreds) throw new HttpsError("failed-precondition", "MyInvois API credentials aren't set up — issue the refund note in the MyInvois Portal and record it here.");
  const codeNumber = `RN-${sale.receiptNo || sale.id}-${Number(refundIndex) + 1}`;
  let result;
  try {
    [result] = await MyInvois.submitDocuments({
      clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret, environment: ctx.environment,
      docs: [{ codeNumber, json: MyInvois.buildRefundNoteDocument({ id: codeNumber, sale, refund, company: ctx.company, buyer: src.buyer, original: src.original, date: refund.at }) }],
    });
  } catch (err) {
    result = { status: "rejected", error: String(err.message || err).slice(0, 500) };
  }
  await setRefundNote(saleRef, Number(refundIndex), {
    status: result.status, codeNumber, uuid: result.uuid || null, longId: result.longId || null, error: result.error || null,
    environment: ctx.environment, refersTo: src.original,
  });
  return { status: result.status, uuid: result.uuid || null, error: result.error || null };
});

/** Re-checks a submitted refund note. data: { companyId, saleId, refundIndex } */
exports.checkRefundNote = onCall(async (request) => {\n  if (request.auth?.uid) { try { enforceRateLimit(request.auth.uid, "checkRefundNote", 20); } catch (e) { if (e.code === "resource-exhausted") throw new HttpsError("resource-exhausted", e.message); throw e; } }
  const { companyId, saleId, refundIndex } = request.data || {};
  await requireRole(request, companyId, null, "Not a member of this company.");
  const saleRef = db().doc(`companies/${companyId}/sales/${saleId}`);
  const [snap, ctx] = await Promise.all([saleRef.get(), loadCompany(companyId)]);
  const note = snap.exists ? (snap.data().refunds || [])[Number(refundIndex)]?.einvoice : null;
  if (!note?.uuid || note.status !== "submitted") return { status: note?.status || null };
  if (!ctx.hasCreds) throw new HttpsError("failed-precondition", "MyInvois API credentials aren't set up.");
  const res = await MyInvois.getDocumentStatus({ clientId: ctx.creds.clientId, clientSecret: ctx.creds.clientSecret, environment: note.environment || ctx.environment, uuid: note.uuid });
  if (res.status !== "submitted") await setRefundNote(saleRef, Number(refundIndex), { status: res.status, longId: res.longId || note.longId || null, error: res.error || null });
  return { status: res.status, error: res.error || null };
});

// Exposed for tests.
exports._internal = { validateBuyer, monthRange };
