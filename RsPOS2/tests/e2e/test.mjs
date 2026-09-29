import { chromium } from "playwright-core";
import { BASE, launchOpts } from "./lib.mjs";
const results = [];
const ok = (name, cond, extra = "") => { results.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };

const browser = await chromium.launch(launchOpts);
const page = await browser.newPage();
const external = [];
page.on("request", (r) => { const u = r.url(); if (!u.startsWith("http://127.0.0.1")) external.push(u); });
page.on("pageerror", (e) => results.push("PAGEERROR " + e.message));

// Fake Web Serial + WebUSB installed before any app code runs.
await page.addInitScript(() => {
  class FakePort {
    constructor(info) { this.info = info; this.writes = []; this.readable = null; this.writable = null; this.closes = 0; }
    getInfo() { return this.info; }
    async open(opts) {
      if (this.readable) throw new DOMException("already open", "InvalidStateError");
      this.opts = opts;
      const self = this;
      this.readable = new ReadableStream({ start(c) { self.ctrl = c; } });
      this.writable = new WritableStream({ write(chunk) { self.writes.push(Array.from(chunk)); self.onWrite?.(chunk); } });
    }
    async close() { this.readable = null; this.writable = null; this.closes++; }
    emit(text) { this.ctrl.enqueue(new TextEncoder().encode(text)); }
  }
  const ports = [new FakePort({ usbVendorId: 0x0403, usbProductId: 0x6001 }), new FakePort({ usbVendorId: 0x0403, usbProductId: 0x6001 })];
  window.__ports = ports;
  window.__nextPort = 0;
  Object.defineProperty(navigator, "serial", { configurable: true, value: {
    getPorts: async () => ports,
    requestPort: async () => ports[window.__nextPort],
    addEventListener() {}, removeEventListener() {},
  } });
  const dev = {
    vendorId: 0x04b8, productId: 0x0202, productName: "TM-T82", serialNumber: "X1", opened: false, out: [], failClaim: false, busy: 0,
    configuration: { interfaces: [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 7, endpoints: [{ direction: "out", type: "bulk", endpointNumber: 1 }] }] }] },
    async open() { if (this.opened) throw new DOMException("open", "InvalidStateError"); this.opened = true; },
    async close() { this.opened = false; },
    async selectConfiguration() {}, async selectAlternateInterface() {},
    async claimInterface() { if (this.failClaim) throw new DOMException("Unable to claim interface.", "NetworkError"); if (this.busy) throw new Error("concurrent claim"); this.busy++; },
    async releaseInterface() { this.busy--; },
    async transferOut(ep, data) { await new Promise((r) => setTimeout(r, 20)); this.out.push(Array.from(data)); return { status: "ok" }; },
  };
  window.__usb = dev;
  Object.defineProperty(navigator, "usb", { configurable: true, value: {
    getDevices: async () => [dev], requestDevice: async () => dev, addEventListener() {}, removeEventListener() {},
  } });
  // Legacy settings from before the update.
  localStorage.setItem("rspos.hardware.config", JSON.stringify({
    receiptPrinter: { connectionType: "lan", label: "old" },
    cashDrawer: { connectionType: "printer-kick", openOnPaymentMethods: ["cash"] },
  }));
});

await page.goto(BASE + "/tests/fixtures/hwtest.html");
await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });

// ---- Config migration + drawer rules
const mig = await page.evaluate(() => ({
  r: M.HardwareManager.getConfig("receiptPrinter").connectionType,
  d: M.HardwareManager.getConfig("cashDrawer").connectionType,
  serial: M.HardwareManager.getConfig("scale").serial,
}));
ok("legacy receipt 'lan' migrates to browser", mig.r === "browser", mig.r);
ok("legacy drawer 'printer-kick' migrates to usb", mig.d === "usb", mig.d);
ok("scale gets default serial settings", mig.serial?.baudRate === 9600 && mig.serial?.parity === "none");
const rules = await page.evaluate(() => {
  const H = M.HardwareManager;
  return [
    H.shouldOpenDrawerFor({ paymentMethod: "cash" }),
    H.shouldOpenDrawerFor({ paymentMethod: "card" }),
    H.shouldOpenDrawerFor({ paymentMethod: "split", splits: [{ method: "cash", amount: 5 }, { method: "card", amount: 10 }] }),
    H.shouldOpenDrawerFor({ paymentMethod: "split", splits: [{ method: "cash", amount: 0 }, { method: "card", amount: 10 }] }),
    H.shouldOpenDrawerFor("cash"),
  ];
});
ok("drawer rules: cash yes, card no, cash+card split yes, card-only split no, string arg", JSON.stringify(rules) === "[true,false,true,false,true]", JSON.stringify(rules));

