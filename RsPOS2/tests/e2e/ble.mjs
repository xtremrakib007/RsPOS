import { chromium } from "playwright-core";
import { BASE, launchOpts } from "./lib.mjs";
const results = [];
const ok = (name, cond, extra = "") => { results.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); };
const browser = await chromium.launch(launchOpts);
const page = await browser.newPage();
page.on("pageerror", (e) => results.push("PAGEERROR " + e.message));
await page.addInitScript(() => {
  // Fake BLE printer: advertises nothing, exposes the common 18f0 service with a
  // write-without-response characteristic. A second device (headphones) has no printer service.
  function makeDevice(id, name, services) {
    const dev = {
      id, name, listeners: {}, connects: 0,
      addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
      gatt: {
        connected: false,
        async connect() { dev.connects++; if (dev.off) throw new DOMException("Connection failed", "NetworkError"); this.connected = true; return this; },
        disconnect() { this.connected = false; (dev.listeners.gattserverdisconnected || []).forEach((f) => f()); },
        async getPrimaryService(uuid) {
          const svc = services[uuid];
          if (!svc) throw new DOMException("No Services matching UUID", "NotFoundError");
          return { async getCharacteristics() { return svc; } };
        },
      },
    };
    return dev;
  }
  const written = [];
  window.__bleWritten = written;
  const ch = {
    properties: { write: true, writeWithoutResponse: true },
    async writeValueWithoutResponse(chunk) { if (chunk.length > 100) throw new Error("chunk too big"); written.push(...chunk); },
    async writeValueWithResponse(chunk) { written.push(...chunk); },
  };
  const printer = makeDevice("PRN1", "MTP-II", { "000018f0-0000-1000-8000-00805f9b34fb": [{ properties: { notify: true } }, ch] });
  const headphones = makeDevice("HP1", "Headphones", {});
  window.__printer = printer;
  window.__pick = printer;
  window.__lastRequest = null;
  let granted = sessionStorage.getItem("fakeGrant") ? [printer] : [];
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: {
    async requestDevice(opts) { window.__lastRequest = opts; granted.push(window.__pick); if (window.__pick === printer) sessionStorage.setItem("fakeGrant", "1"); return window.__pick; },
    async getDevices() { return granted; },
    async getAvailability() { return true; },
    addEventListener() {}, removeEventListener() {},
  } });
  window.__resetGrants = () => { granted = []; sessionStorage.removeItem("fakeGrant"); };
  window.__headphones = headphones;
  const dev = {
    vendorId: 0x0fe6, productId: 0x811e, productName: "POS-80", serialNumber: "", opened: false, out: [], failClaim: false,
    configuration: { interfaces: [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 7, endpoints: [{ direction: "out", type: "bulk", endpointNumber: 1 }] }] }] },
    async open() { this.opened = true; }, async close() { this.opened = false; },
    async selectConfiguration() {}, async selectAlternateInterface() {},
    async claimInterface() { if (this.failClaim) throw new DOMException("Unable to claim interface.", "NetworkError"); },
    async releaseInterface() {}, async transferOut(ep, d) { this.out.push(...d); return { status: "ok" }; },
  };
  window.__usb = dev;
  Object.defineProperty(navigator, "usb", { configurable: true, value: { getDevices: async () => [dev], requestDevice: async () => dev, addEventListener() {}, removeEventListener() {} } });
  const port = { info: { usbVendorId: 0x067b, usbProductId: 0x2303 }, getInfo() { return this.info; }, readable: null, writable: null, busy: false, opens: 0,
    async open() { if (this.busy) throw new DOMException("Failed to open serial port.", "NetworkError"); this.opens++; this.readable = {}; this.writable = new WritableStream({}); },
    async close() { this.readable = null; this.writable = null; } };
  window.__port = port;
  Object.defineProperty(navigator, "serial", { configurable: true, value: { getPorts: async () => [port], requestPort: async () => port, addEventListener() {}, removeEventListener() {} } });
  // Pretend an older version stored "connected" for browser print + scanner.
  localStorage.setItem("rspos.hardware.status", JSON.stringify({ receiptPrinter: "connected", scanner: "connected" }));
});
await page.goto(BASE + "/tests/fixtures/hwtest.html");
await page.waitForFunction(() => window.ready === true, null, { timeout: 30000 });

