// cash-drawer.js — sends an ESC/POS drawer-kick pulse to a receipt printer
// over WebUSB, so the cash drawer wired into that printer pops open when a
// cash sale is confirmed.
//
// SCOPE: covers USB thermal printers that expose a standard USB printer-
// class interface (interface class 7) with a bulk OUT endpoint — this is
// the large majority of 58mm/80mm receipt printers (Epson TM-series,
// Xprinter, Gainscha, etc.) connected directly by USB cable. It does NOT
// cover network/Bluetooth printers or printers only reachable as a virtual
// serial port (those would need a WebSerial variant — kept out of scope,
// see MERGE_AND_UPGRADE_STATUS.md). Chromium-only: WebUSB doesn't exist in
// Safari/Firefox, so isSupported() lets callers skip silently there.
//
// WebUSB persists the user's device grant per browser profile+origin, so
// connect() only needs to run once per till (per browser). After that,
// getAuthorizedDevice() finds it again via navigator.usb.getDevices()
// with no prompt — that's what kick() uses on every sale.

const STORAGE_KEY = "rspos.cashDrawer.device";

// ESC p m t1 t2 — pulse pin m (0 = pin 2, the common drawer-kick pin) for
// t1*2ms on, t2*2ms off. 25/250 (~50ms/500ms) is the widely-used default.
const KICK_BYTES = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);

export function isSupported() {
  return typeof navigator !== "undefined" && !!navigator.usb;
}

function rememberDevice(device) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      vendorId: device.vendorId, productId: device.productId,
    }));
  } catch (e) { /* localStorage unavailable — just means we re-prompt via connect() next time */ }
}

function rememberedDevice() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) { return null; }
}

/** Finds the printer-class (or first bulk-OUT) interface + endpoint on an
 * already-open device, claiming the interface as a side effect. */
async function claimPrinterInterface(device) {
  const cfg = device.configuration || device.configurations?.[0];
  const interfaces = cfg?.interfaces || [];
  let target = null;
  for (const iface of interfaces) {
    const alt = iface.alternates.find((a) => a.interfaceClass === 7) || iface.alternates[0];
    const outEp = alt?.endpoints?.find((e) => e.direction === "out");
    if (alt?.interfaceClass === 7 && outEp) { target = { interfaceNumber: iface.interfaceNumber, endpoint: outEp.endpointNumber }; break; }
    if (!target && outEp) target = { interfaceNumber: iface.interfaceNumber, endpoint: outEp.endpointNumber }; // fallback if class isn't reported as 7
  }
  if (!target) throw new Error("No printer/USB-OUT interface found on this device");
  await device.claimInterface(target.interfaceNumber);
  return target.endpoint;
}

/** Opens a picker so the cashier selects the printer once. Call this from a
 * user-gesture handler (a click), not automatically. */
export async function connectDrawer() {
  if (!isSupported()) throw new Error("This browser doesn't support WebUSB (try Chrome or Edge)");
  const device = await navigator.usb.requestDevice({ filters: [] });
  await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  await claimPrinterInterface(device);
  rememberDevice(device);
  await device.close();
  return { vendorId: device.vendorId, productId: device.productId, name: device.productName || "Printer" };
}

/** Reconnects to a previously-authorized device without prompting. Returns
 * null if nothing has been connected yet on this browser/till. */
export async function getAuthorizedDevice() {
  if (!isSupported()) return null;
  const remembered = rememberedDevice();
  const devices = await navigator.usb.getDevices();
  if (!devices.length) return null;
  if (remembered) {
    const match = devices.find((d) => d.vendorId === remembered.vendorId && d.productId === remembered.productId);
    if (match) return match;
  }
  return devices[0];
}

/** Sends the drawer-kick pulse. Safe to call even when nothing is
 * connected/supported — resolves false instead of throwing, so a checkout
 * flow can fire this without special-casing unsupported browsers. */
export async function kickDrawer() {
  try {
    const device = await getAuthorizedDevice();
    if (!device) return false;
    await device.open();
    if (device.configuration === null) await device.selectConfiguration(1);
    const endpoint = await claimPrinterInterface(device);
    await device.transferOut(endpoint, KICK_BYTES);
    await device.close();
    return true;
  } catch (e) {
    console.warn("Cash drawer kick failed:", e.message);
    return false;
  }
}
