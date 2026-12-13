// hardwareManager.js — central Hardware Manager for RS POS.
//
// PRD section 7: "The POS application should communicate with hardware
// through this central Hardware Manager instead of putting device-specific
// logic throughout the application." This module is that layer. It does
// NOT talk to hardware itself — the existing/new device modules
// (cashDrawer.js, print.js, barcode.jsx, scale.js) still own the actual
// WebUSB/WebSerial/DOM calls, since each protocol is genuinely different.
// What this module owns instead:
//
//   1. Per-device CONFIG (connection type, label, paper size, prefix/
//      suffix, auto-open rules, ...) — one localStorage-backed record per
//      device type, read by both the device modules and the Settings UI.
//   2. Per-device STATUS ("connected" | "disconnected" | "unknown") with a
//      pub/sub so any component (device cards, POS topbar, Test Center)
//      re-renders live when a device connects/disconnects, without every
//      caller re-implementing its own polling.
//   3. A uniform testDevice(type) entry point the Test Center and each
//      device card's "Test" button both call, returning
//      { ok, message } so results render identically everywhere.
//
// Storage is per-browser/per-till (localStorage), matching how the
// existing cashDrawer.js already persists its WebUSB device grant — a
// till's hardware is physically attached to that till, not to a company
// or user account, so this deliberately does NOT go through
// TenantDB/Firestore. Nothing here blocks the POS from working when a
// device is unset or unavailable (SRS "Allow the POS to continue
// operating when optional hardware is disconnected").
import { useEffect, useState } from "react";
import * as CashDrawer from "./cashDrawer.js";
import * as Scale from "./scale.js";
import * as Bluetooth from "./bluetooth.js";
import * as RawPrinter from "./rawPrinter.js";
import * as SerialPorts from "./serialPorts.js";
import * as Qz from "./qzTray.js";
import * as BlePrinter from "./blePrinter.js";
import * as Epos from "./eposPrinter.js";

export const DEVICE_TYPES = ["scanner", "receiptPrinter", "cashDrawer", "labelPrinter", "scale"];

export const DEVICE_META = {
  scanner: { label: "Barcode Scanner", connectionTypes: ["keyboard-wedge"] },
  receiptPrinter: { label: "Receipt Printer", connectionTypes: ["browser", "escpos-ble", "escpos-usb", "escpos-serial", "qz", "escpos-network", "escpos-epos"] },
  cashDrawer: { label: "Cash Drawer", connectionTypes: ["same-as-receipt", "qz", "usb", "serial", "ble"] },
  labelPrinter: { label: "Barcode Label Printer", connectionTypes: ["browser", "qz"] },
  scale: { label: "Weighing Scale", connectionTypes: ["serial", "bluetooth"] },
};

/** Human-readable names for connection types, for device cards. */
export const CONNECTION_LABELS = {
  "keyboard-wedge": "USB / Bluetooth keyboard mode",
  browser: "Browser print",
  qz: "QZ Tray",
  "escpos-usb": "Direct USB (ESC/POS)",
  "escpos-serial": "Serial / COM / classic Bluetooth (ESC/POS)",
  "escpos-ble": "Bluetooth printer (ESC/POS)",
  "escpos-network": "Network / Wi-Fi printer (via QZ Tray)",
  "escpos-epos": "Wi-Fi printer — Epson ePOS (iPad, any browser)",
  ble: "Bluetooth printer",
  "same-as-receipt": "Through receipt printer",
  usb: "Direct USB",
  serial: "Serial / COM",
  bluetooth: "Bluetooth (BLE)",
};

const DEFAULT_SERIAL = { baudRate: 9600, dataBits: 8, parity: "none", stopBits: 1, flowControl: "none" };

const CONFIG_KEY = "rspos.hardware.config";
const STATUS_KEY = "rspos.hardware.status";