// ---- Drawer over WebUSB
const kick = await page.evaluate(async () => {
  const r = await M.HardwareManager.openDrawer();
  return { r, out: window.__usb.out.slice(-1)[0], opened: window.__usb.opened };
});
ok("drawer kick over USB sends ESC p 0 25 250", kick.r.ok && JSON.stringify(kick.out) === JSON.stringify([27, 112, 0, 25, 250]), JSON.stringify(kick));
ok("USB device closed after kick", kick.opened === false);
const conc = await page.evaluate(async () => {
  window.__usb.out = [];
  const [a, b] = await Promise.all([M.HardwareManager.openDrawer(), M.HardwareManager.openDrawer()]);
  return { a: a.ok, b: b.ok, n: window.__usb.out.length };
});
ok("two back-to-back kicks are queued, not colliding", conc.a && conc.b && conc.n === 2, JSON.stringify(conc));
const fail = await page.evaluate(async () => {
  window.__usb.failClaim = true;
  const r = await M.HardwareManager.openDrawer();
  window.__usb.failClaim = false;
  return r;
});
ok("claim failure explains the Windows driver / QZ Tray fix", !fail.ok && /QZ Tray/.test(fail.message), fail.message);
const pin5 = await page.evaluate(async () => {
  M.HardwareManager.setConfig("cashDrawer", { pin: 1 });
  await M.HardwareManager.openDrawer();
  M.HardwareManager.setConfig("cashDrawer", { pin: 0 });
  return window.__usb.out.slice(-1)[0];
});
ok("pin-5 drawer setting sends m=1", pin5[2] === 1);
const sameAsReceipt = await page.evaluate(async () => {
  M.HardwareManager.setConfig("cashDrawer", { connectionType: "same-as-receipt" });
  const r = await M.HardwareManager.openDrawer();
  M.HardwareManager.setConfig("cashDrawer", { connectionType: "usb" });
  return r;
});
ok("drawer 'same as receipt' with browser printing gives a clear reason", !sameAsReceipt.ok && /browser print dialog/.test(sameAsReceipt.message), sameAsReceipt.message);

// ---- Drawer over serial, remembered port
const serialKick = await page.evaluate(async () => {
  window.__nextPort = 1;
  await M.CashDrawer.connectSerialDrawer();
  M.HardwareManager.setConfig("cashDrawer", { connectionType: "serial", serial: { baudRate: 19200 } });
  const r = await M.HardwareManager.openDrawer();
  M.HardwareManager.setConfig("cashDrawer", { connectionType: "usb" });
  return { r, w0: window.__ports[0].writes.length, w1: window.__ports[1].writes.slice(-1)[0], baud: window.__ports[1].opts.baudRate, closes: window.__ports[1].closes };
});
ok("drawer over serial uses the chosen (2nd) port at 19200 and closes it", serialKick.r.ok && serialKick.w0 === 0 && serialKick.w1?.[1] === 112 && serialKick.baud === 19200 && serialKick.closes === 1, JSON.stringify(serialKick));

// ---- ESC/POS receipt
const esc = await page.evaluate(() => {
  const sale = { id: "S1", receiptNo: "R-0001", createdAt: Date.now(), cashierName: "Ann", lines: [{ qty: 2, name: "Very long product name that must wrap onto two lines", price: 1.5 }], subtotal: 3, total: 3, paymentMethod: "split", splits: [{ method: "cash", amount: 1 }, { method: "card", amount: 2 }] };
  const b = M.EscPos.buildReceiptEscPos(sale, { paperWidth: "58mm", companyName: "Shop Café" });
  const text = new TextDecoder("latin1").decode(b);
  const lines = text.split("\n").map((l) => l.replace(/[\x00-\x1f]/g, "").replace(/^(\x1b.|\x1d.)+/g, ""));
  return { start: [b[0], b[1]], cut: Array.from(b.slice(-3)), hasCafe: text.includes("Shop Caf?"), hasCash: text.includes("CASH"), hasCard: text.includes("CARD"), allAscii: Array.from(b).every((x) => x < 128), maxPlain: Math.max(...text.split("\n").filter((l) => !/[\x1b\x1d]/.test(l)).map((l) => l.length)) };
});
ok("ESC/POS receipt: init, partial cut, ASCII only, split parts listed", esc.start[0] === 27 && esc.start[1] === 64 && esc.cut[0] === 29 && esc.cut[1] === 86 && esc.allAscii && esc.hasCafe && esc.hasCash && esc.hasCard, JSON.stringify(esc));
ok("ESC/POS 58mm lines fit 32 columns", esc.maxPlain <= 32, `longest=${esc.maxPlain}`);

