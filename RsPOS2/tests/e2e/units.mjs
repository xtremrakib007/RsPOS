import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, addProduct, saleByNo, receiptNo, results } from "./p1lib.mjs";
addProduct("milo3", {
  name: "Milo 3in1 Sachet", sku: "M3", barcode: "9556001000017", altBarcodes: ["9556001000024"], unit: "pcs",
  price: 1.2, costPrice: 0.8, memberPrice: 1.1, wholesalePrice: 1.0, dealerPrice: 0.95,
  qtyBreaks: [{ minQty: 12, price: 1.1 }, { minQty: 24, price: 1.05 }],
  unitConversions: [
    { id: "ctn", name: "Carton", factor: 24, sell: true, barcode: "19556001000014", price: 26, wholesalePrice: 23 },
    { id: "pk6", name: "Pack", factor: 6, sell: true, barcode: "", price: null },
  ],
  branchStock: { kl: 60, pj: 60 }, stockQty: 120,
});
q(`(async () => { await db.doc(\`companies/\${cid}/customers/ws1\`).set({ companyId: cid, name: "Kedai Runcit Ah Chong", phone: "0199999999", code: "C-000099", qrCode: "CUST-WS", priceTier: "wholesale", creditLimit: 5000, creditBalance: 0, loyaltyPoints: 0, createdAt: new Date() }); return 1; })()`);
const { browser, page, errors } = await launch();
await login(page, "cashier1", "Passw0rd!");
await openDayIfNeeded(page);
await gotoPos(page);
// Read the app's own cart (persisted to sessionStorage on every change) and
// drive quantities through the on-screen stepper, like a cashier.
const cart = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("rspos:activeCart") || "{}").lines.map((l) => ({ v: l.variantId, label: l.variantLabel, qty: l.qty, price: l.price, f: l.unitFactor || 1 })));
async function setQty(rowIndex, n) {
  const row = page.locator(".ps-cart-table tbody tr").nth(rowIndex);
  for (let guard = 0; guard < 60; guard++) {
    const cur = Number(await row.locator(".ps-qty-stepper span").innerText());
    if (cur === n) break;
    await row.locator(".ps-qty-stepper button").nth(cur < n ? 1 : 0).click();
  }
  await page.waitForTimeout(200);
}
async function clearCart() {
  page.once("dialog", (d) => d.accept());
  await page.locator("button", { hasText: "Void" }).first().click().catch(() => {});
  await page.waitForTimeout(500);
}
await scan(page, "9556001000024");
let c = await cart();
ok("extra barcode adds the piece at RM1.20", c.length === 1 && c[0].price === 1.2 && !c[0].v, JSON.stringify(c));
await scan(page, "19556001000014");
c = await cart();
ok("carton barcode adds 'Carton (24 pcs)' at RM26.00", c.length === 2 && c[1].price === 26 && c[1].f === 24 && /Carton \(24 pcs\)/.test(c[1].label), JSON.stringify(c[1]));
await setQty(0, 12); c = await cart();
ok("12 pieces → quantity price RM1.10", c[0].price === 1.1);
await setQty(0, 30); c = await cart();
ok("30 pieces → RM1.05", c[0].price === 1.05);
await setQty(0, 5); c = await cart();
ok("back to 5 → RM1.20", c[0].price === 1.2);
const body = await page.locator(".ps-cart-table").innerText();
ok("cart shows the carton line", /Carton \(24 pcs\)/.test(body));
let r = await pay(page, "Card");
let s = saleByNo(receiptNo(r));
const st = q('(async () => (await get("products/milo3")).branchStock)()');
ok("sale: 5 pcs + 1 carton = 29 pcs out of KL stock", r.ok && st.kl === 31 && s.lines[1].unitFactor === 24, JSON.stringify({ st, err: r.error }));
ok("sale total RM32.00 (5×1.20 + 26.00)", s.total === 32, s.total);
const mv = q(`(async () => (await col("inventoryMovements")).filter((m) => m.saleId === "${s.id}").map((m) => m.qtyChange).sort((a,b)=>a-b))()`);
ok("stock movements: -24 for the carton, -5 for pieces", JSON.stringify(mv) === "[-24,-5]", JSON.stringify(mv));
ok("carton cost recorded per carton (24 × 0.80)", Math.abs(s.lines[1].unitCost - 19.2) < 1e-6, s.lines[1].unitCost);

