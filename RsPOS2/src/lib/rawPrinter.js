// rawPrinter.js — sends raw ESC/POS bytes to a receipt printer over one
// of three transports, so receipts and the cash-drawer pulse can reach a
// printer without the browser print dialog:
//
//   "usb"    — WebUSB, straight to the printer's USB bulk-OUT endpoint.
//              Works on macOS/Linux/ChromeOS/Android. On Windows the
//              printer must use the WinUSB driver (which stops normal
//              Windows printing to it) — use "qz" there instead.
//   "serial" — Web Serial: RS-232 printers, USB printers that install a
//              virtual COM port, and Bluetooth (SPP) printers paired in
//              the OS (they appear as a serial port).
//   "qz"     — QZ Tray helper app, through the printer's normal OS driver
//              (see qzTray.js). Recommended on Windows.
//   "ble"    — Bluetooth LE printers through Web Bluetooth (blePrinter.js).
//              The way to print from an Android phone/tablet.
//   "network"— Wi-Fi/Ethernet printers on port 9100, sent through QZ Tray
//              (browsers can't open raw network sockets themselves).
//   "epos"   — Epson Wi-Fi/LAN printers with ePOS-Print, straight from the
//              browser over HTTPS (eposPrinter.js). The way to print from
//              an iPad or iPhone.
//
// Every send for the same physical target is queued, so a drawer kick and
// a receipt fired back-to-back at one USB printer don't collide opening
// the same device.
import * as SerialPorts from "./serialPorts.js";
import * as Qz from "./qzTray.js";
import * as BlePrinter from "./blePrinter.js";
import * as Epos from "./eposPrinter.js";

const USB_KEY_PREFIX = "rspos.usb.";

export function usbSupported() {
  return typeof navigator !== "undefined" && !!navigator.usb;
}

// ---- USB device memory (per role) ------------------------------------

export function rememberUsbDevice(role, device) {
  try {
    localStorage.setItem(USB_KEY_PREFIX + role, JSON.stringify({
      vendorId: device.vendorId, productId: device.productId, serialNumber: device.serialNumber || null,
    }));
  } catch { /* storage unavailable — re-prompt next time */ }
}

export function rememberedUsbDevice(role) {
  try { return JSON.parse(localStorage.getItem(USB_KEY_PREFIX + role) || "null"); } catch { return null; }
}

function matchesUsb(d, want) {
  return d.vendorId === want.vendorId && d.productId === want.productId
    && (!want.serialNumber || d.serialNumber === want.serialNumber);
}

/** The USB device chosen for `role`, or the only authorized device when
 * exactly one exists. Null rather than guessing between several. */
export async function findUsbDevice(role) {
  if (!usbSupported()) return null;
  const devices = await navigator.usb.getDevices();
  const want = rememberedUsbDevice(role);
  if (want) {
    const match = devices.find((d) => matchesUsb(d, want));
    if (match) return match;
  }
  return devices.length === 1 ? devices[0] : null;
}

export async function listUsbDevices(role) {
  if (!usbSupported()) return [];
  const want = rememberedUsbDevice(role);
  const devices = await navigator.usb.getDevices();
  return devices.map((d) => ({
    device: d,
    vendorId: d.vendorId,
    productId: d.productId,
    name: d.productName || `USB device ${d.vendorId?.toString(16)}:${d.productId?.toString(16)}`,
    isRemembered: !!want && matchesUsb(d, want),
  }));
}

/** Opens Chrome's USB picker (must run from a click), checks the chosen
 * device really has a printer-style OUT endpoint, and remembers it. */
export async function requestUsbDevice(role) {
  if (!usbSupported()) throw new Error("This browser doesn't support WebUSB (use Chrome or Edge).");
  const device = await navigator.usb.requestDevice({ filters: [] });
  await withUsbDevice(device, async () => {});
  rememberUsbDevice(role, device);
  return device;
}

