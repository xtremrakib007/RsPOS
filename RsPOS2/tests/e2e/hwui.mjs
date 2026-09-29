import { launch, login, BASE } from "./lib.mjs";
const results = [];
const ok = (n, c, x = "") => results.push(`${c ? "PASS" : "FAIL"}  ${n}${x ? "  — " + x : ""}`);
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-T220) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";
const fakes = () => {
  const written = [];
  window.__w = written;
  const ch = { properties: { writeWithoutResponse: true }, async writeValueWithoutResponse(c) { written.push(...c); } };
  const dev = { id: "P1", name: "MTP-II", addEventListener() {}, gatt: { connected: false, async connect() { this.connected = true; return this; }, disconnect() {},
    async getPrimaryService(u) { if (u !== "000018f0-0000-1000-8000-00805f9b34fb") throw new DOMException("x", "NotFoundError"); return { async getCharacteristics() { return [ch]; } }; } } };
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: { async requestDevice() { return dev; }, async getDevices() { return [dev]; }, addEventListener() {}, removeEventListener() {} } });
};
for (const [label, ua, viewport, hasSerial] of [["Android tablet", ANDROID, { width: 400, height: 860 }, false], ["Windows PC", WINDOWS, { width: 1366, height: 860 }, true]]) {
  const { browser, page, errors } = await launch({ viewport, context: { userAgent: ua } });
  await page.addInitScript(fakes);
  if (!hasSerial) await page.addInitScript(() => { Object.defineProperty(navigator, "serial", { configurable: true, value: undefined }); });
  await login(page, "owner1", "Passw0rd!");
  await page.goto(BASE + "/hardware");
  await page.waitForTimeout(1500);
  const body = await page.locator("body").innerText();
  ok(`${label}: page loads`, /Hardware Test Center/.test(body), page.url());
  ok(`${label}: browser-print printer not shown as Connected`, !/Receipt Printer[\s\S]{0,200}✓ Connected/.test(body));
  ok(`${label}: scanner waits for first scan (no fake Connected)`, /Waiting for first scan/.test(body));
  // open receipt printer configure
  const card = page.locator(".hw-grid > *").filter({ hasText: "Receipt Printer" }).first();
  await card.getByRole("button", { name: /configure/i }).click();
  await page.waitForTimeout(500);
  const modal = page.locator(".modal, [role=dialog]").last();
  const mtext = await modal.innerText();
  ok(`${label}: advice for this device`, label.startsWith("Android") ? /Android: use "Bluetooth printer"/.test(mtext) : /Windows: for a USB printer/.test(mtext), mtext.split("\n").find((l) => /Android:|Windows:/.test(l)));
  const serialOpt = await modal.locator('option[value="escpos-serial"]').getAttribute("disabled");
  ok(`${label}: Serial/COM option ${hasSerial ? "enabled" : "disabled"} to match the browser`, hasSerial ? serialOpt === null : serialOpt !== null);
  await modal.locator("select").first().selectOption("escpos-ble");
  await modal.getByRole("button", { name: /connect bluetooth printer/i }).click();
  await page.waitForTimeout(800);
  ok(`${label}: Bluetooth printer connects`, /MTP-II/.test(await modal.innerText()) && /Connected/.test(await modal.innerText()));
  await modal.getByRole("button", { name: /print a test receipt/i }).click();
  await page.waitForTimeout(1200);
  const n = await page.evaluate(() => window.__w.length);
  ok(`${label}: test receipt printed over Bluetooth`, n > 200, `${n} bytes`);
  await modal.getByRole("button", { name: /save printer settings/i }).click();
  await page.waitForTimeout(1200);
  const body2 = await page.locator("body").innerText();
  ok(`${label}: card shows Bluetooth printer Connected`, /Bluetooth printer \(ESC\/POS\)/.test(body2) && /✓ Connected/.test(body2));
  // network option fields
  await card.getByRole("button", { name: /configure/i }).click();
  await page.waitForTimeout(400);
  const m2 = page.locator(".modal, [role=dialog]").last();
  const netDisabled = await m2.locator('option[value="escpos-network"]').getAttribute("disabled");
  if (label.startsWith("Android")) ok(`${label}: QZ/network options disabled on a phone/tablet`, netDisabled !== null);
  else {
    await m2.locator("select").first().selectOption("escpos-network");
    ok(`${label}: network printer asks for IP + port`, await m2.getByPlaceholder("192.168.1.100").count() === 1);
  }
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(`${label}: no sideways scrolling`, sw <= 1, String(sw));
  await page.screenshot({ path: new URL(`../.logs/hw-${label.split(" ")[0]}.png`, import.meta.url).pathname, fullPage: false });
  ok(`${label}: no page errors`, errors.length === 0, errors.join(" | ").slice(0, 300));
  await browser.close();
}
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
