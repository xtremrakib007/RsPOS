// barcode.jsx — shared scan-input helpers, ported from src/js/lib/barcode.js.
//
// attachWedge() is unchanged pure DOM-event logic (USB/Bluetooth scanners
// present themselves as a keyboard typing fast and ending with Enter) —
// still takes a raw input element, so callers pass a ref.current.
//
// The original's openCameraScanner() built its own modal via
// Modal.open(bodyHtml) + manual querySelector/addEventListener wiring —
// per ui.jsx's phase-1 note, every such call site is rewritten to a real
// <Modal> component with JSX, not mechanically ported. That's
// <CameraScannerModal> below: native BarcodeDetector where the OS supports
// it, otherwise the bundled zxing-wasm ponyfill (works on Safari/Firefox
// and offline), same "stays open for repeat scans" behavior.
//
// attachGlobalScanner() adds page-wide scan capture so a scan still lands
// when the POS search box doesn't have focus.
import React, { useEffect, useRef } from "react";
import { Modal, useToast } from "./ui.jsx";

// A hardware scanner "types" a whole code in well under this per-key gap;
// people can't. Bluetooth scanners are slower than USB ones, hence the
// generous default — still far below human typing speed.
const SCAN_MAX_KEY_GAP_MS = 60;
const SCAN_MIN_LENGTH = 4;

function normalizeCode(raw, { prefix = "", suffix = "" } = {}) {
  let code = String(raw || "").trim();
  if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length);
  if (suffix && code.endsWith(suffix)) code = code.slice(0, code.length - suffix.length);
  return code.trim();
}

/** Wires an <input> so both fast keyboard-wedge scans and manual Enter
 * submit the same way. onScan(code, { fromScanner }) fires once per code;
 * `fromScanner` is true when the characters arrived at scanner speed, so
 * callers can skip "typed search" behaviour (like picking a highlighted
 * dropdown row) for real scans. The field is cleared afterwards.
 *
 * @param {{ prefix?: string, suffix?: string, dedupeMs?: number }} [opts]
 *   prefix/suffix: stripped from the raw scanned text before onScan fires.
 *   dedupeMs: the same exact code again within this window is dropped
 *   (guards against a scanner double-firing Enter on one physical scan). */
export function attachWedge(inputEl, onScan, opts = {}) {
  if (!inputEl) return () => {};
  const { dedupeMs = 0 } = opts;
  let lastCode = null;
  let lastAt = 0;
  let keyTimes = [];
  const handler = (e) => {
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = performance.now();
      if (!inputEl.value) keyTimes = [];
      keyTimes.push(now);
      return;
    }
    if (e.key !== "Enter") return;
    e.preventDefault();
    const code = normalizeCode(inputEl.value, opts);
    const times = keyTimes;
    keyTimes = [];
    inputEl.value = "";
    if (!code) return;
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    const fromScanner = times.length >= SCAN_MIN_LENGTH && gaps.every((g) => g < SCAN_MAX_KEY_GAP_MS)
      && performance.now() - times[times.length - 1] < SCAN_MAX_KEY_GAP_MS * 3;
    const now = Date.now();
    if (dedupeMs > 0 && code === lastCode && (now - lastAt) < dedupeMs) return;
    lastCode = code;
    lastAt = now;
    onScan(code, { fromScanner });
  };
  inputEl.addEventListener("keydown", handler);
  return () => inputEl.removeEventListener("keydown", handler);
}

function isEditable(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === "TEXTAREA") return true;
  if (el.tagName !== "INPUT") return false;
  return !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"].includes(el.type);
}

/** Puts a React-controlled input back to `value` (React ignores a plain
 * `el.value = ...`, so go through the native setter and fire "input"). */
function restoreValue(el, value) {
  try {
    const proto = el.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  } catch { /* leave as typed */ }
}

/** Catches scanner input anywhere on the page — not just while a specific
 * field has focus — so a scan after the cashier clicked a button or a
 * quantity box still reaches the cart. A keystroke burst at scanner speed
 * ending in Enter is treated as a scan: if it landed in some other text
 * field, that field is put back the way it was and the code goes to
 * onScan instead. Keys typed at human speed are left alone. `skipEl` (the
 * field that already handles scans itself via attachWedge) is ignored.
 * Returns an unsubscribe function. */
