// checkout-screen.js — PRD POS workflow steps 4-7: apply discounts (done on
// pos.html) -> select payment -> print receipt -> complete sale. Supports
// cash/card/ewallet/credit/split payment methods.
import { requireAuth } from "../core/require-auth.js";
import { TenantDB } from "../core/tenant-db.js";
import { Session } from "../core/session.js";
import { mountShell } from "../core/shell.js";
import { Toast, Modal, fmtMoney } from "../core/ui.js";
import { Cart } from "./cart.js";
import { completeCheckout } from "./checkout.js";
import { printReceipt, sendWhatsAppReceipt } from "../lib/print.js";
import { kickDrawer } from "../lib/cash-drawer.js";
import { renderQrInto } from "../lib/qr-inline.js";
import { db } from "../../config/firebase-config.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

const root = document.getElementById("checkout-root");
let customers = [];
let payMethod = "cash";
let cashGiven = null;
let paymentReference = "";
let splits = [{ method: "cash", amount: 0 }, { method: "card", amount: 0 }];
let taxRate = 0; // fetched once in init() — same field checkout.js reads authoritatively at completion time

function previewTotal(subtotal) {
  const tax = +(subtotal * (taxRate / 100)).toFixed(2);
  return { tax, total: +(subtotal + tax).toFixed(2) };
}

function renderOrderStep() {
  const { lines, subtotal, customerId } = Cart.getState();
  const { tax, total } = previewTotal(subtotal);
  root.innerHTML = `
    <div class="grid grid-2">
      <div class="card">
        <h2>Order summary</h2>
        <table><tbody>
          ${lines.map((l) => `<tr><td>${l.name}${l.variantLabel ? ` <span class="hint">(${l.variantLabel})</span>` : ""}</td><td class="num mono">${l.qty} &times; ${fmtMoney(l.price)}</td><td class="num money">${fmtMoney(Cart.lineTotal(l))}</td></tr>`).join("")}
        </tbody></table>
        <div style="border-top:1px solid var(--line); margin:12px 0"></div>
        <div style="display:flex; justify-content:space-between"><span>Subtotal</span><span class="money">${fmtMoney(subtotal)}</span></div>
        ${taxRate > 0 ? `<div style="display:flex; justify-content:space-between; color:var(--ink-soft); font-size:12px"><span>Tax (${taxRate}%)</span><span class="money">${fmtMoney(tax)}</span></div>` : ""}
        <div style="display:flex; justify-content:space-between; font-weight:700; font-size:18px; margin-top:6px"><span>Total due</span><span class="money" id="co-total">${fmtMoney(total)}</span></div>

        <div class="field" style="margin-top:16px">
          <label>Customer</label>
          <select id="co-customer">
            <option value="">Walk-in</option>
            ${customers.map((c) => `<option value="${c.id}" ${customerId === c.id ? "selected" : ""}>${c.name}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="card">
        <h2>Payment</h2>
        <div class="pill-row" style="margin-bottom:12px" id="co-methods">
          ${["cash", "card", "ewallet", "duitnow", "credit", "split"].map((m) => `<button class="pill ${payMethod === m ? "active" : ""}" data-method="${m}" type="button">${m === "duitnow" ? "DuitNow QR" : m.toUpperCase()}</button>`).join("")}
        </div>
        <div id="co-method-body"></div>
        <div id="co-error" class="error-banner" hidden></div>
        <button class="btn btn-primary btn-block" id="co-complete" type="button">Complete sale</button>
        <button class="btn btn-ghost btn-block" id="co-back" type="button">Back to cart</button>
      </div>
    </div>`;
  renderMethodBody();
  bindOrderStep();
}

function renderMethodBody() {
  const { subtotal } = Cart.getState();
  const { total } = previewTotal(subtotal);
  const body = document.getElementById("co-method-body");
  if (payMethod === "cash") {
    const change = Math.max(0, (cashGiven || 0) - total);
    body.innerHTML = `
      <div class="field"><label>Cash received</label><input type="number" id="co-cash" min="0" step="0.01" value="${cashGiven ?? ""}" placeholder="0.00" /></div>
      <p class="hint">Change due: <span class="money">${fmtMoney(change)}</span></p>`;
    body.querySelector("#co-cash").addEventListener("input", (e) => { cashGiven = parseFloat(e.target.value) || 0; renderMethodBody(); });
  } else if (payMethod === "credit") {
    body.innerHTML = `<p class="hint">Charged to the selected customer's account. Select a customer above — walk-in customers can't use credit.</p>`;
  } else if (payMethod === "duitnow") {
    // DESIGN DECISION: this app has no PayNet merchant-acquiring
    // credentials to call (that's a bank/PayNet integration, not something
    // a client-only app can hold), so this renders a scannable QR encoding
    // the amount + a reference the customer's banking app shows back after
    // paying — the cashier confirms payment happened and records that
    // reference, the same trust model as a card/e-wallet terminal slip.
    // A real DuitNow QR acquiring integration is a legitimate next step,
    // but it's a payment-gateway decision, not a UI change.
    const qrPayload = `DUITNOW|${Session.get()?.companyName || "RsSmart POS"}|AMT:${total.toFixed(2)}|REF:${Cart.getState().customerId || "walkin"}-${Date.now()}`;
    body.innerHTML = `
      <p class="hint">Ask the customer to scan with their banking / e-wallet app.</p>
      <div id="co-duitnow-qr" style="display:flex;justify-content:center;padding:12px 0"></div>
      <div class="field"><label>Transaction reference <span class="hint">(from the customer's payment confirmation)</span></label><input id="co-reference" value="${paymentReference}" placeholder="e.g. bank reference number" /></div>`;
    renderQrInto(document.getElementById("co-duitnow-qr"), qrPayload);
    body.querySelector("#co-reference").addEventListener("input", (e) => { paymentReference = e.target.value; });
  } else if (payMethod === "split") {
    body.innerHTML = `
      <div id="co-split-rows">${splits.map((s, i) => `
        <div class="field-row" data-srow="${i}">
          <div class="field"><label>Method</label><select class="s-method">${["cash", "card", "ewallet"].map((m) => `<option ${s.method === m ? "selected" : ""}>${m}</option>`).join("")}</select></div>
          <div class="field"><label>Amount</label><input class="s-amount" type="number" step="0.01" value="${s.amount || ""}" /></div>
        </div>`).join("")}</div>
      <button class="btn btn-sm" id="co-add-split" type="button">+ Add payment</button>
      <p class="hint" id="co-split-remaining" style="margin-top:8px"></p>`;
    bindSplitRows();
    updateSplitRemaining();
    body.querySelector("#co-add-split").addEventListener("click", () => { splits.push({ method: "cash", amount: 0 }); renderMethodBody(); });
  } else {
    body.innerHTML = `
      <div class="field"><label>Reference / approval code <span class="hint">(from the terminal or app, optional)</span></label><input id="co-reference" value="${paymentReference}" placeholder="e.g. last 4 digits or approval code" /></div>`;
    body.querySelector("#co-reference").addEventListener("input", (e) => { paymentReference = e.target.value; });
  }
}

