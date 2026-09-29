// serialPorts.js — remembers WHICH already-authorized Web Serial port a
// device role ("scale", "drawer", "receipt") uses, so a till with a
// scale and a serial receipt printer both granted doesn't mix them up.
// navigator.serial.getPorts() hands back fresh SerialPort objects every
// page load with no stable id, so a port is identified by its USB vendor/
// product ids (or Bluetooth service id) plus its position among ports
// sharing those ids.

const KEY_PREFIX = "rspos.serial.";

export function isSupported() {
  return typeof navigator !== "undefined" && !!navigator.serial;
}

function identity(port) {
  const info = port.getInfo?.() || {};
  return {
    usbVendorId: info.usbVendorId ?? null,
    usbProductId: info.usbProductId ?? null,
    bluetoothServiceClassId: info.bluetoothServiceClassId ?? null,
  };
}

function sameIdentity(a, b) {
  return a.usbVendorId === b.usbVendorId
    && a.usbProductId === b.usbProductId
    && String(a.bluetoothServiceClassId) === String(b.bluetoothServiceClassId);
}

export function describePort(port) {
  const id = identity(port);
  if (id.usbVendorId != null) {
    return `USB serial ${id.usbVendorId.toString(16).padStart(4, "0")}:${(id.usbProductId || 0).toString(16).padStart(4, "0")}`;
  }
  if (id.bluetoothServiceClassId != null) return "Bluetooth serial port";
  return "Serial port";
}

export async function rememberPort(role, port) {
  const ports = await navigator.serial.getPorts();
  const id = identity(port);
  const index = ports.filter((p) => sameIdentity(identity(p), id)).indexOf(port);
  try { localStorage.setItem(KEY_PREFIX + role, JSON.stringify({ ...id, index: Math.max(0, index) })); } catch { /* storage unavailable */ }
}

function remembered(role) {
  try { return JSON.parse(localStorage.getItem(KEY_PREFIX + role) || "null"); } catch { return null; }
}

/** The port previously chosen for `role`, or — if none was chosen yet,
 * or it isn't plugged in — the only authorized port when there's exactly
 * one. Returns null rather than guessing between several. */
export async function findPort(role) {
  if (!isSupported()) return null;
  const ports = await navigator.serial.getPorts();
  const want = remembered(role);
  if (want) {
    const matches = ports.filter((p) => sameIdentity(identity(p), want));
    if (matches.length) return matches[want.index] || matches[0];
  }
  return ports.length === 1 ? ports[0] : null;
}

export async function isRemembered(role, port) {
  const want = remembered(role);
  if (!want) return false;
  const ports = await navigator.serial.getPorts();
  const matches = ports.filter((p) => sameIdentity(identity(p), want));
  return (matches[want.index] || matches[0]) === port;
}

/** Opens the OS serial-port picker (must run from a click) and remembers
 * the chosen port for `role`. */
export async function requestPort(role) {
  if (!isSupported()) throw new Error("This browser doesn't support Web Serial (use Chrome or Edge).");
  // Also list Bluetooth printers/scales paired in the OS (Serial Port
  // Profile), not just wired ports.
  let port;
  try {
    port = await navigator.serial.requestPort({ allowedBluetoothServiceClassIds: ["00001101-0000-1000-8000-00805f9b34fb"] });
  } catch (e) {
    if (e.name !== "TypeError") throw e; // older Chrome: option not understood
    port = await navigator.serial.requestPort();
  }
  await rememberPort(role, port);
  return port;
}

export async function listPorts() {
  if (!isSupported()) return [];
  return navigator.serial.getPorts();
}

export function onPortChange(cb) {
  if (!isSupported()) return () => {};
  const onConnect = (e) => cb("connect", e.target || e.port);
  const onDisconnect = (e) => cb("disconnect", e.target || e.port);
  navigator.serial.addEventListener("connect", onConnect);
  navigator.serial.addEventListener("disconnect", onDisconnect);
  return () => {
    navigator.serial.removeEventListener("connect", onConnect);
    navigator.serial.removeEventListener("disconnect", onDisconnect);
  };
}

/** Normalizes the serial line settings stored in hardware config into
 * the options object SerialPort.open() takes. */
export function openOptions(cfg = {}) {
  return {
    baudRate: Number(cfg.baudRate) || 9600,
    dataBits: Number(cfg.dataBits) === 7 ? 7 : 8,
    stopBits: Number(cfg.stopBits) === 2 ? 2 : 1,
    parity: ["none", "even", "odd"].includes(cfg.parity) ? cfg.parity : "none",
    flowControl: cfg.flowControl === "hardware" ? "hardware" : "none",
  };
}
