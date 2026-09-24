// qrInline.jsx — renders a QR code directly into a page element (not a
// printout). Used by CheckoutModal's DuitNow QR payment step. Draws with
// the bundled `qrcode` npm package, so it works offline — no CDN script.
import React, { useEffect, useRef } from "react";
import QRCode from "qrcode";

/** Draws a fresh QR code for `text` into a canvas, re-drawing whenever
 * `text` changes. Shows the text itself if it can't be encoded. */
export function QrInline({ text, size = 180 }) {
  const canvasRef = useRef(null);
  const errRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (errRef.current) errRef.current.textContent = "";
    QRCode.toCanvas(canvas, String(text ?? ""), { width: size, margin: 0, errorCorrectionLevel: "M" })
      .catch((e) => {
        if (cancelled || !errRef.current) return;
        errRef.current.textContent = `Couldn't draw the QR code (${e.message}). Reference text: ${text}`;
      });
    return () => { cancelled = true; };
  }, [text, size]);

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "12px 0" }}>
      <canvas ref={canvasRef} width={size} height={size} />
      <p ref={errRef} className="hint mono"></p>
    </div>
  );
}
