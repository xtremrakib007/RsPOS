// qr-inline.js — renders a QR code directly into a page element (not a
// print popup — see print.js's printCustomerLabels for that variant).
// Used by checkout-screen.js's DuitNow QR payment step, where the cashier
// needs to show a live code on screen for the customer to scan, not print
// one. Same davidshimjs/qrcodejs CDN as printCustomerLabels, loaded lazily
// and cached on window so repeat renders (e.g. amount changes) don't
// re-fetch the script.
let loadPromise = null;

function loadQrLib() {
  if (window.QRCode) return Promise.resolve();
  if (loadPromise) return loadPromise;
  loadPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load QR library — check your internet connection"));
    document.head.appendChild(script);
  });
  return loadPromise;
}

/** Clears containerEl and draws a fresh QR code for `text` into it. Safe to
 * call repeatedly (e.g. every time the sale total changes) — each call
 * wipes the previous code first. Shows a plain-text fallback if the CDN
 * script fails to load (offline device, first use). */
export async function renderQrInto(containerEl, text, size = 180) {
  containerEl.innerHTML = "";
  try {
    await loadQrLib();
    new window.QRCode(containerEl, { text, width: size, height: size, correctLevel: window.QRCode.CorrectLevel.M });
  } catch (e) {
    containerEl.innerHTML = `<p class="hint">Couldn't load the QR code (${e.message}). Reference text: <span class="mono">${text}</span></p>`;
  }
}
