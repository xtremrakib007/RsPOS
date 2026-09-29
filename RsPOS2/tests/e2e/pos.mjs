// Shared POS helpers for the end-to-end tests.
import { BASE } from "./lib.mjs";
export async function enableWeightBarcodes(page) {
  await page.addInitScript(() => {
    const cfg = JSON.parse(localStorage.getItem("rspos.hardware.config") || "{}");
    cfg.scanner = { ...(cfg.scanner || {}), weightBarcode: { enabled: true, preset: "plu5-weight5-grams", prefixes: ["20"] } };
    localStorage.setItem("rspos.hardware.config", JSON.stringify(cfg));
  });
}
export async function openDayIfNeeded(page) {
  await page.goto(BASE + "/cash-register"); await page.waitForTimeout(2000);
  if (await page.getByRole("button", { name: "Start Sales" }).count()) {
    await page.locator("tr", { hasText: "RM100" }).first().locator("input").fill("2");
    await page.getByRole("button", { name: "Start Sales" }).click();
    await page.waitForTimeout(2000);
  }
}
export async function gotoPos(page) {
  await page.goto(BASE + "/pos"); await page.waitForTimeout(2500);
}
export async function scan(page, code) {
  await page.getByPlaceholder(/scan/i).first().click();
  await page.keyboard.type(code, { delay: 5 });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
}
export async function toasts(page) {
  return (await page.locator(".toast, [class*=toast]").allInnerTexts().catch(() => [])).join(" | ");
}
export async function openCheckout(page) {
  await page.locator("button", { hasText: "TOTAL AMOUNT" }).click();
  await page.waitForTimeout(600);
}
/** Completes checkout; returns the toast/error text seen. */
export async function pay(page, method = "cash", opts = {}) {
  if (await page.locator(".modal").count()) {
    const text = (await page.locator(".modal").first().innerText()).replace(/\s+/g, " ").slice(0, 300);
    await page.locator(".modal .icon-btn").first().click().catch(() => {});
    return { ok: false, error: "unexpected window open before checkout: " + text, toasts: await toasts(page) };
  }
  await openCheckout(page);
  const modal = page.locator(".modal");
  if (opts.customer) {
    // customer is selected on the POS screen before checkout, see selectCustomer()
  }
  await modal.getByRole("button", { name: new RegExp("^" + method + "$", "i") }).first().click().catch(() => {});
  const exact = method === "Cash" && !opts.reward;
  if (method === "Split") {
    const inputs = modal.locator("input[type=number]");
    const n = await inputs.count();
    await inputs.nth(n - 2).fill(String(opts.cash));
    await inputs.nth(n - 1).fill(String(opts.card));
  }
  if (opts.reward) await modal.locator("select").last().selectOption({ label: new RegExp(opts.reward) }).catch(async () => {
    const sel = modal.locator("select");
    for (let i = 0; i < await sel.count(); i++) { const o = await sel.nth(i).locator("option").allInnerTexts(); const hit = o.find((t) => t.includes(opts.reward)); if (hit) { await sel.nth(i).selectOption({ label: hit }); break; } }
  });
  if (opts.reference) { const ref = modal.getByPlaceholder(/ref/i); if (await ref.count()) await ref.fill(opts.reference); }
  if (method === "Cash") { const cash = modal.locator("input[type=number]").last(); await cash.fill(String(opts.tendered ?? 1000)); }
  if (exact && opts.exact !== false) await modal.getByRole("button", { name: /Exact cash/ }).click();
  else await modal.getByRole("button", { name: /Complete sale/ }).click();
  await page.waitForTimeout(2500);
  const stillOpen = await modal.count();
  const err = stillOpen ? await modal.locator(".error-banner, .error").allInnerTexts() : [];
  return { ok: !stillOpen, error: err.join(" "), toasts: await toasts(page) };
}
