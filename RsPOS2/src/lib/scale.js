// scale.js — POS weighing scale integration over Web Serial.
//
// Retail scales don't share one wire protocol — Toledo, CAS, Dibal, Ohaus,
// A&D, etc. each frame their output differently, and some stream weight
// continuously while others only answer when polled. Rather than
// hard-coding one brand, this reads the serial stream and extracts a
// weight with a regex "protocol preset" (or a company-supplied custom
// regex), optionally sending a poll command on an interval. Serial line
// settings (baud, data bits, parity, stop bits) are configurable in
// Settings → Hardware & Devices. Manual weight entry always remains
// available at the POS, so the scale is an accelerator, never a hard
// dependency.
//
// Chromium-only (Web Serial). Bluetooth SPP scales paired in the OS show
// up as serial ports and work here too.
import * as SerialPorts from "./serialPorts.js";

export const SCALE_ROLE = "scale";

// One-time move of the pre-update port memory ({usbVendorId, usbProductId})
// into serialPorts.js's per-role format, so a till with several serial
// devices keeps using the scale it picked before.
(function migrateLegacyPort() {
  try {
    const legacy = localStorage.getItem("rspos.scale.port");
    if (legacy && !localStorage.getItem("rspos.serial." + SCALE_ROLE)) {
      const info = JSON.parse(legacy) || {};
      if (info.usbVendorId != null) {
        localStorage.setItem("rspos.serial." + SCALE_ROLE, JSON.stringify({
          usbVendorId: info.usbVendorId, usbProductId: info.usbProductId ?? null, bluetoothServiceClassId: null, index: 0,
        }));
      }
    }
  } catch { /* storage unavailable */ }
})();

// A frame's weight + optional unit. Units recognised: kg, g, lb, oz.
const WEIGHT_WITH_UNIT = /([+-]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb|oz)\b/i;
const PLAIN_NUMBER = /([+-]?\s*\d+(?:\.\d+)?)/;

export const PROTOCOL_PRESETS = {
  // Continuous-output frames like "ST,GS,+001.234kg" or "US,NT,+  12.34 g"
  // (CAS / Toledo / most Chinese retail scales): status flag, sign, digits, unit.
  "generic-ascii": {
    label: "Continuous output with unit (most CAS / Toledo-style scales)",
    regex: WEIGHT_WITH_UNIT,
    stableRe: /\bST\b/i,
    unstableRe: /\bUS\b/i,
    pollCommand: "",
  },
  "plain-number": {
    label: "Continuous output, plain number per line (e.g. \"1.234\")",
    regex: PLAIN_NUMBER,
    pollCommand: "",
  },
  // Mettler Toledo 8217 / "W" protocol: the POS sends "W", the scale
  // answers STX + weight + CR. Also used by many Avery Berkel/Brecknell.
  "toledo-8217": {
    label: "Poll with \"W\" (Toledo 8217 / Avery Berkel / Brecknell)",
    regex: PLAIN_NUMBER,
    pollCommand: "W",
  },
  // Many CAS-compatible scales in command mode reply to ENQ (0x05) with a
  // full weight frame including ST/US and a unit.
  "enq-poll": {
    label: "Poll with ENQ (0x05) — CAS-compatible command mode",
    regex: WEIGHT_WITH_UNIT,
    stableRe: /\bST\b/i,
    unstableRe: /\bUS\b/i,
    pollCommand: "\\x05",
  },
  custom: {
    label: "Custom (your own regex / poll command)",
    regex: null,
    pollCommand: "",
  },
};

export function isSupported() {
  return SerialPorts.isSupported();
}

/** Opens the serial port picker (from a click) and remembers the chosen
 * port as the scale's. */
export function connectScale() {
  return SerialPorts.requestPort(SCALE_ROLE);
}

/** The scale's remembered port (or the only granted one), without a prompt. */
export function getAuthorizedPort() {
  return SerialPorts.findPort(SCALE_ROLE);
}

/** Every granted serial port, flagged with which one the scale uses. */
export async function getAuthorizedPorts() {
  const ports = await SerialPorts.listPorts();
  const current = await getAuthorizedPort();
  return ports.map((p) => ({ port: p, name: SerialPorts.describePort(p), inUse: p === current }));
}

export function choosePort(port) {
  return SerialPorts.rememberPort(SCALE_ROLE, port);
}

export function onPortChange(cb) {
  return SerialPorts.onPortChange(cb);
}

