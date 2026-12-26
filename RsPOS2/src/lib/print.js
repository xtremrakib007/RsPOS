// print.js — receipt, label and report printing.
//
// Every printout goes to one of three outputs, picked per till in
// Settings → Hardware & Devices:
//
//   "browser"  — HTML printed from the page itself (no popup window, so
//                popup blockers can't stop it; works on Android too). Shows the browser print
//                dialog unless Chrome runs with --kiosk-printing, which
//                prints silently to the default printer (HARDWARE_SETUP.md).
//   "qz"       — the same HTML printed silently to a named printer through
//                the QZ Tray helper app (qzTray.js).
//   "escpos-*" — receipts only: plain-text ESC/POS bytes sent straight to
//                a thermal printer over WebUSB or Web Serial (escpos.js /
//                rawPrinter.js). Reports on such a till use the browser path.
//
// Barcodes (JsBarcode) and QR codes (qrcode) are rendered to inline SVG
// from bundled npm packages before printing, so nothing depends on a CDN
// and printouts work offline.
import JsBarcode from "jsbarcode";
import QRCode from "qrcode";
import { TenantDB } from "./tenantDb.js";
import { fmtMoney, fmtDate } from "./ui.jsx";
import { Session } from "./session.jsx";
import { db } from "../firebase.js";
import { doc, getDoc } from "firebase/firestore";
import { breakdownLines } from "./cashCount.jsx";
import { HardwareManager } from "./hardwareManager.js";
import * as Qz from "./qzTray.js";
import * as RawPrinter from "./rawPrinter.js";
import { buildReceiptEscPos, buildTestSlipEscPos } from "./escpos.js";
import { isValidEan13 } from "./weightBarcode.js";
import { einvoiceRequestUrl, einvoiceRequestable } from "./einvoice.js";
import { rt } from "./i18n.jsx";

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { font-family: "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace; margin: 0; padding: 0; background: #fff; color: #000; }
  .rule { border-top: 1px dashed #666; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
  .center { text-align: center; }
  .bold { font-weight: 700; }
  svg { max-width: 100%; }
  .price-tag { text-align: center; overflow: hidden; padding: 1.5mm; display: flex; flex-direction: column; justify-content: center; }
  .price-tag .pt-company { font-size: 7pt; text-transform: uppercase; letter-spacing: .04em; }
  .price-tag .pt-name { font-size: 9pt; font-weight: 700; line-height: 1.1; margin: 0.5mm 0; }
  .price-tag .pt-barcode { margin: 0.5mm 0; line-height: 0; }
  .price-tag .pt-barcode svg { height: 9mm; width: 100%; }
  .price-tag .pt-qr svg { width: 18mm; height: 18mm; }
  .price-tag .pt-code { font-size: 7pt; }
  .price-tag .pt-price { font-size: 12pt; font-weight: 700; }
  @media screen { .price-tag { border: 1px dashed #bbb; margin: 4px; display: inline-flex; } }
  @media print { .price-tag { break-after: page; page-break-after: always; } .price-tag:last-child { break-after: auto; page-break-after: auto; } }
`;

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function buildDocument(title, bodyHtml, pageCss = "@page { margin: 10mm; }") {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8" /><title>${escapeHtml(title)}</title>
    <style>${BASE_CSS}\n${pageCss}</style></head><body>${bodyHtml}</body></html>`;
}

/** Inline SVG barcode for `value` — EAN-13 when the value is a valid
 * EAN-13 (sharper, standard retail symbol), else CODE128. "" if the value
 * can't be encoded; callers always print the text under it anyway. */
function barcodeSvg(value, opts = {}) {
  if (!value) return "";
  try {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const ean = isValidEan13(String(value));
    JsBarcode(svg, String(value), {
      format: ean ? "EAN13" : "CODE128",
      height: opts.height || 40,
      width: opts.width || 1.4,
      displayValue: false,
      margin: 0,
      xmlDocument: document,
    });
    svg.setAttribute("preserveAspectRatio", "none");
    return svg.outerHTML;
  } catch {
    return "";
  }
}

async function qrSvg(text) {
  try {
    return await QRCode.toString(String(text), { type: "svg", margin: 0, errorCorrectionLevel: "M" });
  } catch {
    return "";
  }
}

const RAW_TYPES = ["escpos-usb", "escpos-serial", "escpos-ble", "escpos-network", "escpos-epos"];
/** Receipt printer that takes raw ESC/POS bytes (no print dialog). */
export function isRawReceiptPrinter(cfg) {
  return RAW_TYPES.includes(cfg?.connectionType);
}

/** Prints a full HTML document through the browser's print dialog, from
 * the page itself: the printout is placed in a container that is the ONLY
 * thing visible when printing (the app is hidden by print CSS). Printing
 * from a hidden iframe instead works on desktop, but Chrome on Android
 * prints the app screen rather than the iframe — this way works on every
 * browser. Resolves once the print has been handed to the browser. */
function printInPage(html) {
  return new Promise((resolve, reject) => {
    try {
      const parsed = new DOMParser().parseFromString(html, "text/html");
      const css = Array.from(parsed.querySelectorAll("style")).map((st) => st.textContent).join("\n");
      // The printout's own CSS only applies while printing, so it can't
      // restyle the app on screen; @page rules stay top-level.
      const pageRules = (css.match(/@page\s*\{[^}]*\}/g) || []).join("\n");
      const printOnly = css.replace(/@page\s*\{[^}]*\}/g, "");
      document.getElementById("rspos-print-root")?.remove();
      document.getElementById("rspos-print-style")?.remove();
      const style = document.createElement("style");
      style.id = "rspos-print-style";
      style.textContent = `
        #rspos-print-root { display: none; }
        ${pageRules}
        @media print {
          body > *:not(#rspos-print-root) { display: none !important; }
          #rspos-print-root { display: block !important; }
          ${printOnly}
        }`;
      const root = document.createElement("div");
      root.id = "rspos-print-root";
      root.innerHTML = parsed.body.innerHTML;
      document.head.appendChild(style);
      document.body.appendChild(root);
      const cleanup = () => { root.remove(); style.remove(); };
      const images = Array.from(root.querySelectorAll("img"));
      const loaded = images.map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; })));
      Promise.race([Promise.all(loaded), new Promise((r) => setTimeout(r, 3000))]).then(() => {
        window.addEventListener("afterprint", () => setTimeout(cleanup, 500), { once: true });
        // Mobile browsers may return from print() before the dialog closes
        // and not fire afterprint — clean up well after either way.
        setTimeout(cleanup, 60000);
        window.print();
        resolve();
      });
    } catch (e) {
      reject(e);
    }
  });
}

