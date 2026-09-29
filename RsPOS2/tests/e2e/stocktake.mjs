import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, addProduct, results } from "./p1lib.mjs";
addProduct("biskut", { name: "Biskut Kerdas", sku: "BK", barcode: "9557777000011", unit: "pcs", price: 3, costPrice: 2, unitConversions: [{ id: "ctn", name: "Carton", factor: 24, sell: true, barcode: "19557777000018", price: 60 }], branchStock: { kl: 30, pj: 0 }, stockQty: 30 });
const kl = () => q('(async () => ({ milo: (await get("products/milo")).branchStock.kl, tee: (await get("products/tee")).variants[0].branchStock.kl, bk: (await get("products/biskut")).branchStock.kl }))()');
const start = kl();
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
const P = o.page;
await P.goto(BASE + "/inventory"); await P.waitForTimeout(2500);
await P.getByRole("button", { name: "Stock take" }).click(); await P.waitForTimeout(800);
await P.getByRole("button", { name: "New stock take" }).click(); await P.waitForTimeout(400);
const m = P.locator(".modal");
if (await m.locator(".field", { hasText: "Branch" }).count()) await m.locator(".field", { hasText: "Branch" }).locator("select").selectOption("kl");
await m.getByRole("button", { name: "Start counting" }).click(); await P.waitForTimeout(1500);
const scanIn = async (code) => { const i = P.getByPlaceholder("Scan barcode…"); await i.click(); await P.keyboard.type(code, { delay: 5 }); await P.keyboard.press("Enter"); await P.waitForTimeout(700); };
await scanIn("9556001234567");                       // Milo +1
for (let i = 0; i < 5; i++) await scanIn("2000000000011"); // T-shirt S ×5
await scanIn("19557777000018");                      // carton = 24 biskut
await scanIn("9557777000011");                       // +1 biskut
let body = await P.locator("body").innerText();
ok("scans counted (Milo 1, T-shirt S 5, Biskut 24+1)", /Counted\s*3/.test(body), body.match(/Counted\s*\d+/)?.[0]);
const bkRow = P.locator("tr", { hasText: "Biskut Kerdas" });
ok("carton scan counts 24 pieces", (await bkRow.locator("input").inputValue()) === "25", await bkRow.locator("input").inputValue());
const miloRow = P.locator("tr", { hasText: "Milo 1kg" });
await miloRow.locator("input").fill("48"); await miloRow.locator("input").blur(); await P.waitForTimeout(800);
body = await P.locator("body").innerText();
ok("typed count + differences shown (Milo 50 → 48 = -2, Biskut 30 → 25 = -5)", /With a difference\s*2/.test(body) && (await miloRow.innerText()).includes("-2"), body.match(/With a difference\s*\d+/)?.[0]);
// a sale happens while counting
const c = await launch();
await login(c.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(c.page); await gotoPos(c.page); await scan(c.page, "9556001234567");
const r = await pay(c.page, "Card");
ok("a sale during the count goes through", r.ok, r.error);
await P.getByRole("button", { name: /Review & post/ }).click(); await P.waitForTimeout(500);
const pm = await P.locator(".modal").innerText();
ok("post summary: 3 counted, 2 differ, value -RM14.00 (-2×20 + -5×2... at cost)", /3 items counted/.test(pm) && /2\s*differ/.test(pm), pm.replace(/\s+/g, " ").slice(0, 200));
await P.locator(".modal").getByRole("button", { name: /Post and adjust stock/ }).click(); await P.waitForTimeout(3000);
const end = kl();
ok("stock adjusted by the difference, keeping the sale made during the count", end.milo === start.milo - 1 - 2 && end.tee === start.tee && end.bk === 25, JSON.stringify({ start, end }));
const mv = q('(async () => (await col("inventoryMovements")).filter((m) => m.type === "stocktake").map((m) => [m.productName, m.qtyChange]).sort())()');
ok("stock-take movements logged", JSON.stringify(mv) === '[["Biskut Kerdas",-5],["Milo 1kg",-2]]', JSON.stringify(mv));
const take = q('(async () => (await col("stockTakes"))[0])()');
ok("stock take marked posted with its value difference", take.status === "posted" && take.summary.itemsAdjusted === 2 && take.summary.varianceValue === -50, JSON.stringify(take.summary));
const denied = await P.evaluate(async (id) => {
  const { TenantDB } = await import("/src/lib/tenantDb.js");
  try { await TenantDB.createDoc(`stockTakes/${id}/lines`, { counted: 1 }, "x__"); return "allowed"; } catch (e) { return /permission/i.test(e.message) ? true : e.message; }
}, take.id);
ok("counts can't be changed after posting", denied === true, String(denied));
const cashierBlocked = await c.page.evaluate(async () => {
  const { TenantDB } = await import("/src/lib/tenantDb.js");
  try { await TenantDB.createDoc("stockTakes", { name: "x", status: "counting" }); return false; } catch (e) { return /permission/i.test(e.message); }
});
ok("a cashier can't start a stock take", cashierBlocked === true);
ok("no page errors", o.errors.length === 0 && c.errors.length === 0, [...o.errors, ...c.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await o.browser.close(); await c.browser.close();