// ---- ESC/POS receipt printed via serial transport
const escSerial = await page.evaluate(async () => {
  window.__nextPort = 0;
  await M.SerialPorts.requestPort("receipt");
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-serial", serial: { baudRate: 38400 } });
  await M.Print.printTestReceipt({ paperWidth: "80mm", companyName: "Shop" });
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "browser" });
  const w = window.__ports[0].writes.slice(-1)[0];
  return { len: w?.length, first: w?.slice(0, 2), baud: window.__ports[0].opts.baudRate };
});
ok("test slip goes to the serial receipt printer as ESC/POS", escSerial.len > 50 && escSerial.first[0] === 27 && escSerial.baud === 38400, JSON.stringify(escSerial));

// ---- Scale parsing
const frames = await page.evaluate(() => {
  const P = (l, o = {}) => M.Scale.parseFrame(l, o);
  return {
    st: P("ST,GS,+001.234kg"), us: P("US,GS,+001.250kg"), noflag: P("+  12.34 g"),
    lb: P("ST,GS,  2.000 lb"), plain: P("1.500", { protocol: "plain-number", unit: "kg" }),
    toledo: P("\u000200.750".replace(/[\x00-\x08]/g, ""), { protocol: "toledo-8217" }),
    custom: P("W=0.456", { protocol: "custom", customRegex: "W=(\\d+\\.\\d+)", unit: "kg" }),
    cmd: Array.from(M.Scale.parseCommand("W\\r\\x05")),
  };
});
ok("scale frame ST → stable, 1234 g", frames.st.grams === 1234 && frames.st.flagStable === true);
ok("scale frame US → unstable", frames.us.flagStable === false);
ok("frame without ST/US falls back to debounce (flag null)", frames.noflag.flagStable === null && frames.noflag.grams === 12.34);
ok("lb frames convert to grams", Math.abs(frames.lb.grams - 907.18) < 0.1, String(frames.lb.grams));
ok("plain / Toledo / custom regex presets parse", frames.plain.grams === 1500 && frames.toledo.grams === 750 && Math.abs(frames.custom.grams - 456) < 1e-9, JSON.stringify([frames.plain, frames.toledo, frames.custom]));
ok("poll command escapes → bytes", JSON.stringify(frames.cmd) === "[87,13,5]", JSON.stringify(frames.cmd));

// ---- Scale streaming: remembered port, line settings, polling, ETX frames, stop closes
const stream = await page.evaluate(async () => {
  window.__nextPort = 1;
  await M.Scale.connectScale();
  const port = window.__ports[1];
  port.writes = [];
  const readings = [];
  port.onWrite = () => port.emit("\u000200.750\u0003");
  const stop = await M.Scale.streamWeight((r) => readings.push(r), { protocol: "toledo-8217", pollIntervalMs: 100, stableWindowMs: 250, serial: { baudRate: 4800, dataBits: 7, parity: "even" } });
  await new Promise((r) => setTimeout(r, 600));
  const opts = port.opts;
  await stop();
  port.onWrite = null;
  const closedAfterStop = port.readable === null;
  return { n: readings.length, last: readings.slice(-1)[0], polls: port.writes.length, opts, closedAfterStop, firstStable: readings[0]?.stable };
});
ok("scale uses the port chosen for it, with 4800/7/even", stream.opts.baudRate === 4800 && stream.opts.dataBits === 7 && stream.opts.parity === "even", JSON.stringify(stream.opts));
ok("poll-mode scale is polled and answers are read (ETX-terminated)", stream.polls >= 3 && stream.n >= 3 && stream.last.grams === 750, JSON.stringify({ polls: stream.polls, n: stream.n }));
ok("no-flag readings become stable after the window", stream.firstStable === false && stream.last.stable === true);
ok("stop() closes the scale port", stream.closedAfterStop);

