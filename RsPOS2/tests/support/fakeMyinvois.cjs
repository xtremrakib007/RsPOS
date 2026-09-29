// Fake LHDN MyInvois API for local tests. Checks each submitted document's
// hash and arithmetic, records it, and answers status checks.
const http = require("http");
const crypto = require("crypto");
const fs = require("fs");
const LOG = process.env.FAKE_LOG || require("path").join(require("os").tmpdir(), "rspos-fake-myinvois.json");
const docs = {}; // uuid -> { codeNumber, json, status, problems }
let rejectCode = null; // codeNumber prefix to reject at validation, set via /__reject
const r2 = (n) => Math.round(n * 100) / 100;
function check(json) {
  const inv = json.Invoice[0];
  const problems = [];
  const lines = inv.InvoiceLine || [];
  const sumExt = r2(lines.reduce((s, l) => s + l.LineExtensionAmount[0]._, 0));
  const sumTax = r2(lines.reduce((s, l) => s + l.TaxTotal[0].TaxAmount[0]._, 0));
  const lmt = inv.LegalMonetaryTotal[0];
  const docTax = inv.TaxTotal[0].TaxAmount[0]._;
  if (r2(lmt.LineExtensionAmount[0]._) !== sumExt) problems.push(`LineExtension ${lmt.LineExtensionAmount[0]._} != lines ${sumExt}`);
  if (r2(docTax) !== sumTax) problems.push(`TaxTotal ${docTax} != lines ${sumTax}`);
  if (r2(lmt.TaxExclusiveAmount[0]._ + docTax) !== r2(lmt.TaxInclusiveAmount[0]._)) problems.push("TaxExclusive + tax != TaxInclusive");
  const allowance = lmt.AllowanceTotalAmount ? lmt.AllowanceTotalAmount[0]._ : 0;
  const rounding = lmt.PayableRoundingAmount ? lmt.PayableRoundingAmount[0]._ : 0;
  if (r2(lmt.TaxInclusiveAmount[0]._ - allowance + rounding) !== r2(lmt.PayableAmount[0]._)) problems.push("TaxInclusive - allowance + rounding != Payable");
  const sub = r2(inv.TaxTotal[0].TaxSubtotal.reduce((s, t) => s + t.TaxAmount[0]._, 0));
  if (sub !== r2(docTax)) problems.push("TaxSubtotals don't add up");
  for (const l of lines) {
    const t = l.TaxTotal[0];
    if (r2(t.TaxSubtotal[0].TaxableAmount[0]._) !== r2(l.LineExtensionAmount[0]._)) problems.push(`line ${l.ID[0]._} taxable != extension`);
    if (!l.Item[0].CommodityClassification?.[0]?.ItemClassificationCode?.[0]?._) problems.push(`line ${l.ID[0]._} no classification`);
  }
  if (inv.InvoiceTypeCode[0]._ === "04" && !inv.BillingReference?.[0]?.InvoiceDocumentReference?.[0]?.UUID?.[0]?._) problems.push("refund note without original UUID");
  const sup = inv.AccountingSupplierParty[0].Party[0];
  if (!sup.PartyIdentification[0].ID[0]._) problems.push("supplier TIN missing");
  return problems;
}
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/connect/token") {
      const p = new URLSearchParams(body);
      if (p.get("client_secret") !== "good-secret") return send(400, { error: "invalid_client" });
      return send(200, { access_token: "tok", expires_in: 3600 });
    }
    if (req.headers.authorization !== "Bearer tok" && !req.url.startsWith("/__")) return send(401, { error: "unauthorized" });
    if (req.url === "/__reject") { rejectCode = body || null; return send(200, {}); }
    if (req.url === "/__docs") return send(200, docs);
    if (req.url === "/api/v1.0/documentsubmissions/" && req.method === "POST") {
      const { documents } = JSON.parse(body);
      const accepted = []; const rejected = [];
      for (const d of documents) {
        const text = Buffer.from(d.document, "base64").toString("utf8");
        const hash = crypto.createHash("sha256").update(text).digest("hex");
        if (hash !== d.documentHash) { rejected.push({ invoiceCodeNumber: d.codeNumber, error: { message: "hash mismatch" } }); continue; }
        const json = JSON.parse(text);
        const problems = check(json);
        if (problems.length) { rejected.push({ invoiceCodeNumber: d.codeNumber, error: { message: "Validation", details: problems.map((m) => ({ message: m })) } }); continue; }
        const uuid = crypto.randomBytes(13).toString("hex").toUpperCase().slice(0, 26);
        docs[uuid] = { codeNumber: d.codeNumber, json, status: rejectCode && d.codeNumber.startsWith(rejectCode) ? "Invalid" : "Valid" };
        accepted.push({ uuid, invoiceCodeNumber: d.codeNumber });
      }
      fs.writeFileSync(LOG, JSON.stringify(docs));
      return send(202, { submissionUid: "SUB" + Date.now(), acceptedDocuments: accepted, rejectedDocuments: rejected });
    }
    const m = /^\/api\/v1\.0\/documents\/([^/]+)\/details$/.exec(req.url);
    if (m) {
      const d = docs[m[1]];
      if (!d) return send(404, { error: "not found" });
      return send(200, { uuid: m[1], status: d.status, longId: d.status === "Valid" ? "LONG" + m[1] : "", validationResults: d.status === "Valid" ? {} : { validationSteps: [{ name: "Step", error: { error: "Buyer TIN invalid" } }] } });
    }
    send(404, { error: "no route " + req.url });
  });
}).listen(7788, "127.0.0.1", () => console.log("fake MyInvois on 7788"));