function defaultConfig() {
  return {
    scanner: {
      connectionType: "keyboard-wedge",
      label: "",
      prefix: "",
      suffix: "",
      dedupeMs: 800,        // ignore an identical code scanned again within this window
      autoLookup: true,     // look up product immediately after a scan
      addToCartOnScan: true,
      weightBarcode: {
        enabled: false,      // off by default — only relevant to stores with a deli/meat-counter scale+label printer
        preset: "plu5-weight5-grams",
        prefixes: ["20", "21"],
      },
    },
    receiptPrinter: {
      connectionType: "browser", // see DEVICE_META — browser dialog/kiosk, QZ Tray, or direct ESC/POS
      label: "",
      qzPrinter: "",                 // OS printer name when connectionType is "qz"
      serial: { ...DEFAULT_SERIAL }, // line settings when connectionType is "escpos-serial"
      networkHost: "",               // printer IP when connectionType is "escpos-network"
      networkPort: 9100,
      eposDeviceId: "local_printer", // Epson ePOS-Print device ID when connectionType is "escpos-epos"
      eposHttps: true,               // the app is https, so the printer must be reached over https
      // Matches CheckoutModal's existing always-print-immediately behavior
      // by default, so turning this feature on doesn't change anything
      // until an admin actually opts to disable it in Settings → Hardware.
      autoPrintAfterSale: true,
      // Paper width lives in the tenant's settings/company Firestore doc
      // (Settings → Printer & appearance), not here — it's receipt CONTENT
      // layout shared company-wide, not a per-till connection setting, so
      // this module deliberately doesn't duplicate it.
    },
    cashDrawer: {
      connectionType: "usb",
      label: "",
      qzPrinter: "",                 // printer the drawer is wired to, when connectionType is "qz"
      serial: { ...DEFAULT_SERIAL },
      pin: 0,                        // 0 = connector pin 2 (most drawers), 1 = pin 5
      openOnPaymentMethods: ["cash"], // never auto-opens for non-cash unless an admin adds more here
      restrictManualOpenToRoles: ["owner", "manager", "supervisor"],
    },
    labelPrinter: {
      connectionType: "browser",
      label: "",
      qzPrinter: "",
      labelSize: "40x30",   // mm
      template: "name-barcode-price",
    },
    scale: {
      connectionType: "serial",
      label: "",
      unit: "kg",
      protocol: "generic-ascii", // see scale.js PROTOCOL_PRESETS
      customRegex: "",           // protocol "custom": regex with the number in group 1, optional unit in group 2
      pollCommand: "",           // overrides the preset's poll command, e.g. "W" or "\\x05"; empty = preset default
      pollIntervalMs: 300,
      serial: { ...DEFAULT_SERIAL },
      stableThresholdG: 2,       // grams of wobble tolerated before "stable"
      stableWindowMs: 800,
      blePreset: "sig-weight-scale", // see bluetooth.js BLE_SCALE_PRESETS
      bleDeviceId: "",                // BluetoothDevice.id of the paired scale, once connectionType is "bluetooth"
      bleCustomService: "",           // blePreset "custom": GATT service UUID
      bleCustomCharacteristic: "",    // blePreset "custom": notifying characteristic UUID
      bleCustomFormat: "ascii",       // see bluetooth.js BLE_CUSTOM_FORMATS
    },
  };
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    const stored = raw ? JSON.parse(raw) : {};
    const merged = defaultConfig();
    for (const type of DEVICE_TYPES) {
      const saved = stored[type] || {};
      merged[type] = { ...merged[type], ...saved };
      if (merged[type].serial) merged[type].serial = { ...defaultConfig()[type].serial, ...(saved.serial || {}) };
    }
    return migrate(merged);
  } catch {
    return defaultConfig();
  }
}

/** Settings saved before the direct-printing update used connection types
 * that were labels only ("usb"/"bluetooth"/"lan" for printers — every
 * printer actually went through the browser dialog) or an alias
 * ("printer-kick" for the drawer, which always meant WebUSB). Map them to
 * what they actually did, so an existing till behaves exactly as before. */
function migrate(cfg) {
  const valid = (type) => DEVICE_META[type].connectionTypes.includes(cfg[type].connectionType);
  if (!valid("receiptPrinter")) cfg.receiptPrinter.connectionType = "browser";
  if (!valid("labelPrinter")) cfg.labelPrinter.connectionType = "browser";
  if (!valid("cashDrawer")) cfg.cashDrawer.connectionType = "usb";
  if (!valid("scale")) cfg.scale.connectionType = "serial";
  if (!valid("scanner")) cfg.scanner.connectionType = "keyboard-wedge";
  return cfg;
}