export function onUsbChange(cb) {
  if (!usbSupported()) return () => {};
  const onConnect = (e) => cb("connect", e.device);
  const onDisconnect = (e) => cb("disconnect", e.device);
  navigator.usb.addEventListener("connect", onConnect);
  navigator.usb.addEventListener("disconnect", onDisconnect);
  return () => {
    navigator.usb.removeEventListener("connect", onConnect);
    navigator.usb.removeEventListener("disconnect", onDisconnect);
  };
}

function findOutEndpoint(device) {
  const cfg = device.configuration || device.configurations?.[0];
  let fallback = null;
  for (const iface of cfg?.interfaces || []) {
    for (const alt of iface.alternates) {
      const out = alt.endpoints?.find((e) => e.direction === "out" && e.type === "bulk")
        || alt.endpoints?.find((e) => e.direction === "out");
      if (!out) continue;
      const hit = { interfaceNumber: iface.interfaceNumber, alternateSetting: alt.alternateSetting, endpoint: out.endpointNumber };
      if (alt.interfaceClass === 7) return hit; // USB printer class
      if (!fallback) fallback = hit;
    }
  }
  return fallback;
}

async function withUsbDevice(device, fn) {
  const wasOpen = device.opened;
  try {
    if (!wasOpen) await device.open();
    if (device.configuration === null) await device.selectConfiguration(1);
    const target = findOutEndpoint(device);
    if (!target) throw new Error("This USB device has no printer output endpoint — pick the receipt printer itself.");
    try {
      await device.claimInterface(target.interfaceNumber);
    } catch (e) {
      throw new Error(
        "Couldn't take control of the USB printer — another program or the operating system's printer driver is using it. "
        + "On Windows, use the QZ Tray connection instead (see HARDWARE_SETUP.md). "
        + `(${e.message})`
      );
    }
    if (target.alternateSetting) await device.selectAlternateInterface(target.interfaceNumber, target.alternateSetting);
    try {
      return await fn(device, target.endpoint);
    } finally {
      try { await device.releaseInterface(target.interfaceNumber); } catch { /* already released */ }
    }
  } finally {
    if (!wasOpen) { try { await device.close(); } catch { /* already closed */ } }
  }
}

// ---- Per-target send queue -------------------------------------------

const queues = new Map();
function enqueue(key, job) {
  const prev = queues.get(key) || Promise.resolve();
  const next = prev.then(job);
  // The queue's tail never rejects (the caller gets `next` and handles its
  // error) — otherwise every failed send would also surface as an
  // unhandled rejection.
  const tail = next.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return next;
}

// ---- Public send -------------------------------------------------------

/**
 * Sends `bytes` using `target`:
 *   { transport: "usb",    role }                       — remembered USB device for role
 *   { transport: "serial", role, serial: {baudRate...} } — remembered serial port for role
 *   { transport: "qz",     printerName }
 *   { transport: "epos",   host, deviceId, https }       — Epson ePOS-Print over Wi-Fi
 * Throws with a readable message on failure.
 */
export async function sendRaw(target, bytes) {
  const t = target?.transport;
  if (t === "qz") {
    return enqueue(`qz:${target.printerName}`, () => Qz.printRaw(target.printerName, bytes));
  }
  if (t === "ble") {
    return enqueue(`ble:${target.role}`, () => BlePrinter.sendToPrinter(target.role, bytes));
  }
  if (t === "network") {
    if (!target.host) throw new Error("Enter the network printer's IP address in Settings → Hardware & Devices.");
    return enqueue(`net:${target.host}:${target.port}`, () => Qz.printRawNetwork(target.host, target.port || 9100, bytes));
  }
  if (t === "epos") {
    const host = Epos.cleanHost(target.host);
    if (!host) throw new Error("Enter the Wi-Fi printer's IP address in Settings → Hardware & Devices.");
    return enqueue(`epos:${host}`, () => Epos.send(target, bytes));
  }
  if (t === "usb") {
    const device = await findUsbDevice(target.role);
    if (!device) throw new Error("No USB printer connected — use Settings → Hardware & Devices to connect one.");
    return enqueue(`usb:${device.vendorId}:${device.productId}:${device.serialNumber || ""}`, () =>
      withUsbDevice(device, async (d, endpoint) => {
        // Chunked: some printers stall on very large single transfers.
        for (let i = 0; i < bytes.length; i += 4096) {
          await d.transferOut(endpoint, bytes.slice(i, i + 4096));
        }
      }));
  }
  if (t === "serial") {
    const port = await SerialPorts.findPort(target.role);
    if (!port) throw new Error("No serial printer connected — use Settings → Hardware & Devices to connect one.");
    return enqueue(`serial:${target.role}`, async () => {
      const alreadyOpen = !!port.writable;
      if (!alreadyOpen) await port.open(SerialPorts.openOptions(target.serial));
      const writer = port.writable.getWriter();
      try {
        await writer.write(bytes);
      } finally {
        writer.releaseLock();
        if (!alreadyOpen) { try { await port.close(); } catch { /* ignore */ } }
      }
    });
  }
  throw new Error(`Unknown printer connection "${t}".`);
}

