// escpos.js — builds raw ESC/POS byte streams for thermal receipt
// printers, for the "direct" printing paths (Web Serial, WebUSB, QZ Tray
// raw) where no browser print dialog is involved. The browser-dialog path
// in print.js renders HTML instead and never touches this file.
//
// Only the small, near-universal ESC/POS subset is used (init, align,
// bold, double-height, feed, cut, drawer pulse, CODE128 barcode) so it
// works across Epson TM-series, Xprinter, Gainscha, Rongta, Sunmi, etc.
// Text is sent as plain ASCII — anything outside printable ASCII is
// replaced with "?" rather than guessing at a printer code page.
import { rt } from "./i18n.jsx";
import { fmtMoney, fmtDate } from "./ui.jsx";

const ESC = 0x1b;
const GS = 0x1d;

// ESC p m t1 t2 — pulse drawer pin m for t1*2ms on / t2*2ms off.
// Pin 0 = connector pin 2 (most drawers), pin 1 = connector pin 5.
export function drawerKickBytes(pin = 0) {
  return new Uint8Array([ESC, 0x70, pin === 1 ? 0x01 : 0x00, 0x19, 0xfa]);
}

function asciiBytes(text) {
  const out = [];
  // Intl date/number formatting can emit non-ASCII spaces (U+202F, U+00A0)
  // — fold every whitespace variant to a plain space first.
  for (const ch of String(text ?? "").replace(/[^\S\n]/g, " ")) {
    const c = ch.charCodeAt(0);
    if (c === 0x0a || (c >= 0x20 && c < 0x7f)) out.push(c);
    else out.push(0x3f); // "?"
  }
  return out;
}

/** Chainable byte-stream builder. `cols` is the character width of one
 * line in the printer's default Font A: 32 for 58mm paper, 48 for 80mm. */
export class EscPosBuilder {
  constructor(cols = 48) {
    this.cols = cols;
    this.bytes = [ESC, 0x40]; // ESC @ — reset printer state
  }
  raw(arr) { this.bytes.push(...arr); return this; }
  align(where) { return this.raw([ESC, 0x61, where === "center" ? 1 : where === "right" ? 2 : 0]); }
  bold(on) { return this.raw([ESC, 0x45, on ? 1 : 0]); }
  big(on) { return this.raw([GS, 0x21, on ? 0x11 : 0x00]); } // double width + height
  text(s) { return this.raw(asciiBytes(s)); }
  line(s = "") { return this.text(s).raw([0x0a]); }
  rule(ch = "-") { return this.line(ch.repeat(this.cols)); }
  /** Left text + right-aligned text on one line; the left side wraps onto
   * extra lines if both don't fit. */
  row(left, right) {
    const l = String(left ?? "");
    const r = String(right ?? "");
    const room = this.cols - r.length - 1;
    if (room <= 0) return this.line(l).line(r.padStart(this.cols));
    const chunks = [];
    for (let i = 0; i < l.length; i += room) chunks.push(l.slice(i, i + room));
    if (!chunks.length) chunks.push("");
    chunks.slice(0, -1).forEach((c) => this.line(c));
    const last = chunks[chunks.length - 1];
    return this.line(last + " ".repeat(this.cols - last.length - r.length) + r);
  }
  feed(n = 1) { return this.raw([ESC, 0x64, Math.max(0, Math.min(255, n))]); }
  /** GS k — CODE128 barcode, printed centered with no human-readable text. */
  barcode128(value, { height = 60, width = 2 } = {}) {
    const data = asciiBytes(value).filter((c) => c !== 0x0a);
    if (!data.length || data.length > 250) return this;
    const payload = [0x7b, 0x42, ...data]; // "{B" selects CODE128 code set B
    return this.align("center")
      .raw([GS, 0x68, height])      // height in dots
      .raw([GS, 0x77, width])       // module width
      .raw([GS, 0x48, 0])           // no HRI text
      .raw([GS, 0x6b, 73, payload.length, ...payload])
      .raw([0x0a])
      .align("left");
  }
  /** Native printer QR code (GS ( k, model 2) — supported by practically
   * every ESC/POS thermal printer made in the last decade. */
  qr(value, size = 6) {
    const data = asciiBytes(value).filter((c) => c !== 0x0a);
    if (!data.length || data.length > 700) return this;
    const len = data.length + 3;
    return this.align("center")
      .raw([GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0])        // model 2
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, size])           // module size
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31])           // error correction M
      .raw([GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30, ...data]) // store
      .raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30])           // print
      .raw([0x0a]);
  }
  cut() { return this.feed(4).raw([GS, 0x56, 0x01]); } // partial cut (ignored by printers without a cutter)
  kick(pin = 0) { return this.raw(Array.from(drawerKickBytes(pin))); }
  build() { return new Uint8Array(this.bytes); }
}

export function colsForPaper(paperWidth) {
  return paperWidth === "58mm" ? 32 : 48;
}

/** Plain-text ESC/POS version of print.js's HTML receipt — same fields,
 * same order, so a till on a direct connection prints the same content
 * as one using the browser dialog. */
