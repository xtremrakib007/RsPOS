import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { execSync } from "child_process";
const results = [];
const ok = (n, c, x = "") => { const line = `${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 300) : ""}`; results.push(line); console.log(line); };
const q = (expr) => JSON.parse(execSync(`node q.cjs '${expr}'`, { cwd: new URL("../support/", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
const fake = (path, body = "") => fetch("http://127.0.0.1:7788" + path, { method: "POST", body }).then((r) => r.json());
const latestSale = () => q('(async () => { const s = await col("sales"); s.sort((a,b) => String(b.createdAt).localeCompare(String(a.createdAt))); return s[0]; })()');

// ---- 1. Owner turns on e-invoice and saves MyInvois credentials
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/settings"); await o.page.waitForTimeout(2000);
await o.page.getByRole("button", { name: "E-Invoice (LHDN)" }).click(); await o.page.waitForTimeout(500);
const card = o.page.locator(".card", { hasText: "E-Invoice (LHDN / MyInvois)" });
await card.getByRole("checkbox", { name: "This business issues LHDN e-Invoices" }).check();
const fld = (label) => card.locator(".field").filter({ has: o.page.locator("label", { hasText: new RegExp("^" + label.replace(/[.()]/g, "\\$&")) }) }).locator("input, select").first();
await fld("MSIC code").fill("47190");
await fld("Tax Identification Number").fill("C2584563200");
await fld("Business Registration No.").fill("201901012345");
await fld("Address (as registered)").fill("12 Jalan Test");
await fld("City").fill("Kuala Lumpur");
await fld("Postcode").fill("50450");
await card.locator(".field", { hasText: "State" }).locator("select").selectOption("14");
await fld("Email").fill("shop@example.com");
await card.getByRole("button", { name: "Save e-Invoice settings" }).click(); await o.page.waitForTimeout(1500);
await card.locator(".field", { hasText: "Client ID" }).locator("input").fill("client-1");
await card.locator(".field", { hasText: "Client Secret" }).locator("input").fill("good-secret");
await card.getByRole("button", { name: /(Save|Replace) credentials/ }).click(); await o.page.waitForTimeout(4000);
const comp = q('(await db.doc(`companies/${cid}`).get()).data().einvoice');
ok("owner turns on e-Invoice with supplier details", comp?.enabled && comp.tin === "C2584563200" && comp.state === "14" && comp.qrOnReceipt === true, JSON.stringify(comp));
ok("MyInvois credentials stored server-side only", comp?.credentialsConfigured === true && !("clientSecret" in comp));

// ---- 2. Cashier sale → receipt carries a QR to request an e-invoice
const c = await launch();
await c.page.addInitScript(() => {
  window.__printed = [];
  window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); };
});
await login(c.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(c.page);
async function sell(code = "9556001234567") {
  await gotoPos(c.page);
  await scan(c.page, code);
  const r = await pay(c.page, "Cash");
  await c.page.waitForTimeout(1500);
  const no = /Sale (R-[\w-]+) complete/.exec(r.toasts || "")?.[1];
  const sale = q(`(async () => (await col("sales")).find((s) => s.receiptNo === "${no}"))()`);
  return { r, sale };
}
let { r, sale: A } = await sell();
const receiptHtml = await c.page.evaluate(() => window.__printed.at(-1) || "");
ok("sale completes and gets an e-invoice token", r.ok && A.einvoiceStatus === "pending" && /^[a-z0-9]{16,}$/.test(A.einvoiceToken || ""), A.einvoiceToken);
ok("receipt shows 'Need an e-Invoice?' with a QR code", /Need an e-Invoice\?/.test(receiptHtml) && /<svg/.test(receiptHtml) && (receiptHtml.match(/<path/g) || []).length > 0);

// ---- 3. Customer scans the QR (no login) and requests their e-invoice
const pub = await launch({ viewport: { width: 390, height: 844 } });
const url = `${BASE}/e-invoice?c=${A.companyId}&s=${A.id}&t=${A.einvoiceToken}`;
await pub.page.goto(url); await pub.page.waitForTimeout(3000);
let body = await pub.page.locator("body").innerText();
ok("public request page shows the receipt without signing in", /Kedai Test/i.test(body) && body.includes(A.receiptNo) && /25\.50/.test(body), body.slice(0, 200));
const P = pub.page;
await P.fill("#ei-name", "Ali bin Abu");
await P.fill("#ei-idValue", "9001011456");   // too short
await P.fill("#ei-addr", "5 Jalan Mawar");
await P.fill("#ei-city", "Shah Alam");
await P.fill("#ei-pc", "40000");
await P.selectOption("#ei-state", "10");
await P.fill("#ei-email", "ali@example.com");
await P.fill("#ei-phone", "012-3456789");
await P.getByRole("button", { name: "Request e-Invoice" }).click(); await P.waitForTimeout(2500);
body = await P.locator("body").innerText();
ok("bad MyKad number is refused with a clear message", /MyKad number \(12 digits\)/.test(body), body.match(/Please check[^\n]*/)?.[0]);
await P.fill("#ei-idValue", "900101145678");
await P.getByRole("button", { name: "Request e-Invoice" }).click(); await P.waitForTimeout(4000);
body = await P.locator("body").innerText();
const A2 = q(`await get("sales/${A.id}")`);
ok("request sends the e-invoice to LHDN straight away", /sent to LHDN/.test(body) && A2.einvoiceStatus === "submitted" && A2.einvoiceBuyer?.phone === "+60123456789", `${A2.einvoiceStatus} ${A2.einvoiceError || ""}`);
const sentDocs = await fake("/__docs");
const aDoc = Object.values(sentDocs).find((d) => d.codeNumber === A.receiptNo);
const buyerParty = aDoc?.json.Invoice[0].AccountingCustomerParty[0].Party[0];
ok("LHDN document names the buyer (general TIN + MyKad for an individual)", buyerParty?.PartyLegalEntity[0].RegistrationName[0]._ === "Ali bin Abu" && buyerParty.PartyIdentification[0].ID[0]._ === "EI00000000010" && buyerParty.PartyIdentification[1].ID[0].schemeID === "NRIC");
await P.reload(); await P.waitForTimeout(3500);
body = await P.locator("body").innerText();
ok("reopening the link shows it validated, with the MyInvois link", /validated by LHDN/.test(body) && (await P.getByRole("link", { name: /View your e-Invoice/ }).count()) === 1);
await P.goto(`${BASE}/e-invoice?c=${A.companyId}&s=${A.id}&t=wrongtoken123456789x`); await P.waitForTimeout(2500);
ok("a wrong token can't open the receipt", /Receipt not found/.test(await P.locator("body").innerText()));
const sw = await P.evaluate(() => document.documentElement.scrollWidth - innerWidth);
ok("request page fits a phone screen", sw <= 1, String(sw));

// ---- 4. Counter request from Order History
let G;
({ sale: G } = await sell());
await o.page.goto(BASE + "/order-history"); await o.page.waitForTimeout(2500);
await o.page.locator("tr", { hasText: G.receiptNo }).first().getByRole("button", { name: "View" }).click(); await o.page.waitForTimeout(800);
const m = o.page.locator(".modal");
await m.getByRole("button", { name: "Customer wants an e-Invoice" }).click();
await m.locator("#oh-idType").selectOption("BRN");
await m.locator("#oh-name").fill("Syarikat Maju Sdn Bhd");
await m.locator("#oh-idValue").fill("202001012345");
await m.locator("#oh-tin").fill("C1234567890");
await m.locator("#oh-addr").fill("1 Jalan Niaga");
await m.locator("#oh-city").fill("Petaling Jaya");
await m.locator("#oh-pc").fill("46000");
await m.locator("#oh-state").selectOption("10");
await m.locator("#oh-email").fill("ap@maju.my");
await m.locator("#oh-phone").fill("0378901234");
await m.getByRole("button", { name: "Save and issue e-Invoice" }).click(); await o.page.waitForTimeout(4000);
const G2 = q(`await get("sales/${G.id}")`);
ok("staff issue an e-invoice for a business customer from Order History", G2.einvoiceStatus === "submitted" && G2.einvoiceBuyer?.tin === "C1234567890", `${G2.einvoiceStatus} ${G2.einvoiceError || ""}`);
await m.locator(".icon-btn").first().click().catch(() => {});

// ---- 5. Monthly consolidated e-invoice (previous month, whatever today is)
const ym = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const CUR = ym(new Date());
const PREV = ym(new Date(new Date().getFullYear(), new Date().getMonth() - 1, 15));
const B = (await sell()).sale;
const C = (await sell()).sale;
const D = (await sell()).sale;
const R = (await sell()).sale;   // requested but not issued → must stay out
q(`(async () => {
  const d = new Date("${PREV}-15T04:00:00Z");
  await db.doc(\`companies/\${cid}/sales/${B.id}\`).update({ createdAt: d });
  await db.doc(\`companies/\${cid}/sales/${C.id}\`).update({ createdAt: d, refundedTotal: 10.2 });
  await db.doc(\`companies/\${cid}/sales/${D.id}\`).update({ createdAt: d, status: "refunded", refundedTotal: ${D.total} });
  await db.doc(\`companies/\${cid}/sales/${R.id}\`).update({ createdAt: d, einvoiceStatus: "requested", einvoiceBuyer: { name: "Pending Person", idType: "NRIC", idValue: "900101145678", addressLine: "x", city: "y", postcode: "50000", state: "14", email: "p@x.my", phone: "+60123456789" } });
  return true; })()`);
await o.page.goto(BASE + "/einvoice"); await o.page.waitForTimeout(3000);
body = await o.page.locator("body").innerText();
const expTotal = (B.total + C.total - 10.2).toFixed(2);
ok("month preview: 2 receipts, refunds netted, fully refunded left out", /Receipts to consolidate\s*2/.test(body) && body.includes(expTotal) && /1 refunded in full/.test(body), body.match(/Receipts to consolidate[\s\S]{0,120}/)?.[0]);
ok("outstanding customer request is flagged, not consolidated", /1 customer request\(s\) from this month/.test(body));
await o.page.getByRole("button", { name: "Submit to LHDN" }).click(); await o.page.waitForTimeout(5000);
const cons = q(`await get("einvoiceConsolidations/${PREV}")`);
const after = q(`(async () => ({ b: (await get("sales/${B.id}")).einvoiceStatus, c: (await get("sales/${C.id}")).einvoiceStatus, d: (await get("sales/${D.id}")).einvoiceStatus, r: (await get("sales/${R.id}")).einvoiceStatus }))()`);
ok("consolidated e-invoice submitted and receipts marked", cons?.status === "submitted" && cons.saleCount === 2 && after.b === "consolidated" && after.c === "consolidated" && after.d === "consolidated" && after.r === "requested", JSON.stringify({ s: cons?.status, n: cons?.saleCount, after }));
const docs2 = await fake("/__docs");
const consDoc = Object.values(docs2).find((d) => d.codeNumber === `CONS-${PREV.replace("-", "")}-01`);
const inv = consDoc?.json.Invoice[0];
ok("LHDN consolidated document: General Public, class 004, one line per receipt, maths valid", inv && inv.AccountingCustomerParty[0].Party[0].PartyIdentification[0].ID[0]._ === "EI00000000010" && inv.InvoiceLine.length === 2 && inv.InvoiceLine.every((l) => l.Item[0].CommodityClassification[0].ItemClassificationCode[0]._ === "004") && inv.InvoicePeriod[0].StartDate[0]._ === `${PREV}-01` && inv.InvoicePeriod[0].EndDate[0]._ === `${PREV}-${String(new Date(Number(PREV.slice(0, 4)), Number(PREV.slice(5)), 0).getDate()).padStart(2, "0")}` && Math.abs(inv.LegalMonetaryTotal[0].PayableAmount[0]._ - Number(expTotal)) < 0.001, JSON.stringify(inv?.LegalMonetaryTotal));
await o.page.getByRole("button", { name: "Check status with LHDN" }).click(); await o.page.waitForTimeout(3500);
ok("status check marks the month validated", q(`(await get("einvoiceConsolidations/${PREV}")).status`) === "validated");
await P.goto(`${BASE}/e-invoice?c=${B.companyId}&s=${B.id}&t=${B.einvoiceToken}`); await P.waitForTimeout(3000);
ok("customer with a consolidated receipt is told it's already reported", /already been included in the shop's monthly e-Invoice/.test(await P.locator("body").innerText()));
ok("current month can't be submitted yet", await (async () => { await o.page.locator("input[type=month]").fill(CUR); await o.page.waitForTimeout(2500); return /hasn't ended yet/.test(await o.page.locator("body").innerText()); })());

// ---- 6. LHDN rejects a consolidated document → receipts go back to pending
const E = (await sell()).sale;
q(`(async () => { await db.doc(\`companies/\${cid}/sales/${E.id}\`).update({ createdAt: new Date("2026-07-10T04:00:00Z") }); return true; })()`);
await fake("/__reject", "CONS-202607");
await o.page.locator("input[type=month]").fill("2026-07"); await o.page.waitForTimeout(2500);
await o.page.getByRole("button", { name: "Submit to LHDN" }).click(); await o.page.waitForTimeout(4000);
await o.page.getByRole("button", { name: "Check status with LHDN" }).click(); await o.page.waitForTimeout(3500);
const e2 = q(`await get("sales/${E.id}")`);
const c7 = q('await get("einvoiceConsolidations/2026-07")');
ok("rejected consolidated document puts its receipts back for resubmission", c7.status === "rejected" && e2.einvoiceStatus === "pending" && /Buyer TIN invalid/.test(c7.documents[0].error || ""), JSON.stringify({ st: c7.status, e: e2.einvoiceStatus }));
await fake("/__reject", "");
await o.page.getByRole("button", { name: /Resubmit to LHDN/ }).click(); await o.page.waitForTimeout(4000);
const c7b = q('await get("einvoiceConsolidations/2026-07")');
ok("resubmission after a fix gets a new document number", c7b.documents.length === 2 && c7b.documents[1].codeNumber === "CONS-202607-02" && q(`(await get("sales/${E.id}")).einvoiceStatus`) === "consolidated", JSON.stringify(c7b.documents.map((d) => d.codeNumber + ":" + d.status)));

// ---- 7. Without the API: record a MyInvois Portal submission
const F = (await sell()).sale;
q(`(async () => { await db.doc(\`companies/\${cid}/sales/${F.id}\`).update({ createdAt: new Date("2026-06-10T04:00:00Z") }); return true; })()`);
await o.page.locator("input[type=month]").fill("2026-06"); await o.page.waitForTimeout(2500);
const [dl] = await Promise.all([o.page.waitForEvent("download"), o.page.getByRole("button", { name: "Download CSV" }).click()]);
const csv = await (await import("fs")).promises.readFile(await dl.path(), "utf8");
ok("CSV for the Portal lists each receipt and the total", csv.includes(F.receiptNo) && csv.includes(F.total.toFixed(2)) && /EI00000000010/.test(csv));
await o.page.getByRole("button", { name: "Record MyInvois Portal submission" }).click(); await o.page.waitForTimeout(500);
await o.page.locator(".modal input").fill("PORTALUUID123456789ABCDEF");
await o.page.getByRole("button", { name: "Record submission" }).click(); await o.page.waitForTimeout(2500);
const f2 = q(`await get("sales/${F.id}")`);
ok("Portal submission recorded and receipts marked", f2.einvoiceStatus === "consolidated" && f2.einvoiceConsolidation?.uuid === "PORTALUUID123456789ABCDEF" && q('(await get("einvoiceConsolidations/2026-06")).status') === "recorded");

// ---- 8. Requests tab lists the outstanding request
await o.page.goto(BASE + "/einvoice"); await o.page.waitForTimeout(2000);
await o.page.getByRole("button", { name: "Customer requests" }).click(); await o.page.waitForTimeout(2500);
body = await o.page.locator("body").innerText();
ok("Customer requests tab lists who's waiting", /Pending Person/.test(body));
await o.page.locator("tr", { hasText: "Pending Person" }).click(); await o.page.waitForTimeout(600);
await o.page.locator(".modal").getByRole("button", { name: "Send to LHDN" }).click(); await o.page.waitForTimeout(4000);
ok("request sent to LHDN from the Requests tab", q(`(await get("sales/${R.id}")).einvoiceStatus`) === "submitted");

// ---- 9. ESC/POS receipt carries a printer-native QR
const esc = await c.page.evaluate(async () => {
  const { buildReceiptEscPos } = await import("/src/lib/escpos.js");
  const bytes = Array.from(buildReceiptEscPos({ lines: [], total: 1, subtotal: 1 }, { paperWidth: "58mm", einvoiceRequestUrl: "https://x.test/e-invoice?c=1&s=2&t=3", einvoiceRequestable: true }));
  const s = bytes.join(",");
  return { store: s.includes("29,40,107"), text: String.fromCharCode(...bytes.filter((b) => b >= 32 && b < 127)) };
});
ok("ESC/POS receipt prints a QR (GS ( k) with the request link", esc.store && /Need an e-Invoice\?/.test(esc.text) && esc.text.includes("https://x.test/e-invoice"));

// ---- 10. rules: a cashier can't write the consolidation record
const denied = await c.page.evaluate(async (cid) => {
  const { TenantDB } = await import("/src/lib/tenantDb.js");
  try { await TenantDB.createDoc("einvoiceConsolidations", { status: "recorded", companyId: cid }, "2026-05"); return false; } catch (e) { return /permission/i.test(e.message); }
}, A.companyId);
ok("cashier can't fake a consolidation record", denied);

const errs = [...o.errors, ...c.errors, ...pub.errors].filter((e) => !/functions|Failed to fetch|internal|permission/i.test(e));
ok("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await Promise.all([o.browser.close(), c.browser.close(), pub.browser.close()]);