const stable = await page.evaluate(async () => {
  const port = window.__ports[1];
  const p = M.Scale.readStableWeight({ protocol: "generic-ascii", timeoutMs: 3000 });
  await new Promise((r) => setTimeout(r, 50));
  port.emit("US,GS,+001.100kg\r\n");
  port.emit("ST,GS,+001.200kg\r\n");
  const r = await p;
  await new Promise((res) => setTimeout(res, 20));
  return { grams: r.grams, closed: port.readable === null };
});
ok("readStableWeight returns first stable reading and closes the port", stable.grams === 1200 && stable.closed, JSON.stringify(stable));

const reopen = await page.evaluate(async () => {
  const s1 = await M.Scale.streamWeight(() => {}, {});
  let err = null;
  let s2 = null;
  try { s2 = await M.Scale.streamWeight(() => {}, {}); } catch (e) { err = e.message; }
  await s2?.();
  await s1();
  return { err, closed: window.__ports[1].readable === null };
});
ok("opening a second stream stops the first instead of 'port already open'", reopen.err === null && reopen.closed, JSON.stringify(reopen));

// ---- Weight barcode layouts
const wb = await page.evaluate(() => {
  const cfg = { enabled: true, preset: "plu4-weight5-grams", prefixes: ["21"] };
  const code = M.WB.encodeWeightBarcode("4011", 1234, cfg);
  return { code, valid: M.WB.isValidEan13(code), dec: M.WB.decodeWeightBarcode(code, cfg) };
});
ok("plu4 layout round-trips with a valid EAN-13 check digit", wb.valid && wb.dec.pluCode === "4011" && wb.dec.grams === 1234, JSON.stringify(wb));

// ---- Scanner: wedge speed detection
await page.evaluate(() => {
  window.__wedge = [];
  window.__offWedge = M.Barcode.attachWedge(document.getElementById("search"), (code, meta) => window.__wedge.push({ code, fromScanner: meta.fromScanner }), { prefix: "P" });
});
await page.click("#search");
await page.keyboard.type("P9555012345678", { delay: 8 });
await page.keyboard.press("Enter");
await page.keyboard.type("milo", { delay: 150 });
await page.keyboard.press("Enter");
const wedge = await page.evaluate(() => window.__wedge);
ok("wedge: fast input flagged as scanner, prefix stripped", wedge[0]?.code === "9555012345678" && wedge[0]?.fromScanner === true, JSON.stringify(wedge[0]));
ok("wedge: slow typing not flagged as scanner", wedge[1]?.code === "milo" && wedge[1]?.fromScanner === false, JSON.stringify(wedge[1]));

// ---- Scanner: page-wide capture from another field
await page.evaluate(() => {
  window.__global = [];
  window.__offGlobal = M.Barcode.attachGlobalScanner((code) => window.__global.push(code), { skipEl: () => document.getElementById("search") });
});
await page.click("#qty");
await page.keyboard.press("End");
await page.keyboard.type("9555012345678", { delay: 8 });
await page.keyboard.press("Enter");
const g1 = await page.evaluate(() => ({ codes: window.__global.slice(), qty: document.getElementById("qty").value }));
ok("scan while a quantity box has focus reaches onScan", g1.codes[0] === "9555012345678", JSON.stringify(g1.codes));
ok("the quantity box is restored to its old value", g1.qty === "2", g1.qty);
await page.click("#qty");
await page.keyboard.type("5", { delay: 200 });
await page.keyboard.press("Enter");
const g2 = await page.evaluate(() => ({ n: window.__global.length, qty: document.getElementById("qty").value }));
ok("normal typing in a field is left alone", g2.n === 1 && g2.qty === "25", JSON.stringify(g2));
await page.click("#search");
await page.keyboard.type("12345678", { delay: 8 });
await page.keyboard.press("Enter");
const g3 = await page.evaluate(() => window.__global.length);
ok("global catcher ignores the search box (its own handler takes it)", g3 === 1);

