import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { execSync } from "child_process";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 260) : ""}`);
const q = (expr) => JSON.parse(execSync(`node q.cjs '${expr}'`, { cwd: new URL("../support/", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());

// 1. cashier sells 2 × Milo + 1 × T-shirt (S), cash; then credit sale with reward.
const c = await launch();
await login(c.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(c.page);
await gotoPos(c.page);
await scan(c.page, "9556001234567"); await scan(c.page, "9556001234567"); await scan(c.page, "2000000000011");
let r = await pay(c.page, "Cash");
out("sale R-000001 (2 Milo + 1 T-shirt S, RM81.00 cash)", r.ok, r.toasts);
await gotoPos(c.page);
await scan(c.page, "CUST-ALI"); await scan(c.page, "9556001234567"); await scan(c.page, "9556001234567");
r = await pay(c.page, "Credit", { reward: "RM5 off" });
out("sale R-000002 (credit, 2 Milo, RM5 reward → RM46.00)", r.ok, r.toasts);

// 2. supervisor refunds ONE Milo from the cash sale, in the same till session.
const s = await launch();
await login(s.page, "super1", "Passw0rd!");
async function refund(receipt, qtys) {
  await s.page.goto(BASE + "/refunds"); await s.page.waitForTimeout(2500);
  await s.page.locator("tr", { hasText: receipt }).first().getByRole("button", { name: "Refund" }).click();
  await s.page.waitForTimeout(600);
  const m = s.page.locator(".modal");
  const inputs = m.locator("tbody input");
  for (let i = 0; i < qtys.length; i++) if (qtys[i] !== null) await inputs.nth(i).fill(String(qtys[i]));
  const summary = await m.locator(".info-banner").innerText().catch(() => "");
  await m.getByRole("button", { name: /^Refund$/ }).click();
  await s.page.waitForTimeout(2500);
  return summary;
}
let summary = await refund("R-000001", [1, 0]);
out("refund window previews RM25.50 cash for 1 Milo", /25\.50/.test(summary) && /cash/.test(summary), summary);
let d = q('{ sale: (await col("sales")).find(x => x.receiptNo === "R-000001"), milo: (await get("products/milo")).branchStock.kl }');
out("sale stays completed, 25.50 refunded, 1 Milo marked back", d.sale.status === "completed" && d.sale.refundedTotal === 25.5 && d.sale.refundedQty[0] === 1, JSON.stringify({ st: d.sale.status, rt: d.sale.refundedTotal, rq: d.sale.refundedQty }));
out("Milo stock back by 1 (50 −2 −2 +1 = 47)", d.milo === 47, d.milo);
await s.page.goto(BASE + "/refunds"); await s.page.waitForTimeout(1500);
out("refunds list shows part-refunded", /part-refunded/.test(await s.page.locator("body").innerText()));

// 3. expected cash nets the same-session refund: 200 + 81.00 − 25.50 = 255.50
await c.page.goto(BASE + "/cash-register"); await c.page.waitForTimeout(2500);
const exp = ((await c.page.locator("body").innerText()).match(/Expected cash now\s*RM\s*([\d.,]+)/i) || [])[1];
out("expected cash = 255.50 after a same-session partial refund", exp === "255.50", exp);

// 4. partial refund of the credit sale: 1 Milo → RM23.00 off the balance, points reversed proportionally, reward NOT restored yet
summary = await refund("R-000002", [1]);
d = q('{ cust: (await col("customers"))[0], sale: (await col("sales")).find(x => x.receiptNo === "R-000002") }');
// start 300 pts; sale: −200 redeemed +46 earned = 146; partial refund of half: reverse floor(46*23/46)=23 → 123; credit 46 → 23
out("credit sale partial refund: balance 46 → 23, points 146 → 123", d.cust.creditBalance === 23 && d.cust.loyaltyPoints === 123, JSON.stringify({ bal: d.cust.creditBalance, pts: d.cust.loyaltyPoints, summary }));
// 5. refund the rest → fully refunded, reward points come back
summary = await refund("R-000002", [null]);
d = q('{ cust: (await col("customers"))[0], sale: (await col("sales")).find(x => x.receiptNo === "R-000002"), milo: (await get("products/milo")).branchStock.kl }');
out("rest refunded: status refunded, balance 0, points back to 300", d.sale.status === "refunded" && d.cust.creditBalance === 0 && d.cust.loyaltyPoints === 300, JSON.stringify({ st: d.sale.status, bal: d.cust.creditBalance, pts: d.cust.loyaltyPoints }));
out("Milo stock 47 + 2 = 49", d.milo === 49, d.milo);
// 6. over-refund impossible
await s.page.goto(BASE + "/refunds"); await s.page.waitForTimeout(2000);
const btns = await s.page.locator("tr", { hasText: "R-000002" }).first().getByRole("button", { name: "Refund" }).count();
out("a fully refunded sale offers no Refund button", btns === 0);
console.log("errors:", [...c.errors, ...s.errors].slice(0, 4));
await c.browser.close(); await s.browser.close();
