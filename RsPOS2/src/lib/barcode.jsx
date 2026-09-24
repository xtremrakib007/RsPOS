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
// <CameraScannerModal> below: same WASM BarcodeDetector approach (works on
// Safari/Firefox too, unlike the native BarcodeDetector, which silently
// resolves to [] forever on devices missing the OS-level backend), same
// "stays open for repeat scans" behavior, now driven by useEffect for
// camera lifecycle instead of a video._stop escape hatch.
import React, { useEffect, useRef } from "react";
import { Modal, useToast } from "./ui.jsx";

/** Wires an <input> so both fast keyboard-wedge scans and manual Enter
 * submit the same way. onScan(code) fires once per code; the field is
 * cleared afterward so the next scan can land immediately.
 *
 * @param {{ prefix?: string, suffix?: string, dedupeMs?: number }} [opts]
 *   prefix/suffix: stripped from the raw scanned text before onScan fires,
 *   for scanners configured to wrap codes (e.g. a leading "P" the scanner
 *   itself is set to emit). dedupeMs: if the same exact code is scanned
 *   again within this window, it's silently dropped instead of double-
 *   adding — guards against an accidental double-trigger on one physical
 *   scan (some scanners fire Enter twice), not a normal deliberate rescan
 *   of the same item a few seconds later. Defaults preserve old behavior
 *   (no prefix/suffix, no dedupe window) for any caller that doesn't pass opts. */
export function attachWedge(inputEl, onScan, opts = {}) {
  if (!inputEl) return () => {};
  const { prefix = "", suffix = "", dedupeMs = 0 } = opts;
  let lastCode = null;
  let lastAt = 0;
  const handler = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      let code = inputEl.value.trim();
      inputEl.value = "";
      if (!code) return;
      if (prefix && code.startsWith(prefix)) code = code.slice(prefix.length);
      if (suffix && code.endsWith(suffix)) code = code.slice(0, code.length - suffix.length);
      code = code.trim();
      if (!code) return;
      const now = Date.now();
      if (dedupeMs > 0 && code === lastCode && (now - lastAt) < dedupeMs) return;
      lastCode = code;
      lastAt = now;
      onScan(code);
    }
  };
  inputEl.addEventListener("keydown", handler);
  return () => inputEl.removeEventListener("keydown", handler);
}

export function isCameraSupported() {
  return typeof navigator !== "undefined" && !!navigator.mediaDevices;
}

/** Loaded lazily, same CDN ponyfill the original used, so every device
 * (including Safari/Firefox, which don't implement the native
 * BarcodeDetector at all) gets identical, dependable detection. */
let detectorCtorPromise = null;
function loadBarcodeDetector() {
  if (!detectorCtorPromise) {
    detectorCtorPromise = import(
      /* @vite-ignore */ "https://cdn.jsdelivr.net/npm/barcode-detector@3.2.1/dist/es/ponyfill.js"
    ).then((mod) => mod.BarcodeDetector);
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
      const BarcodeDetectorCtor = await loadBarcodeDetector();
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
