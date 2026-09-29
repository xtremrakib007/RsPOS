// myinvois.js — thin client for LHDN's MyInvois e-Invoice API. Lives in
// Cloud Functions (not the browser bundle) because it needs a client
// secret and, for production, possibly a digital-signing private key —
// neither of which the browser app has anywhere safe to hold. See
// ../EINVOICE_SST_UPDATE.md for the full picture.
//
// Endpoints/shapes follow LHDN's SDK (sdk.myinvois.hasil.gov.my): the
// /connect/token client_credentials flow, /api/v1.0/documentsubmissions/
// returning a UUID + "long ID" per accepted document, and
// /api/v1.0/documents/{uuid}/details for the validation result. LHDN's
// schema has been revised before — diff this file against the current SDK
// and test in the sandbox before a production cutover.
//
// Two kinds of document are built here:
//   - an individual invoice for one sale, to a buyer who asked for one
//     (their TIN / ID / address from the receipt QR request form), and
//   - the monthly CONSOLIDATED invoice: every walk-in sale of a month
//     that nobody asked an e-invoice for, one line per receipt, to LHDN's
//     "General Public" buyer, classification 004.
"use strict";

const crypto = require("crypto");

const BASE_URL = {
  sandbox: "https://preprod-api.myinvois.hasil.gov.my",
  production: "https://api.myinvois.hasil.gov.my",
};
// Where a validated document can be viewed/shared (QR on the invoice).
const PORTAL_URL = {
  sandbox: "https://preprod.myinvois.hasil.gov.my",
  production: "https://myinvois.hasil.gov.my",
};

// LHDN's catch-all buyer for consolidated / walk-in documents.
const GENERAL_PUBLIC_TIN = "EI00000000010";

function baseUrl(environment) {
  // Local testing against a fake MyInvois server — only ever honoured in
  // the Functions emulator, never in a deployed function.
  if (process.env.FUNCTIONS_EMULATOR === "true" && process.env.MYINVOIS_TEST_BASE_URL) return process.env.MYINVOIS_TEST_BASE_URL;
  return BASE_URL[environment] || BASE_URL.sandbox;
}

function portalUrl(environment) {
  return PORTAL_URL[environment] || PORTAL_URL.sandbox;
}

/** Link to view a validated document on the MyInvois portal. */
function shareLink(environment, uuid, longId) {
  if (!uuid || !longId) return null;
  return `${portalUrl(environment)}/${uuid}/share/${longId}`;
}

/** OAuth2 client_credentials grant. Tokens last ~60 minutes; one is
 * fetched per call rather than cached across function instances. */
