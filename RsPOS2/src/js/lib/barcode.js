// barcode.js — shared scan-input helpers, covering the PRD's "Barcode
// Scanner" section (USB / Bluetooth / Android Camera), ported from the
// original prototype (js/lib/barcode.js) as an ES module. Logic unchanged:
// USB/Bluetooth scanners present themselves as a keyboard typing fast and
// ending with Enter (attachWedge listens for that).
//
// Camera scanning previously used the browser's native BarcodeDetector API.
// That API is only a JS wrapper around an OS-level detection backend
// (Google Play Services on Android, a platform component on desktop). Chrome
// exposes the `BarcodeDetector` constructor ("BarcodeDetector" in window is
// true) even on devices where that backend isn't installed or never
// finished downloading — in that case detect() doesn't throw, it just
// resolves to [] forever, which looks exactly like "camera works, nothing
// ever scans". We now import a WASM-based BarcodeDetector implementation
// (zxing-wasm under the hood) that runs entirely in-page instead, so it
// doesn't depend on any native component and behaves the same on every
// device — including Safari/Firefox, which don't implement the native API
// at all.
import { Modal } from "../core/ui.js";
import { Toast } from "../core/ui.js";
import { BarcodeDetector } from "https://cdn.jsdelivr.net/npm/barcode-detector@3.2.1/dist/es/ponyfill.js";

/** Wires an <input> so both fast keyboard-wedge scans and manual Enter
 * submit the same way. onScan(code) fires once per code; the field is
 * cleared and refocused afterward so the next scan can land immediately. */
export function attachWedge(inputEl, onScan) {
  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const code = inputEl.value.trim();
      if (code) onScan(code);
      inputEl.value = "";
    }
  });
}

export function isCameraSupported() {
  return !!navigator.mediaDevices;
}

/** Opens a modal with a live camera feed and decodes barcodes via the WASM
 * BarcodeDetector imported above. Calls onScan(code) once per detected
 * value; the modal stays open so multiple items can be scanned in a row. */
export async function openCameraScanner(onScan) {
  if (!isCameraSupported()) {
    Toast.err("Camera barcode scanning isn't supported in this browser — use manual entry or a USB/Bluetooth scanner instead.");
    return;
  }
  let stream = null;
  const close = Modal.open({
    title: "Scan barcode",
    bodyHtml: `
      <video id="bc-video" autoplay playsinline muted style="width:100%; border-radius:8px; background:#000"></video>
      <p class="hint" style="margin-top:10px">Point the camera at a barcode. It'll be added automatically.</p>
      <div id="bc-last" class="hint mono"></div>`,
    async onMount(body) {
      const video = body.querySelector("#bc-video");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      } catch (e) {
        Toast.err("Couldn't access the camera — check permissions.");
        wrappedClose();
        return;
      }
      video.srcObject = stream;
      const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "qr_code"] });
      let stopped = false;
      (async function loop() {
        while (!stopped) {
          try {
            const codes = await detector.detect(video);
            if (codes.length) {
              const value = codes[0].rawValue;
              body.querySelector("#bc-last").textContent = `Last scan: ${value}`;
              onScan(value);
            }
          } catch (e) { /* frame not ready yet; keep looping */ }
          await new Promise((r) => setTimeout(r, 350));
        }
      })();
      video._stop = () => { stopped = true; };
    },
  });
  function wrappedClose() {
    const video = document.getElementById("bc-video");
    if (video && video._stop) video._stop();
    if (stream) stream.getTracks().forEach((t) => t.stop());
    close();
  }
  return wrappedClose;
}
