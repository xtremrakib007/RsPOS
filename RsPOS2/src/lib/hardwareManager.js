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

export const DEVICE_TYPES = ["scanner", "receiptPrinter", "cashDrawer", "labelPrinter", "scale"];

export const DEVICE_META = {
  scanner: { label: "Barcode Scanner", connectionTypes: ["usb", "bluetooth", "keyboard-wedge"] },
  receiptPrinter: { label: "Receipt Printer", connectionTypes: ["usb", "bluetooth", "lan"] },
  cashDrawer: { label: "Cash Drawer", connectionTypes: ["usb", "printer-kick"] },
  labelPrinter: { label: "Barcode Label Printer", connectionTypes: ["usb", "bluetooth", "lan"] },
  scale: { label: "Weighing Scale", connectionTypes: ["usb", "serial", "bluetooth"] },
};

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
      connectionType: "usb",
      label: "",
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
      connectionType: "printer-kick",
      label: "",
      openOnPaymentMethods: ["cash"], // never auto-opens for non-cash unless an admin adds more here
      restrictManualOpenToRoles: ["owner", "manager", "supervisor"],
    },
    labelPrinter: {
      connectionType: "usb",
      label: "",
      labelSize: "40x30",   // mm
      template: "name-barcode-price",
    },
    scale: {
      connectionType: "serial",
      label: "",
      unit: "kg",
      protocol: "generic-ascii", // see scale.js PROTOCOL_PRESETS
      stableThresholdG: 2,       // grams of wobble tolerated before "stable"
      stableWindowMs: 800,
      blePreset: "sig-weight-scale", // see bluetooth.js BLE_SCALE_PRESETS
      bleDeviceId: "",                // BluetoothDevice.id of the paired scale, once connectionType is "bluetooth"
    },
  };
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    const stored = raw ? JSON.parse(raw) : {};
    const merged = defaultConfig();
    for (const type of DEVICE_TYPES) merged[type] = { ...merged[type], ...(stored[type] || {}) };
    return merged;
  } catch {
    return defaultConfig();
  }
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
let status = loadStatus(); // { [type]: "connected"|"disconnected"|"config-required" }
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

  removeDevice(type) {
    config[type] = { ...defaultConfig()[type] };
    status[type] = "disconnected";
    persist();
    notify();
  },

  /** True/false gate the checkout flow calls before kicking the drawer —
   * keeps "never auto-open for non-cash unless configured" enforced in one
   * place instead of duplicated in Checkout.jsx and CheckoutModal.jsx. */
  shouldOpenDrawerFor(paymentMethod) {
    const methods = config.cashDrawer.openOnPaymentMethods || ["cash"];
    return methods.includes(paymentMethod);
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
          result = { ok: true, message: "Scanner input is always ready — scan any code into the POS search field or run a test scan below." };
          break;
        case "receiptPrinter":
        case "labelPrinter":
          result = { ok: true, message: "Printing uses your browser/OS print dialog, so any USB, Bluetooth-paired, or network printer set up on this device will appear there. Use \"Test print\" to send a sample." };
          break;
        case "cashDrawer": {
          if (!CashDrawer.isSupported()) { result = { ok: false, message: "This browser doesn't support WebUSB (use Chrome or Edge)." }; break; }
          const device = await CashDrawer.getAuthorizedDevice();
          result = device
            ? { ok: true, message: `Connected: ${device.productName || "USB printer/drawer"}.` }
            : { ok: false, message: "No drawer connected yet — use Configure to connect one." };
          break;
        }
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
            ? { ok: true, message: "A scale port is authorized on this browser. Use Configure to take a live reading." }
            : { ok: false, message: "No scale connected yet — use Configure to connect one." };
          break;
        }
        default:
          result = { ok: false, message: "Unknown device type." };
      }
      this.setStatus(type, result.ok ? "connected" : (status[type] === "config-required" ? "config-required" : "disconnected"));
      return result;
    } catch (e) {
      this.setStatus(type, "disconnected");
      return { ok: false, message: e.message || "Test failed." };
    }
  },
};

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