async function getAccessToken({ clientId, clientSecret, environment }) {
  const res = await fetch(`${baseUrl(environment)}/connect/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials", scope: "InvoicingAPI" }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`MyInvois login failed (${res.status}): ${body.error_description || body.error || res.statusText}`);
  }
  return body.access_token;
}

// ---- document helpers ----------------------------------------------------

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const v = (x) => [{ _: x }];
const money = (amount, cur) => [{ _: r2(amount), currencyID: cur }];

function toDate(ts) {
  if (!ts) return new Date();
  if (typeof ts.toDate === "function") return ts.toDate();
  return new Date(ts);
}

/** LHDN tax type codes: 01 Sales Tax, 02 Service Tax, 06 Not Applicable,
 * E Tax exemption. */
function taxTypeFor({ category, tax }) {
  if (category === "exempt") return "E";
  if (!(Number(tax) > 0)) return "06";
  return category === "service" ? "02" : "01";
}

function taxCategoryNode(type, percent) {
  return [{
    ID: v(type),
    ...(percent != null ? { Percent: v(r2(percent)) } : {}),
    ...(type === "E" ? { TaxExemptionReason: v("Exempt goods/services") } : {}),
    TaxScheme: [{ ID: [{ _: "OTH", schemeID: "UN/ECE 5153", schemeAgencyID: "6" }] }],
  }];
}

function addressNode(a = {}) {
  const lines = String(a.addressLine || a.line1 || "NA").split(/\n|,\s*(?=\S)/).map((s) => s.trim()).filter(Boolean).slice(0, 3);
  return [{
    CityName: v(a.city || "NA"),
    PostalZone: v(a.postcode || ""),
    CountrySubentityCode: v(a.state || "17"), // 17 = Not Applicable
    AddressLine: (lines.length ? lines : ["NA"]).map((line) => ({ Line: v(line) })),
    Country: [{ IdentificationCode: [{ _: a.country || "MYS", listID: "ISO3166-1", listAgencyID: "6" }] }],
  }];
}

/** A supplier or buyer party. `p`: { tin, idType, idValue, sstNo, name,
 * address{...}, phone, email, msicCode?, msicDescription? } */
function partyNode(p, { supplier = false } = {}) {
  const party = {
    PartyIdentification: [
      { ID: [{ _: p.tin || GENERAL_PUBLIC_TIN, schemeID: "TIN" }] },
      { ID: [{ _: p.idValue || "NA", schemeID: p.idType || "BRN" }] },
      { ID: [{ _: p.sstNo || "NA", schemeID: "SST" }] },
    ],
    PostalAddress: addressNode(p.address),
    PartyLegalEntity: [{ RegistrationName: v(p.name || "NA") }],
    Contact: [{ Telephone: v(p.phone || "NA"), ElectronicMail: v(p.email || "NA") }],
  };
  if (supplier) {
    party.IndustryClassificationCode = [{ _: p.msicCode || "00000", name: p.msicDescription || "NOT APPLICABLE" }];
  }
  return [{ Party: [party] }];
}

/** Supplier party from the company doc (Settings → E-Invoice). */
function supplierFrom(company) {
  const e = company.einvoice || {};
  return {
    tin: e.tin, idType: e.idType || "BRN", idValue: e.idValue || company.registrationNo,
    sstNo: e.sstNo || company.taxNo, name: company.name,
    address: { addressLine: e.addressLine || company.address, city: e.city, postcode: e.postcode, state: e.state },
    phone: e.phone || company.phone, email: e.email || company.email,
    msicCode: e.msicCode, msicDescription: e.msicDescription,
  };
}

const GENERAL_PUBLIC = {
  tin: GENERAL_PUBLIC_TIN, idType: "BRN", idValue: "NA", sstNo: "NA", name: "General Public",
  address: { addressLine: "NA", city: "NA", postcode: "", state: "17" }, phone: "NA", email: "NA",
};

/** Buyer party from a receipt QR request / staff entry. Individuals
 * without a TIN use the general-public TIN with their NRIC/passport, as
 * LHDN allows. */
function buyerFrom(b) {
  return {
    tin: (b.tin || "").trim() || GENERAL_PUBLIC_TIN,
    idType: b.idType || "NRIC", idValue: b.idValue, sstNo: b.sstNo || "NA", name: b.name,
    address: { addressLine: b.addressLine, city: b.city, postcode: b.postcode, state: b.state },
    phone: b.phone, email: b.email,
  };
}

function header({ id, date, typeCode = "01", currency }) {
  const d = toDate(date);
  return {
    ID: v(id),
    IssueDate: v(d.toISOString().slice(0, 10)),
    IssueTime: v(d.toISOString().slice(11, 19) + "Z"),
    InvoiceTypeCode: [{ _: typeCode, listVersionID: "1.0" }],
    DocumentCurrencyCode: v(currency),
  };
}

function wrap(invoice) {
  return {
    _D: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
    _A: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
    _B: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    Invoice: [invoice],
  };
}

function taxTotalNode(groups, cur) {
  const list = [...groups.values()];
  const totalTax = r2(list.reduce((s, g) => s + g.tax, 0));
  return [{
    TaxAmount: money(totalTax, cur),
    TaxSubtotal: list.map((g) => ({
      TaxableAmount: money(g.taxable, cur),
      TaxAmount: money(g.tax, cur),
      TaxCategory: taxCategoryNode(g.type),
    })),
  }];
}

function lineNode({ n, qty, unitCode, description, classification, unitPrice, extension, tax, type, percent }, cur) {
  return {
    ID: v(String(n)),
    InvoicedQuantity: [{ _: qty, unitCode }],
    LineExtensionAmount: money(extension, cur),
    TaxTotal: [{
      TaxAmount: money(tax, cur),
      TaxSubtotal: [{
        TaxableAmount: money(extension, cur),
        TaxAmount: money(tax, cur),
        TaxCategory: taxCategoryNode(type, percent),
      }],
    }],
    Item: [{
      CommodityClassification: [{ ItemClassificationCode: [{ _: classification, listID: "CLASS" }] }],
      Description: v(description),
    }],
    Price: [{ PriceAmount: money(unitPrice, cur) }],
    ItemPriceExtension: [{ Amount: money(extension, cur) }],
  };
}

function addToGroup(groups, type, taxable, tax) {
  const g = groups.get(type) || { type, taxable: 0, tax: 0 };
  g.taxable = r2(g.taxable + taxable);
  g.tax = r2(g.tax + tax);
  groups.set(type, g);
}

/** Individual invoice for one sale, to the buyer who requested it.
 * Promotions are already netted into each line (the price actually
 * charged); a loyalty reward redeemed at the till is a document-level
 * discount, like cash off the total. */
function buildInvoiceDocument(sale, company, buyer) {
  const cur = company.currency || "MYR";
  const classification = company.einvoice?.classificationCode || "022";
  const groups = new Map();
  const lines = (sale.lines || []).map((l, i) => {
    const qty = Number(l.qty) || 0;
    const extension = r2((Number(l.lineTotal) || qty * Number(l.price || 0)) - Number(l.promoDiscount || 0));
    const tax = r2(l.taxAmount || 0);
    const type = taxTypeFor({ category: l.taxCategory, tax });
    addToGroup(groups, type, extension, tax);
    return lineNode({
      n: i + 1, qty, unitCode: /kg|g$/i.test(l.unit || "") ? "KGM" : "C62",
      description: `${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""}`,
      classification, unitPrice: qty ? r2(extension / qty) : extension, extension, tax, type, percent: l.taxRate || 0,
    }, cur);
  });
  const lineSum = r2([...groups.values()].reduce((s, g) => s + g.taxable, 0));
  const taxSum = r2([...groups.values()].reduce((s, g) => s + g.tax, 0));
  const inclusive = r2(lineSum + taxSum);
  // Cash bills rounded to 5 sen carry the difference as PayableRoundingAmount.
  const rounding = r2(sale.roundingAdj || 0);
  const allowance = r2(Math.max(0, inclusive - (Number(sale.total || 0) - rounding)));
  const invoice = {
    ...header({ id: sale.receiptNo || sale.id, date: sale.createdAt, currency: cur }),
    AccountingSupplierParty: partyNode(supplierFrom(company), { supplier: true }),
    AccountingCustomerParty: partyNode(buyerFrom(buyer || {})),
    ...(allowance > 0 ? { AllowanceCharge: [{ ChargeIndicator: v(false), AllowanceChargeReason: v("Loyalty reward"), Amount: money(allowance, cur) }] } : {}),
    TaxTotal: taxTotalNode(groups, cur),
    LegalMonetaryTotal: [{
      LineExtensionAmount: money(lineSum, cur),
      TaxExclusiveAmount: money(lineSum, cur),
      TaxInclusiveAmount: money(inclusive, cur),
      ...(allowance > 0 ? { AllowanceTotalAmount: money(allowance, cur) } : {}),
      ...(rounding ? { PayableRoundingAmount: money(rounding, cur) } : {}),
      PayableAmount: money(r2(inclusive - allowance + rounding), cur),
    }],
    InvoiceLine: lines,
  };
  return wrap(invoice);
}

/** One consolidated-invoice line per receipt: what the sale still stands
 * at after refunds, split into amount before tax and tax. Returns null
 * for a sale refunded in full. Same maths as src/lib/einvoiceConsolidation.js. */
function consolidatedLine(sale) {
  const total = Number(sale.total) || 0;
  const net = r2(total - Number(sale.refundedTotal || 0));
  if (net <= 0.004) return null;
  const tax = total > 0 ? r2(Number(sale.tax || 0) * net / total) : 0;
  const extension = r2(net - tax);
  const salesTax = Number(sale.taxBreakdown?.salesTax || 0);
  const serviceTax = Number(sale.taxBreakdown?.serviceTax || 0);
  const category = serviceTax > 0 && !(salesTax > 0) ? "service" : "sales";
  return {
    saleId: sale.id, receiptNo: sale.receiptNo || sale.id, net, tax, extension,
    type: taxTypeFor({ category, tax }), percent: extension > 0 ? r2(tax / extension * 100) : 0,
  };
}

/** Consolidated invoice for a batch of receipt lines (see consolidatedLine). */
function buildConsolidatedDocument({ id, lines, company, periodStart, periodEnd }) {
  const cur = company.currency || "MYR";
  const groups = new Map();
  const nodes = lines.map((l, i) => {
    addToGroup(groups, l.type, l.extension, l.tax);
    return lineNode({
      n: i + 1, qty: 1, unitCode: "C62", description: `Receipt ${l.receiptNo}`,
      classification: "004", unitPrice: l.extension, extension: l.extension, tax: l.tax, type: l.type, percent: l.percent,
    }, cur);
  });
  const lineSum = r2([...groups.values()].reduce((s, g) => s + g.taxable, 0));
  const taxSum = r2([...groups.values()].reduce((s, g) => s + g.tax, 0));
  const invoice = {
    ...header({ id, date: new Date(), currency: cur }),
    InvoicePeriod: [{ StartDate: v(periodStart), EndDate: v(periodEnd), Description: v("Monthly") }],
    AccountingSupplierParty: partyNode(supplierFrom(company), { supplier: true }),
    AccountingCustomerParty: partyNode(GENERAL_PUBLIC),
    TaxTotal: taxTotalNode(groups, cur),
    LegalMonetaryTotal: [{
      LineExtensionAmount: money(lineSum, cur),
      TaxExclusiveAmount: money(lineSum, cur),
      TaxInclusiveAmount: money(r2(lineSum + taxSum), cur),
      PayableAmount: money(r2(lineSum + taxSum), cur),
    }],
    InvoiceLine: nodes,
  };
  return wrap(invoice);
}

/** Refund note (type 04) for money given back on a sale that already has
 * an e-invoice — its own individual e-invoice, or the month's consolidated
 * one. `refund` is one entry of sale.refunds ({ lines:[{index, qty, amount}],
 * amount }); `original` = { codeNumber, uuid } of the e-invoice it corrects. */
function buildRefundNoteDocument({ id, sale, refund, company, buyer, original, date }) {
  const cur = company.currency || "MYR";
  const classification = buyer ? (company.einvoice?.classificationCode || "022") : "004";
  const total = Number(sale.total) || 0;
  const taxRatio = total > 0 ? Number(sale.tax || 0) / total : 0;
  const groups = new Map();
  const items = (refund.lines || []).map((rl) => ({ rl, line: (sale.lines || [])[rl.index] || {} }));
  let taxLeft = r2(Number(refund.amount || 0) * taxRatio);
  const nodes = items.map(({ rl, line }, i) => {
    const amount = r2(rl.amount);
    const tax = i === items.length - 1 ? taxLeft : r2(amount * taxRatio);
    taxLeft = r2(taxLeft - tax);
    const extension = r2(amount - tax);
    const type = taxTypeFor({ category: line.taxCategory, tax });
    addToGroup(groups, type, extension, tax);
    const qty = Number(rl.qty) || 1;
    return lineNode({
      n: i + 1, qty, unitCode: line.unitFactor ? "C62" : (/kg|g$/i.test(line.unit || "") ? "KGM" : "C62"),
      description: `Refund: ${line.name || "item"}${line.variantLabel ? ` (${line.variantLabel})` : ""}`,
      classification, unitPrice: r2(extension / qty), extension, tax, type, percent: extension > 0 ? r2(tax / extension * 100) : 0,
    }, cur);
  });
  const lineSum = r2([...groups.values()].reduce((s, g) => s + g.taxable, 0));
  const taxSum = r2([...groups.values()].reduce((s, g) => s + g.tax, 0));
  const invoice = {
    ...header({ id, date: date || new Date(), typeCode: "04", currency: cur }),
    BillingReference: [{ InvoiceDocumentReference: [{ ID: v(original.codeNumber || ""), UUID: v(original.uuid || "") }] }],
    AccountingSupplierParty: partyNode(supplierFrom(company), { supplier: true }),
    AccountingCustomerParty: partyNode(buyer ? buyerFrom(buyer) : GENERAL_PUBLIC),
    TaxTotal: taxTotalNode(groups, cur),
    LegalMonetaryTotal: [{
      LineExtensionAmount: money(lineSum, cur),
      TaxExclusiveAmount: money(lineSum, cur),
      TaxInclusiveAmount: money(r2(lineSum + taxSum), cur),
      PayableAmount: money(r2(lineSum + taxSum), cur),
    }],
    InvoiceLine: nodes,
  };
  return wrap(invoice);
}

// ---- API calls -----------------------------------------------------------

/** Submits up to 100 documents in one call. `docs`: [{ codeNumber, json }].
 * `sign` is an optional async (json) => json hook for a digital signature
 * (needed for v1.1 documents; these are v1.0). Returns one result per
 * input doc: { codeNumber, status: "submitted"|"rejected", uuid?, longId?, error? }. */
async function submitDocuments({ clientId, clientSecret, environment, docs, sign }) {
  const accessToken = await getAccessToken({ clientId, clientSecret, environment });
  const documents = [];
  for (const d of docs) {
    const json = typeof sign === "function" ? await sign(d.json) : d.json;
    const text = JSON.stringify(json);
    documents.push({
      format: "JSON",
      documentHash: crypto.createHash("sha256").update(text).digest("hex"),
      codeNumber: d.codeNumber,
      document: Buffer.from(text, "utf8").toString("base64"),
    });
  }
  const res = await fetch(`${baseUrl(environment)}/api/v1.0/documentsubmissions/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ documents }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`MyInvois submission failed (${res.status}): ${JSON.stringify(body.error || body).slice(0, 500)}`);
  }
  const accepted = new Map((body.acceptedDocuments || []).map((a) => [a.invoiceCodeNumber || a.codeNumber, a]));
  const rejected = new Map((body.rejectedDocuments || []).map((r) => [r.invoiceCodeNumber || r.codeNumber, r]));
  return docs.map((d, i) => {
    const rej = rejected.get(d.codeNumber) || (!accepted.size && (body.rejectedDocuments || [])[i]);
    if (rej) {
      const reason = (rej.error?.details || []).map((x) => x.message).join("; ") || rej.error?.message || "Rejected by LHDN";
      return { codeNumber: d.codeNumber, status: "rejected", error: reason };
    }
    const acc = accepted.get(d.codeNumber) || (body.acceptedDocuments || [])[i];
    if (!acc) return { codeNumber: d.codeNumber, status: "rejected", error: "MyInvois didn't return this document as accepted or rejected." };
    return { codeNumber: d.codeNumber, status: "submitted", uuid: acc.uuid, longId: acc.longId || null, submissionUid: body.submissionUid || null };
  });
}

