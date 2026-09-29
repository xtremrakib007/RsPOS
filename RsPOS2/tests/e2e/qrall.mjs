import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, saleByNo, receiptNo, results } from "./p1lib.mjs";
const { browser, page: P, errors } = await launch();
await P.addInitScript(() => { window.__printed = []; window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); }; });
await login(P, "cashier1", "Passw0rd!");
await openDayIfNeeded(P);
const lastReceipt = () => P.evaluate(() => window.__printed.at(-1) || "");
const hasQr = (html) => /<svg[\s\S]*<path/.test(html.split(/Goods sold are not|Thank you, come again/)[0].split(/Scan for your digital receipt|Need an e-Invoice/)[1] || "");

// 1. e-Invoice OFF (fresh company) — every receipt still gets a QR
await gotoPos(P); await scan(P, "9556001234567"); await scan(P, "9556001234567");
let r = await pay(P, "Cash");
let s = saleByNo(receiptNo(r));
let html = await lastReceipt();
ok("e-Invoice off: receipt still prints a QR", r.ok && /Scan for your digital receipt/.test(html) && hasQr(html) && !!s.einvoiceToken, JSON.stringify({ tok: s?.einvoiceToken, st: s?.einvoiceStatus }));
const pub = await launch({ viewport: { width: 390, height: 844 } });
await pub.page.goto(`${BASE}/e-invoice?c=${s.companyId}&s=${s.id}&t=${s.einvoiceToken}`); await pub.page.waitForTimeout(3000);
let body = await pub.page.locator("body").innerText();
ok("QR opens the digital receipt: items, total, how it was paid", /2 × Milo 1kg/.test(body) && body.includes(s.total.toFixed(2)) && /Paid by\s*CASH/.test(body), body.replace(/\s+/g, " ").slice(0, 300));
ok("no e-Invoice form or 'doesn't issue' message when e-Invoice is off", !/Request e-Invoice/.test(body) && !/doesn't issue/.test(body));
const esc = await P.evaluate(async (sale) => {
  const { buildReceiptEscPos } = await import("/src/lib/escpos.js");
  const { einvoiceRequestUrl } = await import("/src/lib/einvoice.js");
  const { receiptFooter } = await import("/src/lib/print.js");
  const b = Array.from(buildReceiptEscPos(sale, { paperWidth: "80mm", einvoiceRequestUrl: einvoiceRequestUrl(sale), einvoiceRequestable: false, ...receiptFooter({}) }));
  return { qr: b.join(",").includes("29,40,107"), text: String.fromCharCode(...b.filter((x) => x >= 32 && x < 127)) };
}, { ...s, createdAt: Date.now() });
ok("receipt ends with refund policy and 'Thank you, come again!', no refund-scan note", /Goods sold are not returnable or refundable\./.test(html) && /Thank you, come again!/.test(html) && !/Scan at Refunds/.test(html) && html.includes(s.receiptNo));
ok("thermal receipt has the same ending", /Goods sold are not returnable or refundable\./.test(esc.text) && /Thank you, come again!/.test(esc.text) && !/Scan at Refunds/.test(esc.text));
ok("thermal receipt prints the QR too", esc.qr && /Scan for your digital receipt/.test(esc.text) && esc.text.includes("/e-invoice?"));

// 2. e-Invoice ON — QR asks for e-Invoice requests
q('(async () => { await db.doc(`companies/${cid}`).set({ einvoice: { enabled: true, tin: "C1", qrOnReceipt: true } }, { merge: true }); return 1; })()');
await gotoPos(P); await scan(P, "9556001234567");
r = await pay(P, "Card");
s = saleByNo(receiptNo(r));
html = await lastReceipt();
ok("e-Invoice on: QR invites an e-Invoice request", /Need an e-Invoice\?/.test(html) && hasQr(html));
await pub.page.goto(`${BASE}/e-invoice?c=${s.companyId}&s=${s.id}&t=${s.einvoiceToken}`); await pub.page.waitForTimeout(3000);
body = await pub.page.locator("body").innerText();
ok("page shows the receipt and the request form", /1 × Milo 1kg/.test(body) && /Request e-Invoice/.test(body));

// 3. Already consolidated — reprint still has the QR (digital receipt)
q(`(async () => { await db.doc(\`companies/\${cid}/sales/${s.id}\`).update({ einvoiceStatus: "consolidated", einvoiceConsolidation: { month: "2026-08", uuid: "U1" } }); return 1; })()`);
const o = await launch();
o.page.addInitScript(() => { window.__printed = []; window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); }; });
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/order-history"); await o.page.waitForTimeout(2500);
await o.page.locator("tr", { hasText: s.receiptNo }).first().getByRole("button", { name: "View" }).click(); await o.page.waitForTimeout(600);
await o.page.locator(".modal").getByRole("button", { name: "Print receipt" }).click(); await o.page.waitForTimeout(2500);
html = await o.page.evaluate(() => window.__printed.at(-1) || "");
ok("reprint after consolidation: status line + QR to the digital receipt", /Included in consolidated e-Invoice/.test(html) && /Scan for your digital receipt/.test(html) && hasQr(html));

// Own wording: no policy line, custom thank-you
q('(async () => { await db.doc(`companies/${cid}/settings/company`).set({ receiptPolicy: "", footerMessage: "Jumpa lagi!" }, { merge: true }); return 1; })()');
await gotoPos(P); await scan(P, "9556001234567");
await pay(P, "Card");
html = await lastReceipt();
ok("shop's own footer prints as typed; empty policy prints nothing", /Jumpa lagi!/.test(html) && !/Goods sold/.test(html) && !/come again/.test(html));
q('(async () => { await db.doc(`companies/${cid}/settings/company`).set({ receiptPolicy: null, footerMessage: "", receiptLanguage: "ms" }, { merge: true }); return 1; })()');
await gotoPos(P); await scan(P, "9556001234567");
await pay(P, "Card");
html = await lastReceipt();
ok("default wording follows the receipt language (BM)", /Terima kasih, sila datang lagi!/.test(html) && /tidak boleh dipulangkan/.test(html));
q('(async () => { await db.doc(`companies/${cid}/settings/company`).set({ receiptLanguage: "en" }, { merge: true }); return 1; })()');

// 4. Owner can turn the QR off
q('(async () => { await db.doc(`companies/${cid}`).set({ einvoice: { qrOnReceipt: false } }, { merge: true }); return 1; })()');
await gotoPos(P); await scan(P, "9556001234567");
await pay(P, "Card");
html = await lastReceipt();
ok("QR can be switched off in Settings", !/Scan for your digital receipt|Need an e-Invoice/.test(html) && !/\/e-invoice\?/.test(html));
ok("no page errors", errors.length === 0 && pub.errors.length === 0 && o.errors.length === 0, [...errors, ...pub.errors, ...o.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close(); await pub.browser.close(); await o.browser.close();
