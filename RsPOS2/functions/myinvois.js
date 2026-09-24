// myinvois.js — thin client for LHDN's MyInvois e-Invoice API. Lives in
// Cloud Functions (not the browser bundle) because it needs a client
// secret and, for production, a digital-signing private key — neither of
// which this client-only app has anywhere safe to hold. See
// ../../EINVOICE_SST_UPDATE.md for the full picture.
//
// Endpoints/shapes below were checked against LHDN's own SDK docs and
// published integration guides as of this delivery (base URLs, the
// /connect/token client_credentials flow, and /api/v1.0/documentsubmissions/
// returning a UUID + "long ID" per accepted document). LHDN's schema has
// been revised before (the e-Invoice Guideline is currently at v4.6) and
// its SDK site (sdk.myinvois.hasil.gov.my) is the source of truth — diff
// this file against the current SDK/OpenAPI spec before a production
// cutover, not just before first sandbox use.
"use strict";

const crypto = require("crypto");

const BASE_URL = {
  sandbox: "https://preprod-api.myinvois.hasil.gov.my",
  production: "https://api.myinvois.hasil.gov.my",
};

/** OAuth2 client_credentials grant. Access tokens are short-lived (LHDN
 * documents ~60 minutes) — callers should fetch one per submission rather
 * than trying to cache it across Cloud Function invocations, since a
 * function instance's lifetime is unpredictable and getting this wrong
 * silently (using an expired token) is worse than the extra token call. */
