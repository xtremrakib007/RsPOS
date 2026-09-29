import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, saleByNo, receiptNo, results } from "./p1lib.mjs";
const DAY = 86400000;
const printHook = () => { window.__printed = []; window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); }; };
const { browser, page: P, errors } = await launch();
await P.addInitScript(printHook);

// Ali: 30 credit days, business billing address
q('(async () => { await db.doc(`companies/${cid}/customers/cust1`).update({ termsDays: 30, paymentTerms: "Net 30", isCreditCustomer: true, billingAddress: "12 Jalan Ampang, 50450 KL", creditLimit: 5000 }); return 1; })()');

await login(P, "cashier1", "Passw0rd!");
await openDayIfNeeded(P);

// 1. Credit sale with home delivery
await gotoPos(P);
await scan(P, "9556001234567"); await scan(P, "CUST-ALI");
await P.getByRole("button", { name: /Home Delivery/ }).click(); await P.waitForTimeout(400);
let m = P.locator(".modal");
ok("delivery form prefilled from the customer", (await m.locator("#dl-phone").inputValue()) === "0123456789" && /Jalan Ampang/.test(await m.locator("#dl-addr").inputValue()));
await m.locator("#dl-addr").fill("");
await m.getByRole("button", { name: "Save delivery" }).click(); await P.waitForTimeout(200);
ok("address required", /delivery address/.test(await m.innerText()));
await m.locator("#dl-addr").fill("No 5, Jalan Mawar, Taman Melati, 53100 KL");
await m.locator("#dl-slot").fill("2-4pm");
await m.locator("#dl-note").fill("Call first");
await m.getByRole("button", { name: "Save delivery" }).click(); await P.waitForTimeout(400);
ok("POS shows the delivery on the sale", /Jalan Mawar/.test(await P.locator(".pos-delivery-row").innerText()));
let r = await pay(P, "Credit");
const s1 = saleByNo(receiptNo(r));
const due = new Date(s1.dueDate._seconds ? s1.dueDate._seconds * 1000 : s1.dueDate).getTime();
ok("credit sale saved as invoice: customer, 30 days, due date", r.ok && s1.customerName === "Ali Customer" && s1.termsDays === 30 && Math.abs(due - Date.now() - 30 * DAY) < 120000, JSON.stringify({ r, t: s1?.termsDays, d: s1?.dueDate }));
ok("delivery saved pending on the sale", s1.delivery?.status === "pending" && s1.delivery.address.includes("Mawar") && s1.delivery.slot === "2-4pm" && s1.delivery.driverUid === null);
await gotoPos(P);
ok("delivery cleared for next sale", !(await P.locator(".pos-delivery-row").count()));

// 2. Older credit invoice (backdated 45 days, due 15 days ago) + payment
q(`(async () => { const ref = db.collection(\`companies/\${cid}/sales\`).doc("old1"); await ref.set({ companyId: cid, customerId: "cust1", customerName: "Ali Customer", receiptNo: "R-OLD001", paymentMethod: "credit", total: 100, subtotal: 100, lines: [{ productId: "p1", name: "Milo 1kg", qty: 4, price: 25, lineTotal: 100 }], status: "completed", createdAt: new Date(Date.now() - 45*86400000), dueDate: new Date(Date.now() - 15*86400000), termsDays: 30 }); await db.doc(\`companies/\${cid}/customers/cust1\`).update({ creditBalance: require("firebase-admin").firestore.FieldValue.increment(100) }); return 1; })()`);
const o = await launch();
await o.page.addInitScript(printHook);
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/invoices"); await o.page.waitForTimeout(3000);
let body = await o.page.locator(".content").innerText();
ok("Invoices lists both, old one overdue 15 days", /R-OLD001/.test(body) && body.includes(s1.receiptNo) && /15 days overdue/.test(body), body.slice(0, 600));
const total = +(100 + s1.total).toFixed(2);
ok("totals: owed and overdue", body.includes(`RM ${total.toFixed(2)}`) && /Overdue\s*RM 100\.00/.test(body));

// payment of 60 → applied to oldest
await o.page.locator("tr", { hasText: "R-OLD001" }).getByRole("button", { name: "Payment" }).click(); await o.page.waitForTimeout(300);
m = o.page.locator(".modal");
ok("payment prefilled with invoice balance", (await m.locator("input[type=number]").inputValue()) === "100.00");
await m.locator("input[type=number]").fill("60");
await m.locator("input").nth(1).fill("MBB123");
await m.getByRole("button", { name: "Record payment" }).click(); await o.page.waitForTimeout(2500);
body = await o.page.locator(".content").innerText();
const oldRow = await o.page.locator("tr", { hasText: "R-OLD001" }).innerText();
ok("payment applied to oldest invoice: paid 60, balance 40", /RM 60\.00/.test(oldRow) && /RM 40\.00/.test(oldRow) && /Overdue/.test(oldRow), oldRow);
const tx = q('(async () => (await col("creditTransactions")).filter((t) => t.customerId === "cust1"))()');
ok("payment recorded with method and reference", tx.length === 1 && tx[0].amount === 60 && tx[0].method === "Bank transfer" && tx[0].reference === "MBB123" && /R-OLD001/.test(tx[0].reason));
const cust = q('(async () => (await db.doc(`companies/${cid}/customers/cust1`).get()).data())()');
ok("customer balance reduced", Math.abs(cust.creditBalance - (total - 60)) < 0.005, cust.creditBalance);

