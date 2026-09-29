// bluetooth.js — Web Bluetooth (BLE/GATT) integration.
//
// HONESTY NOTE, please read before extending this file: Web Bluetooth can
// only talk to Bluetooth *Low Energy* peripherals that expose a GATT
// service — it cannot see classic Bluetooth devices at all. That matters
// here because most Bluetooth barcode scanners and most Bluetooth
// receipt/label printers pair as classic-Bluetooth HID (keyboard-
// emulation) or SPP (serial-profile) devices, not BLE/GATT. Those pair at
// the OS level and then just work as an ordinary keyboard/print-queue
// entry — no browser API can "scan" for them, and nothing in this file
// pretends otherwise (see the scanner/printer config modals in
// Hardware.jsx, which say so explicitly instead of showing a Scan button
// that would never find anything).
//
// What Web Bluetooth genuinely covers well: BLE smart scales that expose
// the Bluetooth SIG standard Weight Scale service (0x181D) — a real,
// widely-implemented spec, not a guess — and any other BLE peripheral a
// company can point at with a custom service/characteristic UUID (same
// "configurable, not hard-coded" approach as scale.js's serial protocol
// presets and weightBarcode.js's barcode presets).
//
// requestDevice() must be called from a user-gesture handler (a click) —
// the browser enforces this, it will reject otherwise.

const SIG_WEIGHT_SCALE_SERVICE = 0x181d;
const SIG_WEIGHT_MEASUREMENT_CHAR = 0x2a9d;

export const BLE_SCALE_PRESETS = {
  "sig-weight-scale": {
    label: "Bluetooth SIG Weight Scale service (most BLE smart scales)",
    service: SIG_WEIGHT_SCALE_SERVICE,
    characteristic: SIG_WEIGHT_MEASUREMENT_CHAR,
    parse: parseSigWeightMeasurement,
  },
  custom: {
    label: "Custom BLE scale (your own service / characteristic UUIDs)",
    service: null,
    characteristic: null,
    parse: null,
  },
};

// Payload formats for the "custom" preset.
export const BLE_CUSTOM_FORMATS = {
  ascii: "Text frame (e.g. \"ST,GS,+1.234kg\")",
  "uint16le-g": "16-bit little-endian integer, grams",
  "uint32le-g": "32-bit little-endian integer, grams",
};

/** Accepts "181d", "0x181D", a full 128-bit UUID string, or a number. */
export function normalizeUuid(value) {
  if (typeof value === "number") return value;
  const v = String(value || "").trim().toLowerCase().replace(/^0x/, "");
  if (/^[0-9a-f]{4}$/.test(v) || /^[0-9a-f]{8}$/.test(v)) return parseInt(v, 16);
  return v;
}