export function attachGlobalScanner(onScan, opts = {}) {
  const { skipEl = null, dedupeMs = 0 } = opts;
  let buf = "";
  let last = 0;
  let startTarget = null;
  let startValue = null;
  let lastCode = null;
  let lastAt = 0;

  const reset = () => { buf = ""; startTarget = null; startValue = null; };

  const onKeyDown = (e) => {
    const target = e.target;
    const skip = typeof skipEl === "function" ? skipEl() : skipEl;
    if (skip && target === skip) { reset(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) { reset(); return; }
    const now = performance.now();
    if (now - last > SCAN_MAX_KEY_GAP_MS) reset();
    last = now;

    if (e.key.length === 1) {
      if (!buf) {
        startTarget = target;
        startValue = isEditable(target) ? target.value : null;
      }
      buf += e.key;
      // Don't let scanned characters trigger buttons/links (e.g. Space).
      if (!isEditable(target) && buf.length > 1) e.preventDefault();
      return;
    }
    if (e.key === "Enter" && buf.length >= SCAN_MIN_LENGTH) {
      const code = normalizeCode(buf, opts);
      const editable = startTarget && startValue !== null && isEditable(startTarget);
      const originalTarget = startTarget;
      const originalValue = startValue;
      reset();
      if (!code) return;
      e.preventDefault();
      e.stopPropagation();
      if (editable) restoreValue(originalTarget, originalValue);
      const t = Date.now();
      if (dedupeMs > 0 && code === lastCode && (t - lastAt) < dedupeMs) return;
      lastCode = code;
      lastAt = t;
      onScan(code, { fromScanner: true });
      return;
    }
    if (e.key !== "Shift") reset();
  };

  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}

export function isCameraSupported() {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices;
}

/** Native BarcodeDetector where the OS backs it (Chrome on Android,
 * ChromeOS, macOS); everywhere else the bundled zxing-wasm ponyfill,
 * with its .wasm served from this app (not a CDN) so it works offline. */
let detectorCtorPromise = null;
export function loadBarcodeDetector() {
  if (!detectorCtorPromise) {
    detectorCtorPromise = (async () => {
      if (typeof window !== "undefined" && "BarcodeDetector" in window) {
        try {
          const formats = await window.BarcodeDetector.getSupportedFormats();
          if (formats.includes("ean_13") && formats.includes("code_128")) return window.BarcodeDetector;
        } catch { /* fall through to the ponyfill */ }
      }
      const [mod, wasm] = await Promise.all([
        import("barcode-detector/ponyfill"),
        import("zxing-wasm/reader/zxing_reader.wasm?url"),
      ]);
      mod.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith(".wasm") ? wasm.default : prefix + path) },
      });
      return mod.BarcodeDetector;
    })().catch((e) => { detectorCtorPromise = null; throw e; });
  }
  return detectorCtorPromise;
}

/** Camera-scan modal — same job as the original's openCameraScanner(),
 * as a component: renders a live video feed and calls onScan(code) once
 * per detected value, staying open so multiple items can be scanned in a
 * row. */
export function CameraScannerModal({ onScan, onClose }) {
  const toast = useToast();
  const videoRef = useRef(null);
  const lastRef = useRef(null);

  useEffect(() => {
    let stream = null;
    let stopped = false;
    (async () => {
      if (!isCameraSupported()) {
        toast.err("Camera barcode scanning isn't supported in this browser — use manual entry or a USB/Bluetooth scanner instead.");
        onClose();
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      } catch {
        toast.err("Couldn't access the camera — check permissions.");
        onClose();
        return;
      }
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      if (videoRef.current) videoRef.current.srcObject = stream;
      let BarcodeDetectorCtor;
      try {
        BarcodeDetectorCtor = await loadBarcodeDetector();
      } catch {
        toast.err("Couldn't start the barcode reader — use manual entry or a USB/Bluetooth scanner instead.");
        onClose();
        return;
      }
      if (stopped) return;
      const detector = new BarcodeDetectorCtor({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"] });
      (async function loop() {
        while (!stopped) {
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length) {
              const value = codes[0].rawValue;
              if (lastRef.current) lastRef.current.textContent = `Last scan: ${value}`;
              onScan(value);
            }
          } catch { /* frame not ready yet; keep looping */ }
          await new Promise((r) => setTimeout(r, 350));
        }
      })();
    })();
    return () => {
      stopped = true;
      if (stream) stream.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Modal title="Scan barcode" onClose={onClose}>
      <video ref={videoRef} autoPlay playsInline muted style={{ width: "100%", borderRadius: 8, background: "#000" }} />
      <p className="hint" style={{ marginTop: 10 }}>Point the camera at a barcode. It'll be added automatically.</p>
      <div ref={lastRef} className="hint mono"></div>
    </Modal>
  );
}
