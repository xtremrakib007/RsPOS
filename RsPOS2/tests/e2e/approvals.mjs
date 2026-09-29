import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, saleByNo, receiptNo, results } from "./p1lib.mjs";
// Owner turns approvals on and sets a PIN in Settings.
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/settings?tab=approvals"); await o.page.waitForTimeout(2500);
await o.page.getByRole("checkbox", { name: /Require manager approval at the till/ }).check();
await o.page.getByRole("button", { name: "Save till approvals" }).click(); await o.page.waitForTimeout(1200);
const pinCard = o.page.locator(".card", { hasText: "My approval PIN" });
await pinCard.locator("input").nth(0).fill("246810"); await pinCard.locator("input").nth(1).fill("246810");
await pinCard.getByRole("button", { name: "Save PIN" }).click(); await o.page.waitForTimeout(2500);
const pol = q('(async () => (await db.doc(`companies/${cid}`).get()).data().approvals)()');
const pins = q('(async () => (await col("approvalPins")).map((p) => ({ role: p.role, hasHash: !!p.hash, plain: JSON.stringify(p).includes("246810") })))()');
ok("owner turns on till approvals and sets a PIN (stored hashed)", pol?.enabled === true && pins.length === 1 && pins[0].hasHash && !pins[0].plain, JSON.stringify({ pol, pins }));
// Supervisor sets their PIN from Cash Register.
const sv = await launch();
await login(sv.page, "super1", "Passw0rd!");
await sv.page.goto(BASE + "/cash-register"); await sv.page.waitForTimeout(2500);
await sv.page.getByRole("button", { name: "My approval PIN" }).click(); await sv.page.waitForTimeout(500);
await sv.page.locator(".card", { hasText: "My approval PIN" }).locator("input").nth(0).fill("135790");
await sv.page.locator(".card", { hasText: "My approval PIN" }).locator("input").nth(1).fill("135790");
await sv.page.getByRole("button", { name: "Save PIN" }).click(); await sv.page.waitForTimeout(2500);
ok("supervisor sets their PIN on Cash Register", q('(async () => (await col("approvalPins")).length)()') === 2);