/** The raw-bytes target for the receipt printer's configured connection,
 * or null when it prints through the browser dialog (HTML, not bytes). */
export function receiptTarget(receiptCfg = {}) {
  const t = receiptCfg.connectionType;
  if (t === "qz") return receiptCfg.qzPrinter ? { transport: "qz", printerName: receiptCfg.qzPrinter } : null;
  if (t === "escpos-usb") return { transport: "usb", role: "receipt" };
  if (t === "escpos-serial") return { transport: "serial", role: "receipt", serial: receiptCfg.serial };
  if (t === "escpos-ble") return { transport: "ble", role: "receipt" };
  if (t === "escpos-epos") return { transport: "epos", host: (receiptCfg.networkHost || "").trim(), deviceId: receiptCfg.eposDeviceId || Epos.DEFAULT_DEVICE_ID, https: receiptCfg.eposHttps !== false };
  if (t === "escpos-network") return { transport: "network", host: (receiptCfg.networkHost || "").trim(), port: Number(receiptCfg.networkPort) || 9100 };
  return null;
}

// ---- Real connection checks (no paper used) ---------------------------

/** Opens and claims the USB printer for `role` without printing — proves
 * the browser can actually write to it (not just that permission exists).
 * Resolves { ok, message }. */
export async function checkUsb(role) {
  if (!usbSupported()) return { ok: false, message: "This browser can't use USB printers directly (use Chrome or Edge on a computer or Android)." };
  const device = await findUsbDevice(role);
  if (!device) {
    return rememberedUsbDevice(role)
      ? { ok: false, message: "The USB printer isn't plugged in (or is switched off)." }
      : { ok: false, message: "No USB printer chosen yet — use Configure → Choose USB printer." };
  }
  try {
    await enqueue(`usb:${device.vendorId}:${device.productId}:${device.serialNumber || ""}`, () => withUsbDevice(device, async () => {}));
    return { ok: true, message: `USB printer "${device.productName || "USB printer"}" is connected and ready.` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

/** Opens the serial port for `role` with its line settings and closes it
 * again — catches "port busy" (another program has it) and unplugged
 * Bluetooth/USB-serial adapters. Resolves { ok, message }. */
export async function checkSerial(role, serialCfg) {
  if (!SerialPorts.isSupported()) return { ok: false, message: "This browser can't use serial/COM ports (use Chrome or Edge on a computer)." };
  const port = await SerialPorts.findPort(role);
  if (!port) return { ok: false, message: "No serial/COM port chosen yet — use Configure → Choose port." };
  if (port.writable) return { ok: true, message: `Serial port ready (${SerialPorts.describePort(port)}).` };
  try {
    await enqueue(`serial:${role}`, async () => {
      await port.open(SerialPorts.openOptions(serialCfg));
      try { await port.close(); } catch { /* ignore */ }
    });
    return { ok: true, message: `Serial port ready (${SerialPorts.describePort(port)}).` };
  } catch (e) {
    return { ok: false, message: `Couldn't open the serial port — is the device on, and not in use by another program? (${e.message})` };
  }
}