// ---- honest statuses
const st = await page.evaluate(async () => {
  const H = M.HardwareManager;
  const before = { r: H.getStatus("receiptPrinter"), s: H.getStatus("scanner") };
  const t = await H.testDevice("receiptPrinter");
  const sc = await H.testDevice("scanner");
  const afterScanTest = H.getStatus("scanner");
  H.markScannerSeen();
  const sc2 = await H.testDevice("scanner");
  return { before, r: H.getStatus("receiptPrinter"), rMsg: t.message, sc, afterScanTest, sc2, s2: H.getStatus("scanner") };
});
ok("old 'connected' for browser print is corrected to 'manual'", st.before.r === "manual", st.before.r);
ok("old 'connected' for an unseen scanner is corrected to 'ready'", st.before.s === "ready", st.before.s);
ok("browser print test does not claim a connected printer", st.r === "manual" && /print dialog/i.test(st.rMsg), st.r);
ok("scanner test fails honestly until a scan arrives", !st.sc.ok && st.afterScanTest === "ready", st.sc.message);
ok("scanner shows connected after a real scan", st.sc2.ok && st.s2 === "connected");

// ---- BLE printer
const ble = await page.evaluate(async () => {
  const r = await M.Ble.pairPrinter("receipt");
  const req = window.__lastRequest;
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-ble" });
  const chk = await M.HardwareManager.testDevice("receiptPrinter");
  await M.Print.printTestReceipt({ paperWidth: "58mm" });
  const bytes = window.__bleWritten.slice();
  return { r, acceptAll: req.acceptAllDevices === true, services: req.optionalServices?.length, chk, status: M.HardwareManager.getStatus("receiptPrinter"), n: bytes.length, start: bytes.slice(0, 2), connects: window.__printer.connects };
});
ok("BLE picker lists all devices (printers often don't advertise) with printer services allowed", ble.acceptAll && ble.services >= 6, JSON.stringify(ble.r));
ok("BLE printer check really connects and reports Connected", ble.chk.ok && ble.status === "connected", ble.chk.message);
ok("test receipt goes to the BLE printer as ESC/POS in ≤100-byte chunks", ble.n > 200 && ble.start[0] === 27 && ble.start[1] === 64, `${ble.n} bytes`);
ok("GATT link is reused between prints", ble.connects === 1, String(ble.connects));

const ble2 = await page.evaluate(async () => {
  window.__bleWritten.length = 0;
  M.HardwareManager.setConfig("cashDrawer", { connectionType: "same-as-receipt" });
  const kick = await M.HardwareManager.openDrawer();
  const kickBytes = window.__bleWritten.slice();
  // printer switched off → link drops → next print gives a readable error
  window.__printer.off = true;
  window.__printer.gatt.disconnect();
  let err = null;
  try { await M.Print.printTestReceipt({ paperWidth: "80mm" }); } catch (e) { err = e.message; }
  const chk = await M.HardwareManager.testDevice("receiptPrinter");
  // back on → works again without re-pairing
  window.__printer.off = false;
  window.__bleWritten.length = 0;
  await M.Print.printTestReceipt({ paperWidth: "80mm" });
  const again = window.__bleWritten.length;
  // new session: page reload loses the object; getDevices() gives it back
  return { kick, kickBytes, err, chk, status: M.HardwareManager.getStatus("receiptPrinter"), again };
});
ok("drawer 'same as receipt' kicks through the BLE printer", ble2.kick.ok && JSON.stringify(ble2.kickBytes) === "[27,112,0,25,250]", JSON.stringify(ble2.kickBytes));
ok("printer switched off → clear error, status Disconnected", /switched on and in range/.test(ble2.err || "") && !ble2.chk.ok && ble2.status === "disconnected", ble2.err);
ok("printer back on → prints again without re-pairing", ble2.again > 200, String(ble2.again));