function loadStatus() {
  try {
    const raw = localStorage.getItem(STATUS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

let config = loadConfig();
// { [type]: "connected"|"disconnected"|"config-required"|"manual"|"ready" }
// "manual" = works without a connection to check (browser print dialog);
// "ready"  = input devices (keyboard-mode scanner) that can't be probed
// until they send something. Old saved "connected" values for those are
// corrected on load, so nothing claims a link that was never checked.
let status = loadStatus();
if (config.receiptPrinter.connectionType === "browser" && status.receiptPrinter === "connected") status.receiptPrinter = "manual";
if (config.labelPrinter.connectionType === "browser" && status.labelPrinter === "connected") status.labelPrinter = "manual";
if (status.scanner === "connected" && !status.scannerSeenAt) status.scanner = "ready";
const listeners = new Set();

function persist() {
  try { localStorage.setItem(CONFIG_KEY, JSON.stringify(config)); } catch { /* storage unavailable — config just won't survive a refresh */ }
  try { localStorage.setItem(STATUS_KEY, JSON.stringify(status)); } catch { /* ignore */ }
}

function notify() { listeners.forEach((fn) => fn()); }

export const HardwareManager = {
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  getConfig(type) { return { ...config[type] }; },
  getAllConfig() { return JSON.parse(JSON.stringify(config)); },

  setConfig(type, patch) {
    config[type] = { ...config[type], ...patch };
    if (patch.serial) config[type].serial = { ...DEFAULT_SERIAL, ...patch.serial };
    persist();
    notify();
  },

  getStatus(type) { return status[type] || "unknown"; },
  getAllStatus() { return { ...status }; },

  setStatus(type, value) {
    status[type] = value;
    persist();
    notify();
  },

  /** Called when a real scan arrives (POS or the test box), so the
   * scanner shows Connected only once it has actually sent a code. */
  markScannerSeen() {
    status.scannerSeenAt = Date.now();
    if (status.scanner !== "connected") { status.scanner = "connected"; persist(); notify(); }
    else persist();
  },

  removeDevice(type) {
    config[type] = { ...defaultConfig()[type] };
    status[type] = "disconnected";
    persist();
    notify();
  },

  /** True/false gate the checkout flow calls before kicking the drawer —
   * keeps "never auto-open for non-cash unless configured" enforced in one
   * place. Takes the payment object (or just a method string). A split
   * payment opens the drawer if "split" is ticked or any of its parts uses
   * a ticked method — so a cash + card split still pops the drawer. */
  shouldOpenDrawerFor(payment) {
    const methods = config.cashDrawer.openOnPaymentMethods || ["cash"];
    const method = typeof payment === "string" ? payment : payment?.paymentMethod;
    if (methods.includes(method)) return true;
    if (method === "split" && Array.isArray(payment?.splits)) {
      return payment.splits.some((sp) => (Number(sp.amount) || 0) > 0 && methods.includes(sp.method));
    }
    return false;
  },

  /** Sends the drawer-kick pulse over the configured connection.
   * Resolves { ok, message }; never throws. */
  async openDrawer() {
    const res = await CashDrawer.kickDrawer(config.cashDrawer, config.receiptPrinter);
    if (res.ok) this.setStatus("cashDrawer", "connected");
    return res;
  },

  /** True/false gate for the manual "Open drawer" quick action. */
  canManuallyOpenDrawer(role) {
    const allowed = config.cashDrawer.restrictManualOpenToRoles;
    if (!allowed || !allowed.length) return true;
    return allowed.includes(role);
  },

  /** Runs the best available connectivity/health check for a device type
   * and updates its status as a side effect. Returns { ok, message }. Safe
   * to call even when nothing is connected — never throws. */
  async testDevice(type) {
    try {
      let result;
      switch (type) {
        case "scanner":
          result = status.scannerSeenAt
            ? { ok: true, message: `Last scan received ${new Date(status.scannerSeenAt).toLocaleString()}. Scan a code in the test box below to check again.` }
            : { ok: false, message: "No scan received yet on this device. Pair/plug in the scanner, then scan a code into the test box below." };
          break;
        case "receiptPrinter":
        case "labelPrinter":
          result = await checkPrinter(config[type]);
          break;
        case "cashDrawer":
          result = await CashDrawer.checkConnection(config.cashDrawer, config.receiptPrinter);
          break;
        case "scale": {
          if (config.scale.connectionType === "bluetooth") {
            if (!Bluetooth.isSupported()) { result = { ok: false, message: "This browser doesn't support Web Bluetooth (use Chrome or Edge, over HTTPS)." }; break; }
            const paired = await Bluetooth.getPairedDevices();
            const match = config.scale.bleDeviceId ? paired.find((d) => d.id === config.scale.bleDeviceId) : paired[0];
            result = match
              ? { ok: true, message: `Paired: ${match.name || "Bluetooth scale"}. Use Configure to take a live reading.` }
              : { ok: false, message: "No Bluetooth scale paired yet — use Configure to scan for one." };
            break;
          }
          if (!Scale.isSupported()) { result = { ok: false, message: "This browser doesn't support Web Serial (use Chrome or Edge)." }; break; }
          const port = await Scale.getAuthorizedPort();
          result = port
            ? { ok: true, message: `Scale port ready (${SerialPorts.describePort(port)}). Use Configure to take a live reading.` }
            : { ok: false, message: "No scale port chosen yet — use Configure to connect one." };
          break;
        }
        default:
          result = { ok: false, message: "Unknown device type." };
      }
      let next = result.ok ? "connected" : (status[type] === "config-required" ? "config-required" : "disconnected");
      if (result.manual) next = "manual";
      if (type === "scanner" && !result.ok) next = "ready";
      this.setStatus(type, next);
      return result;
    } catch (e) {
      this.setStatus(type, "disconnected");
      return { ok: false, message: e.message || "Test failed." };
    }
  },
};

/** Connectivity check for a receipt/label printer config — no paper used. */
async function checkPrinter(cfg) {
  switch (cfg.connectionType) {
    case "qz": {
      if (!cfg.qzPrinter) return { ok: false, message: "Choose which installed printer QZ Tray should use (Configure)." };
      const printers = await Qz.listPrinters();
      return printers.includes(cfg.qzPrinter)
        ? { ok: true, message: `QZ Tray ready — printing silently to "${cfg.qzPrinter}".` }
        : { ok: false, message: `Printer "${cfg.qzPrinter}" isn't installed on this computer.` };
    }
    case "escpos-usb":
      return RawPrinter.checkUsb("receipt");
    case "escpos-serial":
      return RawPrinter.checkSerial("receipt", cfg.serial);
    case "escpos-ble":
      return BlePrinter.checkPrinter("receipt");
    case "escpos-epos": {
      if (!Epos.cleanHost(cfg.networkHost)) return { ok: false, message: "Enter the Wi-Fi printer's IP address (Configure)." };
      return Epos.check(RawPrinter.receiptTarget(cfg));
    }
    case "escpos-network": {
      const host = String(cfg.networkHost || "").trim();
      if (!host) return { ok: false, message: "Enter the printer's IP address (Configure)." };
      await Qz.connect();
      return { ok: true, message: `QZ Tray is running — receipts go to ${host}:${Number(cfg.networkPort) || 9100}. Use "Test print" to confirm the printer answers.` };
    }
    default:
      return { ok: true, manual: true, message: "Browser print: every receipt opens the print dialog, and the app can't see whether a printer is attached. For printing straight to a receipt printer choose Bluetooth / USB / Serial / QZ Tray / Network in Configure." };
  }
}

/** Reactive hook — components re-render when any device config/status
 * changes, same shape as useSession()/useCart(). */
export function useHardware() {
  const [, setTick] = useState(0);
  useEffect(() => HardwareManager.onChange(() => setTick((t) => t + 1)), []);
  return {
    config: HardwareManager.getAllConfig(),
    status: HardwareManager.getAllStatus(),
  };
}