/** Turns "W\r", "\x05", "\n" style escapes typed in Settings into bytes. */
export function parseCommand(text) {
  const s = String(text || "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) {
      const n = s[i + 1];
      if (n === "r") { out.push(0x0d); i++; continue; }
      if (n === "n") { out.push(0x0a); i++; continue; }
      if (n === "t") { out.push(0x09); i++; continue; }
      if (n === "\\") { out.push(0x5c); i++; continue; }
      if (n === "x" && /^[0-9a-f]{2}$/i.test(s.slice(i + 2, i + 4))) {
        out.push(parseInt(s.slice(i + 2, i + 4), 16)); i += 3; continue;
      }
    }
    out.push(s.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

function toGrams(value, unit) {
  switch (String(unit || "kg").toLowerCase()) {
    case "g": return value;
    case "lb": return value * 453.59237;
    case "oz": return value * 28.349523125;
    default: return value * 1000;
  }
}

function resolvePreset(opts) {
  const base = PROTOCOL_PRESETS[opts.protocol] || PROTOCOL_PRESETS["generic-ascii"];
  let regex = base.regex;
  if (opts.protocol === "custom" || !regex) {
    try { regex = opts.customRegex ? new RegExp(opts.customRegex, "i") : WEIGHT_WITH_UNIT; } catch { regex = WEIGHT_WITH_UNIT; }
  }
  const pollCommand = opts.pollCommand ? opts.pollCommand : base.pollCommand;
  return { ...base, regex, pollCommand };
}

/** Parses one frame into { grams, unit, flagStable } or null. Exported for
 * the Settings "test frame" box and unit tests. `unit` is the scale's
 * configured unit, used when a frame carries no unit of its own. */
export function parseFrame(line, opts = {}) {
  const preset = resolvePreset(opts);
  const m = preset.regex.exec(line);
  if (!m) return null;
  const value = parseFloat(String(m[1]).replace(/\s+/g, ""));
  if (Number.isNaN(value)) return null;
  const unit = (m[2] || opts.unit || "kg").toLowerCase();
  let flagStable = null;
  if (preset.stableRe?.test(line)) flagStable = true;
  else if (preset.unstableRe?.test(line)) flagStable = false;
  return { grams: toGrams(value, unit), unit, flagStable };
}

let activeStop = null; // only one open stream at a time — a port can't be opened twice

/** Opens the scale port and streams parsed readings to onReading until
 * stop() is called. onReading gets { grams, unit, stable, raw }. Rejects
 * on the initial open so callers can show a clear connect error. */
export async function streamWeight(onReading, opts = {}) {
  if (activeStop) await activeStop();
  const port = await getAuthorizedPort();
  if (!port) throw new Error("No scale connected — use Settings → Hardware & Devices to connect one first.");
  const preset = resolvePreset(opts);
  const stableWindowMs = opts.stableWindowMs ?? 800;
  const stableThresholdG = opts.stableThresholdG ?? 2;

  try {
    await port.open(SerialPorts.openOptions(opts.serial || opts));
  } catch (e) {
    if (e.name === "InvalidStateError") throw new Error("The scale's port is already open in another tab or window — close it there and try again.");
    throw e;
  }

  const textDecoder = new TextDecoderStream("latin1");
  const readableClosed = port.readable.pipeTo(textDecoder.writable).catch(() => {});
  const reader = textDecoder.readable.getReader();

  let buffer = "";
  let stopped = false;
  let lastGrams = null;
  let lastChangeAt = Date.now();
  let pollTimer = null;

  if (preset.pollCommand && port.writable) {
    const bytes = parseCommand(preset.pollCommand);
    const intervalMs = Math.max(100, Number(opts.pollIntervalMs) || 300);
    const poll = async () => {
      if (stopped || !port.writable) return;
      const writer = port.writable.getWriter();
      try { await writer.write(bytes); } catch { /* port closing */ } finally { writer.releaseLock(); }
    };
    poll();
    pollTimer = setInterval(poll, intervalMs);
  }

  (async function loop() {
    while (!stopped) {
      let chunk;
      try {
        const { value, done } = await reader.read();
        if (done) break;
        chunk = value;
      } catch (e) {
        if (!stopped) console.warn("Scale read error:", e.message);
        break;
      }
      buffer += chunk;
      // Frames end with CR, LF or ETX depending on the scale.
      // eslint-disable-next-line no-control-regex -- ETX is a real frame terminator
      const frames = buffer.split(/[\r\n\x03]+/);
      buffer = frames.pop() ?? "";
      if (buffer.length > 512) buffer = buffer.slice(-128); // no terminator ever arrives — don't grow forever
      for (const raw of frames) {
        // eslint-disable-next-line no-control-regex -- stripping STX/ACK/etc. is the point
        const line = raw.replace(/[\x00-\x08\x0e-\x1f]/g, "");
        const parsed = parseFrame(line, opts);
        if (!parsed) continue;
        const now = Date.now();
        if (lastGrams === null || Math.abs(parsed.grams - lastGrams) > stableThresholdG) {
          lastGrams = parsed.grams;
          lastChangeAt = now;
        }
        const debounceStable = (now - lastChangeAt) >= stableWindowMs;
        const stable = parsed.flagStable !== null ? parsed.flagStable : debounceStable;
        onReading({ grams: parsed.grams, unit: parsed.unit, stable, raw: line });
      }
    }
  })();

  async function stop() {
    if (stopped) return;
    stopped = true;
    if (activeStop === stop) activeStop = null;
    if (pollTimer) clearInterval(pollTimer);
    try { await reader.cancel(); } catch { /* already closed */ }
    try { reader.releaseLock(); } catch { /* ignore */ }
    await readableClosed;
    try { await port.close(); } catch { /* ignore */ }
  }

  activeStop = stop;
  return stop;
}

/** One-shot read: resolves with the first STABLE reading, or rejects after
 * timeoutMs. Always closes the port before settling. */
export function readStableWeight(opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000;
  return new Promise((resolve, reject) => {
    let stop = null;
    let settled = null; // { ok, value } once decided, even if stop() isn't known yet
    const finish = async (result) => {
      if (settled) return;
      settled = result;
      clearTimeout(timer);
      if (stop) await stop();
      result.ok ? resolve(result.value) : reject(result.value);
    };
    const timer = setTimeout(() => finish({ ok: false, value: new Error("Timed out waiting for a stable reading.") }), timeoutMs);
    streamWeight((reading) => {
      if (reading.stable) finish({ ok: true, value: reading });
    }, opts).then(async (s) => {
      stop = s;
      if (settled) { await s(); settled.ok ? resolve(settled.value) : reject(settled.value); }
    }).catch((e) => finish({ ok: false, value: e }));
  });
}
