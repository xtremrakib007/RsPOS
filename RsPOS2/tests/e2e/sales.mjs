import { launch, login, BASE } from "./lib.mjs";
import { enableWeightBarcodes, openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
const results = [];
const ok = (n, c, x = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 300) : ""}`); results.push(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + String(x).slice(0, 300) : ""}`); };
const { browser, page, errors } = await launch();
await enableWeightBarcodes(page);
await login(page, "cashier1", "Passw0rd!");
await openDayIfNeeded(page);

// A. cash sale by barcode
await gotoPos(page);
await scan(page, "9556001234567");
let r = await pay(page, "Cash");
ok("A: cash sale of a barcoded product completes", r.ok, r.error || r.toasts);

// B. weight-embedded barcode (rice PLU 4011, 1.234 kg)
await gotoPos(page);
await scan(page, "2004011012340");
const cartText = await page.locator("body").innerText();
ok("B1: weight barcode adds rice 1.234kg to cart", /Beras Wangi/.test(cartText) && /1\.234/.test(cartText));
r = await pay(page, "Cash");
ok("B2: weight-barcode sale completes", r.ok, r.error || r.toasts);

// C. split cash + card of a variant (T-shirt S)
await gotoPos(page);
await scan(page, "2000000000011");
r = await pay(page, "Split", { cash: 10, card: 20 });
ok("C: split cash+card sale of a variant completes", r.ok, r.error || r.toasts);

// D. weighed product picked by barcode-less search opens weigh window
await gotoPos(page);
await page.getByPlaceholder(/scan/i).first().click();
await page.keyboard.type("Saffron", { delay: 60 });
await page.waitForTimeout(600);
await page.keyboard.press("Enter");
await page.waitForTimeout(800);
const weighOpen = await page.locator(".modal", { hasText: "Weigh" }).count();
ok("D1: picking a per-gram product opens the weigh window", weighOpen > 0);
if (weighOpen) {
  await page.locator(".modal input[type=number]").last().fill("0.012");
  await page.getByRole("button", { name: /manual weight/ }).click();
  await page.waitForTimeout(600);
  const t = await page.locator("body").innerText();
  ok("D2: 12 g of saffron at RM2/g = RM 24.00 in cart", /24\.00/.test(t));
  r = await pay(page, "Cash");
  ok("D3: per-gram sale completes", r.ok, r.error || r.toasts);
}


// E. credit sale to a customer, redeeming a 200-point reward (RM5 off)
await gotoPos(page);
await scan(page, "CUST-ALI");
await scan(page, "9556001234567");
r = await pay(page, "Credit", { reward: "RM5 off" });
ok("E: credit sale with reward redemption completes", r.ok, r.error || r.toasts);

// H. offline sale: goes through while offline, syncs after reconnect
await gotoPos(page);
await scan(page, "9556001234567");
await page.context().setOffline(true);
await page.waitForTimeout(500);
r = await pay(page, "Cash");
ok("H1: cash sale completes while the till is offline", r.ok, r.error || r.toasts);
ok("H2: offline sale gets a terminal-scoped receipt number", /R-T-[A-Z0-9]+-0001/.test(r.toasts), r.toasts);
await page.context().setOffline(false);
await page.waitForTimeout(5000);

// F. cashier2 in PJ opens their own till and makes a cash sale
{
  const second = await launch();
  await login(second.page, "cashier2", "Passw0rd!");
  await openDayIfNeeded(second.page);
  await gotoPos(second.page);
  await scan(second.page, "9556001234567");
  const r2 = await pay(second.page, "Cash");
  ok("F1: PJ cashier sale completes", r2.ok, r2.error || r2.toasts);
  await second.browser.close();
}
await page.goto(BASE + "/cash-register"); await page.waitForTimeout(3000);
const crText = await page.locator("body").innerText();
const expected = (crText.match(/Expected cash now\s*RM\s*([\d.,]+)/i) || [])[1]; console.log("CR snippet:", (crText.match(/Expected cash now[^\n]*\n?[^\n]*/i) || [])[0]);
// KL cash: A 25.50 + B 6.17 + C 10.00 + D 24.00 + H 25.50 = 91.17 on a 200.00 float
ok("F2: KL till's expected cash counts only KL till sales (291.15)", expected === "291.15", expected);

console.log("errors:", errors.slice(0, 6));
await browser.close();

// G. supervisor refunds the credit+reward sale
{
  const sup = await launch();
  await login(sup.page, "super1", "Passw0rd!");
  sup.page.on("dialog", (d) => d.accept());
  await sup.page.goto(BASE + "/refunds"); await sup.page.waitForTimeout(3000);
  const row = sup.page.locator("tr", { hasText: "R-000005" }).first();
  const hasRow = await row.count();
  ok("G1: refunds page lists the credit sale", hasRow > 0);
  if (hasRow) { await row.getByRole("button", { name: "Refund" }).click(); await sup.page.waitForTimeout(2500); }
  console.log("G toasts:", (await sup.page.locator("body").innerText()).match(/Refund[^\n]*/g)?.slice(-3));
  console.log("super errors:", sup.errors.slice(0, 4));
  await sup.browser.close();
}