// print A4 invoice + DO
await o.page.locator("tr", { hasText: s1.receiptNo }).getByRole("button", { name: "Invoice" }).click(); await o.page.waitForTimeout(1500);
let html = await o.page.evaluate(() => window.__printed.at(-1) || "");
ok("A4 tax invoice: title, bill to, deliver to, due date, lines, total", /TAX INVOICE/.test(html) && /Ali Customer/.test(html) && /Jalan Ampang/.test(html) && /Jalan Mawar/.test(html) && /Due date/.test(html) && /Milo 1kg/.test(html) && html.includes(s1.total.toFixed(2)) && /Net 30/.test(html), html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 500));
await o.page.locator("tr", { hasText: s1.receiptNo }).getByRole("button", { name: "DO" }).click(); await o.page.waitForTimeout(1500);
html = await o.page.evaluate(() => window.__printed.at(-1) || "");
ok("delivery order: no prices, signature boxes", /DELIVERY ORDER/.test(html) && /Milo 1kg/.test(html) && !html.includes(s1.total.toFixed(2)) && /Received by/.test(html) && /Call first/.test(html));

// 3. Aging tab + statement
await o.page.getByRole("button", { name: "Aging by customer" }).click(); await o.page.waitForTimeout(400);
const agingRow = await o.page.locator("tr", { hasText: "Ali Customer" }).innerText();
ok("aging: 40 in 1-30 days, current = new invoice", /RM 40\.00/.test(agingRow) && agingRow.includes(`RM ${s1.total.toFixed(2)}`) && agingRow.includes(`RM ${(total - 60).toFixed(2)}`), agingRow);
await o.page.locator("tr", { hasText: "Ali Customer" }).getByRole("button", { name: "Statement" }).click(); await o.page.waitForTimeout(500);
body = await o.page.locator(".modal").innerText();
ok("statement shows invoice, payment, closing balance", body.includes(s1.receiptNo) && /Payment/.test(body) && body.includes(`RM ${(total - 60).toFixed(2)}`), body.slice(0, 500));
await o.page.locator(".modal").getByRole("button", { name: "Print statement" }).click(); await o.page.waitForTimeout(1500);
html = await o.page.evaluate(() => window.__printed.at(-1) || "");
ok("printed statement with aging table", /STATEMENT OF ACCOUNT/.test(html) && /Over 90 days/.test(html) && /Balance brought forward/.test(html));
await o.page.locator(".modal .icon-btn").click();

// 4. Deliveries: owner assigns driver
await o.page.goto(BASE + "/deliveries"); await o.page.waitForTimeout(2500);
body = await o.page.locator(".content").innerText();
ok("Deliveries lists the job", /Jalan Mawar/.test(body) && /To deliver/.test(body));
await o.page.locator(".dl-card", { hasText: "Jalan Mawar" }).locator("select").selectOption({ label: "driver1" }); await o.page.waitForTimeout(1500);
let sd = saleByNo(s1.receiptNo).delivery;
ok("driver assigned", sd.driverName === "driver1" && !!sd.driverUid, JSON.stringify(sd));

// 5. Driver on phone
const d = await launch({ viewport: { width: 390, height: 844 } });
await login(d.page, "driver1", "Passw0rd!"); await d.page.waitForTimeout(2500);
ok("driver lands on Deliveries", /\/deliveries/.test(d.page.url()), d.page.url());
body = await d.page.locator(".content").innerText();
ok("driver sees their job with call/WhatsApp/map", /Jalan Mawar/.test(body) && await d.page.getByRole("link", { name: "WhatsApp" }).count() > 0 && await d.page.getByRole("link", { name: "Map" }).count() > 0);
await d.page.getByRole("button", { name: "Out for delivery" }).click(); await d.page.waitForTimeout(1500);
ok("driver marks out", saleByNo(s1.receiptNo).delivery.status === "out");
await d.page.getByRole("button", { name: "Delivered", exact: true }).click(); await d.page.waitForTimeout(300);
await d.page.locator("#dn-recv").fill("Puan Aminah");
await d.page.getByRole("button", { name: "Mark delivered" }).click(); await d.page.waitForTimeout(1500);
sd = saleByNo(s1.receiptNo).delivery;
ok("driver marks delivered with receiver", sd.status === "delivered" && sd.receivedBy === "Puan Aminah" && !!sd.deliveredAt, JSON.stringify(sd));
const sAfter = saleByNo(s1.receiptNo);
ok("sale itself untouched by driver", sAfter.total === s1.total && sAfter.status === "completed");

// 6. Rules: driver can't change a sale's money, or a non-delivery sale
const denied = await d.page.evaluate(async (id) => {
  const { TenantDB } = await import("/src/lib/tenantDb.js");
  const out = {};
  try { await TenantDB.updateDocById("sales", id, { total: 1 }); out.total = "allowed"; } catch (e) { out.total = e.code || e.message; }
  try { await TenantDB.updateDocById("sales", "old1", { "delivery.status": "delivered" }); out.nondel = "allowed"; } catch (e) { out.nondel = e.code || e.message; }
  return out;
}, s1.id);
ok("rules: driver can't edit totals or add delivery to other sales", /permission/.test(denied.total) && /permission/.test(denied.nondel), JSON.stringify(denied));
ok("driver has no other pages in menu", !(await d.page.locator("nav a[href='/pos'], .sidebar a[href='/pos']").count()));
ok("no page errors", errors.length === 0 && o.errors.length === 0 && d.errors.length === 0, [...errors, ...o.errors, ...d.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close(); await o.browser.close(); await d.browser.close();