/** Routes an HTML printout to the right output for `kind`:
 * "receipt" and "label" follow their printer's configured connection,
 * "document" (A4 quotations) always uses the browser dialog. */
async function outputHtml(html, kind, size = {}) {
  const cfg = kind === "label" ? HardwareManager.getConfig("labelPrinter")
    : kind === "receipt" ? HardwareManager.getConfig("receiptPrinter")
    : null;
  if (cfg?.connectionType === "qz") {
    if (!cfg.qzPrinter) throw new Error("Choose a printer for QZ Tray in Settings → Hardware & Devices.");
    await Qz.printHtml(cfg.qzPrinter, html, size);
    return;
  }
  await printInPage(html);
}

function paperMm(paperWidth) {
  return paperWidth === "58mm" ? 58 : 80;
}

/** @page + content width for thermal rolls: margins off, content sized to
 * the printable width (≈48mm on 58mm paper, ≈72mm on 80mm). */
function rollPageCss(paperWidth) {
  const printable = paperWidth === "58mm" ? 48 : 72;
  return `@page { margin: 0; } body { width: ${printable}mm; margin: 0 auto; padding: 2mm 0; } .roll { width: ${printable}mm; }`;
}

function labelPageCss(wMm, hMm) {
  return `@page { size: ${wMm}mm ${hMm}mm; margin: 0; } .price-tag { width: ${wMm}mm; height: ${hMm}mm; }`;
}

export const DEFAULT_RECEIPT_FOOTER = "Thank you, come again!";
export const DEFAULT_RECEIPT_POLICY = "Goods sold are not returnable or refundable.";

/** Bottom-of-receipt wording from Settings → Printer & appearance. The
 * defaults follow the receipt language; a shop's own wording prints as
 * typed. An empty policy means "don't print one". */
export function receiptFooter(cfg = {}, L = (x) => x) {
  const f = cfg.footerMessage;
  const footerMessage = !f || f === "Thank you!" || f === DEFAULT_RECEIPT_FOOTER ? L(DEFAULT_RECEIPT_FOOTER) : f;
  const p = cfg.receiptPolicy;
  const policyMessage = p === undefined || p === null || p === DEFAULT_RECEIPT_POLICY ? L(DEFAULT_RECEIPT_POLICY) : p;
  return { footerMessage, policyMessage };
}

async function loadReceiptContext(opts) {
  const companyId = opts.companyId || Session.get()?.companyId;
  const [settings, companyProfile] = await Promise.all([
    opts.settings || TenantDB.getDocById("settings", "company").catch(() => null),
    companyId ? getDoc(doc(db, "companies", companyId)).then((s) => (s.exists() ? s.data() : {})).catch(() => ({})) : Promise.resolve({}),
  ]);
  return { cfg: settings || {}, profile: companyProfile || {} };
}

/** Prints a completed sale as a receipt sized for the company's configured
 * paper width (58mm/80mm, from settings — falls back to 80mm), on this
 * till's configured receipt printer. Rejects if printing failed, so the
 * caller can tell the cashier to reprint. */
