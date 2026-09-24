// cashDrawer.js — opens the cash drawer by sending the ESC/POS drawer-kick
// pulse to the receipt printer the drawer is wired into (RJ11 "DK" port).
//
// The pulse can travel over any rawPrinter.js transport:
//   "usb"             — WebUSB to the printer (macOS/Linux/ChromeOS/Android;
//                       on Windows only if the printer uses the WinUSB driver)
//   "serial"          — Web Serial (RS-232 / virtual COM / Bluetooth SPP)
//   "qz"              — QZ Tray through the normal OS driver (best on Windows)
//   "same-as-receipt" — whatever direct connection the receipt printer uses
//
// kickDrawer() never throws: it resolves { ok, message } so a checkout can
// fire it without special-casing unsupported browsers or missing hardware.
import * as RawPrinter from "./rawPrinter.js";
import * as SerialPorts from "./serialPorts.js";
import * as Qz from "./qzTray.js";
import { drawerKickBytes } from "./escpos.js";

export const DRAWER_ROLE = "drawer";
const LEGACY_STORAGE_KEY = "rspos.cashDrawer.device";

// One-time move of the pre-transport WebUSB grant into rawPrinter's
// per-role memory, so a till connected before this update keeps working.
(function migrateLegacyGrant() {
  try {
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy && !RawPrinter.rememberedUsbDevice(DRAWER_ROLE)) {
      localStorage.setItem("rspos.usb." + DRAWER_ROLE, legacy);
    }
  } catch { /* storage unavailable */ }
})();

/** True when this browser can reach a drawer over `connectionType`. */
export function isSupported(connectionType = "usb") {
  if (connectionType === "qz") return true; // QZ Tray is a local app, reachable from any browser
  if (connectionType === "serial") return SerialPorts.isSupported();
  return RawPrinter.usbSupported();
}

/** Resolves the rawPrinter target a kick should go to, or null with a
 * reason when the configuration can't send one. */
export function resolveTarget(drawerCfg = {}, receiptCfg = {}) {
  const type = drawerCfg.connectionType === "printer-kick" ? "usb" : drawerCfg.connectionType;
  if (type === "same-as-receipt") {
    const target = RawPrinter.receiptTarget(receiptCfg);
    return target
      ? { target }
      : { reason: "The receipt printer uses the browser print dialog, which can't open a drawer — give the drawer (or the receipt printer) a direct connection in Settings → Hardware & Devices." };
  }
  if (type === "qz") {
    return drawerCfg.qzPrinter
      ? { target: { transport: "qz", printerName: drawerCfg.qzPrinter } }
      : { reason: "Choose the printer the drawer is wired to (QZ Tray)." };
  }
  if (type === "serial") return { target: { transport: "serial", role: DRAWER_ROLE, serial: drawerCfg.serial } };
  return { target: { transport: "usb", role: DRAWER_ROLE } };
}

/** Sends the drawer-kick pulse. Resolves { ok, message }; never throws. */
export async function kickDrawer(drawerCfg = {}, receiptCfg = {}) {
  try {
    const { target, reason } = resolveTarget(drawerCfg, receiptCfg);
    if (!target) return { ok: false, message: reason };
    if (!isSupported(target.transport === "usb" ? "usb" : target.transport)) {
      return { ok: false, message: target.transport === "serial" ? "This browser doesn't support Web Serial (use Chrome or Edge)." : "This browser doesn't support WebUSB (use Chrome or Edge)." };
    }
    await RawPrinter.sendRaw(target, drawerKickBytes(Number(drawerCfg.pin) || 0));
    return { ok: true, message: "Drawer opened." };
  } catch (e) {
    console.warn("Cash drawer kick failed:", e.message);
    return { ok: false, message: e.message || "Drawer kick failed." };
  }
}

/** Opens Chrome's USB picker (from a click) and remembers the device as
 * the drawer's printer. */
export async function connectUsbDrawer() {
  const device = await RawPrinter.requestUsbDevice(DRAWER_ROLE);
  return { vendorId: device.vendorId, productId: device.productId, name: device.productName || "Printer" };
}

/** Opens the serial-port picker (from a click) for the drawer's printer. */
export async function connectSerialDrawer() {
  return SerialPorts.requestPort(DRAWER_ROLE);
}

export function getAuthorizedDevices() {
  return RawPrinter.listUsbDevices(DRAWER_ROLE);
}

export function chooseDevice(device) {
  RawPrinter.rememberUsbDevice(DRAWER_ROLE, device);
}

export function onDeviceChange(cb) {
  const offUsb = RawPrinter.onUsbChange(cb);
  const offSerial = SerialPorts.onPortChange(cb);
  return () => { offUsb(); offSerial(); };
}

/** Connection check without opening the drawer — used by the device card
 * status. { ok, message }; never throws. */
export async function checkConnection(drawerCfg = {}, receiptCfg = {}) {
  try {
    return await probe(drawerCfg, receiptCfg);
  } catch (e) {
    return { ok: false, message: e.message || "Check failed." };
  }
}

async function probe(drawerCfg, receiptCfg) {
  const { target, reason } = resolveTarget(drawerCfg, receiptCfg);
  if (!target) return { ok: false, message: reason };
  if (target.transport === "qz") {
    const printers = await Qz.listPrinters();
    return printers.includes(target.printerName)
      ? { ok: true, message: `QZ Tray ready — drawer via "${target.printerName}".` }
      : { ok: false, message: `Printer "${target.printerName}" isn't installed on this computer.` };
  }
  if (target.transport === "serial") {
    if (!SerialPorts.isSupported()) return { ok: false, message: "This browser doesn't support Web Serial (use Chrome or Edge)." };
    const port = await SerialPorts.findPort(target.role);
    return port
      ? { ok: true, message: `Serial port ready (${SerialPorts.describePort(port)}).` }
      : { ok: false, message: "No serial port chosen for the drawer yet — use Configure." };
  }
  if (!RawPrinter.usbSupported()) return { ok: false, message: "This browser doesn't support WebUSB (use Chrome or Edge)." };
  const device = await RawPrinter.findUsbDevice(target.role);
  return device
    ? { ok: true, message: `USB printer ready: ${device.productName || "USB printer"}.` }
    : { ok: false, message: "No drawer printer connected yet — use Configure." };
}
