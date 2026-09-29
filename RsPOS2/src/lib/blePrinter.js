// blePrinter.js — ESC/POS printing to Bluetooth Low Energy (BLE) thermal
// printers through Web Bluetooth. Works in Chrome on Android and on
// Windows/macOS/ChromeOS — the way to print from a phone or tablet
// without any helper app.
//
// Most portable/desktop 58mm and 80mm thermal printers sold for mobile POS
// (Xprinter, Goojprt, MTP-II, Rongta, Munbyn, HPRT, Sunmi-style clones…)
// expose a BLE "serial" service with a writable characteristic that
// accepts raw ESC/POS. The service UUID differs by chipset, so the common
// ones are listed below and the first writable characteristic found is
// used. Printers that only do classic Bluetooth (SPP) aren't visible to
// Web Bluetooth — on Windows pair them in Settings and use the "Serial /
// COM" connection instead.
//
// The GATT connection is kept open between receipts (connecting takes a
// second or two) and re-established automatically if it dropped.

const KNOWN_PRINTER_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb", // most generic ESC/POS BLE printers (char 2af1)
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // Xprinter / many Chinese thermal modules
  "49535343-fe7d-4ae5-8fa9-9fafd205e455", // Microchip/ISSC transparent UART (Rongta, HPRT…)
  "0000ff00-0000-1000-8000-00805f9b34fb", // generic UART (char ff02)
  "0000ffe0-0000-1000-8000-00805f9b34fb", // HM-10 style UART (char ffe1)
  "0000fff0-0000-1000-8000-00805f9b34fb", // generic UART (char fff2)
];

const KEY_PREFIX = "rspos.ble.";

export function isSupported() {
  return typeof navigator !== "undefined" && !!navigator.bluetooth;
}

function remember(role, device) {
  try { localStorage.setItem(KEY_PREFIX + role, JSON.stringify({ id: device.id, name: device.name || "" })); } catch { /* storage unavailable */ }
}

export function rememberedDevice(role) {
  try { return JSON.parse(localStorage.getItem(KEY_PREFIX + role) || "null"); } catch { return null; }
}

// Devices picked this session (getDevices() isn't available everywhere, so
// keep the object itself too).
const sessionDevices = new Map();
// Open write characteristic per device id.
const links = new Map();

/** Opens the browser's Bluetooth picker listing every nearby device (many
 * printers don't advertise their print service, so filtering by service
 * would hide them) and remembers the choice for `role`. Must run from a
 * click. */
export async function pairPrinter(role) {
  if (!isSupported()) throw new Error("This browser can't use Bluetooth printers (use Chrome on Android, Windows or macOS).");
  const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: KNOWN_PRINTER_SERVICES });
  sessionDevices.set(device.id, device);
  remember(role, device);
  await linkFor(device); // prove it's a printer we can write to
  return { id: device.id, name: device.name || "Bluetooth printer" };
}

/** The remembered printer for `role`, if this browser can still reach it
 * without a new picker (this session, or a permission Chrome kept). */
export async function findPrinter(role) {
  const want = rememberedDevice(role);
  if (!want || !isSupported()) return null;
  if (sessionDevices.has(want.id)) return sessionDevices.get(want.id);
  if (typeof navigator.bluetooth.getDevices === "function") {
    try {
      const devices = await navigator.bluetooth.getDevices();
      const d = devices.find((x) => x.id === want.id);
      if (d) { sessionDevices.set(d.id, d); return d; }
    } catch { /* fall through */ }
  }
  return null;
}

async function linkFor(device) {
  const cached = links.get(device.id);
  if (cached && device.gatt?.connected) return cached;
  if (!device.gatt) throw new Error("That device isn't a Bluetooth LE printer.");
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  let characteristic = null;
  for (const uuid of KNOWN_PRINTER_SERVICES) {
    let service;
    try { service = await server.getPrimaryService(uuid); } catch { continue; }
    const chars = await service.getCharacteristics().catch(() => []);
    characteristic = chars.find((c) => c.properties.writeWithoutResponse) || chars.find((c) => c.properties.write) || null;
    if (characteristic) break;
  }
  if (!characteristic) {
    try { device.gatt.disconnect(); } catch { /* ignore */ }
    throw new Error(`"${device.name || "This device"}" doesn't offer a Bluetooth printing service. If it's a classic-Bluetooth printer, pair it in the phone/PC Bluetooth settings and use the Serial / COM connection (Windows) instead.`);
  }
  if (!links.has(device.id)) {
    device.addEventListener("gattserverdisconnected", () => links.delete(device.id));
  }
  links.set(device.id, characteristic);
  return characteristic;
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Sends raw ESC/POS bytes to the printer paired for `role`. */
export async function sendToPrinter(role, bytes) {
  const device = await findPrinter(role);
  if (!device) {
    const want = rememberedDevice(role);
    throw new Error(want
      ? `Reconnect the Bluetooth printer "${want.name || "printer"}" — Settings → Hardware & Devices → Configure → Connect (the browser needs this once per session).`
      : "No Bluetooth printer paired — Settings → Hardware & Devices → Receipt Printer → Configure.");
  }
  let characteristic;
  try {
    characteristic = await linkFor(device);
  } catch (e) {
    throw new Error(`Couldn't reach the Bluetooth printer — is it switched on and in range? (${e.message})`);
  }
  // Small chunks: many printers have tiny BLE buffers. Without-response
  // writes are much faster; pace them so the printer keeps up.
  const noResponse = characteristic.properties.writeWithoutResponse;
  const size = noResponse ? 100 : 180;
  for (let i = 0; i < bytes.length; i += size) {
    const chunk = bytes.slice(i, i + size);
    if (noResponse) {
      await characteristic.writeValueWithoutResponse(chunk);
      await pause(12);
    } else {
      await characteristic.writeValueWithResponse(chunk);
    }
  }
}

/** Connection check (no printing): can we reach the paired printer? */
export async function checkPrinter(role) {
  const want = rememberedDevice(role);
  if (!isSupported()) return { ok: false, message: "This browser can't use Bluetooth printers (use Chrome)." };
  if (!want) return { ok: false, message: "No Bluetooth printer paired yet — use Configure → Connect Bluetooth printer." };
  const device = await findPrinter(role);
  if (!device) return { ok: false, message: `"${want.name || "Printer"}" needs reconnecting in this browser session — Configure → Connect.` };
  try {
    await linkFor(device);
    return { ok: true, message: `Bluetooth printer "${device.name || want.name || "printer"}" is connected.` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}

export function forget(role) {
  const want = rememberedDevice(role);
  if (want) {
    const d = sessionDevices.get(want.id);
    try { d?.gatt?.disconnect(); } catch { /* ignore */ }
    links.delete(want.id);
  }
  try { localStorage.removeItem(KEY_PREFIX + role); } catch { /* ignore */ }
}