function bindSplitRows() {
  document.querySelectorAll("[data-srow]").forEach((row) => {
    const i = +row.dataset.srow;
    row.querySelector(".s-method").addEventListener("change", (e) => { splits[i].method = e.target.value; });
    row.querySelector(".s-amount").addEventListener("input", (e) => { splits[i].amount = parseFloat(e.target.value) || 0; updateSplitRemaining(); });
  });
}
function updateSplitRemaining() {
  const { subtotal } = Cart.getState();
  const total = Number(document.getElementById("co-total")?.textContent.replace(/[^\d.]/g, "")) || subtotal;
  const sum = splits.reduce((s, x) => s + (x.amount || 0), 0);
  const el = document.getElementById("co-split-remaining");
  if (el) {
    const remaining = +(total - sum).toFixed(2);
    el.textContent = remaining === 0 ? "Fully allocated." : remaining > 0 ? `${fmtMoney(remaining)} remaining` : `${fmtMoney(-remaining)} over — reduce a payment`;
    el.className = `hint ${remaining !== 0 ? "text-danger" : ""}`;
  }
}

function bindOrderStep() {
  document.querySelectorAll("[data-method]").forEach((b) => b.addEventListener("click", () => { payMethod = b.dataset.method; renderOrderStep(); }));
  document.getElementById("co-customer").addEventListener("change", (e) => Cart.setCustomer(e.target.value || null));
  document.getElementById("co-back").addEventListener("click", () => { location.href = "/src/pages/pos.html"; });
  document.getElementById("co-complete").addEventListener("click", completeSale);
}

async function completeSale() {
  const errEl = document.getElementById("co-error");
  errEl.hidden = true;
  const btn = document.getElementById("co-complete");
  const { subtotal } = Cart.getState();

  let payment = { paymentMethod: payMethod };
  if (payMethod === "cash") {
    payment.amountTendered = cashGiven || 0;
  } else if (payMethod === "split") {
    const sum = splits.reduce((s, x) => s + (x.amount || 0), 0);
    payment.splits = splits.filter((s) => s.amount > 0);
    payment.amountTendered = sum;
  } else if (payMethod === "card" || payMethod === "ewallet" || payMethod === "duitnow") {
    payment.paymentReference = paymentReference.trim() || null;
  }

  btn.disabled = true; btn.textContent = "Processing…";
  try {
    const result = await completeCheckout(payment);
    if (payMethod === "cash") kickDrawer(); // fire-and-forget — never blocks the receipt on a missing/unsupported drawer
    showReceiptStep(result);
  } catch (err) {
    errEl.textContent = err.message || "Checkout failed.";
    errEl.hidden = false;
    btn.disabled = false; btn.textContent = "Complete sale";
  }
}

