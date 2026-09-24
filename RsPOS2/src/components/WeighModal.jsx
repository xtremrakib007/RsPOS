// WeighModal.jsx — "Place Product on Scale -> Read Weight -> Send Weight to
// POS -> Calculate Price" (PRD section 6), for products sold by weight
// (Unit = kg/g on Products). Always offers manual entry alongside the live
// reading, since a scale being disconnected must never block a sale (SRS:
// "Allow the POS to continue operating when optional hardware is
// disconnected").
import React, { useEffect, useRef, useState } from "react";
import { Modal, useToast, fmtMoney } from "../lib/ui.jsx";
import * as Scale from "../lib/scale.js";
import * as Bluetooth from "../lib/bluetooth.js";
import { encodeWeightBarcode } from "../lib/weightBarcode.js";
import { printBarcodeLabels } from "../lib/print.js";
import { HardwareManager } from "../lib/hardwareManager.js";

/** Price of `grams` of a product priced per its own unit (kg or g). */
function priceFor(product, grams) {
  const perGram = String(product.unit || "").trim().toLowerCase() === "g";
  return (perGram ? grams : grams / 1000) * Number(product.price || 0);
}

export function WeighModal({ product, config, onConfirm, onClose }) {
  const toast = useToast();
  const isBle = config?.connectionType === "bluetooth";
  const [supported] = useState(isBle ? Bluetooth.isSupported() : Scale.isSupported());
  const [live, setLive] = useState(null); // { grams, stable }
  const [manualKg, setManualKg] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const stopRef = useRef(null);
  const unmountedRef = useRef(false);

  // Registers a stream's stop(). If the modal already closed while the
  // stream was still connecting, stop it straight away so the scale's
  // port/connection isn't left open for the next weigh.
  async function adopt(stop) {
    if (unmountedRef.current) { await stop(); return; }
    await stopRef.current?.();
    stopRef.current = stop;
  }

  const onReading = (reading) => { if (!unmountedRef.current) setLive(reading); };

  async function startStream() {
    if (isBle) {
      const paired = await Bluetooth.getPairedDevices();
      const device = (config?.bleDeviceId ? paired.find((d) => d.id === config.bleDeviceId) : paired[0]) || null;
      if (!device) { setError("No Bluetooth scale paired — enter weight manually, or pair one in Settings → Hardware & Devices."); return; }
      await adopt(await Bluetooth.streamBleWeight(device, onReading, config));
      return;
    }
    const port = await Scale.getAuthorizedPort();
    if (!port) { setError("No scale connected — enter weight manually, or connect one in Settings → Hardware & Devices."); return; }
    await adopt(await Scale.streamWeight(onReading, config));
  }

  useEffect(() => {
    unmountedRef.current = false;
    if (supported) {
      startStream().catch((e) => { if (!unmountedRef.current) setError(e.message); });
    }
    return () => {
      unmountedRef.current = true;
      stopRef.current?.();
      stopRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect() {
    setConnecting(true);
    try {
      if (isBle) {
        const preset = Bluetooth.resolveBlePreset(config);
        const device = await Bluetooth.scanForDevice([preset.service]);
        HardwareManager.setConfig("scale", { bleDeviceId: device.id });
        setError("");
        await adopt(await Bluetooth.streamBleWeight(device, onReading, config));
      } else {
        await Scale.connectScale();
        setError("");
        await adopt(await Scale.streamWeight(onReading, config));
      }
    } catch (e) {
      if (e.name !== "NotFoundError") toast.err("Connect failed: " + e.message);
    }
    setConnecting(false);
  }

  const liveGrams = live ? live.grams : null;
  const unitLabel = product.unit || "kg";
  const previewGrams = liveGrams ?? Number(manualKg || 0) * 1000;
  const previewTotal = priceFor(product, previewGrams);

  function confirmLive() {
    if (!(liveGrams > 0)) { toast.err("Waiting for a valid reading."); return; }
    onConfirm(liveGrams);
  }

  function confirmManual() {
    const kg = Number(manualKg);
    if (!(kg > 0)) { toast.err("Enter a weight greater than 0."); return; }
    onConfirm(kg * 1000);
  }

  /** Prints a self-service/pre-pack label whose barcode encodes this
   * product's PLU + the current weight, so scanning it later at the till
   * (see Pos.jsx handleScan + lib/weightBarcode.js) adds the item and its
   * weight automatically — no second manual weigh-in needed at checkout. */
  function printLabel() {
    const grams = liveGrams ?? Number(manualKg || 0) * 1000;
    if (!(grams > 0)) { toast.err("Get a weight reading first."); return; }
    if (!product.plu) { toast.err("This product has no PLU set — add one on its Products page first."); return; }
    const wbCfg = HardwareManager.getConfig("scanner").weightBarcode;
    if (!wbCfg.enabled) { toast.err("Turn on weight-embedded barcodes in Settings → Hardware → Barcode Scanner first, or the till won't recognise this label."); return; }
    const code = encodeWeightBarcode(product.plu, grams, wbCfg);
    const lpCfg = HardwareManager.getConfig("labelPrinter");
    const total = priceFor(product, grams);
    printBarcodeLabels(
      { ...product, barcode: code, price: total, unit: "", name: `${product.name} — ${(grams / 1000).toFixed(3)}kg` },
      1, undefined, { sizeMm: lpCfg.labelSize, template: lpCfg.template },
    ).catch((e) => toast.err("Label print failed: " + e.message));
  }

  return (
    <Modal title={`Weigh — ${product.name}`} onClose={onClose}>
      <p className="hint">{fmtMoney(Number(product.price || 0))} per {unitLabel}</p>

      {supported ? (
        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          {live ? (
            <>
              <div className="stat-value mono" style={{ fontSize: 28 }}>{(liveGrams / 1000).toFixed(3)} kg</div>
              <div className={`badge ${live.stable ? "badge-ok" : "badge-warn"}`} style={{ marginTop: 4 }}>
                {live.stable ? "✓ Stable" : "⚠ Settling…"}
              </div>
              <div className="stat-sub" style={{ marginTop: 8 }}>≈ {fmtMoney(previewTotal)}</div>
              <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} disabled={!live.stable} onClick={confirmLive}>
                {live.stable ? "Use this weight" : "Waiting for stable reading…"}
              </button>
            </>
          ) : (
            <>
              <p className="hint">{error || "Reading scale…"}</p>
              {error && <button className="btn btn-block" type="button" disabled={connecting} onClick={connect}>{connecting ? (isBle ? "Scanning…" : "Waiting for device picker…") : (isBle ? "Scan for Bluetooth scale" : "Connect scale")}</button>}
            </>
          )}
        </div>
      ) : (
        <p className="hint" style={{ marginBottom: 14 }}>Live scale reading needs Chrome or Edge ({isBle ? "Web Bluetooth" : "Web Serial"}) — not available in this browser. Enter the weight manually below.</p>
      )}

      <div style={{ borderTop: "1px solid var(--line)", margin: "4px 0 14px" }}></div>
      <h3 style={{ marginTop: 0 }}>Manual entry</h3>
      <div className="field">
        <label>Weight (kg)</label>
        <input type="number" min="0" step="0.001" autoFocus={!supported} value={manualKg} onChange={(e) => setManualKg(e.target.value)} />
      </div>
      {manualKg && <p className="hint">≈ {fmtMoney(priceFor(product, Number(manualKg || 0) * 1000))}</p>}
      <button className="btn btn-block" type="button" onClick={confirmManual}>Add with manual weight</button>
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <button className="btn btn-ghost btn-block" type="button" onClick={printLabel}>&#9878; Print weighed label</button>
      <p className="hint">Prints a barcode label encoding this weight — scanning it later adds the item automatically.{!product.plu && " Needs a PLU set on this product first."}</p>
    </Modal>
  );
}