/** Service + characteristic + parser for a scale config (preset or custom). */
export function resolveBlePreset(cfg = {}) {
  const preset = BLE_SCALE_PRESETS[cfg.blePreset] || BLE_SCALE_PRESETS["sig-weight-scale"];
  if (preset !== BLE_SCALE_PRESETS.custom) return preset;
  const format = cfg.bleCustomFormat || "ascii";
  const decoder = new TextDecoder("latin1");
  return {
    ...preset,
    service: normalizeUuid(cfg.bleCustomService),
    characteristic: normalizeUuid(cfg.bleCustomCharacteristic),
    parse: (dv) => {
      if (format === "uint16le-g") return { grams: dv.getUint16(0, true), unit: "g", stable: null, raw: `value=${dv.getUint16(0, true)}` };
      if (format === "uint32le-g") return { grams: dv.getUint32(0, true), unit: "g", stable: null, raw: `value=${dv.getUint32(0, true)}` };
      const text = decoder.decode(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
      const m = /([+-]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz)?/i.exec(text);
      if (!m) throw new Error(`Unrecognised frame "${text}"`);
      const value = parseFloat(m[1].replace(/\s+/g, ""));
      const unit = (m[2] || cfg.unit || "kg").toLowerCase();
      const factor = { g: 1, kg: 1000, lb: 453.59237, oz: 28.349523125 }[unit] || 1000;
      const stable = /\bST\b/i.test(text) ? true : /\bUS\b/i.test(text) ? false : null;
      return { grams: value * factor, unit, stable, raw: text };
    },
  };
}

export function isSupported() {
  return typeof navigator !== "undefined" && !!navigator.bluetooth;
}

/** True on browsers (current Chrome/Edge) that also support listing
 * previously-granted BLE devices without a new picker prompt. Safari/
 * Firefox have no Web Bluetooth at all; some Chromium builds support
 * requestDevice() but not getDevices() yet — callers should treat "found
 * nothing" from getPairedDevices() as "use Scan" rather than an error. */
export function supportsPairedList() {
  return isSupported() && typeof navigator.bluetooth.getDevices === "function";
}

/** Lists BLE devices this origin was already granted access to (Chrome's
 * persistent-permissions + background-discovery feature). Returns []
 * (not an error) on browsers that don't support this — those still work
 * fine via scanForDevice(), the device just won't reappear without
 * re-scanning after a page reload. */
export async function getPairedDevices() {
  if (!supportsPairedList()) return [];
  try {
    return await navigator.bluetooth.getDevices();
  } catch {
    return [];
  }
}

/** Opens the browser's native Bluetooth device picker. Must be called
 * from a click handler. `services` is an array of GATT service UUIDs
 * (numbers or full UUID strings) to filter/allow — pass the preset's
 * `.service`, or a company-supplied custom UUID. Resolves to a
 * BluetoothDevice, or throws (including on user cancel — callers should
 * catch and show a neutral "no device selected" message, not an error
 * toast, since cancelling the picker is a normal outcome). */
export async function scanForDevice(services = []) {
  if (!isSupported()) throw new Error("This browser doesn't support Web Bluetooth (use Chrome or Edge, over HTTPS).");
  // List every nearby device rather than filtering by service: many scales
  // don't advertise their weight service, so a filtered picker shows an
  // empty list. The services are still granted so the reading works.
  return navigator.bluetooth.requestDevice(
    services.length ? { acceptAllDevices: true, optionalServices: services } : { acceptAllDevices: true }
  );
}

/** Connects (or reconnects) to a BluetoothDevice's GATT server. Safe to
 * call repeatedly — reuses the existing connection if already open. */
export async function connectGatt(device) {
  if (!device?.gatt) throw new Error("Device has no GATT server (not a BLE peripheral?).");
  if (device.gatt.connected) return device.gatt;
  return device.gatt.connect();
}

/** Subscribes to a device's native disconnect event so status can update
 * live, same idea as cashDrawer.js/scale.js's connect/disconnect
 * listeners for USB/Serial. Returns an unsubscribe function. */
export function onDisconnect(device, cb) {
  if (!device) return () => {};
  const handler = () => cb(device);
  device.addEventListener("gattserverdisconnected", handler);
  return () => device.removeEventListener("gattserverdisconnected", handler);
}

// Bluetooth SIG "Weight Measurement" characteristic (org.bluetooth.
// characteristic.weight_measurement), part of the standard Weight Scale
// service. Layout: flags byte, then a uint16 weight (little-endian,
// 0.005kg/unit if SI, 0.01lb/unit if imperial), then optional
// timestamp/user-id/BMI fields this POS doesn't need. Only the weight
// field is extracted — unsupported optional fields are simply skipped,
// never guessed at.
function parseSigWeightMeasurement(dataView) {
  const flags = dataView.getUint8(0);
  const imperial = (flags & 0x01) !== 0;
  const raw = dataView.getUint16(1, /* littleEndian */ true);
  const grams = imperial ? raw * 0.01 * 453.59237 : raw * 0.005 * 1000;
  return { grams: Math.round(grams), unit: "kg", stable: true, raw: `flags=0x${flags.toString(16)} value=${raw}` };
}

/** Connects to a BLE scale and streams weight readings until stop() is
 * called. onReading receives { grams, unit, stable, raw }, same shape
 * scale.js's streamWeight() uses, so callers (WeighModal, the scale
 * config modal) don't need a separate code path per transport. `cfg` is
 * the scale's hardware config (blePreset + custom UUID fields). Frames
 * that don't carry their own stability flag are judged stable once the
 * weight stays within stableThresholdG for stableWindowMs. */
export async function streamBleWeight(device, onReading, cfg = {}) {
  const preset = resolveBlePreset(cfg);
  if (!preset.service || !preset.characteristic) throw new Error("Set the custom scale's service and characteristic UUIDs first.");
  const server = await connectGatt(device);
  const service = await server.getPrimaryService(preset.service);
  const characteristic = await service.getCharacteristic(preset.characteristic);
  await characteristic.startNotifications();
  const stableWindowMs = cfg.stableWindowMs ?? 800;
  const stableThresholdG = cfg.stableThresholdG ?? 2;
  let lastGrams = null;
  let lastChangeAt = Date.now();

  function handleChange(e) {
    try {
      const r = preset.parse(e.target.value);
      const now = Date.now();
      if (lastGrams === null || Math.abs(r.grams - lastGrams) > stableThresholdG) { lastGrams = r.grams; lastChangeAt = now; }
      const stable = r.stable !== null && r.stable !== undefined ? r.stable : (now - lastChangeAt) >= stableWindowMs;
      onReading({ ...r, stable });
    } catch (err) {
      console.warn("BLE weight parse error:", err.message);
    }
  }
  characteristic.addEventListener("characteristicvaluechanged", handleChange);

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    characteristic.removeEventListener("characteristicvaluechanged", handleChange);
    try { await characteristic.stopNotifications(); } catch { /* already gone */ }
    try { if (device.gatt?.connected) device.gatt.disconnect(); } catch { /* already disconnected */ }
  }
  return stop;
}
