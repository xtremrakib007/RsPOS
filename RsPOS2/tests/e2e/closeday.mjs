import { launch, login, BASE } from "./lib.mjs";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 250) : ""}`);
const { browser, page, errors } = await launch();
await login(page, "cashier1", "Passw0rd!");
await page.goto(BASE + "/cash-register"); await page.waitForTimeout(2500);
const t = await page.locator("body").innerText();
out("open KL session visible", /Session open since/.test(t));
const rows = page.locator("tr", { hasText: "RM100" });
await rows.last().locator("input").fill("2");
await page.getByRole("button", { name: /^Close Day$/ }).click();
await page.waitForTimeout(1500);
const modal = page.locator(".modal");
const needsApproval = await modal.count();
out("large variance asks for manager approval", needsApproval > 0, needsApproval ? (await modal.innerText()).slice(0, 120) : "");
if (needsApproval) {
  const inputs = modal.locator("input");
  await inputs.nth(0).fill("owner1");
  await inputs.nth(1).fill("Passw0rd!");
  await modal.getByRole("button", { name: /approve|confirm|verify/i }).first().click();
  await page.waitForTimeout(3500);
}
const after = await page.locator("body").innerText();
out("day closed after approval (till back to Open Day)", /Start Sales|Open Day/.test(after) && !/Session open since/.test(after), after.match(/(Day closed|Failed[^\n]*)/)?.[0]);
console.log("errors:", errors.slice(0, 4));
await browser.close();