export function buildReceiptEscPos(sale, info = {}) {
  const b = new EscPosBuilder(colsForPaper(info.paperWidth));
  const L = (x) => rt(x, info.lang || "en");
  b.align("center").bold(true).big(true).line(info.companyName || "RsSmart POS").big(false).bold(false);
  if (info.branchName) b.line(info.branchName);
  if (info.showTaxInfo !== false) {
    if (info.address) b.line(info.address);
    if (info.taxNo) b.line(`${L("Tax No")}: ${info.taxNo}`);
    if (info.registrationNo) b.line(`${L("Reg No")}: ${info.registrationNo}`);
  }
  b.align("left").rule();
  b.row(L("Receipt"), sale.receiptNo || sale.id || "");
  b.row(L("Date"), fmtDate(sale.createdAt || Date.now()));
  b.row(L("Cashier"), sale.cashierName || "");
  b.rule();
  for (const l of sale.lines || []) {
    const name = `${l.qty} x ${l.name}${l.variantLabel ? ` (${l.variantLabel})` : ""}`;
    b.row(name, fmtMoney(l.lineTotal ?? (l.qty * l.price)));
  }
  b.rule();
  b.row(L("Subtotal"), fmtMoney(sale.subtotal));
  for (const p of sale.promotions || []) b.row(p.name, `-${fmtMoney(p.discount)}`);
  if (sale.taxBreakdown?.salesTax) b.row(L("Sales Tax"), fmtMoney(sale.taxBreakdown.salesTax));
  if (sale.taxBreakdown?.serviceTax) b.row(L("Service Tax"), fmtMoney(sale.taxBreakdown.serviceTax));
  if (!sale.taxBreakdown && sale.tax) b.row(L("Tax"), fmtMoney(sale.tax));
  if (sale.redeemedReward) b.row(`${sale.redeemedReward.name} (${sale.redeemedReward.pointsCost} pts)`, `-${fmtMoney(sale.redeemedReward.discountAmount)}`);
  if (Number(sale.roundingAdj)) b.row(L("Rounding Adj."), `${Number(sale.roundingAdj) > 0 ? "" : "-"}${fmtMoney(Math.abs(sale.roundingAdj))}`);
  b.bold(true).row(L("TOTAL"), fmtMoney(sale.total)).bold(false);
  if (sale.paymentMethod === "split" && Array.isArray(sale.splits)) {
    for (const s of sale.splits) b.row(L(String(s.method || "").toUpperCase()), fmtMoney(s.amount));
  } else {
    b.row(L((sale.paymentMethod || "").toUpperCase()), fmtMoney(sale.amountTendered ?? sale.total));
  }
  if (sale.paymentReference) b.row(L("Ref"), sale.paymentReference);
  if (sale.paymentMethod === "cash" && sale.amountTendered > sale.total) b.row(L("Change"), fmtMoney(sale.amountTendered - sale.total));
  b.rule();
  if (["submitted", "validated", "rejected", "consolidated"].includes(sale.einvoiceStatus)) {
    b.align("center").line(
      sale.einvoiceStatus === "validated" ? `e-Invoice validated by LHDN${sale.einvoiceUuid ? ` UIN ${sale.einvoiceUuid}` : ""}`
        : sale.einvoiceStatus === "consolidated" ? "Included in consolidated e-Invoice"
        : sale.einvoiceStatus === "rejected" ? "e-Invoice pending correction"
        : "e-Invoice submitted - awaiting LHDN"
    ).align("left");
  }
  // Every receipt: QR to the receipt's own page.
  if (info.einvoiceRequestUrl) {
    b.align("center");
    if (info.einvoiceRequestable) b.line(L("Need an e-Invoice? Scan to request")).line(L("(before the end of this month)"));
    else b.line(L("Scan for your digital receipt"));
    b.qr(info.einvoiceRequestUrl, info.paperWidth === "58mm" ? 4 : 5).align("left").rule();
  } else if (sale.einvoiceStatus && sale.einvoiceStatus !== "not_required" && sale.einvoiceStatus !== "pending") {
    b.rule();
  }
  b.align("center");
  if (info.policyMessage) b.line(info.policyMessage);
  b.bold(true).line(info.footerMessage || "Thank you, come again!").bold(false);
  // Small barcode of the receipt number: the cashier scans it at Refunds.
  const code = sale.receiptNo || sale.id;
  if (code) b.feed(1).barcode128(code, { height: 40 }).align("center").line(code);
  if (info.kickDrawer) b.kick(info.drawerPin);
  return b.cut().build();
}

/** Short sample slip for the Hardware page's "Test print" button. */
export function buildTestSlipEscPos(info = {}) {
  const b = new EscPosBuilder(colsForPaper(info.paperWidth));
  b.align("center").bold(true).line(info.companyName || "RsSmart POS").bold(false).line("Printer test").align("left").rule();
  b.row("Paper width", info.paperWidth || "80mm");
  b.row("Printed", fmtDate(Date.now()));
  b.rule().align("center").line("If this looks right, your").line("receipt printer is ready.");
  b.feed(1).barcode128("TEST0000");
  return b.cut().build();
}
