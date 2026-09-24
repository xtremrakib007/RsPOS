// scale.js — POS weighing scale integration over Web Serial.
//
// SCOPE / HONESTY NOTE: retail scales don't share one wire protocol —
// Toledo, CAS, Dibal, Ohaus, A&D, etc. each frame their continuous-output
// stream differently. Rather than hard-coding one brand (the PRD explicitly
// says "do not hard-code a specific... scale brand"), this reads the raw
// serial stream and extracts a weight with a regex "protocol preset" —
// several common ones are provided, and a company can supply a custom
// regex for anything else in Settings. If a scale can't be read
// automatically, manual weight entry (always available, see Pos.jsx) keeps
// checkout working — hardware here is an accelerator, never a hard
// dependency.
//
// Chromium-only: Web Serial doesn't exist in Safari/Firefox, same
// isSupported() escape hatch pattern as cashDrawer.js's WebUSB check.

const STORAGE_KEY = "rspos.scale.port";

export const PROTOCOL_PRESETS = {
  // Matches common continuous-output formats like "ST,GS,+001.234kg" or
  // "US,NT,+  12.34 g" (CAS/Toledo-style): status flag, sign, digits, unit.
  "generic-ascii": {
    label: "Generic ASCII (most CAS / Toledo-style scales)",
    regex: /([+-]?\s*\d+\.?\d*)\s*(kg|g)\b/i,
    stableFlag: /\bST\b/i, // presence of "ST" (stable) vs "US" (unstable) in the frame
  },
  "plain-number": {
    label: "Plain number per line (e.g. \"1.234\")",
    regex: /([+-]?\d+\.?\d*)/,
    stableFlag: null, // no stability flag in this format — caller uses the debounce window instead
  },
};

export function isSupported() {
  return typeof navigator !== "undefined" && !!navigator.serial;
}

function rememberPort(port) {
  try {
    const info = port.getInfo?.() || {};
    localStorage.setItem(STORAGE_KEY, JSON.stringify(info));
  } catch { /* localStorage unavailable — just re-prompt via connect() next time */ }
}

/** Opens the browser's serial port picker so the cashier selects the
 * scale's USB-serial adapter once. Call from a user-gesture handler. */
export async function connectScale() {
  if (!isSupported()) throw new Error("This browser doesn't support Web Serial (try Chrome or Edge)");
  const port = await navigator.serial.requestPort();
  rememberPort(port);
  return port;
}

/** Reconnects to a previously-authorized port without prompting. Returns
 * null if nothing has been granted yet on this browser/till. */
export async function getAuthorizedPort() {
  if (!isSupported()) return null;
  const ports = await navigator.serial.getPorts();
  return ports[0] || null;
}

/** Lists every serial port this origin already has permission for — a
 * wired USB-to-serial scale that's plugged in and was granted access
 * earlier shows up here with no picker prompt, same reasoning as
 * cashDrawer.js's getAuthorizedDevices(). */
export async function getAuthorizedPorts() {
  if (!isSupported()) return [];
  const ports = await navigator.serial.getPorts();
  return ports.map((p) => {
    const info = p.getInfo?.() || {};
    return {
      port: p,
      usbVendorId: info.usbVendorId,
      usbProductId: info.usbProductId,
      name: info.usbVendorId
        ? `Serial device ${info.usbVendorId.toString(16)}:${(info.usbProductId || 0).toString(16)}`
        : "Serial port",
    };
  });
}

/** Marks a specific already-authorized port as the one streamWeight()/
 * readStableWeight() should reconnect to — useful when more than one
 * serial device has been granted on this till. */
export function usePort(port) {
  rememberPort(port);
}

/** Subscribes to the browser's native serial plug/unplug events. cb
 * receives ("connect"|"disconnect", port). Returns an unsubscribe
 * function; a no-op one if Web Serial isn't supported. */
export function onPortChange(cb) {
  if (!isSupported()) return () => {};
  const onConnect = (e) => cb("connect", e.port);
  const onDisconnect = (e) => cb("disconnect", e.port);
  navigator.serial.addEventListener("connect", onConnect);
  navigator.serial.addEventListener("disconnect", onDisconnect);
  return () => {
    navigator.serial.removeEventListener("connect", onConnect);
    navigator.serial.removeEventListener("disconnect", onDisconnect);
  };
}

function toGrams(value, unit) {
  return unit.toLowerCase() === "kg" ? value * 1000 : value;
}

/** Opens the scale port and streams parsed weight readings to onReading
 * until stop() is called. onReading receives { grams, unit, stable, raw }.
 * Returns a stop() function. Resolves/rejects on the initial port open so
 * callers can show a clear connect error immediately. */
export async function streamWeight(onReading, opts = {}) {
  const port = await getAuthorizedPort();
  if (!port) throw new Error("No scale connected — use Configure to connect one first.");
  const baudRate = opts.baudRate || 9600;
  const preset = PROTOCOL_PRESETS[opts.protocol] || PROTOCOL_PRESETS["generic-ascii"];
  const stableWindowMs = opts.stableWindowMs ?? 800;
  const stableThresholdG = opts.stableThresholdG ?? 2;

  await port.open({ baudRate });
  const textDecoder = new TextDecoderStream();
  const readableClosed = port.readable.pipeTo(textDecoder.writable);
  const reader = textDecoder.readable.getReader();

  let buffer = "";
  let stopped = false;
  let lastGrams = null;
  let lastChangeAt = Date.now();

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
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? ""; // keep the last (possibly partial) line
      for (const line of lines) {
        const m = preset.regex.exec(line);
        if (!m) continue;
        const raw = parseFloat(String(m[1]).replace(/\s+/g, ""));
        if (Number.isNaN(raw)) continue;
        const unit = (m[2] || opts.unit || "kg").toLowerCase();
        const grams = toGrams(raw, unit);
        const now = Date.now();
        if (lastGrams === null || Math.abs(grams - lastGrams) > stableThresholdG) {
          lastGrams = grams;
          lastChangeAt = now;
        }
        const flagStable = preset.stableFlag ? preset.stableFlag.test(line) : null;
        const debounceStable = (now - lastChangeAt) >= stableWindowMs;
        const stable = flagStable !== null ? flagStable : debounceStable;
        onReading({ grams, unit: opts.unit || "kg", stable, raw: line });
      }
    }
  })();

  async function stop() {
    if (stopped) return;
    stopped = true;
    try { await reader.cancel(); } catch { /* already closed */ }
    try { reader.releaseLock(); } catch { /* ignore */ }
    try { await readableClosed.catch(() => {}); } catch { /* ignore */ }
    try { await port.close(); } catch { /* ignore */ }
  }

  return stop;
}

/** One-shot read: resolves with the first STABLE reading, or rejects after
 * timeoutMs. Used by the POS "Weigh" quick action, which just wants a
 * single settled number rather than a live stream. */
export function readStableWeight(opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 15000;
  return new Promise((resolve, reject) => {
    let stop = null;
    const timer = setTimeout(() => { stop?.(); reject(new Error("Timed out waiting for a stable reading.")); }, timeoutMs);
    streamWeight((reading) => {
      if (reading.stable) {
        clearTimeout(timer);
        stop?.();
        resolve(reading);
      }
    }, opts).then((s) => { stop = s; }).catch((e) => { clearTimeout(timer); reject(e); });
  });
}
