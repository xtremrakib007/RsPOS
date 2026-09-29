// qzTray.js — optional bridge to QZ Tray (https://qz.io), a small free
// helper app installed on the till PC that lets a web page print to any
// OS-installed printer silently (no print dialog) and send raw ESC/POS
// bytes — including the cash-drawer pulse — to it.
//
// Why this exists: on Windows, a USB receipt printer is owned by the
// Windows printer driver, so WebUSB (cashDrawer.js "usb" mode) can't open
// it without replacing that driver, which then breaks normal printing.
// QZ Tray talks to the printer THROUGH the installed driver, so one
// printer can print receipts and pop the drawer at the same time. It's
// the recommended setup for Windows tills; nothing requires it.
//
// Trust: QZ Tray asks the cashier to approve each unsigned request. To
// stop those prompts, set VITE_QZ_CERTIFICATE (the site's public
// certificate) at build time and deploy the `qzSign` Cloud Function with
// the matching private key — see HARDWARE_SETUP.md.
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase.js";

let qzPromise = null;
let connectPromise = null;

function loadQz() {
  if (!qzPromise) {
    qzPromise = import("qz-tray").then((mod) => {
      const qz = mod.default || mod;
      const cert = import.meta.env.VITE_QZ_CERTIFICATE;
      if (cert) {
        qz.security.setCertificatePromise((resolve) => resolve(cert.replace(/\\n/g, "\n")));
        qz.security.setSignatureAlgorithm("SHA512");
        const sign = httpsCallable(functions, "qzSign");
        qz.security.setSignaturePromise((toSign) => (resolve, reject) => {
          sign({ request: toSign }).then((r) => resolve(r.data.signature)).catch(reject);
        });
      } else {
        // Unsigned: QZ Tray shows its own "Allow" prompt to the cashier.
        qz.security.setCertificatePromise((resolve) => resolve());
        qz.security.setSignaturePromise(() => (resolve) => resolve());
      }
      return qz;
    });
  }
  return qzPromise;
}

/** Connects to the locally running QZ Tray (reusing an open connection).
 * Rejects with a readable message if QZ Tray isn't installed/running. */
export async function connect() {
  const qz = await loadQz();
  if (qz.websocket.isActive()) return qz;
  if (!connectPromise) {
    connectPromise = qz.websocket.connect({ retries: 1, delay: 1 })
      .catch((e) => {
        throw new Error(`QZ Tray isn't running on this computer — install it from qz.io and start it. (${e?.message || e})`);
      })
      .finally(() => { connectPromise = null; });
  }
  await connectPromise;
  return qz;
}

export async function isRunning() {
  try { await connect(); return true; } catch { return false; }
}

/** Names of every printer installed in the OS on this till. */
export async function listPrinters() {
  const qz = await connect();
  const found = await qz.printers.find();
  return Array.isArray(found) ? found : [found];
}

export async function getDefaultPrinter() {
  const qz = await connect();
  return qz.printers.getDefault();
}

function toBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** Sends raw bytes (ESC/POS) straight to a named printer, bypassing the
 * driver's page rendering. */
export async function printRaw(printerName, bytes) {
  if (!printerName) throw new Error("No printer selected for QZ Tray.");
  const qz = await connect();
  const config = qz.configs.create(printerName);
  await qz.print(config, [{ type: "raw", format: "command", flavor: "base64", data: toBase64(bytes) }]);
}

/** Sends raw bytes straight to a network printer's IP (usually port 9100,
 * "RAW/JetDirect") — no printer driver needed. Browsers can't open network
 * sockets themselves, so this goes through QZ Tray on the till PC. */
export async function printRawNetwork(host, port, bytes) {
  const qz = await connect();
  const config = qz.configs.create({ host, port: Number(port) || 9100 });
  await qz.print(config, [{ type: "raw", format: "command", flavor: "base64", data: toBase64(bytes) }]);
}

/** Prints a full HTML document silently to a named printer. widthMm /
 * heightMm size the page (height omitted = continuous receipt roll). */
export async function printHtml(printerName, html, { widthMm, heightMm } = {}) {
  if (!printerName) throw new Error("No printer selected for QZ Tray.");
  const qz = await connect();
  const size = widthMm ? { width: widthMm, height: heightMm || null } : null;
  const config = qz.configs.create(printerName, {
    units: "mm",
    margins: 0,
    scaleContent: false,
    ...(size ? { size } : {}),
  });
  await qz.print(config, [{ type: "pixel", format: "html", flavor: "plain", data: html }]);
}