export async function printReceipt(sale, opts = {}) {
  const { cfg, profile } = await loadReceiptContext(opts);
  const paperWidth = cfg.paperWidth === "58mm" ? "58mm" : "80mm";
  const companyName = opts.companyName || profile.name || "RsSmart POS";
  const branchName = opts.branchName || "";
  const lang = ["ms", "en-ms"].includes(cfg.receiptLanguage) ? cfg.receiptLanguage : "en";
  const L = (x) => rt(x, lang);
  const { footerMessage, policyMessage } = receiptFooter(cfg, L);
  const showLogo = cfg.showLogoOnReceipt !== false && !!profile.logoUrl;
  const showTaxInfo = cfg.showTaxInfoOnReceipt !== false;
  // Every receipt gets a QR to its own page: the digital receipt, plus the
  // e-Invoice request form while the customer can still ask for one.
  const requestUrl = profile.einvoice?.qrOnReceipt !== false ? einvoiceRequestUrl(sale) : null;
  const requestable = einvoiceRequestable(sale, profile);

  const printerCfg = HardwareManager.getConfig("receiptPrinter");
  if (isRawReceiptPrinter(printerCfg)) {
    const bytes = buildReceiptEscPos(sale, {
      paperWidth, companyName, branchName, footerMessage, policyMessage, showTaxInfo, einvoiceRequestUrl: requestUrl, einvoiceRequestable: requestable, lang,
      address: profile.address, taxNo: profile.taxNo, registrationNo: profile.registrationNo,
    });
    await RawPrinter.sendRaw(RawPrinter.receiptTarget(printerCfg), bytes);
    return;
  }

  const receiptLabel = sale.receiptNo || sale.id || "";
  const barcodeValue = sale.receiptNo || sale.id || "";
  const lines = (sale.lines || []).map((l) => `
    <div class="row"><span>${l.qty} × ${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ""}</span><span>${fmtMoney(l.lineTotal ?? (l.qty * l.price))}</span></div>`).join("");
  const payments = sale.paymentMethod === "split" && Array.isArray(sale.splits)
    ? sale.splits.map((s) => `<div class="row"><span>${escapeHtml(L(String(s.method || "").toUpperCase()))}</span><span>${fmtMoney(s.amount)}</span></div>`).join("")
    : `<div class="row"><span>${escapeHtml(L((sale.paymentMethod || "").toUpperCase()))}</span><span>${fmtMoney(sale.amountTendered ?? sale.total)}</span></div>`;

  const body = `
    <div class="roll">
      ${showLogo ? `<div class="center"><img src="${escapeHtml(profile.logoUrl)}" style="max-height:40px;max-width:100%;margin-bottom:4px" /></div>` : ""}
      <div class="center bold">${escapeHtml(companyName)}</div>
      ${branchName ? `<div class="center">${escapeHtml(branchName)}</div>` : ""}
      ${showTaxInfo && profile.address ? `<div class="center" style="font-size:10px">${escapeHtml(profile.address)}</div>` : ""}
      ${showTaxInfo && profile.taxNo ? `<div class="center" style="font-size:10px">${L("Tax No")}: ${escapeHtml(profile.taxNo)}</div>` : ""}
      ${showTaxInfo && profile.registrationNo ? `<div class="center" style="font-size:10px">${L("Reg No")}: ${escapeHtml(profile.registrationNo)}</div>` : ""}
      <div class="rule"></div>
      <div class="row"><span>${L("Receipt")}</span><span>${escapeHtml(receiptLabel)}</span></div>
      <div class="row"><span>${L("Date")}</span><span>${fmtDate(sale.createdAt || Date.now())}</span></div>
      <div class="row"><span>${L("Cashier")}</span><span>${escapeHtml(sale.cashierName || "")}</span></div>
      <div class="rule"></div>
      ${lines}
      <div class="rule"></div>
      <div class="row"><span>${L("Subtotal")}</span><span>${fmtMoney(sale.subtotal)}</span></div>
      ${(sale.promotions || []).map((p) => `<div class="row"><span>${escapeHtml(p.name)}</span><span>-${fmtMoney(p.discount)}</span></div>`).join("")}
      ${sale.taxBreakdown?.salesTax ? `<div class="row"><span>${L("Sales Tax")}</span><span>${fmtMoney(sale.taxBreakdown.salesTax)}</span></div>` : ""}
      ${sale.taxBreakdown?.serviceTax ? `<div class="row"><span>${L("Service Tax")}</span><span>${fmtMoney(sale.taxBreakdown.serviceTax)}</span></div>` : ""}
      ${!sale.taxBreakdown && sale.tax ? `<div class="row"><span>${L("Tax")}</span><span>${fmtMoney(sale.tax)}</span></div>` : ""}
      ${sale.redeemedReward ? `<div class="row"><span>${escapeHtml(sale.redeemedReward.name)} (${sale.redeemedReward.pointsCost} pts)</span><span>-${fmtMoney(sale.redeemedReward.discountAmount)}</span></div>` : ""}
      ${Number(sale.roundingAdj) ? `<div class="row"><span>${L("Rounding Adj.")}</span><span>${Number(sale.roundingAdj) > 0 ? "" : "-"}${fmtMoney(Math.abs(sale.roundingAdj))}</span></div>` : ""}
      <div class="row bold" style="font-size:14px"><span>${L("Total")}</span><span>${fmtMoney(sale.total)}</span></div>
      ${payments}
      ${sale.paymentReference ? `<div class="row"><span>${L("Ref")}</span><span>${escapeHtml(sale.paymentReference)}</span></div>` : ""}
      ${sale.paymentMethod === "cash" && sale.amountTendered > sale.total ? `<div class="row"><span>${L("Change")}</span><span>${fmtMoney(sale.amountTendered - sale.total)}</span></div>` : ""}
      <div class="rule"></div>
      ${["submitted", "validated", "rejected", "consolidated"].includes(sale.einvoiceStatus) ? `
      <div class="center" style="font-size:10px;margin-top:4px">
        ${sale.einvoiceStatus === "validated"
          ? `e-Invoice validated by LHDN${sale.einvoiceUuid ? ` &middot; UIN ${escapeHtml(sale.einvoiceUuid)}` : ""}`
          : sale.einvoiceStatus === "consolidated" ? "Included in consolidated e-Invoice"
          : sale.einvoiceStatus === "rejected" ? "e-Invoice pending correction"
          : "e-Invoice submitted — awaiting LHDN validation"}
      </div>` : ""}
      ${requestUrl ? `
      <div class="center" style="margin-top:4px">
        ${requestable
          ? `<div style="font-size:11px" class="bold">${L("Need an e-Invoice?")}</div>
        <div style="font-size:10px">${L("Scan to request one (before the end of this month)")}</div>`
          : `<div style="font-size:10px">${L("Scan for your digital receipt")}</div>`}
        <div style="width:30mm;margin:4px auto">${await qrSvg(requestUrl)}</div>
      </div>
      <div class="rule"></div>` : ""}
      ${policyMessage ? `<div class="center" style="margin-top:6px;font-size:10px">${escapeHtml(policyMessage)}</div>` : ""}
      ${footerMessage ? `<div class="center bold" style="margin-top:6px">${escapeHtml(footerMessage)}</div>` : ""}
      ${barcodeValue ? `
      <div class="center" style="margin-top:8px">
        <div style="width:38mm;margin:0 auto">${barcodeSvg(barcodeValue, { height: 24, width: 1.1 })}</div>
        <div style="font-size:9px">${escapeHtml(barcodeValue)}</div>
      </div>` : ""}
    </div>`;

  await outputHtml(buildDocument(`Receipt ${receiptLabel}`, body, rollPageCss(paperWidth)), "receipt", { widthMm: paperMm(paperWidth) });
}

