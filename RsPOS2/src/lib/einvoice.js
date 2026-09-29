// einvoice.js — client side of LHDN e-Invoice (MyInvois). No MyInvois API
// knowledge or secrets live here: every call to LHDN goes through the
// Cloud Functions in functions/einvoice.js. This module also holds the
// consolidated-invoice maths for the month preview / CSV (kept identical
// to functions/myinvois.js consolidatedLine()).
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase.js";
import { Session } from "./session.jsx";

const call = async (name, data) => (await httpsCallable(functions, name)(data)).data;
const companyId = () => Session.get()?.companyId;

/** Saves (or clears, if clientSecret is empty) this company's MyInvois
 * client credentials. The secret never comes back to the browser. */
export async function saveEinvoiceCredentials({ clientId, clientSecret, environment }) {
  return call("saveEinvoiceCredentials", { companyId: companyId(), clientId, clientSecret, environment }); // { configured }
}

/** Issues one sale as its own e-invoice. Pass `buyer` to save/replace the
 * buyer's details first. Resolves { status, uuid?, error? }. */
export async function submitEInvoice(saleId, buyer = null) {
  return call("submitEInvoice", { companyId: companyId(), saleId, ...(buyer ? { buyer } : {}) });
}

/** Re-checks LHDN validation for a sale ({ saleId }) or a month ({ month }). */
export async function checkEInvoiceStatus(target) {
  return call("checkEInvoiceStatus", { companyId: companyId(), ...target });
}

/** Submits the month's consolidated e-invoice through the MyInvois API. */
export async function consolidateMonth(month) {
  return call("consolidateEInvoices", { companyId: companyId(), month });
}

/** Sends LHDN a refund note for refund #refundIndex of a sale. */
export async function submitRefundNote(saleId, refundIndex) {
  return call("submitRefundNote", { companyId: companyId(), saleId, refundIndex });
}

export async function checkRefundNote(saleId, refundIndex) {
  return call("checkRefundNote", { companyId: companyId(), saleId, refundIndex });
}

/** True when refunds on `sale` need an LHDN refund note: the sale is on
 * its own e-invoice, or already in a consolidated one. */
export function saleOnEinvoice(sale) {
  if (["submitted", "validated"].includes(sale?.einvoiceStatus) && sale.einvoiceUuid) return "individual";
  if (sale?.einvoiceStatus === "consolidated" && sale.einvoiceConsolidation?.uuid) return "consolidated";
  return null;
}

/** [{ sale, index, refund, note }] for every refund that needs a note. */
export function refundNotesOf(sales) {
  return sales.flatMap((sale) => (saleOnEinvoice(sale)
    ? (sale.refunds || []).map((refund, index) => ({ sale, index, refund, note: refund.einvoice || null }))
    : []));
}

/** Public (no sign-in): the receipt QR request page. */
export async function einvoiceRequest({ companyId: cid, saleId, token, action = "get", buyer }) {
  return call("einvoiceRequest", { companyId: cid, saleId, token, action, ...(buyer ? { buyer } : {}) });
}

// ---- receipt QR ----------------------------------------------------------

/** Random per-sale secret printed (inside the QR link) on the receipt. */
export function newEinvoiceToken() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 20);
}

/** Link behind the QR printed on every receipt: the receipt's own page
 * (digital receipt + e-Invoice request/status). Null only for sales made
 * before receipts carried a QR. */
export function einvoiceRequestUrl(sale, origin = typeof location !== "undefined" ? location.origin : "") {
  if (!sale?.einvoiceToken || !sale.companyId || !sale.id) return null;
  const q = new URLSearchParams({ c: sale.companyId, s: sale.id, t: sale.einvoiceToken });
  return `${origin}/e-invoice?${q}`;
}

/** True while the customer can still ask for their own e-Invoice. */
export function einvoiceRequestable(sale, company = {}) {
  return !!company.einvoice?.enabled && ["pending", "requested", "rejected"].includes(sale?.einvoiceStatus);
}

// ---- labels ----------------------------------------------------------------

export const EINVOICE_STATUS_LABELS = {
  not_required: "Not required",
  pending: "In monthly consolidated e-Invoice",
  requested: "Customer requested — to issue",
  submitted: "Submitted — awaiting validation",
  validated: "Validated by LHDN",
  rejected: "Rejected — fix and retry",
  consolidated: "Included in monthly e-Invoice",
};

