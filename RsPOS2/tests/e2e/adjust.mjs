// Products → Edit → "Adjust stock" opens Inventory's adjust window for that
// product; the adjustment lands in the chosen branch and in History.
import { launch, login, BASE } from "./lib.mjs";
import { ok, q, results } from "./p1lib.mjs";
const { browser, page: P, errors } = await launch();
await login(P, "owner1", "Passw0rd!");
await P.goto(BASE + "/products"); await P.waitForTimeout(2500);
await P.locator("tr", { hasText: "Milo 1kg" }).getByRole("button", { name: "Edit" }).click(); await P.waitForTimeout(600);
const m = P.locator(".modal");
ok("product form explains stock and offers Adjust stock", /kept per branch/.test(await m.innerText()) && await m.getByRole("link", { name: "Adjust stock" }).count() === 1);
await m.getByRole("link", { name: "Adjust stock" }).click(); await P.waitForTimeout(3000);
const am = P.locator(".modal");
ok("Inventory opens the adjust window for that product", /\/inventory/.test(P.url()) && /Adjust stock — Milo 1kg/.test(await am.innerText().catch(() => "")), P.url());
ok("the link parameter is cleared (reload won't reopen it)", !/adjust=/.test(P.url()), P.url());
await am.locator("input[type=number]").first().fill("24");
await am.getByRole("button", { name: /Save|Adjust/ }).last().click(); await P.waitForTimeout(2500);
const milo = q('(async () => (await db.doc(`companies/${cid}/products/milo`).get()).data())()');
const mv = q('(async () => (await col("inventoryMovements")).filter((x) => x.productId === "milo" && x.type === "adjustment"))()');
ok("stock +24 at the owner's branch, logged with a reason", milo.branchStock.kl === 74 && mv.length === 1 && mv[0].qtyChange === 24 && !!mv[0].reason, JSON.stringify({ bs: milo.branchStock, mv }));
ok("no page errors", errors.length === 0, errors.join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close();
