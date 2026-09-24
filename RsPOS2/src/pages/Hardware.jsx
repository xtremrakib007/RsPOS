// Hardware.jsx — Settings → Hardware & Devices (PRD sections 1 & 9: the
// device-card grid plus the Hardware Test Center). Every card reads/writes
// through HardwareManager so no device-specific storage logic leaks into
// this component beyond what each Configure modal needs for its own
// connect/test flow.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { Modal, useToast, fmtDate } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { HardwareManager, useHardware, DEVICE_TYPES, DEVICE_META } from "../lib/hardwareManager.js";
import * as CashDrawer from "../lib/cashDrawer.js";
import * as Scale from "../lib/scale.js";
import * as Bluetooth from "../lib/bluetooth.js";
import { printTestReceipt, printTestLabel } from "../lib/print.js";
import { WEIGHT_BARCODE_PRESETS, looksLikeWeightBarcode, decodeWeightBarcode } from "../lib/weightBarcode.js";
import "../styles/hardware.css";

function StatusBadge({ status }) {
  const map = {
    connected: { cls: "badge-ok", text: "✓ Connected" },
    disconnected: { cls: "badge-bad", text: "✕ Disconnected" },
    "config-required": { cls: "badge-warn", text: "⚠ Configuration required" },
    unknown: { cls: "badge-muted", text: "Not set up" },
  };
  const m = map[status] || map.unknown;
  return <span className={`badge ${m.cls}`}>{m.text}</span>;
}

// ---- Configure modals — one per device type -----------------------------

function ScannerConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [testValue, setTestValue] = useState("");
  const [wbTest, setWbTest] = useState("");
  const wb = form.weightBarcode;

  function setWb(patch) { setForm({ ...form, weightBarcode: { ...form.weightBarcode, ...patch } }); }
  function togglePrefix(p) {
    const set = new Set(wb.prefixes);
    set.has(p) ? set.delete(p) : set.add(p);
    setWb({ prefixes: Array.from(set).sort() });
  }

  const wbDecoded = wbTest && looksLikeWeightBarcode(wbTest, wb) ? decodeWeightBarcode(wbTest, wb) : null;

  function save() {
    HardwareManager.setConfig("scanner", form);
    HardwareManager.setStatus("scanner", "connected");
    toast.ok("Scanner settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Barcode Scanner" onClose={onClose}>
      <div className="field"><label>Connection type</label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="keyboard-wedge">USB / Bluetooth (keyboard-emulation)</option>
          <option value="usb">USB (dedicated)</option>
          <option value="bluetooth">Bluetooth</option>
        </select>
      </div>
      <p className="hint">USB and Bluetooth barcode scanners almost always work as keyboard-emulation ("wedge") devices — pair or plug them in at the OS level (Settings → Bluetooth, or Windows/macOS device pairing), then they just type into whatever field is focused. There's deliberately no "Scan for scanner" button here: keyboard-wedge scanners pair as classic Bluetooth HID devices, which browsers have no API to detect — once paired at the OS level, though, the scan test below will pick it up immediately.</p>
      <div className="field"><label>Label <span className="hint">(for your reference)</span></label>
        <input value={form.label} placeholder="e.g. Counter 1 scanner" onChange={(e) => setForm({ ...form, label: e.target.value })} />
      </div>
      <div className="field-row">
        <div className="field"><label>Prefix to strip</label><input value={form.prefix} placeholder="optional" onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></div>
        <div className="field"><label>Suffix to strip</label><input value={form.suffix} placeholder="optional" onChange={(e) => setForm({ ...form, suffix: e.target.value })} /></div>
      </div>
      <div className="field"><label>Ignore a repeat scan of the same code within (ms)</label>
        <input type="number" min="0" step="100" value={form.dedupeMs} onChange={(e) => setForm({ ...form, dedupeMs: Number(e.target.value) || 0 })} />
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={form.addToCartOnScan} onChange={(e) => setForm({ ...form, addToCartOnScan: e.target.checked })} />
        <span>Add scanned product directly to cart (POS)</span>
      </label>
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <h3 style={{ marginTop: 0 }}>Scan test</h3>
      <p className="hint">Click into the field below and scan any barcode — the prefix/suffix rules above are applied.</p>
      <input className="mono" autoFocus placeholder="Scan here…" value={testValue}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          let code = e.currentTarget.value.trim();
          if (form.prefix && code.startsWith(form.prefix)) code = code.slice(form.prefix.length);
          if (form.suffix && code.endsWith(form.suffix)) code = code.slice(0, code.length - form.suffix.length);
          setTestValue(code.trim());
        }}
        onChange={(e) => setTestValue(e.target.value)} />
      {testValue && <p className="hint">Last scan: <span className="mono">{testValue}</span></p>}
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <h3 style={{ marginTop: 0 }}>Weight-embedded barcodes <span className="hint">(deli/meat counter)</span></h3>
      <p className="hint">For scale/label printers that bake a PLU + weight (or a pre-computed price) into the barcode itself, instead of pointing at a fixed catalog code. Give each weighed product a PLU on its Products page to match.</p>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={wb.enabled} onChange={(e) => setWb({ enabled: e.target.checked })} />
        <span>Enable weight-embedded barcode decoding</span>
      </label>
      {wb.enabled && (
        <>
          <div className="field"><label>Barcode layout</label>
            <select value={wb.preset} onChange={(e) => setWb({ preset: e.target.value })}>
              {Object.entries(WEIGHT_BARCODE_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          </div>
          <div className="field"><label>Prefix digits that mark a weight-embedded code</label>
            <div className="pill-row" style={{ flexWrap: "wrap" }}>
              {["20", "21", "22", "23", "24", "25", "26", "27", "28", "29", "02"].map((p) => (
                <button key={p} type="button" className={`pill ${wb.prefixes.includes(p) ? "active" : ""}`} onClick={() => togglePrefix(p)}>{p}</button>
              ))}
            </div>
          </div>
          <div className="field"><label>Test decode <span className="hint">(scan or paste a sample code)</span></label>
            <input className="mono" value={wbTest} onChange={(e) => setWbTest(e.target.value.trim())} placeholder="e.g. 2004011012346" />
          </div>
          {wbTest && (
            wbDecoded
              ? <p className="hint">PLU <strong>{wbDecoded.pluCode}</strong> — {wbDecoded.mode === "weight-grams" ? `${(wbDecoded.grams / 1000).toFixed(3)} kg` : `RM ${(wbDecoded.priceCents / 100).toFixed(2)}`}</p>
              : <p className="hint">Doesn't match the selected layout/prefixes.</p>
          )}
        </>
      )}
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={save}>Save scanner settings</button>
    </Modal>
  );
}

function ReceiptPrinterConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [paperWidth, setPaperWidth] = useState("80mm");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    TenantDB.getDocById("settings", "company").then((s) => setPaperWidth(s?.paperWidth || "80mm")).catch(() => {}).finally(() => setLoaded(true));
  }, []);

  async function save() {
    HardwareManager.setConfig("receiptPrinter", form);
    HardwareManager.setStatus("receiptPrinter", form.label ? "connected" : "config-required");
    try {
      const exists = await TenantDB.getDocById("settings", "company");
      if (exists) await TenantDB.updateDocById("settings", "company", { paperWidth });
      else await TenantDB.createDoc("settings", { paperWidth }, "company");
    } catch (e) { toast.err("Paper width save failed: " + e.message); }
    toast.ok("Receipt printer settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Receipt Printer" onClose={onClose}>
      <p className="hint">Printing goes through your browser/OS print dialog, which already works with any USB, Bluetooth-paired, or network (LAN) printer that's set up on this device — there's no separate pairing step here regardless of connection type.</p>
      <div className="field"><label>Connection type <span className="hint">(for your reference)</span></label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="usb">USB</option>
          <option value="bluetooth">Bluetooth</option>
          <option value="lan">LAN / Network</option>
        </select>
      </div>
      <div className="field"><label>Printer label</label><input value={form.label} placeholder="e.g. Counter 1 — EPSON TM-T82" onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
      {loaded && (
        <div className="field"><label>Paper size</label>
          <select value={paperWidth} onChange={(e) => setPaperWidth(e.target.value)}>
            <option value="58mm">58mm</option>
            <option value="80mm">80mm</option>
          </select>
        </div>
      )}
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={form.autoPrintAfterSale} onChange={(e) => setForm({ ...form, autoPrintAfterSale: e.target.checked })} />
        <span>Auto-print receipt after a successful sale</span>
      </label>
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={save}>Save printer settings</button>
    </Modal>
  );
}

function CashDrawerConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [found, setFound] = useState([]); // already-authorized USB devices on this till
  const supported = CashDrawer.isSupported();
  const ALL_METHODS = ["cash", "card", "ewallet", "duitnow", "credit", "split"];
  const ROLE_OPTIONS = ["owner", "manager", "supervisor", "cashier", "sales_rep", "storekeeper", "accountant", "auditor", "viewer"];

  async function refreshFound() {
    if (!supported) return;
    setFound(await CashDrawer.getAuthorizedDevices());
  }

  useEffect(() => {
    refreshFound();
    // Live plug/unplug — a wired drawer printer that's plugged back in
    // shows up here without the cashier needing to press Test again.
    return CashDrawer.onDeviceChange(() => refreshFound());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleMethod(m) {
    const set = new Set(form.openOnPaymentMethods);
    set.has(m) ? set.delete(m) : set.add(m);
    setForm({ ...form, openOnPaymentMethods: ALL_METHODS.filter((x) => set.has(x)) });
  }
  function toggleRole(r) {
    const set = new Set(form.restrictManualOpenToRoles);
    set.has(r) ? set.delete(r) : set.add(r);
    setForm({ ...form, restrictManualOpenToRoles: ROLE_OPTIONS.filter((x) => set.has(x)) });
  }

  async function connect() {
    setBusy(true);
    try {
      const info = await CashDrawer.connectDrawer();
      HardwareManager.setStatus("cashDrawer", "connected");
      setNote(`Connected: ${info.name}`);
      toast.ok("Drawer printer connected");
      await refreshFound();
    } catch (e) {
      setNote(e.message);
      toast.err("Connect failed: " + e.message);
    }
    setBusy(false);
  }

  function useFoundDevice(entry) {
    CashDrawer.useDevice(entry.device);
    HardwareManager.setStatus("cashDrawer", "connected");
    setNote(`Using: ${entry.name}`);
    toast.ok(`Now using ${entry.name} for the drawer kick`);
  }

  function save() {
    HardwareManager.setConfig("cashDrawer", form);
    toast.ok("Cash drawer settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Cash Drawer" onClose={onClose}>
      {supported ? (
        <>
          <p className="hint">The drawer is kicked open through the receipt printer it's wired to (ESC/POS pulse over USB).</p>
          {found.length > 0 && (
            <div className="hw-found-list">
              <div className="hint" style={{ marginBottom: 6 }}>Found on this till:</div>
              {found.map((entry) => (
                <div key={`${entry.vendorId}-${entry.productId}`} className="hw-found-row">
                  <span>{entry.name}{entry.isRemembered ? " — in use" : ""}</span>
                  {!entry.isRemembered && <button className="btn btn-sm" type="button" onClick={() => useFoundDevice(entry)}>Use this device</button>}
                </div>
              ))}
            </div>
          )}
          <button className="btn btn-block" type="button" disabled={busy} onClick={connect} style={{ marginTop: found.length ? 8 : 0 }}>
            {busy ? "Waiting for device picker…" : found.length ? "Connect a different USB device" : "Connect drawer printer"}
          </button>
          <p className="hint" style={{ marginTop: 6 }}>"Connect" opens Chrome's own device picker, which lists every USB device plugged into this computer right now — that picker is the actual wired-device scan; a webpage can't silently enumerate USB hardware without it for privacy reasons.</p>
          {note && <p className="hint" style={{ marginTop: 6 }}>{note}</p>}
        </>
      ) : <p className="hint">Automatic drawer opening needs Chrome or Edge (WebUSB) — not available in this browser. The drawer can still be opened manually on the till itself.</p>}
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <h3 style={{ marginTop: 0 }}>Auto-open on payment method</h3>
      <p className="hint">The drawer never opens automatically for a method not checked here — cash-only by default.</p>
      <div className="pill-row" style={{ flexWrap: "wrap" }}>
        {ALL_METHODS.map((m) => (
          <button key={m} type="button" className={`pill ${form.openOnPaymentMethods.includes(m) ? "active" : ""}`} onClick={() => toggleMethod(m)}>{m}</button>
        ))}
      </div>
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <h3 style={{ marginTop: 0 }}>Who can open the drawer without a sale</h3>
      <div className="pill-row" style={{ flexWrap: "wrap" }}>
        {ROLE_OPTIONS.map((r) => (
          <button key={r} type="button" className={`pill ${form.restrictManualOpenToRoles.includes(r) ? "active" : ""}`} onClick={() => toggleRole(r)}>{r}</button>
        ))}
      </div>
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 14 }} onClick={save}>Save cash drawer settings</button>
    </Modal>
  );
}

function LabelPrinterConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);

  function save() {
    HardwareManager.setConfig("labelPrinter", form);
    HardwareManager.setStatus("labelPrinter", form.label ? "connected" : "config-required");
    toast.ok("Label printer settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Barcode Label Printer" onClose={onClose}>
      <p className="hint">Same browser/OS print dialog as the receipt printer — works with USB, Bluetooth-paired, or LAN label printers already set up on this device.</p>
      <div className="field"><label>Connection type <span className="hint">(for your reference)</span></label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="usb">USB</option>
          <option value="bluetooth">Bluetooth</option>
          <option value="lan">LAN / Network</option>
        </select>
      </div>
      <div className="field"><label>Printer label</label><input value={form.label} placeholder="e.g. Store room label printer" onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
      <div className="field"><label>Label size</label>
        <select value={form.labelSize} onChange={(e) => setForm({ ...form, labelSize: e.target.value })}>
          <option value="40x30">40 × 30mm</option>
          <option value="50x30">50 × 30mm</option>
          <option value="58x40">58 × 40mm</option>
          <option value="70x40">70 × 40mm</option>
        </select>
      </div>
      <div className="field"><label>Template</label>
        <select value={form.template} onChange={(e) => setForm({ ...form, template: e.target.value })}>
          <option value="name-barcode-price">Name + barcode + SKU/PLU + price</option>
          <option value="barcode-price-only">Barcode + price only</option>
        </select>
      </div>
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={save}>Save label printer settings</button>
    </Modal>
  );
}

function ScaleConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [reading, setReading] = useState(null);
  const [foundPorts, setFoundPorts] = useState([]);
  const [foundBle, setFoundBle] = useState([]);
  const serialSupported = Scale.isSupported();
  const bleSupported = Bluetooth.isSupported();
  const isBle = form.connectionType === "bluetooth";
  const bleStopRef = React.useRef(null);

  async function refreshPorts() {
    if (!serialSupported) return;
    setFoundPorts(await Scale.getAuthorizedPorts());
  }
  async function refreshBle() {
    if (!bleSupported) return;
    setFoundBle(await Bluetooth.getPairedDevices());
  }

  useEffect(() => {
    refreshPorts();
    refreshBle();
    const offPort = Scale.onPortChange(() => refreshPorts());
    return () => { offPort(); bleStopRef.current?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connectSerial() {
    setBusy(true);
    try {
      await Scale.connectScale();
      HardwareManager.setStatus("scale", "connected");
      setNote("Port connected.");
      toast.ok("Scale connected");
      await refreshPorts();
    } catch (e) {
      setNote(e.message);
      toast.err("Connect failed: " + e.message);
    }
    setBusy(false);
  }

  function usePort(entry) {
    Scale.usePort(entry.port);
    HardwareManager.setStatus("scale", "connected");
    setNote(`Using: ${entry.name}`);
    toast.ok(`Now using ${entry.name}`);
  }

  async function scanBle() {
    setBusy(true);
    try {
      const preset = Bluetooth.BLE_SCALE_PRESETS[form.blePreset];
      const device = await Bluetooth.scanForDevice([preset.service]);
      setForm((f) => ({ ...f, bleDeviceId: device.id }));
      HardwareManager.setStatus("scale", "connected");
      setNote(`Paired: ${device.name || "Bluetooth scale"}`);
      toast.ok("Bluetooth scale paired");
      await refreshBle();
    } catch (e) {
      // A user cancelling the picker throws too — that's a normal outcome, not an error.
      if (e.name !== "NotFoundError") toast.err("Scan failed: " + e.message);
    }
    setBusy(false);
  }

  function useBleDevice(device) {
    setForm((f) => ({ ...f, bleDeviceId: device.id }));
    HardwareManager.setStatus("scale", "connected");
    setNote(`Using: ${device.name || "Bluetooth scale"}`);
    toast.ok(`Now using ${device.name || "this scale"}`);
  }

  async function testRead() {
    setBusy(true);
    setReading(null);
    try {
      if (isBle) {
        const device = foundBle.find((d) => d.id === form.bleDeviceId) || foundBle[0];
        if (!device) throw new Error("No Bluetooth scale paired yet — use Scan first.");
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { bleStopRef.current?.(); reject(new Error("Timed out waiting for a reading.")); }, 12000);
          Bluetooth.streamBleWeight(device, (r) => {
            setReading(r);
            clearTimeout(timer);
            bleStopRef.current?.();
            resolve();
          }, { preset: form.blePreset }).then((stop) => { bleStopRef.current = stop; }).catch((e) => { clearTimeout(timer); reject(e); });
        });
      } else {
        const r = await Scale.readStableWeight({ protocol: form.protocol, stableThresholdG: form.stableThresholdG, stableWindowMs: form.stableWindowMs, timeoutMs: 12000 });
        setReading(r);
      }
    } catch (e) {
      toast.err(e.message);
    }
    setBusy(false);
  }

  function save() {
    HardwareManager.setConfig("scale", form);
    toast.ok("Scale settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Weighing Scale" onClose={onClose}>
      <div className="field"><label>Connection type</label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="serial">USB / serial (wired)</option>
          <option value="bluetooth">Bluetooth (BLE)</option>
        </select>
      </div>
      {!isBle && (serialSupported ? (
        <>
          <p className="hint">Most POS scales connect through a USB-to-serial adapter.</p>
          {foundPorts.length > 0 && (
            <div className="hw-found-list">
              <div className="hint" style={{ marginBottom: 6 }}>Found on this till:</div>
              {foundPorts.map((entry, i) => (
                <div key={i} className="hw-found-row">
                  <span>{entry.name}</span>
                  <button className="btn btn-sm" type="button" onClick={() => usePort(entry)}>Use this port</button>
                </div>
              ))}
            </div>
          )}
          <button className="btn btn-block" type="button" disabled={busy} onClick={connectSerial} style={{ marginTop: foundPorts.length ? 8 : 0 }}>
            {busy ? "Waiting for device picker…" : foundPorts.length ? "Connect a different serial port" : "Connect scale"}
          </button>
          <p className="hint" style={{ marginTop: 6 }}>"Connect" opens the OS's own serial-port picker, listing every serial device attached right now — that's the real wired scan.</p>
          {note && <p className="hint" style={{ marginTop: 6 }}>{note}</p>}
        </>
      ) : <p className="hint">Live scale reading over a wired connection needs Chrome or Edge (Web Serial) — not available in this browser. Weight can still be entered manually at the POS.</p>)}
      {isBle && (bleSupported ? (
        <>
          <p className="hint">For BLE smart scales that expose the Bluetooth SIG "Weight Scale" service. A scale that only supports classic Bluetooth pairing (most bench/counter retail scales) can't be reached this way — browsers can't scan for those; connect it as USB/serial instead if it has that option.</p>
          <div className="field"><label>Scale profile</label>
            <select value={form.blePreset} onChange={(e) => setForm({ ...form, blePreset: e.target.value })}>
              {Object.entries(Bluetooth.BLE_SCALE_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          </div>
          {foundBle.length > 0 && (
            <div className="hw-found-list">
              <div className="hint" style={{ marginBottom: 6 }}>Paired on this till:</div>
              {foundBle.map((d) => (
                <div key={d.id} className="hw-found-row">
                  <span>{d.name || "Bluetooth scale"}{form.bleDeviceId === d.id ? " — in use" : ""}</span>
                  {form.bleDeviceId !== d.id && <button className="btn btn-sm" type="button" onClick={() => useBleDevice(d)}>Use this device</button>}
                </div>
              ))}
            </div>
          )}
          <button className="btn btn-block" type="button" disabled={busy} onClick={scanBle} style={{ marginTop: foundBle.length ? 8 : 0 }}>
            {busy ? "Scanning…" : foundBle.length ? "Scan for a different Bluetooth scale" : "Scan for Bluetooth scale"}
          </button>
          <p className="hint" style={{ marginTop: 6 }}>"Scan" opens Chrome's own Bluetooth device picker, listing nearby BLE devices advertising a weight-scale service right now.</p>
          {note && <p className="hint" style={{ marginTop: 6 }}>{note}</p>}
        </>
      ) : <p className="hint">Bluetooth scanning needs Chrome or Edge (Web Bluetooth), over HTTPS — not available in this browser.</p>)}
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      {!isBle && (
        <>
          <div className="field"><label>Protocol</label>
            <select value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value })}>
              <option value="generic-ascii">Generic ASCII (most CAS / Toledo-style)</option>
              <option value="plain-number">Plain number per line</option>
            </select>
          </div>
          <div className="field-row">
            <div className="field"><label>Stable threshold (g)</label><input type="number" min="0" value={form.stableThresholdG} onChange={(e) => setForm({ ...form, stableThresholdG: Number(e.target.value) || 0 })} /></div>
            <div className="field"><label>Stable window (ms)</label><input type="number" min="0" step="100" value={form.stableWindowMs} onChange={(e) => setForm({ ...form, stableWindowMs: Number(e.target.value) || 0 })} /></div>
          </div>
        </>
      )}
      <div className="field"><label>Unit</label>
        <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
          <option value="kg">Kg</option>
          <option value="g">Gram</option>
        </select>
      </div>
      {((isBle && bleSupported) || (!isBle && serialSupported)) && (
        <>
          <button className="btn btn-block" type="button" disabled={busy} onClick={testRead}>{busy ? "Reading…" : "Test reading (place an item on the scale)"}</button>
          {reading && <p className="hint">Last reading: <strong>{(reading.grams / 1000).toFixed(3)} kg</strong> {reading.stable ? "(stable)" : ""}</p>}
        </>
      )}
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 10 }} onClick={save}>Save scale settings</button>
    </Modal>
  );
}

