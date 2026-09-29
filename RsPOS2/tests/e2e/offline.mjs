import { launch, login } from "./lib.mjs";
import { openDayIfNeeded, scan, pay } from "./pos.mjs";
// The production build (service worker only runs there): run.sh builds it
// against the emulators and serves it with `vite preview`.
const BASE = process.env.RSPOS_PREVIEW_BASE || "http://127.0.0.1:4173";
const out = (n, c, x = "") => console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const { browser, context, page, errors } = await launch();
await page.goto(BASE + "/login");
await page.fill("#li-username", "cashier1"); await page.fill("#li-password", "Passw0rd!");
await page.getByRole("button", { name: /sign in|log in/i }).first().click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
await page.goto(BASE + "/cash-register"); await page.waitForTimeout(2500);
if (await page.getByRole("button", { name: "Start Sales" }).count()) {
  await page.locator("tr", { hasText: "RM100" }).first().locator("input").fill("2");
  await page.getByRole("button", { name: "Start Sales" }).click(); await page.waitForTimeout(2000);
}
await page.goto(BASE + "/pos"); await page.waitForTimeout(3000);
const swReady = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
const cached = await page.evaluate(async () => (await (await caches.open((await caches.keys()).find((k) => k.startsWith("rspos-")))).keys()).length);
out("service worker active and app precached", swReady && cached > 50, `${cached} files cached`);
await context.setOffline(true);
await page.reload();
await page.getByText("TOTAL AMOUNT").first().waitFor({ timeout: 15000 }).catch(() => {});
const body = await page.locator("body").innerText();
out("POS reloads with no connection", /total amount/i.test(body), body.slice(0, 120).replace(/\s+/g, " "));
await page.goto(BASE + "/order-history"); await page.waitForTimeout(3000);
out("another page (never opened before) loads offline", /Order History/i.test(await page.locator("body").innerText()));
await page.goto(BASE + "/pos"); await page.waitForTimeout(3500);
await scan(page, "9556001234567");
const r = await pay(page, "Cash");
out("sale after an offline reload completes", r.ok, r.error || r.toasts);
await context.setOffline(false); await page.waitForTimeout(6000);
console.log("errors:", errors.filter((e) => !/offline|network|ERR_INTERNET/i.test(e)).slice(0, 5));
await browser.close();