// not enough stock for 2 cartons (31 left)
await gotoPos(page);
await scan(page, "19556001000014"); await scan(page, "19556001000014");
r = await pay(page, "Card");
ok("2 cartons (48 pcs) refused with only 31 in stock", !r.ok && /only 31 left.*48 requested/.test(r.error), r.error);
await page.locator(".modal .icon-btn").first().click().catch(() => {});
await clearCart();

// wholesale customer
await gotoPos(page);
await scan(page, "9556001000017"); await scan(page, "19556001000014");
await scan(page, "CUST-WS"); await page.waitForTimeout(800);
c = await cart();
ok("wholesale customer: piece RM1.00, carton RM23.00", c[0].price === 1 && c[1].price === 23, JSON.stringify(c));
await setQty(0, 24); c = await cart();
ok("wholesale price stays when it's lower than the quantity price", c[0].price === 1);
await clearCart();

// search by name -> pack picker
await gotoPos(page);
await page.getByPlaceholder(/scan/i).first().click();
await page.keyboard.type("Milo 3in1", { delay: 40 }); await page.waitForTimeout(700);
await page.keyboard.press("Enter"); await page.waitForTimeout(700);
const picker = await page.locator(".modal").innerText().catch(() => "");
ok("picking by name offers piece / carton / pack", /1 pcs[\s\S]*1\.20/.test(picker) && /Carton \(24 pcs\)[\s\S]*26\.00/.test(picker) && /Pack \(6 pcs\)[\s\S]*7\.20/.test(picker), picker.replace(/\s+/g, " "));
await page.locator(".modal button", { hasText: "Pack (6 pcs)" }).click(); await page.waitForTimeout(400);
c = await cart();
ok("pack of 6 priced 6 × 1.20 = 7.20", c[0].price === 7.2 && c[0].f === 6);
await clearCart();

// refund the carton line → +24
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
const before = q('(async () => (await get("products/milo3")).branchStock.kl)()');
const refundRes = await o.page.evaluate(async (id) => { const { refundSaleLines } = await import("/src/lib/checkout.js"); try { await refundSaleLines(id, [{ index: 1, qty: 1 }], { method: "card", reason: "test" }); return "ok"; } catch (e) { return e.message; } }, s.id);
const after = q('(async () => (await get("products/milo3")).branchStock.kl)()');
ok("refunding the carton puts 24 pcs back", refundRes === "ok" && after - before === 24, `${refundRes} ${before}->${after}`);

// product editor: duplicate barcode refused; carton saved
await o.page.goto(BASE + "/products"); await o.page.waitForTimeout(2500);
await o.page.getByRole("button", { name: /Add product/i }).first().click(); await o.page.waitForTimeout(500);
const m = o.page.locator(".modal");
await m.locator(".field", { hasText: /^Name/ }).locator("input").first().fill("Teh Tarik 3in1");
await m.locator(".field", { hasText: "Selling price" }).locator("input").fill("1.50");
await m.locator("textarea").fill("9556001000024");
await m.getByRole("button", { name: /Create product/ }).click(); await o.page.waitForTimeout(800);
ok("an extra barcode already used by another product is refused", /already used by "Milo 3in1 Sachet"/.test(await m.innerText()));
await m.locator("textarea").fill("9557000111222");
await m.getByRole("button", { name: "+ Add pack / carton" }).click();
await m.locator(".unit-row .field", { hasText: "Pack name" }).locator("input").fill("Carton");
await m.locator(".unit-row .field", { hasText: "= how many" }).locator("input").fill("20");
await m.locator(".unit-row .field", { hasText: "Pack barcode" }).locator("input").fill("19557000111229");
await m.locator(".unit-row .field", { hasText: /^Pack price/ }).locator("input").fill("28");
await m.getByRole("button", { name: "+ Add quantity price" }).click();
await m.locator(".field", { hasText: "Buy at least" }).locator("input").fill("10");
await m.locator(".field", { hasText: "Price each" }).locator("input").fill("1.40");
await m.getByRole("button", { name: /Create product/ }).click(); await o.page.waitForTimeout(2000);
const tt = q('(async () => (await col("products")).find((p) => p.name === "Teh Tarik 3in1"))()');
ok("product saved with extra barcode, carton and quantity price", tt && tt.altBarcodes[0] === "9557000111222" && tt.unitConversions[0].sell && tt.unitConversions[0].factor === 20 && tt.unitConversions[0].price === 28 && tt.qtyBreaks[0].minQty === 10, JSON.stringify(tt && { a: tt.altBarcodes, u: tt.unitConversions, b: tt.qtyBreaks }));
ok("no page errors", errors.length === 0 && o.errors.length === 0, [...errors, ...o.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close(); await o.browser.close();