export const EINVOICE_STATUS_BADGE = {
  not_required: "badge-muted",
  pending: "badge-muted",
  requested: "badge-warn",
  submitted: "badge-warn",
  validated: "badge-ok",
  rejected: "badge-bad",
  consolidated: "badge-ok",
};

export const MY_STATES = [
  ["01", "Johor"], ["02", "Kedah"], ["03", "Kelantan"], ["04", "Melaka"], ["05", "Negeri Sembilan"],
  ["06", "Pahang"], ["07", "Pulau Pinang"], ["08", "Perak"], ["09", "Perlis"], ["10", "Selangor"],
  ["11", "Terengganu"], ["12", "Sabah"], ["13", "Sarawak"], ["14", "W.P. Kuala Lumpur"], ["15", "W.P. Labuan"],
  ["16", "W.P. Putrajaya"], ["17", "Not applicable"],
];

export const BUYER_ID_TYPES = [
  ["NRIC", "MyKad / MyTentera (individual)"],
  ["PASSPORT", "Passport (foreigner)"],
  ["BRN", "Business Registration No. (company)"],
  ["ARMY", "Army ID"],
];

// ---- monthly consolidation -------------------------------------------------

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** "YYYY-MM" → the month's start/end in Malaysia time (UTC+8), plus the
 * submission deadline (7 days after the month ends). */
export function monthBounds(month) {
  const [y, m] = month.split("-").map(Number);
  const offset = 8 * 3600 * 1000;
  const start = new Date(Date.UTC(y, m - 1, 1) - offset);
  const end = new Date(Date.UTC(y, m, 1) - offset);
  const deadline = new Date(Date.UTC(y, m, 8) - offset); // end of the 7th day after month end
  return { start, end, deadline };
}

/** The month before `now`, as "YYYY-MM" (Malaysia time). */
export function previousMonth(now = new Date()) {
  const myt = new Date(now.getTime() + 8 * 3600 * 1000);
  const d = new Date(Date.UTC(myt.getUTCFullYear(), myt.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** One consolidated line per receipt, net of refunds; null if refunded in full. */
export function consolidatedLine(sale) {
  const total = Number(sale.total) || 0;
  const net = r2(total - Number(sale.refundedTotal || 0));
  if (net <= 0.004) return null;
  const tax = total > 0 ? r2(Number(sale.tax || 0) * net / total) : 0;
  return { saleId: sale.id, receiptNo: sale.receiptNo || sale.id, date: sale.createdAt, net, tax, extension: r2(net - tax) };
}

/** Month summary from that month's sales. */
export function summarizeMonth(sales) {
  const pending = sales.filter((s) => s.einvoiceStatus === "pending");
  const lines = pending.map(consolidatedLine).filter(Boolean);
  const byStatus = (st) => sales.filter((s) => s.einvoiceStatus === st);
  return {
    lines,
    pendingCount: pending.length,
    refundedInFull: pending.length - lines.length,
    total: r2(lines.reduce((s, l) => s + l.net, 0)),
    tax: r2(lines.reduce((s, l) => s + l.tax, 0)),
    excludingTax: r2(lines.reduce((s, l) => s + l.extension, 0)),
    consolidated: byStatus("consolidated").length,
    individual: [...byStatus("submitted"), ...byStatus("validated")].length,
    requests: [...byStatus("requested"), ...byStatus("rejected")],
    notRequired: byStatus("not_required").length,
  };
}

/** CSV of the consolidated lines, for keying into the MyInvois Portal or
 * handing to an accountant. */
export function consolidationCsv(month, summary, company = {}) {
  const esc = (v) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const dateOf = (ts) => {
    const d = ts?.toDate ? ts.toDate() : ts ? new Date(ts) : null;
    return d ? new Date(d.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10) : "";
  };
  const rows = [
    ["Consolidated e-Invoice", month, company.name || "", company.einvoice?.tin || ""],
    ["Buyer", "General Public", "EI00000000010", "Classification 004"],
    [],
    ["No", "Receipt", "Date", "Amount excl. tax", "Tax", "Total"],
    ...summary.lines.map((l, i) => [i + 1, l.receiptNo, dateOf(l.date), l.extension.toFixed(2), l.tax.toFixed(2), l.net.toFixed(2)]),
    [],
    ["", "Total", "", summary.excludingTax.toFixed(2), summary.tax.toFixed(2), summary.total.toFixed(2)],
  ];
  return rows.map((r) => r.map(esc).join(",")).join("\n");
}