// ---- Browser printing in-page (works on Android), offline barcode/QR
const printed = await page.evaluate(async () => {
  let printCalls = 0;
  const snaps = [];
  const origPrint = window.print;
  window.print = () => {
    printCalls++;
    const root = document.getElementById("rspos-print-root");
    const style = document.getElementById("rspos-print-style");
    snaps.push((style?.textContent || "") + (root?.innerHTML || ""));
  };
  const opened = [];
  const origOpen = window.open; window.open = (...a) => { opened.push(a); return null; };
  const iframesBefore = document.querySelectorAll("iframe").length;
  await M.Print.printTestReceipt({ paperWidth: "58mm" });
  await M.Print.printBarcodeLabels({ name: "Apple", barcode: "2004011012340", price: 3.2, unit: "kg" }, 3, "Shop", { sizeMm: "40x30" });
  await M.Print.printCustomerLabels([{ name: "Ali", qrCode: "CUST-1" }], "Shop");
  window.open = origOpen;
  window.print = origPrint;
  const [html1 = "", html2 = "", html3 = ""] = snaps;
  // App content hidden when printing, printout hidden on screen.
  const rootOnScreen = getComputedStyle(document.getElementById("rspos-print-root")).display;
  return {
    printCalls, popups: opened.length, iframes: document.querySelectorAll("iframe").length - iframesBefore, rootOnScreen,
    hidesApp: /@media print[\s\S]*body > \*:not\(#rspos-print-root\)[\s\S]*display: none !important/.test(html1),
    rollCss: /@page \{ margin: 0; \}/.test(html1) && /width: 48mm/.test(html1),
    receiptSvg: (html1.match(/<rect/g) || []).length,
    labelPage: /size: 40mm 30mm/.test(html2), labelCount: (html2.match(/class="price-tag"/g) || []).length,
    labelStyled: /\.price-tag \.pt-price/.test(html2), ean: (html2.match(/<rect/g) || []).length,
    qr: /<path|<rect/.test(html3),
  };
});
ok("browser printing prints from the page itself (Android-safe), no popup, no iframe", printed.printCalls === 3 && printed.popups === 0 && printed.iframes === 0 && printed.hidesApp && printed.rootOnScreen === "none", JSON.stringify({ calls: printed.printCalls, popups: printed.popups, iframes: printed.iframes, hidesApp: printed.hidesApp, rootOnScreen: printed.rootOnScreen }));
ok("receipt page CSS: no margins, 48mm printable width on 58mm paper", printed.rollCss);
ok("receipt barcode rendered inline (offline)", printed.receiptSvg > 10, String(printed.receiptSvg));
ok("labels: @page sized to 40x30mm, one label per page, styles included", printed.labelPage && printed.labelCount === 3 && printed.labelStyled, JSON.stringify(printed));
ok("label barcode rendered inline", printed.ean > 10);
ok("customer QR rendered inline (offline)", printed.qr);

// ---- Camera scanner reader loads locally and decodes
const detect = await page.evaluate(async () => {
  const Detector = await M.Barcode.loadBarcodeDetector();
  const JsBarcode = window.JsBarcode;
  const canvas = document.createElement("canvas");
  const code = "955501234567" + M.WB.ean13CheckDigit("955501234567");
  window.__ean = code;
  JsBarcode(canvas, code, { format: "EAN13", width: 3, height: 100, margin: 30, background: "#ffffff" });
  const det = new Detector({ formats: ["ean_13"] });
  const r = await det.detect(canvas);
  return { got: r.map((x) => x.rawValue), want: code };
});
ok("camera barcode reader (bundled wasm) decodes an EAN-13", detect.got[0] === detect.want, JSON.stringify(detect));

// ---- BLE custom preset parsing
const ble = await page.evaluate(() => {
  const p = M.BT.resolveBlePreset({ blePreset: "custom", bleCustomService: "ffe0", bleCustomCharacteristic: "0xFFE1", bleCustomFormat: "ascii", unit: "kg" });
  const enc = new TextEncoder().encode("ST,GS,+0.505kg");
  const r = p.parse(new DataView(enc.buffer));
  const p2 = M.BT.resolveBlePreset({ blePreset: "custom", bleCustomService: "ffe0", bleCustomCharacteristic: "ffe1", bleCustomFormat: "uint16le-g" });
  const r2 = p2.parse(new DataView(new Uint8Array([0xd2, 0x04]).buffer));
  const sig = M.BT.resolveBlePreset({}).parse(new DataView(new Uint8Array([0x00, 0xc8, 0x00]).buffer));
  return { svc: p.service, chr: p.characteristic, g: r.grams, st: r.stable, g2: r2.grams, sig: sig.grams };
});
ok("BLE custom UUIDs normalised; ascii + uint16 formats; SIG scale 200 units = 1000 g", ble.svc === 0xffe0 && ble.chr === 0xffe1 && Math.abs(ble.g - 505) < 1e-9 && ble.st === true && ble.g2 === 1234 && ble.sig === 1000, JSON.stringify(ble));

ok("no requests to external CDNs during any of the above", external.length === 0, external.join(", "));
await browser.close();
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
