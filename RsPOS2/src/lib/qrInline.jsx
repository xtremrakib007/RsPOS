// qrInline.jsx — renders a QR code directly into a page element (not a
// print popup). Ported from src/js/lib/qr-inline.js, used by
// Checkout.jsx's DuitNow QR payment step. Same davidshimjs/qrcodejs CDN
// script as print.js's printCustomerLabels, loaded lazily and cached on
// window so repeat renders (e.g. the amount changing) don't re-fetch it.
//
// The original took a containerEl and imperatively drew into it; here
// that's a small <QrInline> component wrapping the same lazy-load +
// draw logic around a ref, since a React component can't return raw DOM
// nodes from an external library without a mount point of its own.
import React, { useEffect, useRef } from "react";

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

/** Draws a fresh QR code for `text` into its own container, re-drawing
 * whenever `text` changes. Shows a plain-text fallback if the CDN script
 * fails to load (offline device, first use). */
export function QrInline({ text, size = 180 }) {
  const ref = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const el = ref.current;
    if (!el) return;
    el.innerHTML = "";
    loadQrLib()
      .then(() => {
        if (cancelled || !el) return;
        // eslint-disable-next-line no-new
        new window.QRCode(el, { text, width: size, height: size, correctLevel: window.QRCode.CorrectLevel.M });
      })
      .catch((e) => {
        if (cancelled || !el) return;
        el.innerHTML = `<p class="hint">Couldn't load the QR code (${e.message}). Reference text: <span class="mono">${text}</span></p>`;
      });
    return () => { cancelled = true; };
  }, [text, size]);

  return <div ref={ref} style={{ display: "flex", justifyContent: "center", padding: "12px 0" }} />;
}
