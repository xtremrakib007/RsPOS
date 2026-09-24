// print.js — receipt/report printing. Ported from src/js/lib/print.js.
// Phase 2 (POS core) only needed printReceipt and sendWhatsAppReceipt;
// Phase 5/6 (barcode labels, customers, cash register, quotations) add
// printBarcodeLabels, printCustomerLabels, printDayClosingReport (Z
// Report), printShiftReadingReport (X Report), and printQuotation below,
// each a straightforward port (no DOM/component involvement, so no JSX
// rewrite needed — same popup()+window.print() shape as printReceipt).
//
// DESIGN DECISION (carried over from the original): this targets the
// browser's native print pipeline (window.print() in a popup window sized
// to the paper width) rather than raw ESC/POS commands — works today, on
// any thermal or ordinary printer, from any browser, with zero pairing
// flow. Cash-drawer opening is handled separately via WebUSB (see
// cashDrawer.js), since that needs raw ESC/POS bytes rather than the
// print pipeline.
import { TenantDB } from "./tenantDb.js";
import { fmtMoney, fmtDate } from "./ui.jsx";
import { Session } from "./session.jsx";
import { db } from "../firebase.js";
import { doc, getDoc } from "firebase/firestore";
import { breakdownLines } from "./cashCount.jsx";

