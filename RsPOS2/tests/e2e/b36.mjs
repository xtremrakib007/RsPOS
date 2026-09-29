import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, results } from "./p1lib.mjs";
const DAY = 86400000;
const iso = (d) => new Date(Date.now() + d * DAY).toISOString().slice(0, 10);
q(`(async () => {
  await db.collection(\`companies/\${cid}/suppliers\`).doc("sup1").set({ companyId: cid, name: "Nestle Distributor", createdAt: new Date() });
  const B = db.collection(\`companies/\${cid}/stockBatches\`);
  await B.doc("bA").set({ companyId: cid, productId: "milo", productName: "Milo 1kg", batchNo: "A1", expiryDate: "${iso(-5)}", qtyReceived: 40, qtyRemaining: 40, costPrice: 20, branchId: "kl", createdAt: new Date(Date.now() - 60*86400000) });
  await B.doc("bB").set({ companyId: cid, productId: "milo", productName: "Milo 1kg", batchNo: "B2", expiryDate: "${iso(10)}", qtyReceived: 30, qtyRemaining: 30, costPrice: 20, branchId: "kl", createdAt: new Date(Date.now() - 10*86400000) });
  await B.doc("bC").set({ companyId: cid, productId: "milo", productName: "Milo 1kg", batchNo: "C3", expiryDate: "${iso(200)}", qtyReceived: 5, qtyRemaining: 5, costPrice: 20, branchId: "kl", createdAt: new Date(Date.now() - 2*86400000) });
  await db.doc(\`companies/\${cid}/products/milo\`).update({ reorderLevel: 40, maxStock: 100, supplierId: "sup1" });
  return 1; })()`);

const { browser, page: O, errors } = await launch();
await O.addInitScript(() => { window.__printed = []; window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); }; });
await login(O, "owner1", "Passw0rd!");

// B3 expiry
await O.goto(BASE + "/inventory?tab=batches"); await O.waitForTimeout(3000);
let body = await O.locator(".content").innerText();
ok("expiry: 1 expired batch with stock, 1 expiring", /Expired, still in stock\s*1/.test(body) && /Expiring in 30 days\s*1/.test(body), body.slice(0, 400));
const rowA = await O.locator("tr", { hasText: "A1" }).innerText().catch(() => "");
const rowB = await O.locator("tr", { hasText: "B2" }).innerText().catch(() => "");
ok("FIFO estimate: newest batches hold stock (A 15 left, B 30 left)", /\t15\t/.test(rowA) && /\t30\t/.test(rowB) && /expired/.test(rowA), rowA + " || " + rowB);
ok("fresh batch hidden in 'expired & expiring' view", !(await O.locator("tr", { hasText: "C3" }).count()));
await O.goto(BASE + "/notifications"); await O.waitForTimeout(2500);
body = await O.locator(".content").innerText();
ok("Notifications shows expiry alerts", /Expiry alerts/.test(body) && /A1/.test(body) && /B2/.test(body));
await O.goto(BASE + "/inventory?tab=batches"); await O.waitForTimeout(2500);
await O.locator("tr", { hasText: "A1" }).getByRole("button", { name: "Write off" }).click(); await O.waitForTimeout(300);
ok("write-off prefilled with estimated left", (await O.locator("#wo-qty").inputValue()) === "15");
await O.locator(".modal").getByRole("button", { name: "Write off" }).click(); await O.waitForTimeout(2500);
const milo = q('(async () => (await db.doc(`companies/${cid}/products/milo`).get()).data())()');
const bA = q('(async () => (await db.doc(`companies/${cid}/stockBatches/bA`).get()).data())()');
const mv = q('(async () => (await col("inventoryMovements")).filter((m) => m.type === "expired"))()');
ok("write-off: KL stock 50→35, batch marked, movement 'expired'", milo.branchStock.kl === 35 && bA.writtenOff === 15 && mv.length === 1 && mv[0].qtyChange === -15, JSON.stringify({ bs: milo.branchStock, w: bA.writtenOff, mv }));
body = await O.locator(".content").innerText();
ok("after write-off only the expiring batch remains", /Expired, still in stock\s*0/.test(body) && /Expiring in 30 days\s*1/.test(body));