await page.reload();
await page.waitForFunction(() => window.ready === true);
let ble3 = await page.evaluate(async () => {
  const chk = await M.HardwareManager.testDevice("receiptPrinter");
  window.__resetGrants();
  return { chk };
});
await page.reload();
await page.waitForFunction(() => window.ready === true);
Object.assign(ble3, await page.evaluate(async () => {
  const chk2 = await M.Ble.checkPrinter("receipt");
  window.__pick = window.__headphones;
  let err = null;
  try { await M.Ble.pairPrinter("drawer"); } catch (e) { err = e.message; }
  return { chk2, err };
}));
ok("after reload the remembered BLE printer reconnects (permission kept)", ble3.chk.ok, ble3.chk.message);
ok("without a kept permission it asks to reconnect (not a fake Connected)", !ble3.chk2.ok && /reconnecting/.test(ble3.chk2.message), ble3.chk2.message);
ok("picking a non-printer explains why", /doesn't offer a Bluetooth printing service/.test(ble3.err || ""), ble3.err);

// ---- network printer
const net = await page.evaluate(async () => {
  let sent = null, cfgArgs = null;
  const orig = { connect: M.Qz.connect };
  window.qz = undefined;
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-network", networkHost: "", networkPort: 9100 });
  const empty = await M.HardwareManager.testDevice("receiptPrinter");
  let emptyErr = null;
  try { await M.Print.printTestReceipt({}); } catch (e) { emptyErr = e.message; }
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-network", networkHost: " 192.168.1.50 ", networkPort: 9100 });
  const target = M.RawPrinter.receiptTarget(M.HardwareManager.getConfig("receiptPrinter"));
  return { empty, emptyErr, target, orig: !!orig.connect, sent, cfgArgs };
});
ok("network printer without an IP asks for one", !net.empty.ok && /IP address/.test(net.empty.message) && /IP address/.test(net.emptyErr || ""), net.emptyErr);
ok("network printer target is host:port (trimmed)", net.target?.transport === "network" && net.target.host === "192.168.1.50" && net.target.port === 9100, JSON.stringify(net.target));

// ---- real USB / serial checks
const real = await page.evaluate(async () => {
  M.RawPrinter.rememberUsbDevice("receipt", window.__usb);
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-usb" });
  const good = await M.HardwareManager.testDevice("receiptPrinter");
  window.__usb.failClaim = true;
  const bad = await M.HardwareManager.testDevice("receiptPrinter");
  const badStatus = M.HardwareManager.getStatus("receiptPrinter");
  window.__usb.failClaim = false;
  await M.SerialPorts.requestPort("receipt");
  M.HardwareManager.setConfig("receiptPrinter", { connectionType: "escpos-serial" });
  const sGood = await M.HardwareManager.testDevice("receiptPrinter");
  window.__port.busy = true;
  const sBad = await M.HardwareManager.testDevice("receiptPrinter");
  return { good, bad, badStatus, sGood, sBad, opens: window.__port.opens, stillOpen: !!window.__port.writable };
});
ok("USB check claims the printer for real", real.good.ok, real.good.message);
ok("USB held by the Windows driver shows Disconnected + the fix", !real.bad.ok && real.badStatus === "disconnected" && /QZ Tray/.test(real.bad.message), real.bad.message);
ok("serial check opens and closes the port", real.sGood.ok && real.opens === 1 && !real.stillOpen);
ok("busy COM port reported, not 'ready'", !real.sBad.ok && /in use by another program/.test(real.sBad.message), real.sBad.message);

console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
await browser.close();