async function getAccessToken({ clientId, clientSecret, environment }) {
  const base = BASE_URL[environment] || BASE_URL.sandbox;
  const res = await fetch(`${base}/connect/token`, {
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

/** Builds the (unsigned, v1.0) UBL 2.1 JSON invoice document for one sale.
 * Covers the fields every invoice needs (parties, lines, tax totals,
 * monetary totals, invoice type/currency/dates) — NOT a verified-complete
 * mapping of LHDN's full 55-field schema (buyer TIN/ID-type variants for
 * B2C vs B2B vs B2G, shipping/delivery details, per-line classification
 * codes, etc.), which needs filling in against a real company's actual
 * data before this can pass LHDN's validation engine. Kept as its own
 * function specifically so that gap is one place to finish, not scattered
 * through the callable handler.
 * @param {object} sale - a companies/{id}/sales/{saleId} doc (with .id)
 * @param {object} company - the companies/{id} doc (name, address, taxNo, msicCode, einvoice.{tin,idType,idValue})
 */
function buildInvoiceDocument(sale, company) {
  const issueDateTime = new Date(sale.createdAt?.toDate ? sale.createdAt.toDate() : sale.createdAt || Date.now());
  const isoDate = issueDateTime.toISOString().slice(0, 10);
  const isoTime = issueDateTime.toISOString().slice(11, 19) + "Z";

  const lineItems = (sale.lines || []).map((l, i) => ({
    ID: [{ _: String(i + 1) }],
    InvoicedQuantity: [{ _: l.qty, unitCode: "C62" }],
    LineExtensionAmount: [{ _: l.lineTotal, currencyID: company.currency || "MYR" }],
    Item: [{ Description: [{ _: l.name }] }],
    Price: [{ PriceAmount: [{ _: l.price, currencyID: company.currency || "MYR" }] }],
    TaxTotal: [{
      TaxAmount: [{ _: l.taxAmount || 0, currencyID: company.currency || "MYR" }],
      TaxSubtotal: [{
        TaxableAmount: [{ _: l.lineTotal, currencyID: company.currency || "MYR" }],
        TaxAmount: [{ _: l.taxAmount || 0, currencyID: company.currency || "MYR" }],
        TaxCategory: [{ ID: [{ _: l.taxCategory === "exempt" ? "E" : "01" }], Percent: [{ _: l.taxRate || 0 }] }],
      }],
    }],
  }));

  return {
    _D: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
    _A: "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
    _B: "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
    Invoice: [{
      ID: [{ _: sale.receiptNo || sale.id }],
      IssueDate: [{ _: isoDate }],
      IssueTime: [{ _: isoTime }],
      InvoiceTypeCode: [{ _: "01", listVersionID: "1.0" }], // 01 = Invoice; 02/03/04 = Credit/Debit/Refund Note for sale reversals
      DocumentCurrencyCode: [{ _: company.currency || "MYR" }],
      AccountingSupplierParty: [{
        Party: [{
          PartyIdentification: [
            { ID: [{ _: company.einvoice?.tin || "", schemeID: "TIN" }] },
            { ID: [{ _: company.einvoice?.idValue || "", schemeID: company.einvoice?.idType || "BRN" }] },
          ],
          PartyLegalEntity: [{ RegistrationName: [{ _: company.name || "" }] }],
        }],
      }],
      AccountingCustomerParty: [{
        Party: [{
          // Consolidated/walk-in B2C sales with no buyer TIN use LHDN's
          // documented generic TIN (EI00000000010) rather than leaving
          // the field empty, which the validation engine rejects.
          PartyIdentification: [{ ID: [{ _: "EI00000000010", schemeID: "TIN" }] }],
          PartyLegalEntity: [{ RegistrationName: [{ _: "General Public" }] }],
        }],
      }],
      LegalMonetaryTotal: [{
        LineExtensionAmount: [{ _: sale.subtotal, currencyID: company.currency || "MYR" }],
        TaxExclusiveAmount: [{ _: sale.subtotal, currencyID: company.currency || "MYR" }],
        TaxInclusiveAmount: [{ _: sale.total, currencyID: company.currency || "MYR" }],
        PayableAmount: [{ _: sale.total, currencyID: company.currency || "MYR" }],
      }],
      TaxTotal: [{
        TaxAmount: [{ _: sale.tax || 0, currencyID: company.currency || "MYR" }],
      }],
      InvoiceLine: lineItems,
    }],
  };
}

/** Submits one invoice document. `sign` is a pluggable async function
 * (documentJson) => documentJson — a no-op by default. Production
 * submission requires this to actually apply LHDN's XAdES/JWS digital
 * signature using a certificate issued by IRBM (or your solution
 * provider's, if you're an intermediary); sandbox accepts unsigned v1.0
 * documents for testing, which is why this doesn't hard-fail without one.
 * See EINVOICE_SST_UPDATE.md's "Known gap — digital signature" section. */
async function submitDocument({ clientId, clientSecret, environment, sale, company, sign }) {
  const base = BASE_URL[environment] || BASE_URL.sandbox;
  const accessToken = await getAccessToken({ clientId, clientSecret, environment });

  let docJson = buildInvoiceDocument(sale, company);
  if (typeof sign === "function") docJson = await sign(docJson);

  const docString = JSON.stringify(docJson);
  const documentHash = crypto.createHash("sha256").update(docString).digest("hex");
  const documentBase64 = Buffer.from(docString, "utf8").toString("base64");

  const res = await fetch(`${base}/api/v1.0/documentsubmissions/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({
      documents: [{
        format: "JSON",
        documentHash,
        codeNumber: sale.receiptNo || sale.id,
        document: documentBase64,
      }],
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`MyInvois submission failed (${res.status}): ${JSON.stringify(body).slice(0, 500)}`);
  }
  const accepted = (body.acceptedDocuments || [])[0];
  const rejected = (body.rejectedDocuments || [])[0];
  if (rejected) {
    const reason = (rejected.error?.details || []).map((d) => d.message).join("; ") || rejected.error?.message || "Rejected by LHDN";
    return { status: "rejected", error: reason };
  }
  if (!accepted) {
    return { status: "rejected", error: "MyInvois returned neither an accepted nor a rejected document — unexpected response shape." };
  }
  return { status: "submitted", uuid: accepted.uuid, longId: accepted.longId, submissionUid: body.submissionUid };
}

module.exports = { getAccessToken, buildInvoiceDocument, submitDocument, BASE_URL };