// B4 reorder
await O.goto(BASE + "/purchase-orders"); await O.waitForTimeout(2500);
await O.getByRole("button", { name: "Suggested order" }).click(); await O.waitForTimeout(3500);
let m = O.locator(".modal");
body = await m.innerText();
const miloRow = await m.locator("tr", { hasText: "Milo 1kg" }).innerText();
ok("suggests Milo up to 100 (35 in stock → 65) under its supplier", /Nestle Distributor/.test(body) && /\t35\t/.test(miloRow) && (await m.locator("tr", { hasText: "Milo 1kg" }).locator("input[type=number]").inputValue()) === "65", miloRow);
ok("variant product suggested per size, no supplier group", /T-Shirt \(S\)/.test(body) && /T-Shirt \(M\)/.test(body) && /No supplier set/.test(body));
ok("well-stocked rice not suggested", !/Beras Wangi/.test(body));
await m.locator("tr", { hasText: "Milo 1kg" }).locator("input[type=number]").fill("72");
await m.getByRole("button", { name: /Create PO for Nestle/ }).click(); await O.waitForTimeout(2000);
const po = q('(async () => (await col("purchaseOrders")).find((p) => p.source === "suggested"))()');
ok("PO created from suggestion", po && po.supplierName === "Nestle Distributor" && po.lines.length === 1 && po.lines[0].qty === 72 && po.total === 1440 && po.branchId === "kl" && po.status === "ordered", JSON.stringify(po));
ok("row marked ordered", /ordered/.test(await m.locator("tr", { hasText: "Milo 1kg" }).innerText()));
await m.locator(".icon-btn").click();

// B5 profit: cashier sells 2 Milo
const c = await launch();
await login(c.page, "cashier1", "Passw0rd!"); await openDayIfNeeded(c.page);
await gotoPos(c.page); await scan(c.page, "9556001234567"); await scan(c.page, "9556001234567");
const r = await pay(c.page, "Card");
ok("sale done", r.ok, JSON.stringify(r));
await O.goto(BASE + "/reports"); await O.waitForTimeout(1500);
await O.getByRole("button", { name: "Profit by product" }).click(); await O.waitForTimeout(3000);
const prow = await O.locator("tr", { hasText: "Milo 1kg" }).innerText();
ok("profit by product: Milo 2 sold, 51.00 sales, 40.00 cost, 11.00 profit, 21.6%", /\t2\t/.test(prow) && /51\.00/.test(prow) && /40\.00/.test(prow) && /11\.00/.test(prow) && /21\.6/.test(prow), prow);

// B5/B6 price change → history + label queue
await O.goto(BASE + "/products"); await O.waitForTimeout(2500);
await O.locator("tr", { hasText: "Milo 1kg" }).getByRole("button", { name: "Edit" }).click(); await O.waitForTimeout(500);
m = O.locator(".modal");
await m.locator(".field", { hasText: "Selling price" }).locator("input").fill("26.90");
await m.getByRole("button", { name: /Save/ }).last().click(); await O.waitForTimeout(2500);
const pc = q('(async () => (await col("priceChanges")))()');
ok("price change logged", pc.length === 1 && pc[0].oldPrice === 25.5 && pc[0].newPrice === 26.9 && pc[0].productName === "Milo 1kg", JSON.stringify(pc));
await O.goto(BASE + "/reports"); await O.waitForTimeout(1500);
await O.getByRole("button", { name: "Price changes" }).click(); await O.waitForTimeout(2500);
ok("Price changes report", /25\.50/.test(await O.locator("tr", { hasText: "Milo 1kg" }).innerText()));
await O.goto(BASE + "/barcode-labels"); await O.waitForTimeout(2500);
body = await O.locator(".content").innerText();
ok("label queue shows Milo was 25.50 now 26.90", /Price changed — reprint shelf labels \(1\)/.test(body) && /RM 25\.50/.test(body) && /RM 26\.90/.test(body), body.slice(0, 300));
await O.getByRole("button", { name: "Print all 1" }).click(); await O.waitForTimeout(2500);
const html = await O.evaluate(() => window.__printed.at(-1) || "");
ok("printed new label with new price", /Milo 1kg/.test(html) && /26\.90/.test(html));
ok("queue cleared after printing", !(await O.getByText(/Price changed — reprint/).count()) && q('(async () => (await col("labelQueue")).length)()') === 0);
ok("no page errors", errors.length === 0 && c.errors.length === 0, [...errors, ...c.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close(); await c.browser.close();
