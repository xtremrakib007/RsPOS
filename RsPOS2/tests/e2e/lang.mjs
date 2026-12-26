import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos } from "./pos.mjs";
async function scan(page, code) { await page.getByPlaceholder(/Imbas Produk/).click(); await page.keyboard.type(code, { delay: 5 }); await page.keyboard.press("Enter"); await page.waitForTimeout(700); }
async function openCheckout(page) { await page.locator("button", { hasText: /Jumlah Perlu Dibayar/i }).click(); await page.waitForTimeout(600); }
import { ok, q, results } from "./p1lib.mjs";
q('(async () => { await db.doc(`companies/${cid}/settings/company`).set({ receiptLanguage: "en-ms", companyId: cid }, { merge: true }); return 1; })()');
const { browser, page: P, errors } = await launch({ viewport: { width: 390, height: 844 } });
await P.addInitScript(() => { window.__printed = []; window.print = () => { const r = document.getElementById("rspos-print-root"); window.__printed.push(r ? r.innerHTML : ""); }; });
await P.goto(BASE + "/login"); await P.waitForTimeout(1500);
await P.locator(".login-lang").selectOption("ms"); await P.waitForTimeout(2000);
ok("sign-in page switches to Bahasa Melayu", /Log masuk ke RsSmart POS/.test(await P.locator("body").innerText()));
await P.fill("#li-username", "cashier1"); await P.fill("#li-password", "Passw0rd!");
await P.getByRole("button", { name: "Log masuk" }).click();
await P.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
await openDayIfNeeded(P); await gotoPos(P);
let body = await P.locator("body").innerText();
ok("POS screen in BM", /Jualan tunai — pelanggan biasa/.test(body) && /Jumlah Kecil/i.test(body) && /Item pantas/i.test(body), body.replace(/\s+/g, " ").slice(0, 400));
ok("search box in BM", (await P.getByPlaceholder(/Imbas Produk/).count()) === 1);
await scan(P, "9556001234567");
await openCheckout(P);
const m = await P.locator(".modal").innerText();
ok("checkout in BM", /Bayaran/.test(m) && /Tunai diterima/.test(m) && /Selesai jualan/.test(m));
await P.locator(".modal").getByRole("button", { name: /Tunai tepat/ }).click(); await P.waitForTimeout(3000);
const html = await P.evaluate(() => window.__printed.at(-1) || "");
ok("receipt prints English + BM", /Subtotal \/ Jumlah kecil/.test(html) && /Total \/ Jumlah/.test(html) && /CASH \/ TUNAI/.test(html) && /Thank you, come again! \/ Terima kasih, sila datang lagi!/.test(html) && /Goods sold are not returnable or refundable\. \/ Barang yang telah dijual/.test(html), html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 300));
const esc = await P.evaluate(async () => {
  const { buildReceiptEscPos } = await import("/src/lib/escpos.js");
  const b = Array.from(buildReceiptEscPos({ lines: [], subtotal: 1, total: 1, paymentMethod: "cash", amountTendered: 2 }, { lang: "ms", paperWidth: "58mm", footerMessage: "Terima kasih!" }));
  return String.fromCharCode(...b.filter((x) => x >= 32 && x < 127));
});
ok("thermal receipt in BM (plain ASCII)", /Jumlah kecil/.test(esc) && /JUMLAH/.test(esc) && /TUNAI/.test(esc) && /Baki/.test(esc), esc.slice(0, 200));
const sw = await P.evaluate(() => document.documentElement.scrollWidth - innerWidth);
ok("BM screen fits a phone (no sideways scrolling)", sw <= 1, String(sw));
// Chinese menu
await P.goto(BASE + "/pos"); await P.waitForTimeout(1500);
await P.locator(".menu-toggle").click(); await P.waitForTimeout(300);
await P.locator(".nav-lang select").selectOption("zh"); await P.waitForTimeout(2500);
body = await P.locator("body").innerText();
ok("switching to 中文 from the menu", /新销售/.test(body) && /结账|应付总额/.test(body), body.slice(0, 100));
await P.locator(".menu-toggle").click(); await P.waitForTimeout(300);
await P.locator(".nav-lang select").selectOption("en"); await P.waitForTimeout(2500);
ok("back to English", /New Sale/.test(await P.locator("body").innerText()));
ok("no page errors", errors.length === 0, errors.join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await browser.close();
