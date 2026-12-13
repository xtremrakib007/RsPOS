// Wi-Fi printing to Epson ePOS-Print printers (src/lib/eposPrinter.js),
// against a fake printer that answers like the real one (CORS preflight,
// SOAP request, <response success=… code=…/>), then the whole set-up on an
// iPad: Safari has no Bluetooth, USB or serial, so this is how it prints.
import http from "node:http";
import { chromium } from "playwright-core";
import { BASE, launchOpts, launch, login } from "./lib.mjs";

const results = [];
const ok = (name, cond, extra = "") => results.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);

// ---- the fake printer -------------------------------------------------
const PORT = 7790;
const jobs = [];
let answer = { success: true, code: "" };
const printer = http.createServer((req, res) => {
  const cors = {
    "Access-Control-Allow-Origin": req.headers.origin || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, SOAPAction, If-Modified-Since",
  };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); res.end(); return; }
  if (req.method !== "POST" || !req.url.startsWith("/cgi-bin/epos/service.cgi")) { res.writeHead(404, cors); res.end(); return; }
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const url = new URL(req.url, "http://x");
    const hex = (/<command>([0-9a-f]*)<\/command>/.exec(body) || [])[1] || "";
    jobs.push({ devid: url.searchParams.get("devid"), soap: req.headers.soapaction, type: req.headers["content-type"], hex, text: Buffer.from(hex, "hex").toString("latin1"), body });
    res.writeHead(200, { ...cors, "Content-Type": "text/xml; charset=utf-8" });
    res.end(`<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><response success="${answer.success}" code="${answer.code}" status="251658262" battery="0" xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print"></response></s:Body></s:Envelope>`);
  });
});
await new Promise((r) => printer.listen(PORT, "127.0.0.1", r));
const HOST = `127.0.0.1:${PORT}`;

// ---- the library --------------------------------------------------------
const browser = await chromium.launch(launchOpts);
const page = await browser.newPage();
page.on("pageerror", (e) => results.push("PAGEERROR " + e.message));
await page.goto(BASE + "/tests/fixtures/hwtest.html");
await page.waitForFunction(() => window.ready);

const lib = await page.evaluate(() => {
  const E = M.Epos;
  return {
    host: [E.cleanHost(" https://192.168.1.50/ "), E.cleanHost("printer.local:8043"), E.cleanHost("a b"), E.cleanHost("javascript:x")],
    devid: [E.cleanDeviceId(""), E.cleanDeviceId("my_printer"), E.cleanDeviceId("../x")],
    url: E.serviceUrl("192.168.1.50", {}),
    hex: E.toHex(new Uint8Array([0x1b, 0x40, 0x0a, 0xff])),
    env: E.envelope(new Uint8Array([0x1b, 0x40])),
    empty: E.envelope(null),
    good: E.parseResponse('<response success="true" code="" status="2"/>'),
    paper: E.parseResponse('<response success="false" code="EPTR_REC_EMPTY" status="0"/>'),
    junk: E.parseResponse("<html>hello</html>"),
    target: M.RawPrinter.receiptTarget({ connectionType: "escpos-epos", networkHost: " 192.168.1.50 " }),
  };
});
ok("IP address or host name is cleaned; anything else is refused",
  JSON.stringify(lib.host) === JSON.stringify(["192.168.1.50", "printer.local:8043", "", ""]), JSON.stringify(lib.host));
ok("device ID defaults to local_printer", JSON.stringify(lib.devid) === JSON.stringify(["local_printer", "my_printer", "local_printer"]));
ok("ePOS-Print address is https with the device ID", lib.url === "https://192.168.1.50/cgi-bin/epos/service.cgi?devid=local_printer&timeout=10000", lib.url);
ok("bytes are sent as hex", lib.hex === "1b400aff", lib.hex);
ok("the request is an ePOS-Print SOAP envelope with a <command>", /<s:Envelope[\s\S]*<epos-print xmlns="http:\/\/www\.epson-pos\.com\/schemas\/2011\/03\/epos-print"><command>1b40<\/command><\/epos-print>/.test(lib.env));
ok("a status check sends no command", /<epos-print[^>]*><\/epos-print>/.test(lib.empty) && !/<command>/.test(lib.empty));
ok("printer answers are read", lib.good.ok && !lib.paper.ok && /out of paper/.test(lib.paper.message) && !lib.junk.ok);
ok("receipt target is epos, https by default", lib.target?.transport === "epos" && lib.target.host === "192.168.1.50" && lib.target.deviceId === "local_printer" && lib.target.https === true, JSON.stringify(lib.target));