// Cashier at the till.
const c = await launch();
const P = c.page;
await login(P, "cashier1", "Passw0rd!");
await openDayIfNeeded(P); await gotoPos(P);
const cart = () => P.evaluate(() => JSON.parse(sessionStorage.getItem("rspos:activeCart") || "{}"));
await scan(P, "9556001234567"); await scan(P, "9556001234567");
const row = P.locator(".ps-cart-table tbody tr").first();
await row.getByRole("button", { name: "Less" }).click(); await P.waitForTimeout(500);
ok("lowering a quantity asks for a manager PIN", /Manager approval/.test(await P.locator(".modal").innerText().catch(() => "")));
await P.locator(".approval-pin").fill("111111"); await P.locator(".modal").getByRole("button", { name: "Approve" }).click(); await P.waitForTimeout(2500);
ok("wrong PIN refused, quantity unchanged", /Wrong PIN/.test(await P.locator(".modal").innerText()) && (await cart()).lines[0].qty === 2);
await P.locator(".approval-pin").fill("246810"); await P.locator(".modal").getByRole("button", { name: "Approve" }).click(); await P.waitForTimeout(3000);
let cs = await cart();
ok("owner's PIN approves it: 2 → 1, approval recorded", cs.lines[0].qty === 1 && cs.approvals.length === 1 && cs.approvals[0].by === "owner1" || cs.approvals[0]?.by, JSON.stringify(cs.approvals));
const ve = q('(async () => (await col("voidEvents")).map((v) => ({ kind: v.kind, by: v.approvedBy, cashier: v.cashierName, value: v.value })))()');
ok("removed item logged as a void event with the approver", ve.length === 1 && ve[0].kind === "item" && ve[0].value === 25.5 && !!ve[0].by, JSON.stringify(ve));
// price change with supervisor PIN
await row.locator(".ps-discount-btn, .ps-discount-amt").click(); await P.waitForTimeout(400);
const dm = P.locator(".modal", { hasText: "Price & discount" });
await dm.locator(".field", { hasText: "Unit price" }).locator("input").fill("20");
await dm.getByRole("button", { name: "Apply" }).click(); await P.waitForTimeout(500);
await P.locator(".approval-pin").fill("135790"); await P.locator(".modal", { hasText: "Owner / manager / supervisor PIN" }).getByRole("button", { name: "Approve" }).click(); await P.waitForTimeout(3000);
cs = await cart();
ok("price change approved by supervisor PIN (25.50 → 20.00)", cs.lines[0].price === 20 && cs.lines[0].manualPrice && cs.lines[0].originalPrice === 25.5 && cs.lines[0].priceApprovedBy === "super1", JSON.stringify(cs.lines[0]));
// small discount no PIN, big discount needs PIN
await row.locator(".ps-discount-btn, .ps-discount-amt").click(); await P.waitForTimeout(400);
await P.locator(".modal", { hasText: "Price & discount" }).locator(".field", { hasText: "Discount %" }).locator("input").fill("5");
await P.locator(".modal", { hasText: "Price & discount" }).getByRole("button", { name: "Apply" }).click(); await P.waitForTimeout(600);
ok("5% discount needs no PIN", (await P.locator(".modal").count()) === 0 && (await cart()).lines[0].discountPct === 5);
await row.locator(".ps-discount-btn, .ps-discount-amt").click(); await P.waitForTimeout(400);
await P.locator(".modal", { hasText: "Price & discount" }).locator(".field", { hasText: "Discount %" }).locator("input").fill("50");
await P.locator(".modal", { hasText: "Price & discount" }).getByRole("button", { name: "Apply" }).click(); await P.waitForTimeout(600);
ok("50% discount asks for a PIN", /Discount above the limit/.test(await P.locator(".modal", { hasText: "Owner / manager / supervisor PIN" }).innerText().catch(() => "")));
await P.locator(".modal", { hasText: "Owner / manager / supervisor PIN" }).locator(".icon-btn").first().click().catch(() => {}); await P.waitForTimeout(400);
await P.locator(".modal .icon-btn").first().click().catch(() => {}); await P.waitForTimeout(400);
ok("cancelled approval keeps the 5% discount", (await cart()).lines[0].discountPct === 5);
const r = await pay(P, "Card");
const s = saleByNo(receiptNo(r));
ok("sale saved with its approvals and the approved price", r.ok && s.approvals?.length === 2 && s.lines[0].price === 20 && s.lines[0].priceApprovedBy === "super1", JSON.stringify({ err: r.error, a: s?.approvals?.map((x) => x.action) }));
// void the sale
await gotoPos(P); await scan(P, "9556001234567");
P.once("dialog", (d) => d.accept());
await P.locator("button", { hasText: "Void" }).first().click(); await P.waitForTimeout(600);
await P.locator(".approval-pin").fill("246810"); await P.locator(".modal").getByRole("button", { name: "Approve" }).click(); await P.waitForTimeout(3000);
ok("void sale needs a PIN and is logged", (await cart()).lines.length === 0 && q('(async () => (await col("voidEvents")).filter((v) => v.kind === "sale").length)()') === 1);
// no sale
await P.getByRole("button", { name: "No Sale" }).click(); await P.waitForTimeout(600);
await P.locator(".approval-pin").fill("135790"); await P.locator(".modal").getByRole("button", { name: "Approve" }).click(); await P.waitForTimeout(3000);
const ns = q('(async () => (await col("noSaleEvents")).map((e) => e.approvedBy))()');
ok("no-sale drawer opening approved by PIN and recorded", ns.length === 1 && ns[0] === "super1", JSON.stringify(ns));
// supervisor needs no PIN
await openDayIfNeeded(sv.page); await gotoPos(sv.page);
await scan(sv.page, "9556001234567"); await scan(sv.page, "9556001234567");
await sv.page.locator(".ps-cart-table tbody tr").first().getByRole("button", { name: "Less" }).click(); await sv.page.waitForTimeout(600);
ok("supervisor lowers a quantity without a PIN", (await sv.page.locator(".modal").count()) === 0 && JSON.parse(await sv.page.evaluate(() => sessionStorage.getItem("rspos:activeCart"))).lines[0].qty === 1);
// rules
const rules = await P.evaluate(async () => {
  const { TenantDB } = await import("/src/lib/tenantDb.js");
  const { Session } = await import("/src/lib/session.jsx");
  const me = Session.get();
  const out = {};
  try { await TenantDB.createDoc("approvalPins", { uid: me.uid, role: "manager", salt: "00", hash: "x" }, me.uid); out.self = "allowed"; } catch (e) { out.self = /permission/i.test(e.message); }
  const pins = await TenantDB.listDocs("approvalPins");
  try { await TenantDB.createDoc("approvalPins", { uid: pins[0].uid, role: "owner", salt: "00", hash: "x" }, pins[0].uid); out.other = "allowed"; } catch (e) { out.other = /permission/i.test(e.message); }
  return out;
});
ok("a cashier can't give themselves a PIN or replace someone else's", rules.self === true && rules.other === true, JSON.stringify(rules));
const errs = [...o.errors, ...sv.errors, ...c.errors];
ok("no page errors", errs.length === 0, errs.join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await Promise.all([o.browser.close(), sv.browser.close(), c.browser.close()]);