function buildReceiptText(sale, opts = {}) {
  const companyName = opts.companyName || "RsSmart POS";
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
  if (Number(sale.roundingAdj)) parts.push(`Rounding Adj.: ${Number(sale.roundingAdj) > 0 ? "" : "-"}${fmtMoney(Math.abs(sale.roundingAdj))}`);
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
  const companyName = opts.companyName || "RsSmart POS";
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


/** Prints price-tag labels for a product — one label per page, each page
 * sized to the label stock (Settings → Hardware → Barcode Label Printer),
 * so thermal label printers advance exactly one label per tag.
 * @param {{ sizeMm?: string, template?: string }} [opts] */
function priceTagHtml(product, companyName, opts = {}) {
  const code = product.barcode || product.sku || "";
  const showSku = opts.template !== "barcode-price-only" && !!product.sku;
  const showPlu = opts.template !== "barcode-price-only" && !!product.plu;
  const showUnit = opts.template !== "barcode-price-only" && !!product.unit;
  const svg = barcodeSvg(code, { height: 32, width: 1.2 });
  return `
    <div class="price-tag">
      ${companyName ? `<div class="pt-company">${escapeHtml(companyName)}</div>` : ""}
      <div class="pt-name">${escapeHtml(product.name)}</div>
      <div class="pt-barcode">${svg}</div>
      <div class="pt-code">${escapeHtml(code)}</div>
      ${showSku ? `<div class="pt-code">SKU ${escapeHtml(product.sku)}</div>` : ""}
      ${showPlu ? `<div class="pt-code">PLU ${escapeHtml(product.plu)}</div>` : ""}
      <div class="pt-price">${fmtMoney(product.price)}${showUnit ? `/${escapeHtml(product.unit)}` : ""}</div>
    </div>`;
}

export async function printBarcodeLabels(product, count, companyName, opts = {}) {
  await printLabelBatch([{ product, count }], companyName, opts, `Labels — ${product.name}`);
}

/** Several products' labels in one print job: items = [{ product, count }]. */
export async function printLabelBatch(items, companyName, opts = {}, title = "Shelf labels") {
  const [wMm, hMm] = parseLabelSize(opts.sizeMm);
  const body = items.map(({ product, count }) => {
    const label = priceTagHtml(product, companyName, opts);
    const n = Math.max(1, Math.min(200, count || 1));
    return Array.from({ length: n }, () => label).join("");
  }).join("");
  await outputHtml(buildDocument(title, body, labelPageCss(wMm, hMm)), "label", { widthMm: wMm, heightMm: hMm });
}

function parseLabelSize(sizeMm) {
  const [w, h] = String(sizeMm || "50x30").split("x").map((n) => parseFloat(n) || 0);
  return [w || 50, h || 30];
}

/** Sample slip through the receipt printer's configured output — used by
 * the Hardware page's "Test print" button. */
export async function printTestReceipt(opts = {}) {
  const paperWidth = opts.paperWidth === "58mm" ? "58mm" : "80mm";
  const printerCfg = HardwareManager.getConfig("receiptPrinter");
  if (isRawReceiptPrinter(printerCfg)) {
    await RawPrinter.sendRaw(RawPrinter.receiptTarget(printerCfg), buildTestSlipEscPos({ paperWidth, companyName: opts.companyName }));
    return;
  }
  const body = `
    <div class="roll">
      <div class="center bold">${escapeHtml(opts.companyName || "RsSmart POS")}</div>
      <div class="center">Printer test</div>
      <div class="rule"></div>
      <div class="row"><span>Paper width</span><span>${paperWidth}</span></div>
      <div class="row"><span>Printed</span><span>${fmtDate(Date.now())}</span></div>
      <div class="rule"></div>
      <div class="center" style="margin-top:8px">If this looks right, your receipt printer is ready.</div>
      <div class="center" style="margin-top:8px">${barcodeSvg("TEST0000")}</div>
    </div>`;
  await outputHtml(buildDocument("Printer test", body, rollPageCss(paperWidth)), "receipt", { widthMm: paperMm(paperWidth) });
}

/** Same idea as printTestReceipt, sized like a real price tag. */
export async function printTestLabel(opts = {}) {
  const [wMm, hMm] = parseLabelSize(opts.sizeMm);
  const body = `
    <div class="price-tag">
      <div class="pt-company">${escapeHtml(opts.companyName || "RsSmart POS")}</div>
      <div class="pt-name">Label printer test</div>
      <div class="pt-barcode">${barcodeSvg("TEST0000", { height: 32, width: 1.2 })}</div>
      <div class="pt-code">TEST0000 · ${wMm}×${hMm}mm</div>
      <div class="pt-price">${fmtMoney(0)}</div>
    </div>`;
  await outputHtml(buildDocument("Label test", body, labelPageCss(wMm, hMm)), "label", { widthMm: wMm, heightMm: hMm });
}

/** Prints customer QR/ID labels — one per selected customer — for the
 * Customers page's "Print QR labels" bulk action, on the label printer. */
export async function printCustomerLabels(customersList, companyName) {
  const codeOf = (c) => c.qrCode || c.code || "";
  const rows = customersList.map((c) => ({ c, code: codeOf(c) })).filter((r) => r.code);
  const [wMm, hMm] = parseLabelSize(HardwareManager.getConfig("labelPrinter").labelSize);
  const svgs = await Promise.all(rows.map((r) => qrSvg(r.code)));
  const body = rows.map((r, i) => `
    <div class="price-tag">
      <div class="pt-company">${escapeHtml(companyName || "")}</div>
      <div class="pt-name">${escapeHtml(r.c.name || r.c.companyName || "")}</div>
      <div class="pt-qr">${svgs[i]}</div>
      <div class="pt-code">${escapeHtml(r.code)}</div>
      ${r.c.code && r.c.code !== r.code ? `<div class="pt-code">${escapeHtml(r.c.code)}</div>` : ""}
    </div>`).join("");
  await outputHtml(buildDocument("Customer labels", body, labelPageCss(wMm, hMm)), "label", { widthMm: wMm, heightMm: hMm });
}

/** Roll-width report (X/Z) on the receipt printer. Tills printing
 * receipts as raw ESC/POS fall back to the browser dialog for these. */
async function printRollDocument(title, body) {
  const settings = await TenantDB.getDocById("settings", "company").catch(() => null);
  const paperWidth = settings?.paperWidth === "58mm" ? "58mm" : "80mm";
  const printerCfg = HardwareManager.getConfig("receiptPrinter");
  const html = buildDocument(title, body, rollPageCss(paperWidth));
  if (printerCfg.connectionType === "qz") await outputHtml(html, "receipt", { widthMm: paperMm(paperWidth) });
  else await printInPage(html);
}

/** Prints an A4-style day-closing report for a closed cash register session:
 * opening float, cash movements, sales by payment method, and the counted
 * cash denomination breakdown vs. the expected/variance figures.
 * @param {object} session - the closed cashRegisterSessions doc (with id)
 * @param {{ salesByMethod: Record<string, number>, openedByName?: string, closedByName?: string, companyName?: string, branchName?: string }} meta
 */
export async function printDayClosingReport(session, meta = {}) {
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
    <div class="roll">
      <div class="center bold">${escapeHtml(meta.companyName || "RsSmart POS")}</div>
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
      ${Number(meta.roundingTotal) ? `<div class="row"><span>incl. cash rounding adj.</span><span>${fmtMoney(meta.roundingTotal)}</span></div>` : ""}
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

  await printRollDocument(`Z Report — ${session.id || ""}`, body);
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
export async function printShiftReadingReport(session, meta = {}) {
  const cashIn = session.cashIn || [], cashOut = session.cashOut || [];
  const salesByMethod = meta.salesByMethod || {};
  const salesTotal = Object.values(salesByMethod).reduce((s, v) => s + v, 0);

  const movementRows = (entries) => entries.map((e) => `
    <div class="row"><span>${escapeHtml(e.reason)} <span style="color:#888">(${fmtDate(e.at)})</span></span><span>${fmtMoney(e.amount)}</span></div>`).join("") || `<div class="row"><span style="color:#888">None</span></div>`;

  const body = `
    <div class="roll">
      <div class="center bold">${escapeHtml(meta.companyName || "RsSmart POS")}</div>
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
      ${Number(meta.roundingTotal) ? `<div class="row"><span>incl. cash rounding adj.</span><span>${fmtMoney(meta.roundingTotal)}</span></div>` : ""}
      <div class="rule"></div>
      <div class="row"><span>Opening float</span><span>${fmtMoney(session.openingFloat)}</span></div>
      <div class="row bold">Cash in</div>${movementRows(cashIn)}
      <div class="row bold">Cash out</div>${movementRows(cashOut)}
      <div class="rule"></div>
      <div class="row bold" style="font-size:14px"><span>Expected cash now</span><span>${fmtMoney(meta.expectedAmount ?? 0)}</span></div>
      <div class="rule"></div>
      <div class="center" style="margin-top:8px;font-size:11px;color:#888">Not a reconciliation — no drawer count taken</div>
    </div>`;

  await printRollDocument(`X Report — ${session.id || ""}`, body);
}

/** Prints a Quotation as an A4-style document (not receipt-tape width,
 * since a quotation is a document a customer keeps/emails on, not a
 * till slip). @param {object} quote - the quotations doc (with .id) */
export async function printQuotation(quote, meta = {}) {
  const lines = (quote.lines || []).map((l) => `
    <div class="row"><span>${l.qty} × ${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ""}</span><span>${fmtMoney(l.lineTotal ?? (l.qty * l.price))}</span></div>`).join("");

  const body = `
    <div style="width:100%; max-width:480px; margin:0 auto;">
      <div class="bold" style="font-size:16px">${escapeHtml(meta.companyName || "RsSmart POS")}</div>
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

  await outputHtml(buildDocument(`Quotation ${quote.id || ""}`, body, "@page { size: A4; margin: 15mm; } body { font-size: 12px; }"), "document");
}

// ---------------------------------------------------------------------------
// A4 business documents for credit / wholesale customers: tax invoice,
// delivery order (quantities only, signature boxes) and statement of
// account. All three use the company profile (address, SSM, SST/TIN) and
// Settings → Invoices (footer, bank details).
// ---------------------------------------------------------------------------
const A4_CSS = `@page { size: A4; margin: 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 11.5px; }
  .a4-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
  .a4-head h1 { font-size: 20px; margin: 0 0 6px; letter-spacing: .04em; }
  .a4-co { font-size: 11px; line-height: 1.4; }
  .a4-co .name { font-size: 15px; font-weight: 700; }
  .a4-meta { border-collapse: collapse; font-size: 11px; }
  .a4-meta td { padding: 2px 6px; }
  .a4-meta td:first-child { color: #555; }
  .a4-party { display: flex; gap: 16px; margin: 14px 0; }
  .a4-party > div { flex: 1; border: 1px solid #ccc; padding: 8px 10px; line-height: 1.4; }
  .a4-party .cap { font-size: 10px; text-transform: uppercase; color: #666; letter-spacing: .05em; }
  table.a4-lines { width: 100%; border-collapse: collapse; }
  table.a4-lines th { background: #eee; text-align: left; font-size: 10.5px; }
  table.a4-lines th, table.a4-lines td { border: 1px solid #ccc; padding: 5px 6px; }
  table.a4-lines .n { text-align: right; white-space: nowrap; }
  .a4-totals { margin-left: auto; width: 45%; border-collapse: collapse; margin-top: 8px; }
  .a4-totals td { padding: 3px 6px; }
  .a4-totals td:last-child { text-align: right; }
  .a4-totals .grand td { font-weight: 700; font-size: 13px; border-top: 2px solid #000; }
  .a4-foot { margin-top: 18px; font-size: 10.5px; line-height: 1.45; white-space: pre-line; }
  .a4-sign { display: flex; gap: 40px; margin-top: 50px; }
  .a4-sign > div { flex: 1; border-top: 1px solid #000; padding-top: 4px; font-size: 10.5px; }
  .a4-aging { width: 100%; border-collapse: collapse; margin-top: 14px; }
  .a4-aging th, .a4-aging td { border: 1px solid #ccc; padding: 5px; text-align: right; }
  .a4-aging th { background: #eee; font-size: 10px; }`;

async function loadDocContext(opts = {}) {
  const { cfg, profile } = await loadReceiptContext(opts);
  return { cfg, profile, inv: cfg.invoice || {} };
}

function companyBlock(profile, opts) {
  const name = opts.companyName || profile.name || "RsSmart POS";
  return `<div class="a4-co">
    ${profile.logoUrl ? `<img src="${escapeHtml(profile.logoUrl)}" style="max-height:48px;max-width:180px;margin-bottom:4px" /><br/>` : ""}
    <div class="name">${escapeHtml(name)}</div>
    ${profile.registrationNo ? `<div>(${escapeHtml(profile.registrationNo)})</div>` : ""}
    ${profile.address ? `<div>${escapeHtml(profile.address)}</div>` : ""}
    ${profile.phone ? `<div>Tel: ${escapeHtml(profile.phone)}</div>` : ""}
    ${profile.einvoice?.tin ? `<div>TIN: ${escapeHtml(profile.einvoice.tin)}</div>` : ""}
    ${profile.taxNo ? `<div>SST No: ${escapeHtml(profile.taxNo)}</div>` : ""}
  </div>`;
}

function addressText(c = {}) {
  if (c.billingAddress) return c.billingAddress;
  if (c.companyAddress) return c.companyAddress;
  const a = c.address;
  if (!a) return "";
  if (typeof a === "string") return a;
  return [a.line1, a.line2, [a.postcode, a.city].filter(Boolean).join(" "), a.state].filter(Boolean).join(", ");
}

function partyBlock(caption, customer = {}, fallbackName = "") {
  const c = customer || {};
  const addr = addressText(c);
  const tin = c.tin || c.einvoiceBuyer?.tin;
  return `<div><div class="cap">${escapeHtml(caption)}</div>
    <div class="bold">${escapeHtml(c.name || c.companyName || fallbackName || "Cash customer")}</div>
    ${c.regNo ? `<div>(${escapeHtml(c.regNo)})</div>` : ""}
    ${c.contactPerson ? `<div>Attn: ${escapeHtml(c.contactPerson)}</div>` : ""}
    ${addr ? `<div>${escapeHtml(addr)}</div>` : ""}
    ${c.phone ? `<div>Tel: ${escapeHtml(c.phone)}</div>` : ""}
    ${tin ? `<div>TIN: ${escapeHtml(tin)}</div>` : ""}
    ${c.sstNo ? `<div>SST No: ${escapeHtml(c.sstNo)}</div>` : ""}
  </div>`;
}

function lineLabel(l) {
  return `${escapeHtml(l.name)}${l.variantLabel ? ` (${escapeHtml(l.variantLabel)})` : ""}${l.unitLabel ? ` — ${escapeHtml(l.unitLabel)}` : ""}`;
}

/** A4 tax invoice for a sale (normally a credit sale to a business). */
export async function printInvoiceA4(sale, opts = {}) {
  const { profile, inv } = await loadDocContext(opts);
  const customer = opts.customer || null;
  const no = sale.receiptNo || sale.id || "";
  const rows = (sale.lines || []).map((l, i) => `<tr><td>${i + 1}</td><td>${lineLabel(l)}${l.sku ? `<br/><span style="color:#666">${escapeHtml(l.sku)}</span>` : ""}</td>
    <td class="n">${l.qty}</td><td class="n">${fmtMoney(l.price)}</td><td class="n">${fmtMoney(l.lineTotal ?? l.qty * l.price)}</td></tr>`).join("");
  const refunded = Number(sale.refundTotal || 0);
  const body = `
    <div class="a4-head">${companyBlock(profile, opts)}
      <div><h1>${escapeHtml(opts.title || inv.invoiceTitle || "TAX INVOICE")}</h1>
        <table class="a4-meta">
          <tr><td>Invoice No.</td><td class="bold">${escapeHtml(no)}</td></tr>
          <tr><td>Date</td><td>${fmtDate(sale.createdAt || Date.now())}</td></tr>
          ${opts.terms ? `<tr><td>Terms</td><td>${escapeHtml(opts.terms)}</td></tr>` : ""}
          ${opts.dueDate ? `<tr><td>Due date</td><td>${fmtDate(opts.dueDate).split(",")[0]}</td></tr>` : ""}
          ${sale.poNumber ? `<tr><td>Your PO</td><td>${escapeHtml(sale.poNumber)}</td></tr>` : ""}
          ${sale.cashierName ? `<tr><td>Salesperson</td><td>${escapeHtml(sale.cashierName)}</td></tr>` : ""}
          ${sale.einvoiceUuid ? `<tr><td>e-Invoice UIN</td><td>${escapeHtml(sale.einvoiceUuid)}</td></tr>` : ""}
        </table>
      </div>
    </div>
    <div class="a4-party">${partyBlock("Bill to", customer, sale.customerName)}
      ${sale.delivery?.address ? `<div><div class="cap">Deliver to</div>${escapeHtml(sale.delivery.name || "")}<div>${escapeHtml(sale.delivery.address)}</div>${sale.delivery.phone ? `<div>Tel: ${escapeHtml(sale.delivery.phone)}</div>` : ""}</div>` : ""}
    </div>
    <table class="a4-lines"><thead><tr><th style="width:28px">#</th><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount (RM)</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="a4-totals">
      <tr><td>Subtotal</td><td>${fmtMoney(sale.subtotal)}</td></tr>
      ${(sale.promotions || []).map((p) => `<tr><td>${escapeHtml(p.name)}</td><td>-${fmtMoney(p.discount)}</td></tr>`).join("")}
      ${sale.taxBreakdown?.salesTax ? `<tr><td>Sales Tax</td><td>${fmtMoney(sale.taxBreakdown.salesTax)}</td></tr>` : ""}
      ${sale.taxBreakdown?.serviceTax ? `<tr><td>Service Tax</td><td>${fmtMoney(sale.taxBreakdown.serviceTax)}</td></tr>` : ""}
      ${!sale.taxBreakdown && sale.tax ? `<tr><td>Tax</td><td>${fmtMoney(sale.tax)}</td></tr>` : ""}
      ${Number(sale.roundingAdj) ? `<tr><td>Rounding Adj.</td><td>${fmtMoney(sale.roundingAdj)}</td></tr>` : ""}
      <tr class="grand"><td>Total</td><td>${fmtMoney(sale.total)}</td></tr>
      ${refunded ? `<tr><td>Less credit notes</td><td>-${fmtMoney(refunded)}</td></tr>` : ""}
      ${opts.paid ? `<tr><td>Paid</td><td>-${fmtMoney(opts.paid)}</td></tr>` : ""}
      ${opts.balance != null ? `<tr class="bold"><td>Balance due</td><td>${fmtMoney(opts.balance)}</td></tr>` : ""}
    </table>
    ${inv.bankDetails ? `<div class="a4-foot"><b>Payment to:</b>\n${escapeHtml(inv.bankDetails)}</div>` : ""}
    ${inv.footer ? `<div class="a4-foot">${escapeHtml(inv.footer)}</div>` : ""}
    <div class="a4-sign"><div>Authorised signature</div><div>Received by (name, signature &amp; chop)</div></div>`;
  await outputHtml(buildDocument(`Invoice ${no}`, body, A4_CSS), "document");
}

/** A4 delivery order: what's delivered, no prices, signature boxes. */
export async function printDeliveryOrder(sale, opts = {}) {
  const { profile } = await loadDocContext(opts);
  const d = sale.delivery || {};
  const no = `DO-${sale.receiptNo || sale.id || ""}`;
  const rows = (sale.lines || []).map((l, i) => `<tr><td>${i + 1}</td><td>${lineLabel(l)}</td><td class="n">${l.qty}</td><td style="width:90px"></td></tr>`).join("");
  const body = `
    <div class="a4-head">${companyBlock(profile, opts)}
      <div><h1>DELIVERY ORDER</h1>
        <table class="a4-meta">
          <tr><td>DO No.</td><td class="bold">${escapeHtml(no)}</td></tr>
          <tr><td>Invoice / receipt</td><td>${escapeHtml(sale.receiptNo || sale.id || "")}</td></tr>
          <tr><td>Date</td><td>${fmtDate(d.date || sale.createdAt || Date.now()).split(",")[0]}</td></tr>
          ${d.driverName ? `<tr><td>Driver</td><td>${escapeHtml(d.driverName)}</td></tr>` : ""}
        </table>
      </div>
    </div>
    <div class="a4-party">${partyBlock("Customer", opts.customer, sale.customerName)}
      <div><div class="cap">Deliver to</div>${escapeHtml(d.name || "")}<div>${escapeHtml(d.address || "—")}</div>${d.phone ? `<div>Tel: ${escapeHtml(d.phone)}</div>` : ""}${d.note ? `<div style="margin-top:4px"><i>${escapeHtml(d.note)}</i></div>` : ""}</div>
    </div>
    <table class="a4-lines"><thead><tr><th style="width:28px">#</th><th>Description</th><th class="n">Qty</th><th>Received ✓</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="a4-foot">Goods received in good order and condition.</div>
    <div class="a4-sign"><div>Delivered by</div><div>Received by (name, signature, chop &amp; date)</div></div>`;
  await outputHtml(buildDocument(no, body, A4_CSS), "document");
}

/** A4 statement of account: opening balance, the period's invoices,
 * payments and credit notes, closing balance and the aging of what's open. */
export async function printStatement(customer, statement, aging, opts = {}) {
  const { profile, inv } = await loadDocContext(opts);
  const rows = statement.lines.map((l) => `<tr><td>${fmtDate(l.at).split(",")[0]}</td><td>${escapeHtml(l.type)}</td><td>${escapeHtml(l.ref)}</td>
    <td class="n">${l.debit ? fmtMoney(l.debit) : ""}</td><td class="n">${l.credit ? fmtMoney(l.credit) : ""}</td><td class="n">${fmtMoney(l.balance)}</td></tr>`).join("");
  const body = `
    <div class="a4-head">${companyBlock(profile, opts)}
      <div><h1>STATEMENT OF ACCOUNT</h1>
        <table class="a4-meta">
          <tr><td>Period</td><td>${escapeHtml(opts.periodLabel || "")}</td></tr>
          <tr><td>Statement date</td><td>${fmtDate(Date.now()).split(",")[0]}</td></tr>
          ${opts.terms ? `<tr><td>Terms</td><td>${escapeHtml(opts.terms)}</td></tr>` : ""}
          ${customer.creditLimit ? `<tr><td>Credit limit</td><td>${fmtMoney(customer.creditLimit)}</td></tr>` : ""}
        </table>
      </div>
    </div>
    <div class="a4-party">${partyBlock("Account", customer)}</div>
    <table class="a4-lines"><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
      <tbody><tr><td colspan="5"><i>Balance brought forward</i></td><td class="n">${fmtMoney(statement.opening)}</td></tr>${rows}</tbody></table>
    <table class="a4-totals"><tr class="grand"><td>Amount due</td><td>${fmtMoney(statement.closing)}</td></tr></table>
    <table class="a4-aging"><thead><tr><th>Not yet due</th><th>1–30 days</th><th>31–60 days</th><th>61–90 days</th><th>Over 90 days</th><th>Total outstanding</th></tr></thead>
      <tbody><tr><td>${fmtMoney(aging.current)}</td><td>${fmtMoney(aging.d30)}</td><td>${fmtMoney(aging.d60)}</td><td>${fmtMoney(aging.d90)}</td><td>${fmtMoney(aging.d90plus)}</td><td class="bold">${fmtMoney(aging.total)}</td></tr></tbody></table>
    ${inv.bankDetails ? `<div class="a4-foot"><b>Payment to:</b>\n${escapeHtml(inv.bankDetails)}</div>` : ""}
    <div class="a4-foot">Please let us know within 14 days if anything on this statement is not correct.</div>`;
  await outputHtml(buildDocument(`Statement ${customer.name || ""}`, body, A4_CSS), "document");
}
