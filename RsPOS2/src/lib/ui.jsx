// ui.jsx — shared Toast/Modal/formatting helpers, used across every feature
// module. Ported from src/js/core/ui.js.
//
// Two things changed shape here, deliberately:
//
// 1. Toast was a DOM-manipulating singleton (createElement + appendChild +
//    a manual setTimeout to remove itself). That's now a ToastProvider +
//    useToast() hook backed by React state, so toasts are just data the UI
//    renders — same ok/err/info API feature modules already call, though.
//
// 2. Modal.open() took a raw `bodyHtml` string and did its own
//    innerHTML/addEventListener wiring — a pattern that doesn't translate
//    to JSX (React owns the DOM, so hand-building nodes and re-attaching
//    listeners fights the framework instead of using it). It's replaced
//    with a <Modal> component below that each feature module renders
//    conditionally with real JSX children instead of an HTML string. Every
//    later-phase module that used Modal.open(...) gets rewritten to this
//    component, not a 1:1 port — flagged here so it isn't mistaken for an
//    oversight.
import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { marketFor } from "./marketConfig.js";
import { Session } from "./session.jsx";

// --- Toast ---------------------------------------------------------------

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const idRef = useRef(0);

  const push = useCallback((msg, kind = "") => {
    const id = ++idRef.current;
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  const api = useRef({
    ok: (m) => push(m, "ok"),
    err: (m) => push(m, "err"),
    info: (m) => push(m, ""),
  }).current;

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`.trim()}>{t.msg}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Replaces the old `import { Toast } from "core/ui.js"` — call this hook
 * inside a component to get the same { ok, err, info } API. */
export function useToast() {
  return useContext(ToastContext);
}

// --- Modal -----------------------------------------------------------

/** Reusable modal shell. Feature modules render this conditionally with
 * real JSX children instead of building an innerHTML string, e.g.:
 *   {open && <Modal title="Add product" onClose={() => setOpen(false)}>...</Modal>}
 */
export function Modal({ title, wide = false, onClose, children }) {
  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal ${wide ? "modal-wide" : ""}`}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" type="button" onClick={onClose}>&#10005;</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// --- Formatting helpers (unchanged logic) ---------------------------------

export function fmtMoney(n, currency) {
  const session = Session.get();
  const c = currency || session?.currency || "MYR";
  const locale = session?.locale || marketFor(session?.country).locale;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: c, currencyDisplay: "symbol", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(n) || 0);
  } catch {
    return `${c} ${(Number(n) || 0).toFixed(2)}`;
  }
}
export function fmtDate(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date(ts);
  const locale = Session.get()?.locale || "en-MY";
  return d.toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}
export function fmtDateOnly(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date(ts);
  const locale = Session.get()?.locale || "en-MY";
  return d.toLocaleDateString(locale, { dateStyle: "medium" });
}

/** Builds a CSV file from a header row + data rows and triggers a browser
 * download — covers the PRD's "Export to CSV" requirement. */
export function downloadCsv(filename, header, rows, toast) {
  const esc = (v) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");
  const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast?.ok(`Exported ${filename}`);
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