// ---- printing through the fake printer ----------------------------------
const run = await page.evaluate(async (host) => {
  const out = {};
  const cfg = { connectionType: "escpos-epos", networkHost: host, eposDeviceId: "local_printer", eposHttps: false };
  M.HardwareManager.setConfig("receiptPrinter", cfg);
  out.check = await M.HardwareManager.testDevice("receiptPrinter");
  await M.Print.printTestReceipt({ paperWidth: "80mm", companyName: "Kedai Ali" });
  out.kick = await M.CashDrawer.kickDrawer({ connectionType: "same-as-receipt", pin: 0 }, cfg);
  M.HardwareManager.setConfig("receiptPrinter", { ...cfg, networkHost: "" });
  try { await M.Print.printTestReceipt({}); } catch (e) { out.noIp = e.message; }
  M.HardwareManager.setConfig("receiptPrinter", { ...cfg, networkHost: "127.0.0.1:7791", eposHttps: true });
  try { await M.Print.printTestReceipt({}); } catch (e) { out.noCert = e.message; }
  out.check2 = await M.HardwareManager.testDevice("receiptPrinter");
  return out;
}, HOST);
ok("connection check asks the printer without printing", run.check.ok && jobs[0] && jobs[0].hex === "", run.check.message);
const slip = jobs[1] || {};
ok("test receipt reaches the printer", /Kedai Ali/.test(slip.text || "") && /Printer test/.test(slip.text || "") && slip.hex.startsWith("1b40"), `${(slip.hex || "").length / 2} bytes`);
ok("sent like Epson's own SDK (device ID, SOAPAction, text/xml)", slip.devid === "local_printer" && slip.soap === '""' && /^text\/xml/.test(slip.type || ""), JSON.stringify({ devid: slip.devid, soap: slip.soap, type: slip.type }));
ok("cash drawer opens through the Wi-Fi printer", run.kick.ok && (jobs[2]?.hex || "") === "1b700019fa", `${run.kick.message} ${jobs[2]?.hex}`);
ok("no IP: asks for it", /IP address/.test(run.noIp || ""), run.noIp);
ok("unreachable over https: explains trusting the printer's certificate", /Couldn't reach the printer/.test(run.noCert || "") && /certificate/.test(run.noCert || ""), run.noCert);
ok("connection check reports the unreachable printer", !run.check2.ok && /Couldn't reach the printer/.test(run.check2.message));

answer = { success: false, code: "EPTR_COVER_OPEN" };
const refused = await page.evaluate(async (host) => {
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-epos", networkHost: host, eposHttps: false });
  try { await M.Print.printTestReceipt({}); return "printed"; } catch (e) { return e.message; }
}, HOST);
ok("a printer error is shown in plain words", /cover is open/.test(refused), refused);
answer = { success: true, code: "" };
await browser.close();

// ---- on an iPad -----------------------------------------------------------
const IPAD = "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const { browser: b2, page: p2, errors } = await launch({ viewport: { width: 820, height: 1180 }, context: { userAgent: IPAD } });
// Safari on iPad has none of these.
await p2.addInitScript(() => {
  for (const k of ["bluetooth", "usb", "serial"]) Object.defineProperty(navigator, k, { configurable: true, value: undefined });
});
await login(p2, "owner1", "Passw0rd!");
await p2.goto(BASE + "/hardware");
await p2.waitForTimeout(1500);
const card = p2.locator(".hw-grid > *").filter({ hasText: "Receipt Printer" }).first();
await card.getByRole("button", { name: /configure/i }).click();
await p2.waitForTimeout(500);
const modal = p2.locator(".modal, [role=dialog]").last();
const text = await modal.innerText();
ok("iPad: advice points to the Epson Wi-Fi printer", /iPhone\/iPad:.*Epson Wi-Fi\/LAN printer with ePOS-Print/.test(text), text.split("\n").find((l) => /iPhone\/iPad/.test(l)));
ok("iPad: Bluetooth, USB and QZ options are disabled, Epson Wi-Fi is not",
  (await modal.locator('option[value="escpos-ble"]').getAttribute("disabled")) !== null
  && (await modal.locator('option[value="escpos-usb"]').getAttribute("disabled")) !== null
  && (await modal.locator('option[value="qz"]').getAttribute("disabled")) !== null
  && (await modal.locator('option[value="escpos-epos"]').getAttribute("disabled")) === null);
await modal.locator("select").first().selectOption("escpos-epos");
await modal.getByPlaceholder("192.168.1.100").fill("192.168.1.77");
await p2.waitForTimeout(200);
ok("iPad: shows how to trust the printer once", await modal.locator('a[href="https://192.168.1.77/"]').count() === 1);
// The fake printer speaks http (the test app is http too).
await modal.getByPlaceholder("192.168.1.100").fill(HOST);
await modal.getByLabel(/Use HTTPS/).uncheck();
const before = jobs.length;
await modal.getByRole("button", { name: /print a test receipt/i }).click();
await p2.waitForTimeout(1500);
ok("iPad: test receipt printed over Wi-Fi", jobs.slice(before).some((j) => /Printer test/.test(j.text)), `${jobs.length - before} request(s)`);
await modal.getByRole("button", { name: /save printer settings/i }).click();
await p2.waitForTimeout(1500);
const body = await p2.locator("body").innerText();
ok("iPad: card shows the Epson Wi-Fi printer Connected", /Wi-Fi printer — Epson ePOS/.test(body) && /✓ Connected/.test(body));
// Cash drawer through the same printer.
const drawer = p2.locator(".hw-grid > *").filter({ hasText: "Cash Drawer" }).first();
await drawer.getByRole("button", { name: /configure/i }).click();
await p2.waitForTimeout(500);
const dm = p2.locator(".modal, [role=dialog]").last();
await dm.locator("select").first().selectOption("same-as-receipt");
const k0 = jobs.length;
await dm.getByRole("button", { name: /open drawer now/i }).click();
await p2.waitForTimeout(1200);
ok("iPad: cash drawer opens through the Wi-Fi printer", jobs.slice(k0).some((j) => j.hex === "1b700019fa"));
const sw = await p2.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
ok("iPad: no sideways scrolling", sw <= 1, String(sw));
await p2.screenshot({ path: new URL("../.logs/hw-iPad.png", import.meta.url).pathname });
ok("iPad: no page errors", errors.length === 0, errors.join(" | ").slice(0, 300));
await b2.close();
printer.close();

console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