function showReceiptStep(result) {
  const { sale, change, pointsAwarded } = result;
  root.innerHTML = `
    <div class="card" style="max-width:420px">
      <div class="badge badge-ok" style="margin-bottom:10px">Sale complete</div>
      <div class="receipt-tape">
        <div class="row"><strong>${Session.get()?.companyName || "RsSmart POS"}</strong></div>
        <div class="row">${Session.get()?.branchName || ""}</div>
        <div class="rule"></div>
        <div class="row"><span>Receipt</span><span>${sale.id}</span></div>
        <div class="rule"></div>
        ${sale.lines.map((l) => `<div class="row"><span>${l.qty} &times; ${l.name}</span><span>${fmtMoney(l.lineTotal)}</span></div>`).join("")}
        <div class="rule"></div>
        <div class="row"><strong>Total</strong><strong>${fmtMoney(sale.total)}</strong></div>
        <div class="row"><span>${sale.paymentMethod.toUpperCase()}</span><span>${fmtMoney(sale.amountTendered)}</span></div>
        ${sale.paymentReference ? `<div class="row"><span>Ref</span><span>${sale.paymentReference}</span></div>` : ""}
        ${sale.paymentMethod === "cash" && change > 0 ? `<div class="row"><span>Change</span><span>${fmtMoney(change)}</span></div>` : ""}
        ${pointsAwarded ? `<div class="row"><span>Points earned</span><span>${pointsAwarded}</span></div>` : ""}
      </div>
      <button class="btn btn-primary btn-block" id="rc-print" type="button">Print receipt</button>
      <button class="btn btn-block" id="rc-whatsapp" type="button">WhatsApp receipt</button>
      <button class="btn btn-block" id="rc-new" type="button">Start new sale</button>
      <button class="btn btn-ghost btn-block" id="rc-history" type="button">View order history</button>
    </div>`;
  document.getElementById("rc-print").addEventListener("click", () => printReceipt(sale, { companyName: Session.get()?.companyName, branchName: Session.get()?.branchName }));
  document.getElementById("rc-whatsapp").addEventListener("click", () => promptWhatsAppReceipt(sale));
  document.getElementById("rc-new").addEventListener("click", () => { location.href = "/src/pages/pos.html"; });
  document.getElementById("rc-history").addEventListener("click", () => { location.href = "/src/pages/order-history.html"; });
}

/** Asks for (or reuses the selected customer's) phone number, then opens
 * WhatsApp's click-to-chat link with the receipt pre-filled — see
 * print.js's sendWhatsAppReceipt for why this is a click-to-chat link
 * rather than silent delivery. */
function promptWhatsAppReceipt(sale) {
  const selected = sale.customerId ? customers.find((c) => c.id === sale.customerId) : null;
  Modal.open({
    title: "Send receipt via WhatsApp",
    bodyHtml: `
      <div class="field"><label>Customer's WhatsApp number</label><input id="wa-phone" value="${selected?.phone || ""}" placeholder="e.g. 012-3456789" /></div>
      <div id="wa-error" class="error-banner" hidden></div>
      <button class="btn btn-primary btn-block" id="wa-send" type="button">Open WhatsApp</button>`,
    onMount(body, close) {
      body.querySelector("#wa-send").addEventListener("click", () => {
        const phone = body.querySelector("#wa-phone").value.trim();
        const ok = sendWhatsAppReceipt(sale, phone, { companyName: Session.get()?.companyName, branchName: Session.get()?.branchName });
        if (!ok) {
          const errEl = body.querySelector("#wa-error");
          errEl.textContent = "Enter a valid phone number.";
          errEl.hidden = false;
          return;
        }
        close();
      });
    },
  });
}

async function init() {
  await requireAuth({ roles: ["owner", "manager", "supervisor", "cashier", "sales_rep"], page: "pos" });
  mountShell("/src/pages/checkout.html", { title: "Checkout" });
  if (!Cart.getState().lines.length) { location.href = "/src/pages/pos.html"; return; }
  customers = await TenantDB.listDocs("customers", [TenantDB.orderBy("name")]).catch(() => []);
  const companySnap = await getDoc(doc(db, "companies", Session.get().companyId)).catch(() => null);
  taxRate = Number(companySnap?.data()?.taxRate || 0);
  renderOrderStep();
}

init();
