import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded } from "./pos.mjs";
import { execSync } from "child_process";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 260) : ""}`);
const q = (expr) => JSON.parse(execSync(`node q.cjs '${expr}'`, { cwd: new URL("../support/", import.meta.url).pathname, stdio: ["ignore", "pipe", "ignore"] }).toString());
// Close KL day (count 255.50 → needs RM100×2, RM50×1, RM5×1, 50sen×1)
const c = await launch();
c.page.on("dialog", (d) => d.accept());
await login(c.page, "cashier1", "Passw0rd!");
await c.page.goto(BASE + "/cash-register"); await c.page.waitForTimeout(2500);
const fill = async (label, n) => { const rows = c.page.locator("tr", { has: c.page.locator("td", { hasText: new RegExp(`^${label}$`) }) }); await rows.last().locator("input").fill(String(n)); };
await fill("RM100", 2); await fill("RM50", 1); await fill("RM5", 1); await fill("50 sen", 1);
await c.page.getByRole("button", { name: /^Close Day$/ }).click(); await c.page.waitForTimeout(3000);
const closed = q('(await col("cashRegisterSessions")).filter(s => s.branchId === "kl").map(s => [s.status, s.expectedAmount, s.closingCountedAmount, s.variance])');
out("KL day closes with zero variance (expected 255.50)", closed.some((s) => s[0] === "closed" && s[1] === 255.5 && Math.abs(s[3]) < 0.001), JSON.stringify(closed));
// new session next "day": open again (new terminal context → new session)
const c2 = await launch();
await login(c2.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(c2.page);
// supervisor refunds the T-shirt from R-000001 (sold in the closed session)
const s = await launch();
await login(s.page, "super1", "Passw0rd!");
await s.page.goto(BASE + "/refunds"); await s.page.waitForTimeout(2500);
await s.page.locator("tr", { hasText: "R-000001" }).first().getByRole("button", { name: "Refund" }).click(); await s.page.waitForTimeout(600);
const body = await s.page.locator(".modal").innerText();
await s.page.locator(".modal").getByRole("button", { name: /^Refund$/ }).click(); await s.page.waitForTimeout(2500);
const t = await s.page.locator("body").innerText();
out("refund of an earlier session's sale says cash left this drawer", /paid out of this drawer/.test(t), (t.match(/Refunded[^\n]*/) || [])[0]);
const d = q('{ open: (await col("cashRegisterSessions")).filter(x => x.status === "open" && x.branchId === "kl").map(x => x.cashOut), closed: (await col("cashRegisterSessions")).filter(x => x.status === "closed").map(x => x.cashOut), sale: (({status, refundedTotal}) => ({status, refundedTotal}))((await col("sales")).find(x => x.receiptNo === "R-000001")) }');
out("RM55.50 recorded as cash-out on the NEW session only", JSON.stringify(d.open).includes("55.5") && !JSON.stringify(d.closed).includes("55.5"), JSON.stringify(d));
out("R-000001 now fully refunded (25.50 + 55.50 = 81)", d.sale.status === "refunded" && d.sale.refundedTotal === 81, JSON.stringify(d.sale));
await c2.page.goto(BASE + "/cash-register"); await c2.page.waitForTimeout(2500);
const exp = ((await c2.page.locator("body").innerText()).match(/Expected cash now\s*RM\s*([\d.,]+)/i) || [])[1];
out("new session expected cash = 200 − 55.50 = 144.50", exp === "144.50", exp);
// Finance report nets refunds: everything refunded → revenue 0
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/reports"); await o.page.waitForTimeout(2000);
await o.page.getByRole("button", { name: "Finance" }).click(); await o.page.waitForTimeout(2500);
const fin = await o.page.locator("body").innerText();
out("Profit & Loss revenue is 0.00 once every sale is refunded", /REVENUE\s*RM 0\.00/i.test(fin), (fin.match(/REVENUE\s*RM[^\n]*/i) || [])[0]);
console.log("errors:", [...c.errors, ...c2.errors, ...s.errors, ...o.errors].slice(0, 4));
for (const b of [c, c2, s, o]) await b.browser.close();