function popup(title, bodyHtml, extraHead = "") {
  const win = window.open("", "_blank", "width=420,height=640");
  win.document.write(`<!DOCTYPE html><html><head><title>${title}</title>
    <meta charset="UTF-8" />
    <style>
      body { font-family: "IBM Plex Mono", ui-monospace, Menlo, monospace; margin: 0; padding: 12px; background: #fff; color: #111; }
      .rule { border-top: 1px dashed #999; margin: 8px 0; }
      .row { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
      .center { text-align: center; }
      .bold { font-weight: 700; }
      @media print { @page { margin: 6mm; } }
    </style>
    ${extraHead}
    </head><body>${bodyHtml}</body></html>`);
  win.document.close();
  return win;
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Prints a completed sale as a receipt sized for the company's configured
 * paper width (58mm/80mm, from settings — falls back to 80mm). */
export async function printReceipt(sale, opts = {}) {
  const companyId = opts.companyId || Session.get()?.companyId;
  const [settings, companyProfile] = await Promise.all([
    opts.settings || TenantDB.getDocById("settings", "company").catch(() => null),
    companyId ? getDoc(doc(db, "companies", companyId)).then((s) => (s.exists() ? s.data() : {})).catch(() => ({})) : Promise.resolve({}),
  ]);
  const cfg = settings || {};
  const profile = companyProfile || {};
  const width = cfg.paperWidth === "58mm" ? "58mm" : "80mm";
  const companyName = opts.companyName || profile.name || "RsPos";
  const branchName = opts.branchName || "";
  const footerMessage = cfg.footerMessage || "Thank you!";
  const showLogo = cfg.showLogoOnReceipt !== false && !!profile.logoUrl;
  const showTaxInfo = cfg.showTaxInfoOnReceipt !== false;

  const receiptLabel = sale.receiptNo || sale.id || "";
  const barcodeValue = sale.receiptNo || sale.id || "";
  const lines = (sale.lines || []).map((l) => `
    <div class="row"><span>${l.qty} × ${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ""}</span><span>${fmtMoney(l.lineTotal ?? (l.qty * l.price))}</span></div>`).join("");

  const body = `
    <div style="width:${width}; margin:0 auto;">
      ${showLogo ? `<div class="center"><img src="${profile.logoUrl}" style="max-height:40px;max-width:100%;margin-bottom:4px" /></div>` : ""}
      <div class="center bold">${escapeHtml(companyName)}</div>
      ${branchName ? `<div class="center">${escapeHtml(branchName)}</div>` : ""}
      ${showTaxInfo && profile.address ? `<div class="center" style="font-size:10px">${escapeHtml(profile.address)}</div>` : ""}
      ${showTaxInfo && profile.taxNo ? `<div class="center" style="font-size:10px">Tax No: ${escapeHtml(profile.taxNo)}</div>` : ""}
      ${showTaxInfo && profile.registrationNo ? `<div class="center" style="font-size:10px">Reg No: ${escapeHtml(profile.registrationNo)}</div>` : ""}
      <div class="rule"></div>
      <div class="row"><span>Receipt</span><span>${escapeHtml(receiptLabel)}</span></div>
      <div class="row"><span>Date</span><span>${fmtDate(sale.createdAt || Date.now())}</span></div>
      <div class="row"><span>Cashier</span><span>${escapeHtml(sale.cashierName || "")}</span></div>
      <div class="rule"></div>
      ${lines}
      <div class="rule"></div>
      <div class="row"><span>Subtotal</span><span>${fmtMoney(sale.subtotal)}</span></div>
      ${(sale.promotions || []).map((p) => `<div class="row"><span>${escapeHtml(p.name)}</span><span>-${fmtMoney(p.discount)}</span></div>`).join("")}
      ${sale.taxBreakdown?.salesTax ? `<div class="row"><span>Sales Tax</span><span>${fmtMoney(sale.taxBreakdown.salesTax)}</span></div>` : ""}
      ${sale.taxBreakdown?.serviceTax ? `<div class="row"><span>Service Tax</span><span>${fmtMoney(sale.taxBreakdown.serviceTax)}</span></div>` : ""}
      ${!sale.taxBreakdown && sale.tax ? `<div class="row"><span>Tax</span><span>${fmtMoney(sale.tax)}</span></div>` : ""}
      ${sale.redeemedReward ? `<div class="row"><span>${escapeHtml(sale.redeemedReward.name)} (${sale.redeemedReward.pointsCost} pts)</span><span>-${fmtMoney(sale.redeemedReward.discountAmount)}</span></div>` : ""}
      <div class="row bold" style="font-size:14px"><span>Total</span><span>${fmtMoney(sale.total)}</span></div>
      <div class="row"><span>${(sale.paymentMethod || "").toUpperCase()}</span><span>${fmtMoney(sale.amountTendered ?? sale.total)}</span></div>
      ${sale.paymentReference ? `<div class="row"><span>Ref</span><span>${escapeHtml(sale.paymentReference)}</span></div>` : ""}
      ${sale.paymentMethod === "cash" && sale.amountTendered > sale.total ? `<div class="row"><span>Change</span><span>${fmtMoney(sale.amountTendered - sale.total)}</span></div>` : ""}
      <div class="rule"></div>
      ${sale.einvoiceStatus && sale.einvoiceStatus !== "not_required" ? `
      <div class="center" style="font-size:10px;margin-top:4px">
        ${sale.einvoiceStatus === "validated"
          ? `e-Invoice validated by LHDN${sale.einvoiceUuid ? ` &middot; UIN ${escapeHtml(sale.einvoiceUuid)}` : ""}`
          : sale.einvoiceStatus === "rejected" ? "e-Invoice rejected by LHDN — see Order History to retry"
          : sale.einvoiceStatus === "submitted" ? "e-Invoice submitted — awaiting LHDN validation"
          : "e-Invoice not yet submitted"}
      </div>
      <div class="rule"></div>` : ""}
      <div class="center" style="margin-top:8px">${escapeHtml(footerMessage)}</div>
      ${barcodeValue ? `
      <div class="center" style="margin-top:10px">
        <svg id="receipt-bc" style="max-width:100%"></svg>
        <div style="font-size:10px">${escapeHtml(barcodeValue)}</div>
        <div style="font-size:9px;color:#666">Scan at Refunds to look up this sale</div>
      </div>` : ""}
    </div>`;

  // eslint-disable-next-line no-useless-escape -- intentional: avoids a literal </script> breaking the document.write()'d HTML
  const win = popup(`Receipt ${receiptLabel}`, body, barcodeValue ? `<script src="https://cdnjs.cloudflare.com/ajax/libs/JsBarcode/3.11.5/JsBarcode.all.min.js"><\/script>` : "");
  win.onload = () => {
    setTimeout(() => {
      if (barcodeValue && typeof win.JsBarcode === "function") {
        try { win.JsBarcode(win.document.getElementById("receipt-bc"), barcodeValue, { format: "CODE128", height: 40, width: 1.4, displayValue: false, margin: 0 }); } catch (e) { /* non-encodable value — the printed text below it is still there */ }
      }
      setTimeout(() => win.print(), 150);
    }, 150);
  };
}

function buildReceiptText(sale, opts = {}) {
  const companyName = opts.companyName || "RsPos";
  const branchName = opts.branchName || "";
  const lines = (sale.lines || []).map((l) =>
    `${l.qty} x ${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""} - ${fmtMoney(l.lineTotal ?? (l.qty * l.price))}`
  );
  const parts = [
    companyName, branchName,
    "----------------------------",
    `Receipt: ${sale.id || ""}`,
    `Date: ${fmtDate(sale.createdAt || Date.now())}`,
    "----------------------------",
    ...lines,
    "----------------------------",
    `Subtotal: ${fmtMoney(sale.subtotal)}`,
  ];
  (sale.promotions || []).forEach((p) => parts.push(`${p.name}: -${fmtMoney(p.discount)}`));
  if (sale.taxBreakdown?.salesTax) parts.push(`Sales Tax: ${fmtMoney(sale.taxBreakdown.salesTax)}`);
  if (sale.taxBreakdown?.serviceTax) parts.push(`Service Tax: ${fmtMoney(sale.taxBreakdown.serviceTax)}`);
  if (!sale.taxBreakdown && sale.tax) parts.push(`Tax: ${fmtMoney(sale.tax)}`);
  if (sale.redeemedReward) parts.push(`${sale.redeemedReward.name} (${sale.redeemedReward.pointsCost} pts): -${fmtMoney(sale.redeemedReward.discountAmount)}`);
  parts.push(`*Total: ${fmtMoney(sale.total)}*`);
  parts.push(`Payment: ${(sale.paymentMethod || "").toUpperCase()}`);
  if (sale.paymentMethod === "cash" && sale.amountTendered > sale.total) {
    parts.push(`Change: ${fmtMoney(sale.amountTendered - sale.total)}`);
  }
  parts.push("", branchName ? `Thank you for shopping at ${branchName}!` : "Thank you!");
  return parts.join("\n");
}

function normalizePhone(phone) {
  const digits = String(phone || "").replace(/[^\d]/g, "");
  if (!digits) return "";
  if (digits.startsWith("0")) return "60" + digits.slice(1);
  return digits;
}

/** Opens WhatsApp Web/app with the receipt pre-filled as a chat message to
 * `phone`, via the public wa.me click-to-chat link — no WhatsApp Business
 * API credentials needed, which this client-only app has no way to hold.
 * The cashier still has to tap Send themselves; this isn't silent/
 * automatic delivery. Returns false (and shows nothing) if no usable phone
 * digits were given, so callers can prompt instead. */
export function sendWhatsAppReceipt(sale, phone, opts = {}) {
  const normalized = normalizePhone(phone);
  if (!normalized) return false;
  const text = buildReceiptText(sale, opts);
  window.open(`https://wa.me/${normalized}?text=${encodeURIComponent(text)}`, "_blank");
  return true;
}

function buildPaymentReminderText(customer, opts = {}) {
  const companyName = opts.companyName || "RsPos";
  const balance = Number(customer.creditBalance || 0);
  const limit = Number(customer.creditLimit || 0);
  const lines = [
    `Hi ${customer.name || "there"}, this is a friendly reminder from ${companyName}.`,
    "",
    `Outstanding balance: *${fmtMoney(balance)}*`,
  ];
  if (limit > 0) lines.push(`Credit limit: ${fmtMoney(limit)}`);
  if (customer.paymentTerms) lines.push(`Payment terms: ${customer.paymentTerms}`);
  lines.push("", "Kindly arrange payment at your earliest convenience. Thank you!");
  return lines.join("\n");
}

/** Same wa.me click-to-chat pattern as sendWhatsAppReceipt, for a
 * standalone payment reminder rather than a receipt — used wherever an
 * outstanding credit balance is shown (Customers, Customer Ledger, the
 * POS over-limit banner). Not automatic/scheduled: no server or WhatsApp
 * Business API credentials exist in this client-only app to send anything
 * unattended, so this only pre-fills the message and opens the chat —
 * someone still taps Send. Returns false if the customer has no usable
 * phone number, so callers can prompt for one instead. */
export function sendWhatsAppPaymentReminder(customer, opts = {}) {
  const normalized = normalizePhone(customer.phone || customer.contactPhone);
  if (!normalized) return false;
  const text = buildPaymentReminderText(customer, opts);
  window.open(`https://wa.me/${normalized}?text=${encodeURIComponent(text)}`, "_blank");
  return true;
}

/** Prints a sheet of price-tag labels for a product (with barcode via the
 * JsBarcode CDN script, loaded lazily only when this is used).
 * @param {{ sizeMm?: string, template?: string }} [opts] - sizeMm (e.g.
 *   "40x30") sets the printed tag's physical width/height so it matches
 *   the label stock loaded in the label printer (Settings → Hardware →
 *   Barcode Printer). template picks which fields show, on top of the
 *   name/barcode/price every template already had. */
export function printBarcodeLabels(product, count, companyName, opts = {}) {
  const code = product.barcode || product.sku || "";
  const [wMm, hMm] = String(opts.sizeMm || "50x30").split("x").map((n) => parseFloat(n) || 0);
  const showSku = opts.template !== "barcode-price-only" && !!product.sku;
  const showPlu = opts.template !== "barcode-price-only" && !!product.plu;
  const showUnit = opts.template !== "barcode-price-only" && !!product.unit;
  const label = (id) => `
    <div class="price-tag" style="${wMm ? `width:${wMm}mm;` : ""}${hMm ? `min-height:${hMm}mm;` : ""}">
      <div class="pt-company">${escapeHtml(companyName || "")}</div>
      <div class="pt-name">${escapeHtml(product.name)}</div>
      <svg class="pt-barcode" id="bc-${id}"></svg>
      <div class="pt-code">${escapeHtml(code)}</div>
      ${showSku ? `<div class="pt-code">SKU ${escapeHtml(product.sku)}</div>` : ""}
      ${showPlu ? `<div class="pt-code">PLU ${escapeHtml(product.plu)}</div>` : ""}
      <div class="pt-price">${fmtMoney(product.price)}${showUnit ? `/${escapeHtml(product.unit)}` : ""}</div>
    </div>`;
  const n = Math.max(1, Math.min(200, count || 1));
  const body = `<div class="price-tag-sheet">${Array.from({ length: n }, (_, i) => label(i)).join("")}</div>`;
  // eslint-disable-next-line no-useless-escape -- intentional: avoids a literal </script> breaking the document.write()'d HTML
  const win = popup(`Labels — ${product.name}`, body, `<script src="https://cdnjs.cloudflare.com/ajax/libs/JsBarcode/3.11.5/JsBarcode.all.min.js"><\/script>`);
  win.onload = () => {
    setTimeout(() => {
      if (typeof win.JsBarcode === "function" && code) {
        for (let i = 0; i < n; i++) {
          try { win.JsBarcode(win.document.getElementById(`bc-${i}`), code, { format: "CODE128", height: 32, displayValue: false, margin: 0 }); } catch (e) { /* non-encodable code — text fallback below it still shows */ }
        }
      }
      setTimeout(() => win.print(), 150);
    }, 150);
  };
}

/** Sends a small sample slip through the same window.print() pipeline as a
 * real receipt — used by the Hardware Test Center / device card's "Test"
 * button so a cashier can confirm the printer + paper width look right
 * without ringing up a real sale. */
export function printTestReceipt(opts = {}) {
  const width = opts.paperWidth === "58mm" ? "58mm" : "80mm";
  const body = `
    <div style="width:${width}; margin:0 auto;">
      <div class="center bold">${escapeHtml(opts.companyName || "RsPos")}</div>
      <div class="center">Printer test</div>
      <div class="rule"></div>
      <div class="row"><span>Paper width</span><span>${width}</span></div>
      <div class="row"><span>Printed</span><span>${fmtDate(Date.now())}</span></div>
      <div class="rule"></div>
      <div class="center" style="margin-top:8px">If this looks right, your receipt printer is ready.</div>
    </div>`;
  const win = popup("Printer test", body);
  win.onload = () => setTimeout(() => win.print(), 200);
}

/** Same idea as printTestReceipt, but sized/styled like an actual price
 * tag — for the Barcode Label Printer's "Test print" button. */
export function printTestLabel(opts = {}) {
  const [wMm, hMm] = String(opts.sizeMm || "50x30").split("x").map((n) => parseFloat(n) || 0);
  const body = `
    <div class="price-tag" style="${wMm ? `width:${wMm}mm;` : ""}${hMm ? `min-height:${hMm}mm;` : ""}">
      <div class="pt-company">${escapeHtml(opts.companyName || "RsPos")}</div>
      <div class="pt-name">Label printer test</div>
      <svg class="pt-barcode" id="bc-test"></svg>
      <div class="pt-code">TEST-0000</div>
      <div class="pt-price">${fmtMoney(0)}</div>
    </div>`;
  // eslint-disable-next-line no-useless-escape -- intentional: avoids a literal </script> breaking the document.write()'d HTML
  const win = popup("Label test", body, `<script src="https://cdnjs.cloudflare.com/ajax/libs/JsBarcode/3.11.5/JsBarcode.all.min.js"><\/script>`);
  win.onload = () => {
    setTimeout(() => {
      if (typeof win.JsBarcode === "function") {
        try { win.JsBarcode(win.document.getElementById("bc-test"), "TEST0000", { format: "CODE128", height: 32, displayValue: false, margin: 0 }); } catch (e) { /* text fallback still shows */ }
      }
      setTimeout(() => win.print(), 150);
    }, 150);
  };
}

/** Prints a sheet of customer QR/ID labels — one per selected customer,
 * for the Customers page's "Print QR labels" bulk action. Same
 * popup()+lazy-CDN-script shape as printBarcodeLabels, but renders a real
 * QR code (via the davidshimjs/qrcodejs CDN, since JsBarcode above is a
 * 1D/linear-barcode-only library and can't render QR). Falls back to
 * showing the code as plain text if the QR script fails to load. */
export function printCustomerLabels(customersList, companyName) {
  const codeOf = (c) => c.qrCode || c.code || "";
  const label = (c, id) => `
    <div class="price-tag">
      <div class="pt-company">${escapeHtml(companyName || "")}</div>
      <div class="pt-name">${escapeHtml(c.name || c.companyName || "")}</div>
      <div class="pt-barcode" id="qr-${id}"></div>
      <div class="pt-code">${escapeHtml(codeOf(c))}</div>
      ${c.code ? `<div class="pt-code">${escapeHtml(c.code)}</div>` : ""}
    </div>`;
  const rows = customersList.map((c, i) => ({ c, id: i, code: codeOf(c) })).filter((r) => r.code);
  const body = `<div class="price-tag-sheet">${rows.map((r) => label(r.c, r.id)).join("")}</div>`;
  // eslint-disable-next-line no-useless-escape -- intentional: avoids a literal </script> breaking the document.write()'d HTML
  const win = popup(`Customer labels`, body, `<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"><\/script>`);
  win.onload = () => {
    setTimeout(() => {
      if (typeof win.QRCode === "function") {
        for (const r of rows) {
          try { new win.QRCode(win.document.getElementById(`qr-${r.id}`), { text: r.code, width: 84, height: 84, correctLevel: win.QRCode.CorrectLevel.M }); } catch (e) { /* code shown as text below it either way */ }
        }
      }
      setTimeout(() => win.print(), 200);
    }, 150);
  };
}

/** Prints an A4-style day-closing report for a closed cash register session:
 * opening float, cash movements, sales by payment method, and the counted
 * cash denomination breakdown vs. the expected/variance figures.
 * @param {object} session - the closed cashRegisterSessions doc (with id)
 * @param {{ salesByMethod: Record<string, number>, openedByName?: string, closedByName?: string, companyName?: string, branchName?: string }} meta
 */
export function printDayClosingReport(session, meta = {}) {
  const cashIn = session.cashIn || [], cashOut = session.cashOut || [];
  const salesByMethod = meta.salesByMethod || {};
  const salesTotal = Object.values(salesByMethod).reduce((s, v) => s + v, 0);
  const openingLines = breakdownLines(session.openingFloatBreakdown);
  const closingLines = breakdownLines(session.closingBreakdown);

  const movementRows = (entries) => entries.map((e) => `
    <div class="row"><span>${escapeHtml(e.reason)} <span style="color:#888">(${fmtDate(e.at)})</span></span><span>${fmtMoney(e.amount)}</span></div>`).join("") || `<div class="row"><span style="color:#888">None</span></div>`;

  const denomTable = (lines) => lines.length
    ? `<table style="width:100%;font-size:12px"><tbody>${lines.map((l) => `<tr><td>${l.label}</td><td style="text-align:right">&times; ${l.qty}</td><td style="text-align:right">${fmtMoney(l.subtotal)}</td></tr>`).join("")}</tbody></table>`
    : `<div class="row"><span style="color:#888">Not counted denomination-by-denomination</span></div>`;

  const body = `
    <div style="width:80mm; margin:0 auto;">
      <div class="center bold">${escapeHtml(meta.companyName || "RsPos")}</div>
      ${meta.branchName ? `<div class="center">${escapeHtml(meta.branchName)}</div>` : ""}
      <div class="center bold" style="margin-top:6px">Z Report — Day Closing</div>
      <div class="rule"></div>
      <div class="row"><span>Session</span><span>${session.id || ""}</span></div>
      ${session.terminalId ? `<div class="row"><span>Terminal</span><span>${escapeHtml(session.terminalId)}</span></div>` : ""}
      ${session.shift ? `<div class="row"><span>Shift</span><span>${escapeHtml(session.shift)}</span></div>` : ""}
      ${session.businessDate ? `<div class="row"><span>Business date</span><span>${escapeHtml(session.businessDate)}</span></div>` : ""}
      <div class="row"><span>Opened</span><span>${fmtDate(session.createdAt)}</span></div>
      <div class="row"><span>Closed</span><span>${session.closedAt ? fmtDate(session.closedAt) : "—"}</span></div>
      ${meta.openedByName ? `<div class="row"><span>Opened by</span><span>${escapeHtml(meta.openedByName)}</span></div>` : ""}
      ${meta.closedByName ? `<div class="row"><span>Closed by</span><span>${escapeHtml(meta.closedByName)}</span></div>` : ""}
      ${session.approvedByName ? `<div class="row"><span>Variance approved by</span><span>${escapeHtml(session.approvedByName)}</span></div>` : ""}
      ${session.remarks ? `<div class="row"><span>Remarks</span><span>${escapeHtml(session.remarks)}</span></div>` : ""}
      <div class="rule"></div>
      <div class="row bold">Sales by payment method</div>
      ${Object.keys(salesByMethod).length
        ? Object.entries(salesByMethod).map(([m, v]) => `<div class="row"><span>${m.toUpperCase()}</span><span>${fmtMoney(v)}</span></div>`).join("")
        : `<div class="row"><span style="color:#888">No sales this session</span></div>`}
      <div class="row bold"><span>Total sales</span><span>${fmtMoney(salesTotal)}</span></div>
      <div class="rule"></div>
      <div class="row bold">Cash in</div>${movementRows(cashIn)}
      <div class="row bold">Cash out</div>${movementRows(cashOut)}
      <div class="rule"></div>
      <div class="row bold">Opening float</div>
      ${denomTable(openingLines)}
      <div class="row"><span>Opening float total</span><span>${fmtMoney(session.openingFloat)}</span></div>
      <div class="rule"></div>
      <div class="row bold">Closing count</div>
      ${denomTable(closingLines)}
      <div class="row"><span>Counted total</span><span>${fmtMoney(session.closingCountedAmount)}</span></div>
      <div class="row"><span>Expected total</span><span>${fmtMoney(session.expectedAmount)}</span></div>
      <div class="row bold" style="font-size:14px"><span>Variance</span><span>${fmtMoney(session.variance)}</span></div>
      <div class="rule"></div>
      <div class="center" style="margin-top:8px">Signed: ______________________</div>
    </div>`;

  const win = popup(`Z Report — ${session.id || ""}`, body);
  win.onload = () => setTimeout(() => win.print(), 200);
}

/** Prints an X Report — a mid-shift snapshot of a still-OPEN cash register
 * session (sales so far, cash movements, expected cash), for a supervisor
 * checking the drawer without performing a Close Day. Deliberately a
 * separate function from printDayClosingReport (the Z Report): an open
 * session has no closingCountedAmount/variance yet, so this omits that
 * whole section rather than printing blank/misleading figures for it.
 * @param {object} session - the OPEN cashRegisterSessions doc (with id)
 * @param {{ salesByMethod: Record<string, number>, expectedAmount: number, companyName?: string, branchName?: string }} meta
 */
export function printShiftReadingReport(session, meta = {}) {
  const cashIn = session.cashIn || [], cashOut = session.cashOut || [];
  const salesByMethod = meta.salesByMethod || {};
  const salesTotal = Object.values(salesByMethod).reduce((s, v) => s + v, 0);

  const movementRows = (entries) => entries.map((e) => `
    <div class="row"><span>${escapeHtml(e.reason)} <span style="color:#888">(${fmtDate(e.at)})</span></span><span>${fmtMoney(e.amount)}</span></div>`).join("") || `<div class="row"><span style="color:#888">None</span></div>`;

  const body = `
    <div style="width:80mm; margin:0 auto;">
      <div class="center bold">${escapeHtml(meta.companyName || "RsPos")}</div>
      ${meta.branchName ? `<div class="center">${escapeHtml(meta.branchName)}</div>` : ""}
      <div class="center bold" style="margin-top:6px">X Report — Shift Reading</div>
      <div class="center" style="font-size:11px;color:#888">Session still open — not a Close Day</div>
      <div class="rule"></div>
      <div class="row"><span>Session</span><span>${session.id || ""}</span></div>
      ${session.terminalId ? `<div class="row"><span>Terminal</span><span>${escapeHtml(session.terminalId)}</span></div>` : ""}
      ${session.shift ? `<div class="row"><span>Shift</span><span>${escapeHtml(session.shift)}</span></div>` : ""}
      <div class="row"><span>Opened</span><span>${fmtDate(session.createdAt)}</span></div>
      <div class="row"><span>Printed</span><span>${fmtDate(Date.now())}</span></div>
      <div class="rule"></div>
      <div class="row bold">Sales by payment method (so far)</div>
      ${Object.keys(salesByMethod).length
        ? Object.entries(salesByMethod).map(([m, v]) => `<div class="row"><span>${m.toUpperCase()}</span><span>${fmtMoney(v)}</span></div>`).join("")
        : `<div class="row"><span style="color:#888">No sales yet this session</span></div>`}
      <div class="row bold"><span>Total sales</span><span>${fmtMoney(salesTotal)}</span></div>
      <div class="rule"></div>
      <div class="row"><span>Opening float</span><span>${fmtMoney(session.openingFloat)}</span></div>
      <div class="row bold">Cash in</div>${movementRows(cashIn)}
      <div class="row bold">Cash out</div>${movementRows(cashOut)}
      <div class="rule"></div>
      <div class="row bold" style="font-size:14px"><span>Expected cash now</span><span>${fmtMoney(meta.expectedAmount ?? 0)}</span></div>
      <div class="rule"></div>
      <div class="center" style="margin-top:8px;font-size:11px;color:#888">Not a reconciliation — no drawer count taken</div>
    </div>`;

  const win = popup(`X Report — ${session.id || ""}`, body);
  win.onload = () => setTimeout(() => win.print(), 200);
}

/** Prints a Quotation as an A4-style document (not receipt-tape width,
 * since a quotation is a document a customer keeps/emails on, not a
 * till slip). @param {object} quote - the quotations doc (with .id) */
export function printQuotation(quote, meta = {}) {
  const lines = (quote.lines || []).map((l) => `
    <div class="row"><span>${l.qty} × ${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ""}</span><span>${fmtMoney(l.lineTotal ?? (l.qty * l.price))}</span></div>`).join("");

  const body = `
    <div style="width:100%; max-width:480px; margin:0 auto;">
      <div class="bold" style="font-size:16px">${escapeHtml(meta.companyName || "RsPos")}</div>
      ${meta.branchName ? `<div>${escapeHtml(meta.branchName)}</div>` : ""}
      <div class="bold" style="margin-top:10px;font-size:14px">QUOTATION</div>
      <div class="rule"></div>
      <div class="row"><span>Quote No.</span><span>${quote.id || ""}</span></div>
      <div class="row"><span>Date</span><span>${fmtDate(quote.createdAt || Date.now())}</span></div>
      <div class="row"><span>Valid until</span><span>${quote.validUntil ? fmtDate(quote.validUntil) : "—"}</span></div>
      <div class="row"><span>Customer</span><span>${escapeHtml(quote.customerName || "Walk-in")}</span></div>
      <div class="rule"></div>
      ${lines}
      <div class="rule"></div>
      <div class="row"><span>Subtotal</span><span>${fmtMoney(quote.subtotal)}</span></div>
      ${quote.taxBreakdown?.salesTax ? `<div class="row"><span>Sales Tax</span><span>${fmtMoney(quote.taxBreakdown.salesTax)}</span></div>` : ""}
      ${quote.taxBreakdown?.serviceTax ? `<div class="row"><span>Service Tax</span><span>${fmtMoney(quote.taxBreakdown.serviceTax)}</span></div>` : ""}
      ${!quote.taxBreakdown && quote.tax ? `<div class="row"><span>Tax</span><span>${fmtMoney(quote.tax)}</span></div>` : ""}
      <div class="row bold" style="font-size:14px"><span>Total</span><span>${fmtMoney(quote.total)}</span></div>
      ${quote.notes ? `<div class="rule"></div><div>${escapeHtml(quote.notes)}</div>` : ""}
      <div class="rule"></div>
      <div style="font-size:11px;color:#888">This quotation is valid until the date above and is subject to stock availability at the time of sale.</div>
    </div>`;

  const win = popup(`Quotation ${quote.id || ""}`, body);
  win.onload = () => setTimeout(() => win.print(), 200);
}
