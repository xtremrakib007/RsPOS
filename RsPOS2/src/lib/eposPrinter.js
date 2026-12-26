// eposPrinter.js — prints raw ESC/POS bytes to an Epson printer over Wi-Fi
// or LAN with Epson's ePOS-Print service, which answers plain web requests.
// Any browser can use it, including Safari on iPad and iPhone, which can't
// reach USB, serial or Bluetooth printers at all.
//
// The printer must have ePOS-Print turned on in its web settings (e.g.
// TM-m30II/III, TM-m50, TM-T88VI/VII). The receipt goes inside a <command>
// element as hex, so the same bytes as every other connection are printed
// (QR code, barcode and drawer pulse included).
//
// RsPOS is served over HTTPS, so the printer must be reached over HTTPS
// too (browsers block http:// calls from an https:// page). Epson printers
// have a self-signed certificate; the iPad has to trust it once — open
// https://<printer IP>/ in Safari and accept it, or install the printer's
// certificate (HARDWARE_SETUP.md, "Wi-Fi printer on iPad").

export const DEFAULT_DEVICE_ID = "local_printer";
const TIMEOUT_MS = 10000; // the printer's own wait for paper/cover
const NS = "http://www.epson-pos.com/schemas/2011/03/epos-print";

/** An IPv4 address or host name, with an optional :port, or "" if not. */
export function cleanHost(h) {
  const s = String(h || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  return /^[A-Za-z0-9.-]{1,253}(:\d{1,5})?$/.test(s) ? s : "";
}

/** A printer device id as set in the printer (letters, digits, _ and -). */
export function cleanDeviceId(id) {
  const s = String(id || "").trim();
  return /^[A-Za-z0-9_-]{1,30}$/.test(s) ? s : DEFAULT_DEVICE_ID;
}

/** The printer's ePOS-Print address. */
export function serviceUrl(host, { deviceId, https = true } = {}) {
  const h = cleanHost(host);
  if (!h) throw new Error("Enter the printer's IP address in Settings → Hardware & Devices.");
  return `${https ? "https" : "http"}://${h}/cgi-bin/epos/service.cgi?devid=${encodeURIComponent(cleanDeviceId(deviceId))}&timeout=${TIMEOUT_MS}`;
}

export function toHex(bytes) {
  let out = "";
  for (const b of bytes || []) out += (b < 16 ? "0" : "") + b.toString(16);
  return out;
}

/** The SOAP request that prints `bytes` (none: only asks for the status). */
export function envelope(bytes) {
  const body = bytes && bytes.length ? `<command>${toHex(bytes)}</command>` : "";
  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>'
    + `<epos-print xmlns="${NS}">${body}</epos-print>`
    + "</s:Body></s:Envelope>";
}

const CODES = {
  EPTR_COVER_OPEN: "The printer cover is open — close it and try again.",
  EPTR_REC_EMPTY: "The printer is out of paper — load a new roll.",
  EPTR_AUTOCUTTER: "The printer's paper cutter is stuck — switch the printer off and on.",
  EPTR_MECHANICAL: "The printer reported a mechanical error — switch it off and on.",
  EPTR_UNRECOVERABLE: "The printer has an error it can't recover from — switch it off and on.",
  EX_TIMEOUT: "The printer didn't finish in time — is it busy, out of paper or offline?",
  DeviceNotFound: "The printer's device ID isn't right — it's usually local_printer (Configure).",
  SchemaError: "The printer didn't understand the request — check ePOS-Print is turned on.",
  PrintSystemError: "The printer's print system reported an error — switch it off and on.",
  EX_BADPORT: "The printer's port isn't available — switch it off and on.",
};

/** Reads the printer's answer: { ok, code, status, message }. */
export function parseResponse(xml) {
  const m = /<response\b([^>]*)\/?>/i.exec(String(xml || ""));
  if (!m) return { ok: false, code: "", status: 0, message: "The printer gave an answer RsSmart POS doesn't recognise — is this an Epson ePOS-Print printer?" };
  const attr = (name) => (new RegExp(`\\b${name}="([^"]*)"`, "i").exec(m[1]) || [])[1] || "";
  const ok = attr("success") === "true";
  const code = attr("code");
  const status = Number(attr("status")) || 0;
  return {
    ok,
    code,
    status,
    message: ok ? "Printed." : (CODES[code] || `The printer refused the job${code ? ` (${code})` : ""}.`),
  };
}

function unreachable(url, why) {
  const base = new URL(url).origin;
  const pageIsHttps = typeof location !== "undefined" && location.protocol === "https:";
  return new Error(
    `Couldn't reach the printer at ${base} (${why}). Check the printer is on and on the same Wi-Fi as this device, and its IP address is right. `
    + (base.startsWith("https:")
      ? `If it still fails, this device hasn't trusted the printer's certificate yet: open ${base}/ in the browser once and accept it (HARDWARE_SETUP.md, "Wi-Fi printer on iPad"), and check ePOS-Print is turned on in the printer.`
      : pageIsHttps
        ? "RsSmart POS is opened over https, so it can only reach the printer over https — turn on \"Use HTTPS\" (Configure)."
        : "Check ePOS-Print is turned on in the printer."),
  );
}

/**
 * Sends `bytes` to the ePOS printer `{ host, deviceId, https }` and waits for
 * its answer. Throws with a readable message when it doesn't print.
 */
export async function send(target, bytes, { fetchImpl } = {}) {
  const url = serviceUrl(target.host, target);
  const doFetch = fetchImpl || (typeof fetch !== "undefined" ? fetch : null);
  if (!doFetch) throw new Error("This browser can't send network requests.");
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT_MS + 5000) : null;
  let res;
  try {
    res = await doFetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        "If-Modified-Since": "Thu, 01 Jan 1970 00:00:00 GMT",
        SOAPAction: '""',
      },
      body: envelope(bytes),
      signal: ctrl?.signal,
    });
  } catch (e) {
    throw unreachable(url, e?.name === "AbortError" ? "no answer" : "no connection");
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`The printer answered with HTTP ${res.status} — check ePOS-Print is turned on and the device ID (Configure).`);
  const r = parseResponse(await res.text());
  if (!r.ok) throw new Error(r.message);
  return r;
}

/** Asks the printer for its status without printing: { ok, message }. */
export async function check(target, opts) {
  try {
    await send(target, null, opts);
    return { ok: true, message: `Wi-Fi printer at ${cleanHost(target.host)} answered and is ready.` };
  } catch (e) {
    return { ok: false, message: e.message };
  }
}