/** Submits one sale as an individual invoice to `buyer`. */
async function submitDocument({ clientId, clientSecret, environment, sale, company, buyer, sign }) {
  const codeNumber = sale.receiptNo || sale.id;
  const [result] = await submitDocuments({
    clientId, clientSecret, environment, sign,
    docs: [{ codeNumber, json: buildInvoiceDocument(sale, company, buyer) }],
  });
  return result;
}

/** Validation result of a submitted document: { status: "validated" |
 * "rejected" | "submitted", longId?, error? }. LHDN validates within
 * seconds to minutes after submission. */
async function getDocumentStatus({ clientId, clientSecret, environment, uuid }) {
  const accessToken = await getAccessToken({ clientId, clientSecret, environment });
  const res = await fetch(`${baseUrl(environment)}/api/v1.0/documents/${encodeURIComponent(uuid)}/details`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`MyInvois status check failed (${res.status}): ${JSON.stringify(body.error || body).slice(0, 300)}`);
  const s = String(body.status || "").toLowerCase();
  if (s === "valid") return { status: "validated", longId: body.longId || null };
  if (s === "invalid" || s === "cancelled") {
    const steps = body.validationResults?.validationSteps || [];
    const error = steps.filter((st) => st.error).map((st) => st.error?.error || st.error?.innerError?.map?.((e) => e.error).join("; ") || st.name).join("; ");
    return { status: "rejected", error: error || `LHDN marked the document ${body.status}.` };
  }
  return { status: "submitted" };
}

module.exports = {
  BASE_URL, GENERAL_PUBLIC_TIN,
  getAccessToken, buildInvoiceDocument, buildConsolidatedDocument, buildRefundNoteDocument, consolidatedLine,
  submitDocuments, submitDocument, getDocumentStatus, shareLink,
};