const CONFIG_MODALS = {
  scanner: ScannerConfigModal,
  receiptPrinter: ReceiptPrinterConfigModal,
  cashDrawer: CashDrawerConfigModal,
  labelPrinter: LabelPrinterConfigModal,
  scale: ScaleConfigModal,
};

// ---- Device card ----------------------------------------------------------

function DeviceCard({ type, cfg, status, onConfigure, onTest, onRemove, testing }) {
  const meta = DEVICE_META[type];
  return (
    <div className="hw-card">
      <div className="hw-card-head">
        <div>
          <div className="hw-card-title">{meta.label}</div>
          <div className="hw-card-sub">{cfg.label || "Not labeled"} · {cfg.connectionType}</div>
        </div>
      </div>
      <div><StatusBadge status={status} /></div>
      <div className="hw-card-actions">
        <button className="btn btn-sm" type="button" onClick={onConfigure}>Configure</button>
        <button className="btn btn-sm" type="button" disabled={testing} onClick={onTest}>{testing ? "Testing…" : "Test"}</button>
        <button className="btn btn-sm btn-ghost" type="button" onClick={onRemove}>Remove</button>
      </div>
    </div>
  );
}

// ---- Main screen ------------------------------------------------------

function HardwareInner() {
  const toast = useToast();
  const { session } = useSession();
  const { config, status } = useHardware();
  const [configuring, setConfiguring] = useState(null); // device type currently open in a modal
  const [testing, setTesting] = useState(null);
  const [testLog, setTestLog] = useState({}); // { [type]: { ok, message, at } }

  // Cash drawer / scale can be probed without prompting (no picker) — do it
  // once on load so the card doesn't sit on "Not set up" when a device was
  // already authorized in an earlier visit.
  useEffect(() => {
    HardwareManager.testDevice("cashDrawer");
    HardwareManager.testDevice("scale");
    HardwareManager.setStatus("scanner", "connected"); // keyboard-wedge input needs no pairing step
    if (config.receiptPrinter.label) HardwareManager.setStatus("receiptPrinter", "connected");
    if (config.labelPrinter.label) HardwareManager.setStatus("labelPrinter", "connected");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live plug/unplug — re-run the relevant device's test whenever the OS
  // reports a USB or serial connect/disconnect, so a wired device that's
  // plugged back in shows "Connected" without the cashier opening the
  // modal or pressing Test.
  useEffect(() => {
    const offUsb = CashDrawer.onDeviceChange(() => HardwareManager.testDevice("cashDrawer"));
    const offSerial = Scale.onPortChange(() => HardwareManager.testDevice("scale"));
    return () => { offUsb(); offSerial(); };
  }, []);

  async function runTest(type) {
    setTesting(type);
    const result = await HardwareManager.testDevice(type);
    setTestLog((l) => ({ ...l, [type]: { ...result, at: Date.now() } }));
    if (!result.ok) toast.err(result.message);
    setTesting(null);
  }

  async function runAllTests() {
    for (const type of DEVICE_TYPES) {
      // eslint-disable-next-line no-await-in-loop
      await runTest(type);
    }
  }

  function remove(type) {
    HardwareManager.removeDevice(type);
    toast.ok(`${DEVICE_META[type].label} configuration cleared`);
  }

  function sendTestPrint(type) {
    if (type === "receiptPrinter") {
      TenantDB.getDocById("settings", "company").then((s) => printTestReceipt({ paperWidth: s?.paperWidth, companyName: session?.companyName })).catch(() => printTestReceipt({ companyName: session?.companyName }));
    } else if (type === "labelPrinter") {
      printTestLabel({ sizeMm: config.labelPrinter.labelSize, companyName: session?.companyName });
    }
  }

  const ConfigModal = configuring ? CONFIG_MODALS[configuring] : null;

  return (
    <Shell title="Hardware & Devices">
      <div className="content">
        <div className="card">
          <h2>Devices</h2>
          <p className="hint" style={{ marginTop: -6 }}>Connected once per till/browser. The POS keeps working normally if any of these are disconnected.</p>
          <div className="hw-grid">
            {DEVICE_TYPES.map((type) => (
              <DeviceCard
                key={type}
                type={type}
                cfg={config[type]}
                status={status[type] || "unknown"}
                testing={testing === type}
                onConfigure={() => setConfiguring(type)}
                onTest={() => runTest(type)}
                onRemove={() => remove(type)}
              />
            ))}
          </div>
        </div>

        <div className="card hw-test-center">
          <div className="hw-card-head">
            <h2 style={{ margin: 0 }}>Hardware Test Center</h2>
            <button className="btn btn-sm" type="button" disabled={!!testing} onClick={runAllTests}>{testing ? "Testing…" : "Test all"}</button>
          </div>
          {DEVICE_TYPES.map((type) => {
            const log = testLog[type];
            return (
              <div key={type} className="hw-test-row">
                <div>
                  <div style={{ fontWeight: 600 }}>{DEVICE_META[type].label}</div>
                  {log && <div className="hint">{log.message}{log.at ? ` · ${fmtDate(log.at)}` : ""}</div>}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <StatusBadge status={status[type] || "unknown"} />
                  {(type === "receiptPrinter" || type === "labelPrinter") && (
                    <button className="btn btn-sm" type="button" onClick={() => sendTestPrint(type)}>Test print</button>
                  )}
                  <button className="btn btn-sm" type="button" disabled={testing === type} onClick={() => runTest(type)}>{testing === type ? "Testing…" : "Test"}</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {ConfigModal && (
        <ConfigModal
          cfg={config[configuring]}
          companyId={session?.companyId}
          onClose={() => setConfiguring(null)}
        />
      )}
    </Shell>
  );
}

export default function Hardware() {
  return (
    <RequireAuth roles={["owner", "manager"]} page="hardware">
      <HardwareInner />
    </RequireAuth>
  );
}
