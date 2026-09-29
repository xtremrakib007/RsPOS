import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { execSync } from "child_process";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 280) : ""}`);
const q = (expr) => JSON.parse(execSync(`node q.cjs '${expr}'`, { cwd: new URL("../support/", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
const stock = () => q('(async () => { const b = (await col("branches")).find(x => x.name.includes("Main")).id; const p = await get("products/milo"); const t = await get("products/tee"); return { main: b, milo: p.branchStock, miloTotal: p.stockQty, teeS: t.variants[0].branchStock, teeSTotal: t.variants[0].stockQty }; })()');

// 1. Owner opens Inventory → existing stock is assigned to the home (oldest) branch.
const o = await launch();
o.page.on("dialog", (d) => d.accept());
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/inventory"); await o.page.waitForTimeout(4000);
const banner = await o.page.locator(".info-banner").innerText().catch(() => "");
let s = stock();
const main = s.main;
out("existing stock moved into the Main Branch on first Inventory visit", s.milo?.[main] === 50 && s.miloTotal === 50 && s.teeS?.[main] === 5, JSON.stringify(s));
out("owner sees a one-time notice about it", /Main Branch/.test(banner), banner);
const home = q('(await db.doc(`companies/${cid}`).get()).data().stockHomeBranchId');
out("company remembers the home branch", home === main, home);

// 2. PJ cashier can't sell stock that's in another branch.
const pj = await launch();
await login(pj.page, "cashier2", "Passw0rd!");
await openDayIfNeeded(pj.page);
await gotoPos(pj.page);
await scan(pj.page, "9556001234567");
let r = await pay(pj.page, "Cash");
out("PJ can't sell Milo it doesn't hold", !r.ok && /only 0 left at this branch/.test(r.error), r.error || r.toasts);
await pj.page.locator(".modal .icon-btn").first().click().catch(() => {});
pj.page.on("dialog", (d) => d.accept());
await pj.page.locator("button", { hasText: "Void" }).click(); await pj.page.waitForTimeout(500); // clear the refused sale

// 3. Owner transfers Main → PJ (10 Milo) and Main → KL (20 Milo, 2 × T-shirt S).
async function transfer(product, variant, from, to, qty) {
  await o.page.goto(BASE + "/inventory"); await o.page.waitForTimeout(1500);
  await o.page.getByRole("button", { name: "Transfers" }).click(); await o.page.waitForTimeout(500);
  await o.page.getByRole("button", { name: "New transfer" }).click(); await o.page.waitForTimeout(500);
  const m = o.page.locator(".modal");
  await m.locator(".field", { hasText: "Product" }).locator("select").selectOption({ label: product });
  if (variant) await m.locator(".field", { hasText: "Variant" }).locator("select").selectOption({ label: variant });
  await m.locator(".field", { hasText: "From branch" }).locator("select").selectOption({ label: from });
  await m.locator(".field", { hasText: "To branch" }).locator("select").selectOption({ label: to });
  await m.locator(".field", { hasText: "Quantity" }).locator("input").fill(String(qty));
  await m.getByRole("button", { name: "Transfer stock" }).click(); await o.page.waitForTimeout(2000);
  return (await o.page.locator(".modal .error-banner").innerText().catch(() => "")) || "ok";
}
const MAIN = "Kedai Test Sdn Bhd - Main Branch";
await transfer("Milo 1kg", null, MAIN, "Petaling Jaya", 10);
await transfer("Milo 1kg", null, MAIN, "Kuala Lumpur", 20);
await transfer("T-Shirt", "S", MAIN, "Kuala Lumpur", 2);
const overdraw = await transfer("Milo 1kg", null, "Petaling Jaya", "Kuala Lumpur", 99);
s = stock();
out("transfers move stock between branches, total unchanged", s.milo[main] === 20 && s.milo.pj === 10 && s.milo.kl === 20 && s.miloTotal === 50 && s.teeS.kl === 2 && s.teeSTotal === 5, JSON.stringify(s));
out("can't transfer more than the branch holds", /only 10 at this branch/.test(overdraw), overdraw);

// 4. Sales come out of the selling branch only.
await gotoPos(pj.page); await scan(pj.page, "9556001234567");
r = await pay(pj.page, "Cash");
out("PJ sells 1 Milo", r.ok, r.error || r.toasts);
const kl = await launch();
await login(kl.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(kl.page);
await gotoPos(kl.page); await scan(kl.page, "9556001234567"); await scan(kl.page, "2000000000011");
r = await pay(kl.page, "Cash");
out("KL sells 1 Milo + 1 T-shirt S", r.ok, r.error || r.toasts);
s = stock();
out("each sale took stock from its own branch", s.milo.pj === 9 && s.milo.kl === 19 && s.milo[main] === 20 && s.miloTotal === 48 && s.teeS.kl === 1 && s.teeSTotal === 4, JSON.stringify(s));

// 5. Offline sale at KL (merge-safe increments on the branch count)
await gotoPos(kl.page); await scan(kl.page, "9556001234567");
await kl.page.context().setOffline(true); await kl.page.waitForTimeout(400);
r = await pay(kl.page, "Cash");
await kl.page.context().setOffline(false); await kl.page.waitForTimeout(5000);
s = stock();
out("offline KL sale syncs and lowers KL only", r.ok && s.milo.kl === 18 && s.milo.pj === 9 && s.miloTotal === 47, JSON.stringify({ ok: r.ok, milo: s.milo, total: s.miloTotal }));

// 6. Supervisor at KL refunds the PJ sale → goods come back to KL's shelf.
const sup = await launch();
await login(sup.page, "super1", "Passw0rd!");
await sup.page.goto(BASE + "/refunds"); await sup.page.waitForTimeout(2500);
const pjSale = q('(await col("sales")).find(x => x.branchId === "pj").receiptNo');
await sup.page.locator("tr", { hasText: pjSale }).first().getByRole("button", { name: "Refund" }).click(); await sup.page.waitForTimeout(600);
await sup.page.locator(".modal").getByRole("button", { name: /^Refund$/ }).click(); await sup.page.waitForTimeout(2500);
s = stock();
out("refunded goods go back to the refunding branch (KL)", s.milo.kl === 19 && s.milo.pj === 9 && s.miloTotal === 48, JSON.stringify(s.milo));

// 7. PO delivered to PJ.
await o.page.goto(BASE + "/purchase-orders"); await o.page.waitForTimeout(1500);
await o.page.getByRole("button", { name: "+ New purchase order" }).click(); await o.page.waitForTimeout(700);
const pm = o.page.locator(".modal");
await pm.locator(".field", { hasText: "Deliver to branch" }).locator("select").selectOption({ label: "Petaling Jaya" });
await pm.getByRole("button", { name: "+ Add product" }).click(); await o.page.waitForTimeout(200);
await pm.locator(".field-row").first().locator(".field", { hasText: "Product" }).locator("select").selectOption({ label: "Milo 1kg" });
await pm.locator(".field-row").first().locator(".field", { hasText: "Qty" }).locator("input").fill("5");
await pm.getByRole("button", { name: "Create purchase order" }).click(); await o.page.waitForTimeout(1500);
await o.page.getByRole("button", { name: "Mark received" }).first().click(); await o.page.waitForTimeout(2500);
s = stock();
out("PO received into Petaling Jaya", s.milo.pj === 14 && s.miloTotal === 53, JSON.stringify(s.milo));

// 8. Stock levels: branch view + all branches; adjust a variant at PJ.
await o.page.goto(BASE + "/inventory"); await o.page.waitForTimeout(2000);
await o.page.locator(".toolbar select").selectOption("all"); await o.page.waitForTimeout(600);
const lv = await o.page.locator("table").innerText();
out("'All branches' shows a column per branch", /Kuala Lumpur/i.test(lv) && /Petaling Jaya/i.test(lv) && /Main Branch/i.test(lv), lv.split("\n")[0]);
await o.page.locator("tr", { hasText: "T-Shirt" }).getByRole("button", { name: "Adjust" }).click(); await o.page.waitForTimeout(500);
const am = o.page.locator(".modal");
await am.locator(".field", { hasText: "Branch" }).locator("select").selectOption({ label: "Petaling Jaya" });
await am.locator(".field", { hasText: "Variant" }).locator("select").selectOption({ label: "M" });
await am.locator(".field", { hasText: "Adjustment" }).locator("input").fill("3");
await am.getByRole("button", { name: /Apply adjustment/ }).click(); await o.page.waitForTimeout(2000);
const tee = q('(await get("products/tee")).variants.map(v => [v.label, v.branchStock, v.stockQty])');
out("variant stock can be adjusted at a branch (M at PJ +3)", tee[1][1].pj === 3 && tee[1][2] === 4, JSON.stringify(tee));

// 9. Editing a product doesn't undo stock changes made since the form opened.
await o.page.goto(BASE + "/products"); await o.page.waitForTimeout(1500);
await o.page.locator("tr", { hasText: "T-Shirt" }).getByRole("button", { name: "Edit" }).click(); await o.page.waitForTimeout(600);
await gotoPos(kl.page); await scan(kl.page, "2000000000011");
r = await pay(kl.page, "Cash"); // KL sells its last S while the owner has the form open
const em = o.page.locator(".modal");
await em.locator(".field", { hasText: "Name" }).first().locator("input").fill("T-Shirt Classic");
await em.getByRole("button", { name: /Save|Update/ }).last().click(); await o.page.waitForTimeout(2000);
const tee2 = q('(({ name, variants }) => ({ name, S: variants[0].branchStock, Stotal: variants[0].stockQty }))(await get("products/tee"))');
out("saving the product kept the sale made meanwhile (S at KL 0, total 3)", r.ok && tee2.name === "T-Shirt Classic" && tee2.S.kl === 0 && tee2.Stotal === 3, JSON.stringify(tee2));

// 10. Low-stock alerts per branch.
await o.page.goto(BASE + "/notifications"); await o.page.waitForTimeout(2500);
const nt = await o.page.locator("body").innerText();
out("low-stock alerts name the branch", /T-Shirt Classic\s+Kuala Lumpur/.test(nt) || /T-Shirt Classic\s+Petaling Jaya/.test(nt), (nt.match(/T-Shirt Classic[^\n]*\n?[^\n]*/) || [])[0]);
console.log("errors:", [...o.errors, ...pj.errors, ...kl.errors, ...sup.errors].filter((e) => !/offline|network|unavailable|Could not reach/i.test(e)).slice(0, 5));
for (const b of [o, pj, kl, sup]) await b.browser.close();
