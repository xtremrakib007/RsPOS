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
import { HardwareManager, useHardware, DEVICE_TYPES, DEVICE_META, CONNECTION_LABELS } from "../lib/hardwareManager.js";
import * as CashDrawer from "../lib/cashDrawer.js";
import * as Scale from "../lib/scale.js";
import * as Bluetooth from "../lib/bluetooth.js";
import * as RawPrinter from "../lib/rawPrinter.js";
import * as Epos from "../lib/eposPrinter.js";
import * as SerialPorts from "../lib/serialPorts.js";
import * as Qz from "../lib/qzTray.js";
import * as BlePrinter from "../lib/blePrinter.js";
import { printTestReceipt, printTestLabel } from "../lib/print.js";
import { WEIGHT_BARCODE_PRESETS, looksLikeWeightBarcode, decodeWeightBarcode } from "../lib/weightBarcode.js";
import "../styles/hardware.css";

function StatusBadge({ status }) {
  const map = {
    connected: { cls: "badge-ok", text: "✓ Connected" },
    disconnected: { cls: "badge-bad", text: "✕ Disconnected" },
    "config-required": { cls: "badge-warn", text: "⚠ Configuration required" },
    manual: { cls: "badge-muted", text: "Print dialog (not linked)" },
    ready: { cls: "badge-muted", text: "Waiting for first scan" },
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
    if (HardwareManager.getStatus("scanner") !== "connected") HardwareManager.setStatus("scanner", "ready");
    toast.ok("Scanner settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Barcode Scanner" onClose={onClose}>
      <p className="hint">USB and Bluetooth barcode scanners work in keyboard mode: plug them in, or pair them in Windows/macOS/Android Bluetooth settings, and they type the code followed by Enter. On the POS screen a scan is picked up wherever the cursor is — the till recognises scanner-speed typing and sends it to the cart. Set the scanner to send Enter (CR) after each code; that's the factory default on almost all models. Browsers can't list keyboard-mode scanners, so there's no "scan for devices" button — use the scan test below.</p>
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
          if (code.trim()) HardwareManager.markScannerSeen();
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

// ---- Shared pieces for the printer / drawer / scale modals ---------------

const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];

/** Serial line settings (baud / data bits / parity / stop bits). */
function SerialSettings({ value, onChange }) {
  const v = value || {};
  const set = (patch) => onChange({ ...v, ...patch });
  return (
    <div className="field-row" style={{ flexWrap: "wrap" }}>
      <div className="field"><label>Baud rate</label>
        <select value={v.baudRate || 9600} onChange={(e) => set({ baudRate: Number(e.target.value) })}>
          {BAUD_RATES.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
      </div>
      <div className="field"><label>Data bits</label>
        <select value={v.dataBits || 8} onChange={(e) => set({ dataBits: Number(e.target.value) })}>
          <option value={8}>8</option><option value={7}>7</option>
        </select>
      </div>
      <div className="field"><label>Parity</label>
        <select value={v.parity || "none"} onChange={(e) => set({ parity: e.target.value })}>
          <option value="none">None</option><option value="even">Even</option><option value="odd">Odd</option>
        </select>
      </div>
      <div className="field"><label>Stop bits</label>
        <select value={v.stopBits || 1} onChange={(e) => set({ stopBits: Number(e.target.value) })}>
          <option value={1}>1</option><option value={2}>2</option>
        </select>
      </div>
    </div>
  );
}

/** Lists the OS printers QZ Tray can see and lets the admin pick one. */
function QzPrinterPicker({ value, onChange }) {
  const [printers, setPrinters] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const list = await Qz.listPrinters();
      setPrinters(list);
      if (!value && list.length) onChange(await Qz.getDefaultPrinter().catch(() => list[0]) || list[0]);
    } catch (e) {
      setError(e.message);
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      {printers && printers.length > 0 ? (
        <div className="field"><label>Printer (as installed on this computer)</label>
          <select value={value || ""} onChange={(e) => onChange(e.target.value)}>
            {!value && <option value="">Choose a printer…</option>}
            {printers.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
      ) : null}
      {error && <p className="hint" style={{ color: "var(--bad, #b42318)" }}>{error}</p>}
      <button className="btn btn-sm" type="button" disabled={loading} onClick={load}>{loading ? "Looking for QZ Tray…" : "Refresh printer list"}</button>
      <p className="hint" style={{ marginTop: 6 }}>QZ Tray is a free helper app from qz.io. Install it on this till and keep it running — it prints silently through the printer's normal Windows/macOS driver and can open the cash drawer on the same printer.</p>
    </>
  );
}

/** USB device list + "Connect" for one rawPrinter role. */
function UsbDevicePicker({ role, note }) {
  const toast = useToast();
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  const supported = RawPrinter.usbSupported();

  async function refresh() { if (supported) setFound(await RawPrinter.listUsbDevices(role)); }
  useEffect(() => {
    refresh();
    return RawPrinter.onUsbChange(() => refresh());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect() {
    setBusy(true);
    try {
      const device = await RawPrinter.requestUsbDevice(role);
      toast.ok(`Connected: ${device.productName || "USB printer"}`);
      await refresh();
    } catch (e) {
      if (e.name !== "NotFoundError") toast.err("Connect failed: " + e.message);
    }
    setBusy(false);
  }

  function choose(entry) {
    RawPrinter.rememberUsbDevice(role, entry.device);
    refresh();
    toast.ok(`Now using ${entry.name}`);
  }

  if (!supported) return <p className="hint">Direct USB needs Chrome or Edge (WebUSB) — not available in this browser.</p>;
  return (
    <>
      {found.length > 0 && (
        <div className="hw-found-list">
          <div className="hint" style={{ marginBottom: 6 }}>Found on this till:</div>
          {found.map((entry) => (
            <div key={`${entry.vendorId}-${entry.productId}-${entry.device.serialNumber || ""}`} className="hw-found-row">
              <span>{entry.name}{entry.isRemembered ? " — in use" : ""}</span>
              {!entry.isRemembered && <button className="btn btn-sm" type="button" onClick={() => choose(entry)}>Use this device</button>}
            </div>
          ))}
        </div>
      )}
      <button className="btn btn-block" type="button" disabled={busy} onClick={connect} style={{ marginTop: found.length ? 8 : 0 }}>
        {busy ? "Waiting for device picker…" : found.length ? "Connect a different USB printer" : "Connect USB printer"}
      </button>
      {note && <p className="hint" style={{ marginTop: 6 }}>{note}</p>}
    </>
  );
}

/** Serial port list + "Connect" for one serialPorts role. */
function SerialPortPicker({ role }) {
  const toast = useToast();
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  const supported = SerialPorts.isSupported();

  async function refresh() {
    if (!supported) return;
    const ports = await SerialPorts.listPorts();
    const current = await SerialPorts.findPort(role);
    setFound(ports.map((port) => ({ port, name: SerialPorts.describePort(port), inUse: port === current })));
  }
  useEffect(() => {
    refresh();
    return SerialPorts.onPortChange(() => refresh());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connect() {
    setBusy(true);
    try {
      await SerialPorts.requestPort(role);
      toast.ok("Serial port connected");
      await refresh();
    } catch (e) {
      if (e.name !== "NotFoundError") toast.err("Connect failed: " + e.message);
    }
    setBusy(false);
  }

  async function choose(entry) {
    await SerialPorts.rememberPort(role, entry.port);
    await refresh();
    toast.ok(`Now using ${entry.name}`);
  }

  if (!supported) return <p className="hint">Serial connections need Chrome or Edge (Web Serial) — not available in this browser.</p>;
  return (
    <>
      {found.length > 0 && (
        <div className="hw-found-list">
          <div className="hint" style={{ marginBottom: 6 }}>Serial ports this till has allowed:</div>
          {found.map((entry, i) => (
            <div key={i} className="hw-found-row">
              <span>{entry.name}{entry.inUse ? " — in use" : ""}</span>
              {!entry.inUse && <button className="btn btn-sm" type="button" onClick={() => choose(entry)}>Use this port</button>}
            </div>
          ))}
        </div>
      )}
      <button className="btn btn-block" type="button" disabled={busy} onClick={connect} style={{ marginTop: found.length ? 8 : 0 }}>
        {busy ? "Waiting for port picker…" : found.length ? "Connect a different serial port" : "Connect serial port"}
      </button>
      <p className="hint" style={{ marginTop: 6 }}>Bluetooth printers/scales paired in Windows or macOS settings appear here as serial (COM) ports.</p>
    </>
  );
}

/** What this browser/device can reach directly. */
function deviceCapabilities() {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const caps = {
    android: /Android/i.test(ua),
    ios: /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1),
    windows: /Windows/i.test(ua),
    bluetooth: BlePrinter.isSupported(),
    usb: RawPrinter.usbSupported(),
    serial: SerialPorts.isSupported(),
    secure: typeof window === "undefined" || window.isSecureContext !== false,
  };
  // QZ Tray is a desktop app — nothing to connect to on a phone/tablet.
  caps.mobile = caps.android || caps.ios;
  return caps;
}

/** One line of advice for the device the page is open on. */
function ConnectionAdvice({ device }) {
  const c = deviceCapabilities();
  let text;
  if (!c.secure) text = "Direct hardware only works when the app is opened over https:// (or localhost).";
  else if (c.ios) text = device === "receipt"
    ? "iPhone/iPad: browsers here can't reach USB, serial or Bluetooth printers. For one-tap receipts and the cash drawer use an Epson Wi-Fi/LAN printer with ePOS-Print (\"Wi-Fi printer — Epson ePOS\"); otherwise Browser print (AirPrint)."
    : "iPhone/iPad: browsers here can't reach USB, serial or Bluetooth devices. Wire the drawer to an Epson Wi-Fi printer set up as \"Wi-Fi printer — Epson ePOS\" and choose \"Same connection as the receipt printer\".";
  else if (c.android) text = device === "receipt"
    ? "Android: use \"Bluetooth printer\" for a Bluetooth thermal printer, or \"USB cable\" with an OTG adapter. Keep Bluetooth and Location switched on, and use Chrome. Wi-Fi printers need a computer running QZ Tray — or print them through Browser print with the printer's Android print plugin."
    : "Android: use Bluetooth or USB (OTG). Keep Bluetooth and Location switched on, and use Chrome.";
  else if (c.windows) text = device === "receipt"
    ? "Windows: for a USB printer with its Windows driver installed use QZ Tray; for a Bluetooth printer paired in Windows settings use Serial / COM (or \"Bluetooth printer\" for BLE models); for a Wi-Fi/LAN printer use Network."
    : "Windows: use QZ Tray, or Serial / COM for a printer that has a COM port.";
  else if (!c.bluetooth && !c.usb && !c.serial) text = "This browser has no hardware access — open the app in Chrome or Edge.";
  if (!text) return null;
  return <p className="hint hw-advice">{text}</p>;
}

/** Connect / reconnect a Bluetooth LE printer for `role`. */
function BlePrinterPicker({ role }) {
  const toast = useToast();
  const [paired, setPaired] = useState(() => BlePrinter.rememberedDevice(role));
  const [state, setState] = useState(null); // { ok, message }
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (paired) BlePrinter.checkPrinter(role).then((r) => { if (live) setState(r); });
    return () => { live = false; };
  }, [role, paired]);

  async function connect() {
    setBusy(true);
    try {
      const d = await BlePrinter.pairPrinter(role);
      setPaired(BlePrinter.rememberedDevice(role));
      setState({ ok: true, message: `Bluetooth printer "${d.name}" is connected.` });
      toast.ok(`Connected to ${d.name}`);
    } catch (e) {
      if (e.name === "NotFoundError") toast.err("No printer chosen. Switch the printer on (not paired to another phone) and try again — it may show without a name.");
      else toast.err(e.message);
    } finally {
      setBusy(false);
    }
  }

  function forget() {
    BlePrinter.forget(role);
    setPaired(null);
    setState(null);
  }

  return (
    <div>
      <p className="hint">Switch the printer on, then press Connect and pick it in the list (it's often named after the model, e.g. "MTP-II", "Printer001", "XP-P323B"). No need to pair it in the phone's Bluetooth settings first. Printers that only support classic Bluetooth won't appear here — on Windows use Serial / COM for those.</p>
      {paired && (
        <div className="hw-found-list"><div className="hw-found-row">
          <span>{paired.name || "Bluetooth printer"}</span>
          <span className={`badge ${state?.ok ? "badge-ok" : "badge-warn"}`}>{state ? (state.ok ? "Connected" : "Not connected") : "Checking…"}</span>
          <button className="btn btn-sm" type="button" onClick={forget}>Forget</button>
        </div></div>
      )}
      {state && !state.ok && <p className="hint" style={{ color: "var(--bad, #b42318)" }}>{state.message}</p>}
      <button className="btn btn-block" type="button" disabled={busy} onClick={connect} style={{ marginTop: 8 }}>
        {busy ? "Connecting…" : paired ? (state?.ok ? "Connect a different printer" : "Reconnect printer") : "Connect Bluetooth printer"}
      </button>
    </div>
  );
}

/** Settings for an Epson ePOS-Print printer on Wi-Fi/LAN (eposPrinter.js). */
function EposPrinterFields({ form, setForm }) {
  const host = Epos.cleanHost(form.networkHost);
  const https = form.eposHttps !== false;
  return (
    <>
      <p className="hint">For Epson receipt printers on your Wi-Fi/LAN with <b>ePOS-Print</b> turned on (e.g. TM-m30II/III, TM-m50, TM-T88VI/VII). The till sends receipts and the drawer pulse straight to the printer — this works in Safari on iPad and iPhone, and in any other browser. Print the printer's status sheet (hold FEED while switching on) to find its IP address, and give it a fixed IP in your router.</p>
      <div className="field-row">
        <div className="field"><label>Printer IP address</label><input className="mono" inputMode="decimal" autoCapitalize="off" autoCorrect="off" placeholder="192.168.1.100" value={form.networkHost || ""} onChange={(e) => setForm({ ...form, networkHost: e.target.value.trim() })} /></div>
        <div className="field"><label>Device ID</label><input className="mono" autoCapitalize="off" autoCorrect="off" value={form.eposDeviceId ?? Epos.DEFAULT_DEVICE_ID} onChange={(e) => setForm({ ...form, eposDeviceId: e.target.value.trim() })} /></div>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={https} onChange={(e) => setForm({ ...form, eposHttps: e.target.checked })} />
        <span>Use HTTPS (needed when RsSmart POS is opened at an https:// address — normally on)</span>
      </label>
      {host && https && (
        <p className="hint">
          <b>First time on this iPad/device:</b> open{" "}
          <a href={`https://${host}/`} target="_blank" rel="noreferrer" className="mono">https://{host}/</a>{" "}
          and accept the printer's certificate (Safari: <i>Show Details → visit this website</i>), then come back and tap <i>Print a test receipt</i>. If receipts stop working later, install the printer's certificate instead (HARDWARE_SETUP.md, "Wi-Fi printer on iPad").
        </p>
      )}
    </>
  );
}

function ReceiptPrinterConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [paperWidth, setPaperWidth] = useState("80mm");
  const [loaded, setLoaded] = useState(false);
  const [printing, setPrinting] = useState(false);
  const type = form.connectionType;
  const caps = deviceCapabilities();

  // Prints the test slip with the settings on screen (saved first, since
  // the printing code reads the saved config).
  async function testPrint() {
    setPrinting(true);
    try {
      HardwareManager.setConfig("receiptPrinter", form);
      await printTestReceipt({ paperWidth });
      const res = await HardwareManager.testDevice("receiptPrinter");
      if (type === "browser") toast.ok("Print dialog opened — choose the receipt printer there.");
      else if (res.ok || type === "escpos-network" || type === "escpos-epos") toast.ok("Test receipt sent — check the printer.");
    } catch (e) {
      toast.err("Test print failed: " + e.message);
    } finally {
      setPrinting(false);
    }
  }

  useEffect(() => {
    TenantDB.getDocById("settings", "company").then((s) => setPaperWidth(s?.paperWidth || "80mm")).catch(() => {}).finally(() => setLoaded(true));
  }, []);

  async function save() {
    if (type === "qz" && !form.qzPrinter) { toast.err("Choose a printer for QZ Tray first."); return; }
    if (type === "escpos-network" && !String(form.networkHost || "").trim()) { toast.err("Enter the printer's IP address."); return; }
    if (type === "escpos-epos" && !Epos.cleanHost(form.networkHost)) { toast.err("Enter the Wi-Fi printer's IP address, e.g. 192.168.1.100."); return; }
    if (type === "escpos-ble" && !BlePrinter.rememberedDevice("receipt")) { toast.err("Connect the Bluetooth printer first."); return; }
    HardwareManager.setConfig("receiptPrinter", form);
    try {
      const exists = await TenantDB.getDocById("settings", "company");
      if (exists) await TenantDB.updateDocById("settings", "company", { paperWidth });
      else await TenantDB.createDoc("settings", { paperWidth }, "company");
    } catch (e) { toast.err("Paper width save failed: " + e.message); }
    await HardwareManager.testDevice("receiptPrinter");
    toast.ok("Receipt printer settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Receipt Printer" onClose={onClose}>
      <div className="field"><label>How this till prints receipts</label>
        <select value={type} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="browser">Browser print dialog (any installed printer)</option>
          <option value="escpos-ble" disabled={!caps.bluetooth}>Bluetooth printer — direct (Android / Chrome){caps.bluetooth ? "" : " — not available in this browser"}</option>
          <option value="escpos-usb" disabled={!caps.usb}>USB cable — direct (Android / macOS / Linux){caps.usb ? "" : " — not available in this browser"}</option>
          <option value="escpos-serial" disabled={!caps.serial}>Serial / COM / classic Bluetooth (Windows){caps.serial ? "" : " — not available in this browser"}</option>
          <option value="qz" disabled={caps.mobile}>QZ Tray — silent, through the Windows printer driver{caps.mobile ? " — computers only" : ""}</option>
          <option value="escpos-network" disabled={caps.mobile}>Network / Wi-Fi printer — IP address (needs QZ Tray){caps.mobile ? " — computers only" : ""}</option>
          <option value="escpos-epos">Wi-Fi printer — Epson ePOS (iPad, iPhone, any browser)</option>
        </select>
      </div>
      <ConnectionAdvice device="receipt" />
      {type === "browser" && (
        <p className="hint">Opens the print dialog for every receipt and prints to any printer installed on this device. The app can't check or control the printer this way — pick a direct connection above for one-tap receipts. On Windows, starting Chrome/Edge with <span className="mono">--kiosk-printing</span> skips the dialog (HARDWARE_SETUP.md).</p>
      )}
      {type === "qz" && <QzPrinterPicker value={form.qzPrinter} onChange={(qzPrinter) => setForm((f) => ({ ...f, qzPrinter }))} />}
      {type === "escpos-ble" && <BlePrinterPicker role="receipt" />}
      {type === "escpos-usb" && (
        <UsbDevicePicker role="receipt" note="Sends receipts straight to the printer with no dialog. On Windows the printer driver holds the USB port — use QZ Tray, or the printer's COM port (Serial), there instead." />
      )}
      {type === "escpos-serial" && (
        <>
          <SerialPortPicker role="receipt" />
          <SerialSettings value={form.serial} onChange={(serial) => setForm({ ...form, serial })} />
        </>
      )}
      {type === "escpos-network" && (
        <>
          <p className="hint">For printers on your Wi-Fi/LAN (Epson TM-T82 LAN, Xprinter LAN, etc.). Browsers can't open a network printer port on their own, so this goes through QZ Tray running on this computer. Print the printer's self-test page (hold FEED while switching on) to find its IP address, and give it a fixed IP in your router.</p>
          <div className="field-row">
            <div className="field"><label>Printer IP address</label><input className="mono" inputMode="decimal" placeholder="192.168.1.100" value={form.networkHost || ""} onChange={(e) => setForm({ ...form, networkHost: e.target.value.trim() })} /></div>
            <div className="field"><label>Port</label><input className="mono" type="number" min="1" max="65535" value={form.networkPort || 9100} onChange={(e) => setForm({ ...form, networkPort: Number(e.target.value) || 9100 })} /></div>
          </div>
        </>
      )}
      {type === "escpos-epos" && <EposPrinterFields form={form} setForm={setForm} />}
      <div className="field" style={{ marginTop: 10 }}><label>Printer label <span className="hint">(for your reference)</span></label><input value={form.label} placeholder="e.g. Counter 1 — EPSON TM-T82" onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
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
      <button className="btn btn-block" type="button" disabled={printing} style={{ marginTop: 10 }} onClick={testPrint}>{printing ? "Printing…" : "Print a test receipt"}</button>
      <button className="btn btn-primary btn-block" type="button" style={{ marginTop: 8 }} onClick={save}>Save printer settings</button>
    </Modal>
  );
}

function CashDrawerConfigModal({ cfg, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(cfg);
  const [busy, setBusy] = useState(false);
  const type = form.connectionType;
  const receiptCfg = HardwareManager.getConfig("receiptPrinter");
  const caps = deviceCapabilities();
  const ALL_METHODS = ["cash", "card", "ewallet", "duitnow", "credit", "split"];
  const ROLE_OPTIONS = ["owner", "manager", "supervisor", "cashier", "sales_rep", "storekeeper", "accountant", "auditor", "viewer"];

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

  async function testOpen() {
    setBusy(true);
    const res = await CashDrawer.kickDrawer(form, receiptCfg);
    setBusy(false);
    if (res.ok) toast.ok("Drawer kick sent — did the drawer open?");
    else toast.err(res.message);
  }

  async function save() {
    if (type === "qz" && !form.qzPrinter) { toast.err("Choose the printer the drawer is wired to."); return; }
    HardwareManager.setConfig("cashDrawer", form);
    await HardwareManager.testDevice("cashDrawer");
    toast.ok("Cash drawer settings saved");
    onClose();
  }

  const receiptIsDirect = !!RawPrinter.receiptTarget(receiptCfg);

  return (
    <Modal title="Configure — Cash Drawer" onClose={onClose}>
      <p className="hint">The drawer plugs into the receipt printer's drawer (DK / RJ11) port. The till opens it by sending the printer an ESC/POS "kick" pulse.</p>
      <div className="field"><label>How to reach the printer the drawer is wired to</label>
        <select value={type} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="same-as-receipt">Same connection as the receipt printer</option>
          <option value="qz" disabled={caps.mobile}>QZ Tray (recommended on Windows){caps.mobile ? " — computers only" : ""}</option>
          <option value="usb" disabled={!caps.usb}>Direct USB (Android / macOS / Linux){caps.usb ? "" : " — not available in this browser"}</option>
          <option value="serial" disabled={!caps.serial}>Serial / COM port (Windows){caps.serial ? "" : " — not available in this browser"}</option>
          <option value="ble" disabled={!caps.bluetooth}>Bluetooth printer (Android){caps.bluetooth ? "" : " — not available in this browser"}</option>
        </select>
      </div>
      {type === "same-as-receipt" && !receiptIsDirect && (
        <p className="hint" style={{ color: "var(--bad, #b42318)" }}>The receipt printer is set to browser printing, which can't send the drawer pulse. Set the receipt printer to QZ Tray or a direct connection, or pick a connection here.</p>
      )}
      {type === "qz" && <QzPrinterPicker value={form.qzPrinter} onChange={(qzPrinter) => setForm((f) => ({ ...f, qzPrinter }))} />}
      {type === "usb" && (
        <UsbDevicePicker role={CashDrawer.DRAWER_ROLE} note="On Windows, direct USB only works if the printer uses the WinUSB driver, which stops normal Windows printing to it. Use QZ Tray on Windows." />
      )}
      {type === "ble" && <BlePrinterPicker role={CashDrawer.DRAWER_ROLE} />}
      {type === "serial" && (
        <>
          <SerialPortPicker role={CashDrawer.DRAWER_ROLE} />
          <SerialSettings value={form.serial} onChange={(serial) => setForm({ ...form, serial })} />
        </>
      )}
      <div className="field" style={{ marginTop: 10 }}><label>Drawer connector pin</label>
        <select value={form.pin || 0} onChange={(e) => setForm({ ...form, pin: Number(e.target.value) })}>
          <option value={0}>Pin 2 (most drawers)</option>
          <option value={1}>Pin 5</option>
        </select>
      </div>
      <button className="btn btn-block" type="button" disabled={busy} onClick={testOpen}>{busy ? "Sending…" : "Open drawer now (test)"}</button>
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <h3 style={{ marginTop: 0 }}>Auto-open on payment method</h3>
      <p className="hint">The drawer never opens automatically for a method not checked here — cash-only by default. A split payment opens it when any part uses a checked method.</p>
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

  async function save() {
    if (form.connectionType === "qz" && !form.qzPrinter) { toast.err("Choose a printer for QZ Tray first."); return; }
    HardwareManager.setConfig("labelPrinter", form);
    await HardwareManager.testDevice("labelPrinter");
    toast.ok("Label printer settings saved");
    onClose();
  }

  return (
    <Modal title="Configure — Barcode Label Printer" onClose={onClose}>
      <div className="field"><label>How this till prints labels</label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="browser">Browser print (any installed printer)</option>
          <option value="qz">QZ Tray — silent, to a chosen printer</option>
        </select>
      </div>
      {form.connectionType === "browser" && (
        <p className="hint">Each label prints as its own page at the label size below. In the print dialog, pick the label printer and make sure its paper size in the printer driver matches the label stock.</p>
      )}
      {form.connectionType === "qz" && <QzPrinterPicker value={form.qzPrinter} onChange={(qzPrinter) => setForm((f) => ({ ...f, qzPrinter }))} />}
      <div className="field" style={{ marginTop: 10 }}><label>Printer label <span className="hint">(for your reference)</span></label><input value={form.label} placeholder="e.g. Store room label printer" onChange={(e) => setForm({ ...form, label: e.target.value })} /></div>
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
  const [rawFrames, setRawFrames] = useState([]);
  const [foundBle, setFoundBle] = useState([]);
  const serialSupported = Scale.isSupported();
  const bleSupported = Bluetooth.isSupported();
  const isBle = form.connectionType === "bluetooth";
  const isCustomBle = form.blePreset === "custom";
  const stopRef = React.useRef(null);

  async function refreshBle() {
    if (!bleSupported) return;
    setFoundBle(await Bluetooth.getPairedDevices());
  }

  useEffect(() => {
    refreshBle();
    return () => { stopRef.current?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function scanBle() {
    setBusy(true);
    try {
      const preset = Bluetooth.resolveBlePreset(form);
      if (!preset.service) throw new Error("Enter the scale's service UUID first.");
      const device = await Bluetooth.scanForDevice([preset.service]);
      setForm((f) => ({ ...f, bleDeviceId: device.id }));
      setNote(`Paired: ${device.name || "Bluetooth scale"}`);
      toast.ok("Bluetooth scale paired");
      await refreshBle();
    } catch (e) {
      // A user cancelling the picker throws too — that's a normal outcome, not an error.
      if (e.name !== "NotFoundError") toast.err("Scan failed: " + e.message);
    }
    setBusy(false);
  }

  function chooseBleDevice(device) {
    setForm((f) => ({ ...f, bleDeviceId: device.id }));
    setNote(`Using: ${device.name || "Bluetooth scale"}`);
  }

  /** Live read for up to 12s, showing the raw frames too so an admin can
   * see what their scale actually sends when picking a protocol. */
  async function testRead() {
    setBusy(true);
    setReading(null);
    setRawFrames([]);
    await stopRef.current?.();
    try {
      await new Promise((resolve, reject) => {
        let stop = null;
        let done = false;
        const finish = async (err) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (stop) await stop();
          stopRef.current = null;
          err ? reject(err) : resolve();
        };
        const timer = setTimeout(() => finish(new Error("No stable reading within 12 seconds — check the connection settings, or look at the raw data below.")), 12000);
        const onReading = (r) => {
          setReading(r);
          setRawFrames((f) => [...f.slice(-5), r.raw]);
          if (r.stable) finish();
        };
        const start = isBle
          ? (async () => {
            const device = foundBle.find((d) => d.id === form.bleDeviceId) || foundBle[0];
            if (!device) throw new Error("No Bluetooth scale paired yet — use Scan first.");
            return Bluetooth.streamBleWeight(device, onReading, form);
          })()
          : Scale.streamWeight(onReading, form);
        start.then((s) => { stop = s; stopRef.current = s; if (done) s(); }).catch((e) => finish(e));
      });
    } catch (e) {
      toast.err(e.message);
    }
    setBusy(false);
  }

  function save() {
    if (form.protocol === "custom" && form.customRegex) {
      try { new RegExp(form.customRegex); } catch { toast.err("The custom regex isn't valid."); return; }
    }
    HardwareManager.setConfig("scale", form);
    HardwareManager.testDevice("scale");
    toast.ok("Scale settings saved");
    onClose();
  }

  const preset = Scale.PROTOCOL_PRESETS[form.protocol] || Scale.PROTOCOL_PRESETS["generic-ascii"];

  return (
    <Modal title="Configure — Weighing Scale" onClose={onClose}>
      <div className="field"><label>Connection type</label>
        <select value={form.connectionType} onChange={(e) => setForm({ ...form, connectionType: e.target.value })}>
          <option value="serial">USB / serial / Bluetooth-serial (wired or COM port)</option>
          <option value="bluetooth">Bluetooth Low Energy (BLE)</option>
        </select>
      </div>
      {!isBle && (serialSupported ? (
        <>
          <p className="hint">Most POS scales connect with a USB-to-serial cable or an RS-232 port. Check the scale's manual for its baud rate and data format.</p>
          <SerialPortPicker role={Scale.SCALE_ROLE} />
          <SerialSettings value={form.serial} onChange={(serial) => setForm({ ...form, serial })} />
          <div className="field"><label>Data format</label>
            <select value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value })}>
              {Object.entries(Scale.PROTOCOL_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          </div>
          {form.protocol === "custom" && (
            <div className="field"><label>Weight regex <span className="hint">(number in group 1, optional unit kg/g/lb/oz in group 2)</span></label>
              <input className="mono" value={form.customRegex} placeholder="([+-]?\d+\.\d+)\s*(kg|g)?" onChange={(e) => setForm({ ...form, customRegex: e.target.value })} />
            </div>
          )}
          <div className="field-row">
            <div className="field"><label>Poll command <span className="hint">(blank = {preset.pollCommand ? <span className="mono">{preset.pollCommand}</span> : "none, scale streams"})</span></label>
              <input className="mono" value={form.pollCommand} placeholder={preset.pollCommand || "e.g. W or \\x05"} onChange={(e) => setForm({ ...form, pollCommand: e.target.value })} />
            </div>
            <div className="field"><label>Poll every (ms)</label>
              <input type="number" min="100" step="50" value={form.pollIntervalMs} onChange={(e) => setForm({ ...form, pollIntervalMs: Number(e.target.value) || 300 })} />
            </div>
          </div>
        </>
      ) : <p className="hint">Live scale reading over a wired connection needs Chrome or Edge (Web Serial) — not available in this browser. Weight can still be entered manually at the POS.</p>)}
      {isBle && (bleSupported ? (
        <>
          <p className="hint">For BLE scales. The standard Bluetooth "Weight Scale" profile (mostly personal/body scales) reports in 5 g steps. For a retail scale with its own BLE service, choose Custom and enter the UUIDs from the scale's manual. Scales that pair as classic Bluetooth appear as a serial/COM port instead — use the serial connection type for those.</p>
          <div className="field"><label>Scale profile</label>
            <select value={form.blePreset} onChange={(e) => setForm({ ...form, blePreset: e.target.value })}>
              {Object.entries(Bluetooth.BLE_SCALE_PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
            </select>
          </div>
          {isCustomBle && (
            <>
              <div className="field-row">
                <div className="field"><label>Service UUID</label><input className="mono" value={form.bleCustomService} placeholder="e.g. ffe0" onChange={(e) => setForm({ ...form, bleCustomService: e.target.value })} /></div>
                <div className="field"><label>Characteristic UUID</label><input className="mono" value={form.bleCustomCharacteristic} placeholder="e.g. ffe1" onChange={(e) => setForm({ ...form, bleCustomCharacteristic: e.target.value })} /></div>
              </div>
              <div className="field"><label>Data format</label>
                <select value={form.bleCustomFormat} onChange={(e) => setForm({ ...form, bleCustomFormat: e.target.value })}>
                  {Object.entries(Bluetooth.BLE_CUSTOM_FORMATS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </div>
            </>
          )}
          {foundBle.length > 0 && (
            <div className="hw-found-list">
              <div className="hint" style={{ marginBottom: 6 }}>Paired on this till:</div>
              {foundBle.map((d) => (
                <div key={d.id} className="hw-found-row">
                  <span>{d.name || "Bluetooth scale"}{form.bleDeviceId === d.id ? " — in use" : ""}</span>
                  {form.bleDeviceId !== d.id && <button className="btn btn-sm" type="button" onClick={() => chooseBleDevice(d)}>Use this device</button>}
                </div>
              ))}
            </div>
          )}
          <button className="btn btn-block" type="button" disabled={busy} onClick={scanBle} style={{ marginTop: foundBle.length ? 8 : 0 }}>
            {busy ? "Scanning…" : foundBle.length ? "Scan for a different Bluetooth scale" : "Scan for Bluetooth scale"}
          </button>
          {note && <p className="hint" style={{ marginTop: 6 }}>{note}</p>}
        </>
      ) : <p className="hint">Bluetooth scanning needs Chrome or Edge (Web Bluetooth), over HTTPS — not available in this browser.</p>)}
      <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
      <div className="field-row">
        <div className="field"><label>Stable threshold (g)</label><input type="number" min="0" value={form.stableThresholdG} onChange={(e) => setForm({ ...form, stableThresholdG: Number(e.target.value) || 0 })} /></div>
        <div className="field"><label>Stable window (ms)</label><input type="number" min="0" step="100" value={form.stableWindowMs} onChange={(e) => setForm({ ...form, stableWindowMs: Number(e.target.value) || 0 })} /></div>
      </div>
      <div className="field"><label>Unit the scale sends when a reading has no unit</label>
        <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
          <option value="kg">Kg</option>
          <option value="g">Gram</option>
          <option value="lb">Pound</option>
          <option value="oz">Ounce</option>
        </select>
      </div>
      {((isBle && bleSupported) || (!isBle && serialSupported)) && (
        <>
          <button className="btn btn-block" type="button" disabled={busy} onClick={testRead}>{busy ? "Reading…" : "Test reading (place an item on the scale)"}</button>
          {reading && <p className="hint">Last reading: <strong>{(reading.grams / 1000).toFixed(3)} kg</strong> {reading.stable ? "(stable)" : "(settling)"}</p>}
          {rawFrames.length > 0 && <pre className="hint mono" style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>{rawFrames.join("\n")}</pre>}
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
          <div className="hw-card-sub">{cfg.label || "Not labeled"} · {CONNECTION_LABELS[cfg.connectionType] || cfg.connectionType}</div>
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
    HardwareManager.testDevice("receiptPrinter");
    HardwareManager.testDevice("labelPrinter");
    // Keyboard-mode scanners can't be detected until they send a code; the
    // scanner card turns Connected after the first real scan.
    if (HardwareManager.getStatus("scanner") !== "connected") HardwareManager.setStatus("scanner", "ready");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live plug/unplug — re-run the relevant device's test whenever the OS
  // reports a USB or serial connect/disconnect, so a wired device that's
  // plugged back in shows "Connected" without the cashier opening the
  // modal or pressing Test.
  useEffect(() => {
    const recheck = () => ["cashDrawer", "scale", "receiptPrinter"].forEach((t) => HardwareManager.testDevice(t));
    const offUsb = RawPrinter.onUsbChange(recheck);
    const offSerial = SerialPorts.onPortChange(recheck);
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

  async function sendTestPrint(type) {
    try {
      if (type === "receiptPrinter") {
        const s = await TenantDB.getDocById("settings", "company").catch(() => null);
        await printTestReceipt({ paperWidth: s?.paperWidth, companyName: session?.companyName });
      } else if (type === "labelPrinter") {
        await printTestLabel({ sizeMm: config.labelPrinter.labelSize, companyName: session?.companyName });
      }
    } catch (e) {
      toast.err("Test print failed: " + e.message);
    }
  }

  async function testDrawer() {
    setTesting("cashDrawer");
    const res = await HardwareManager.openDrawer();
    setTestLog((l) => ({ ...l, cashDrawer: { ...res, message: res.ok ? "Drawer kick sent — check that the drawer opened." : res.message, at: Date.now() } }));
    if (res.ok) toast.ok("Drawer kick sent"); else toast.err(res.message);
    setTesting(null);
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
                  {type === "cashDrawer" && (
                    <button className="btn btn-sm" type="button" disabled={!!testing} onClick={testDrawer}>Open drawer</button>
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
