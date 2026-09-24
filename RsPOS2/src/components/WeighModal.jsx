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

export function WeighModal({ product, config, onConfirm, onClose }) {
  const toast = useToast();
  const isBle = config?.connectionType === "bluetooth";
  const [supported] = useState(isBle ? Bluetooth.isSupported() : Scale.isSupported());
  const [live, setLive] = useState(null); // { grams, stable }
  const [manualKg, setManualKg] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const stopRef = useRef(null);

  async function startBleStream() {
    const paired = await Bluetooth.getPairedDevices();
    const device = (config?.bleDeviceId ? paired.find((d) => d.id === config.bleDeviceId) : paired[0]) || null;
    if (!device) { setError("No Bluetooth scale paired — enter weight manually, or pair one in Settings → Hardware & Devices."); return; }
    const stop = await Bluetooth.streamBleWeight(device, (reading) => setLive(reading), { preset: config?.blePreset });
    stopRef.current = stop;
  }

  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    (async () => {
      try {
        if (isBle) {
          await startBleStream();
          return;
        }
        const port = await Scale.getAuthorizedPort();
        if (!port) { setError("No scale connected — enter weight manually, or connect one in Settings → Hardware & Devices."); return; }
        const stop = await Scale.streamWeight((reading) => { if (!cancelled) setLive(reading); }, {
          protocol: config?.protocol,
          stableThresholdG: config?.stableThresholdG,
          stableWindowMs: config?.stableWindowMs,
        });
        stopRef.current = stop;
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
    })();
    return () => { cancelled = true; stopRef.current?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect() {
    setConnecting(true);
    try {
      if (isBle) {
        const preset = Bluetooth.BLE_SCALE_PRESETS[config?.blePreset] || Bluetooth.BLE_SCALE_PRESETS["sig-weight-scale"];
        const device = await Bluetooth.scanForDevice([preset.service]);
        setError("");
        const stop = await Bluetooth.streamBleWeight(device, (reading) => setLive(reading), { preset: config?.blePreset });
        stopRef.current = stop;
      } else {
        await Scale.connectScale();
        setError("");
        const stop = await Scale.streamWeight((reading) => setLive(reading), {
          protocol: config?.protocol, stableThresholdG: config?.stableThresholdG, stableWindowMs: config?.stableWindowMs,
        });
        stopRef.current = stop;
      }
    } catch (e) {
      toast.err("Connect failed: " + e.message);
    }
    setConnecting(false);
  }

  const liveKg = live ? live.grams / 1000 : null;
  const unitPrice = Number(product.price || 0);
  const previewKg = liveKg ?? Number(manualKg || 0);
  const previewTotal = previewKg * unitPrice;

  function confirmLive() {
    if (!liveKg || liveKg <= 0) { toast.err("Waiting for a valid reading."); return; }
    onConfirm(liveKg);
  }

  function confirmManual() {
    const kg = Number(manualKg);
    if (!(kg > 0)) { toast.err("Enter a weight greater than 0."); return; }
    onConfirm(kg);
  }

  /** Prints a self-service/pre-pack label whose barcode encodes this
   * product's PLU + the current weight, so scanning it later at the till
   * (see Pos.jsx handleScan + lib/weightBarcode.js) adds the item and its
   * weight automatically — no second manual weigh-in needed at checkout. */
  function printLabel() {
    const kg = liveKg ?? Number(manualKg || 0);
    if (!(kg > 0)) { toast.err("Get a weight reading first."); return; }
    if (!product.plu) { toast.err("This product has no PLU set — add one on its Products page first."); return; }
    const wbCfg = HardwareManager.getConfig("scanner").weightBarcode;
    const code = encodeWeightBarcode(product.plu, kg * 1000, wbCfg);
    const lpCfg = HardwareManager.getConfig("labelPrinter");
    printBarcodeLabels({ ...product, barcode: code }, 1, undefined, { sizeMm: lpCfg.labelSize, template: lpCfg.template });
  }

  return (
    <Modal title={`Weigh — ${product.name}`} onClose={onClose}>
      <p className="hint">{fmtMoney(unitPrice)} per {product.unit || "kg"}</p>

      {supported ? (
        <div className="card" style={{ padding: 14, marginBottom: 14 }}>
          {live ? (
            <>
              <div className="stat-value mono" style={{ fontSize: 28 }}>{liveKg.toFixed(3)} kg</div>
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
      {manualKg && <p className="hint">≈ {fmtMoney(Number(manualKg || 0) * unitPrice)}</p>}
      <button className="btn btn-block" type="button" onClick={confirmManual}>Add with manual weight</button>
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <button className="btn btn-ghost btn-block" type="button" onClick={printLabel}>&#9878; Print weighed label</button>
      <p className="hint">Prints a barcode label encoding this weight — scanning it later adds the item automatically.{!product.plu && " Needs a PLU set on this product first."}</p>
    </Modal>
  );
}
