// ui.js — shared Toast/Modal/formatting helpers, used across every feature
// module. Rewritten as ES module exports (the original prototype used
// window-global IIFEs loaded via plain <script> tags); behavior is the same.
import { Session } from "./session.js";

function ensureStack() {
  let el = document.querySelector(".toast-stack");
  if (!el) { el = document.createElement("div"); el.className = "toast-stack"; document.body.appendChild(el); }
  return el;
}
function showToast(msg, kind = "") {
  const stack = ensureStack();
  const t = document.createElement("div");
  t.className = `toast ${kind}`.trim();
  t.textContent = msg;
  stack.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}
export const Toast = {
  ok: (m) => showToast(m, "ok"),
  err: (m) => showToast(m, "err"),
  info: (m) => showToast(m, ""),
};

export const Modal = {
  open({ title, bodyHtml, wide = false, onMount, onClose }) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal ${wide ? "modal-wide" : ""}">
        <div class="modal-head">
          <h2>${title}</h2>
          <button class="icon-btn" data-close type="button">&#10005;</button>
        </div>
        <div class="modal-body"></div>
      </div>`;
    // bodyHtml is assembled by feature modules from trusted app-generated
    // strings (not raw user text) throughout this app, same as the rest of
    // this codebase's render() functions.
    backdrop.querySelector(".modal-body").innerHTML = bodyHtml;
    document.body.appendChild(backdrop);
    let closed = false;
    // onClose fires exactly once, however the modal closes — the X button,
    // clicking the backdrop, or the caller invoking the close() passed into
    // onMount. Callers that await a modal result (e.g. manager approval)
    // need this to resolve on cancel, not just on success.
    function close() { if (closed) return; closed = true; backdrop.remove(); if (onClose) onClose(); }
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop || e.target.dataset.close !== undefined) close(); });
    if (onMount) onMount(backdrop.querySelector(".modal-body"), close);
    return close;
  },
};

export function fmtMoney(n, currency) {
  const c = currency || Session.get()?.currency || "MYR";
  const prefix = { MYR: "RM ", USD: "$", SGD: "S$", IDR: "Rp " }[c] || (c + " ");
  return prefix + (Number(n) || 0).toFixed(2);
}
export function fmtDate(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleString("en-MY", { dateStyle: "medium", timeStyle: "short" });
}
export function fmtDateOnly(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleDateString("en-MY", { dateStyle: "medium" });
}
export function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; }

/** Builds a CSV file from a header row + data rows and triggers a browser
 * download — covers the PRD's "Export to CSV" requirement. See lib/xlsx.js
 * and lib/print.js for the Excel and PDF export paths. */
export function downloadCsv(filename, header, rows) {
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
  Toast.ok(`Exported ${filename}`);
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
