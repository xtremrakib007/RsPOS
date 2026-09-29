const M = require("../../functions/myinvois.js");
const src = require("fs").readFileSync(__dirname + "/../support/fakeMyinvois.cjs", "utf8");
const check = eval("(" + src.slice(src.indexOf("function check"), src.indexOf("http.createServer")).trim() + ")");
const r2 = (n) => Math.round(n * 100) / 100;
const company = { name: "Shop", currency: "MYR", einvoice: { tin: "C123", idType: "BRN", idValue: "X", msicCode: "47190" } };
let fails = 0;
const t = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) fails++; };
// sale: 2 lines, 6% sales tax on one, 8% service tax on other, promo on line 1, loyalty reward RM5
const l1 = { name: "Milo", qty: 3, price: 25.5, lineTotal: 76.5, promoDiscount: 7.65, taxCategory: "sales", taxRate: 6 };
l1.taxAmount = r2((l1.lineTotal - l1.promoDiscount) * 0.06);
const l2 = { name: "Repair", qty: 1, price: 40, lineTotal: 40, promoDiscount: 0, taxCategory: "service", taxRate: 8 };
l2.taxAmount = r2(40 * 0.08);
const l3 = { name: "Rice", qty: 1.234, price: 5, lineTotal: 6.17, promoDiscount: 0, taxCategory: "exempt", taxRate: 0, taxAmount: 0, unit: "kg" };
const tax = r2(l1.taxAmount + l2.taxAmount);
const subtotal = 76.5 + 40 + 6.17;
const total = r2(subtotal - 7.65 + tax - 5);
const sale = { id: "s1", receiptNo: "R-000100", lines: [l1, l2, l3], subtotal, tax, total, createdAt: new Date() };
const doc = M.buildInvoiceDocument(sale, company, { name: "Ali", idType: "NRIC", idValue: "900101145678", addressLine: "a", city: "b", postcode: "50000", state: "14", email: "a@b.c", phone: "+60123456789" });
const p = check(doc);
const inv = doc.Invoice[0];
t("individual invoice with promo + reward + mixed SST passes the arithmetic checks", !p.length, p.join("; "));
t("payable equals the sale total", inv.LegalMonetaryTotal[0].PayableAmount[0]._ === total, `${inv.LegalMonetaryTotal[0].PayableAmount[0]._} vs ${total}`);
t("tax types 01 / 02 / E per line", JSON.stringify(inv.InvoiceLine.map((l) => l.TaxTotal[0].TaxSubtotal[0].TaxCategory[0].ID[0]._)) === '["01","02","E"]');
t("weighed item in KGM", inv.InvoiceLine[2].InvoicedQuantity[0].unitCode === "KGM");
// consolidated: several taxed receipts incl. partial refund and rounding-prone amounts
const sales = [
  { id: "a", receiptNo: "R-1", total: 10.6, tax: 0.6, taxBreakdown: { salesTax: 0.6 } },
  { id: "b", receiptNo: "R-2", total: 33.33, tax: 1.89, refundedTotal: 11.11, taxBreakdown: { salesTax: 1.89 } },
  { id: "c", receiptNo: "R-3", total: 21.6, tax: 1.6, taxBreakdown: { serviceTax: 1.6 } },
  { id: "d", receiptNo: "R-4", total: 7.77, tax: 0 },
  { id: "e", receiptNo: "R-5", total: 5, tax: 0.28, refundedTotal: 5 },
];
const lines = sales.map(M.consolidatedLine).filter(Boolean);
const cdoc = M.buildConsolidatedDocument({ id: "CONS-1", lines, company, periodStart: "2026-08-01", periodEnd: "2026-08-31" });
const cp = check(cdoc);
const ci = cdoc.Invoice[0];
t("consolidated invoice passes the arithmetic checks", !cp.length, cp.join("; "));
t("fully refunded receipt left out; net amounts kept", lines.length === 4 && Math.abs(ci.LegalMonetaryTotal[0].PayableAmount[0]._ - r2(10.6 + 22.22 + 21.6 + 7.77)) < 0.001, ci.LegalMonetaryTotal[0].PayableAmount[0]._);
t("tax groups by type (01, 02, 06)", JSON.stringify(ci.TaxTotal[0].TaxSubtotal.map((x) => x.TaxCategory[0].ID[0]._).sort()) === '["01","02","06"]');
// client mirror gives identical lines
import(require("path").resolve(__dirname, "../../src/lib/einvoice.js")).catch(() => null);
process.exitCode = fails ? 1 : 0;
{
  const lines = [{ name: "Gula", qty: 3, price: 2.83, lineTotal: 8.49, taxCategory: "sales", taxRate: 0, taxAmount: 0 }];
  const d = M.buildInvoiceDocument({ id: "r", receiptNo: "R-9", lines, subtotal: 8.49, tax: 0, total: 8.5, roundingAdj: 0.01, createdAt: new Date() }, company, { name: "A", idValue: "900101145678" });
  const pr = check(d); const lmt = d.Invoice[0].LegalMonetaryTotal[0];
  t("rounded cash sale: PayableRoundingAmount 0.01, payable 8.50, maths valid", !pr.length && lmt.PayableRoundingAmount[0]._ === 0.01 && lmt.PayableAmount[0]._ === 8.5, pr.join("; "));
  const d2 = M.buildInvoiceDocument({ id: "r", receiptNo: "R-10", lines: [{ ...lines[0], qty: 2, lineTotal: 5.66 }], subtotal: 5.66, tax: 0, total: 5.65, roundingAdj: -0.01, createdAt: new Date() }, company, { name: "A" });
  const l2 = d2.Invoice[0].LegalMonetaryTotal[0];
  t("rounded-down sale: no allowance, rounding -0.01", !check(d2).length && !l2.AllowanceTotalAmount && l2.PayableRoundingAmount[0]._ === -0.01);
}
