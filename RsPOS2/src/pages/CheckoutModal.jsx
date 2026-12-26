// CheckoutModal.jsx — the entire checkout flow (cart summary, payment
// method, "Complete sale", receipt) lives in this one modal on top of the
// POS screen — a cashier never navigates to a separate page mid-sale.
// The old standalone /checkout route (Checkout.jsx) was fully superseded
// by this modal and has been removed; see CONVERSION_STATUS.md.
//
// On a successful sale, the receipt prints automatically — no "Print
// receipt" click — and the modal closes straight back to the sales
// screen — no "Start new sale" click either. A toast confirms the sale +
// receipt number in place of an on-screen receipt-review step. Reprinting
// or WhatsApp-sending *this* sale afterward is still one click away from
// Order History, so nothing is lost, only moved out of the hot path.
import React, { useState } from "react";
import { publishDisplay, lastDisplayMessage } from "../lib/customerDisplay.js";
import { useSession } from "../lib/session.jsx";
import { Modal, useToast, fmtMoney } from "../lib/ui.jsx";
import { Cart } from "../lib/cart.jsx";
import { computeTax } from "../lib/taxEngine.js";
import { computeApplicablePromotions, linesWithPromotions } from "../lib/promotions.js";
import { completeCheckout } from "../lib/checkout.js";
import { printReceipt } from "../lib/print.js";
import { HardwareManager } from "../lib/hardwareManager.js";
import { QrInline } from "../lib/qrInline.jsx";
import { applyCashRounding } from "../lib/rounding.js";
import { t } from "../lib/i18n.jsx";
import { findGiftCard } from "../lib/storeOps.js";
import { cleanGiftCode, giftCardProblem } from "../lib/storeExtras.js";

/** A gift card / store credit code with its balance looked up. */
function GiftCodeInput({ value, onChange, amount }) {
  const [info, setInfo] = useState(null);
  async function check() {
    const code = cleanGiftCode(value);
    if (!code) { setInfo({ err: "Not a gift card code (GC-XXXX-XXXX)." }); return; }
    onChange(code);
    try {
      const card = await findGiftCard(code);
      setInfo(card ? { card, err: giftCardProblem(card, amount) } : { err: "No gift card with that code." });
    } catch (e) { setInfo({ err: e.message }); }
  }
  return (
    <div className="field"><label>{t("Gift card / store credit code")}</label>
      <div style={{ display: "flex", gap: 6 }}>
        <input className="mono" placeholder="GC-XXXX-XXXX" style={{ flex: 1 }} value={value} onChange={(e) => { onChange(e.target.value); setInfo(null); }} onBlur={check} />
        <button className="btn btn-sm" type="button" onClick={check}>{t("Check")}</button>
      </div>
      {info?.card && <p className="hint">Balance: <span className="money">{fmtMoney(info.card.balance)}</span>{info.card.customerName ? ` — ${info.card.customerName}` : ""}</p>}
      {info?.err && <p className="hint text-danger">{info.err}</p>}
    </div>
  );
}

const METHODS = [
  { id: "cash", label: "Cash" },
  { id: "card", label: "Card" },
  { id: "ewallet", label: "E-Wallet" },
  { id: "duitnow", label: "DuitNow QR" },
  { id: "credit", label: "Credit" },
  { id: "giftcard", label: "Gift card" },
  { id: "split", label: "Split" },
];

/** One fast total-amount-due button per payment method that skips
 * per-method fields entirely — "Cash exact" both fills the tendered
 * amount AND submits, "Card"/"E-Wallet" submit with no reference typed
 * (it can always be added later from Order History) — so a cashier who
 * doesn't need change or a reference can complete a sale in one tap. */
function FastPath({ method, total, onExactCash, submitting }) {
  if (method === "cash") {
    return (
      <button className="btn btn-block" type="button" disabled={submitting} onClick={onExactCash} style={{ marginTop: 8 }}>
        {t("Exact cash")} — {fmtMoney(total)}
      </button>
    );
  }
  return null;
}

export function CheckoutModal({ lines, subtotal, companyTax, cashRounding = false, promotions, rewards, customerId, customers, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [couponInput, setCouponInput] = useState(Cart.getState().couponCode || "");
  const [appliedCode, setAppliedCode] = useState(Cart.getState().couponCode || null);
  const [redeemedRewardId, setRedeemedRewardId] = useState(null);

  const promoResult = computeApplicablePromotions(lines, promotions, appliedCode, Cart.lineTotal);
  const taxableLines = linesWithPromotions(lines, promoResult.byLine, Cart.lineTotal);
  const { salesTax, serviceTax, tax } = computeTax(taxableLines, companyTax, Cart.lineTotal);
  const totalBeforeRedemption = +(subtotal - promoResult.totalDiscount + tax).toFixed(2);

  const customer = customerId ? customers.find((c) => c.id === customerId) : null;
  const customerPoints = Number(customer?.loyaltyPoints || 0);
  const redeemableRewards = (rewards || []).filter((r) => r.pointsCost <= customerPoints);
  const redeemedReward = redeemedRewardId ? (rewards || []).find((r) => r.id === redeemedRewardId) : null;
  const redemptionDiscount = redeemedReward ? Math.min(Number(redeemedReward.discountAmount || 0), totalBeforeRedemption) : 0;
  const exactTotal = +(totalBeforeRedemption - redemptionDiscount).toFixed(2);

  function applyCoupon() {
    const code = couponInput.trim();
    Cart.setCoupon(code || null);
    setAppliedCode(code || null);
    if (!code) return;
    const check = computeApplicablePromotions(lines, promotions, code, Cart.lineTotal);
    if (check.codeError) toast.err(check.codeError);
    else toast.ok(`Code applied: ${check.applied.find((a) => a.discount > 0)?.name || code}`);
  }
  function clearCoupon() {
    Cart.setCoupon(null);
    setAppliedCode(null);
    setCouponInput("");
  }

  const [payMethod, setPayMethod] = useState(customerId ? "credit" : "cash");
  // What's actually due for the chosen method: cash is rounded to 5 sen.
  const { total, roundingAdj } = applyCashRounding(exactTotal, payMethod, cashRounding);
  const [cashGiven, setCashGiven] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [giftCode, setGiftCode] = useState("");
  const [splits, setSplits] = useState([{ method: "cash", amount: 0 }, { method: "card", amount: 0 }]);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const change = payMethod === "cash" ? Math.max(0, (parseFloat(cashGiven) || 0) - total) : 0;
  const splitSum = splits.reduce((s, x) => s + (Number(x.amount) || 0), 0);
  const splitRemaining = +(total - splitSum).toFixed(2);
  const qrPayload = `DUITNOW|${session?.companyName || "RsSmart POS"}|AMT:${total.toFixed(2)}|REF:${customerId || "walkin"}-${Date.now()}`;

  function updateSplit(i, patch) {
    setSplits(splits.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));
  }

  async function submit(payment) {
    setError("");
    setSubmitting(true);
    try {
      const res = await completeCheckout(payment, redeemedReward || null);
      publishDisplay({ ...(lastDisplayMessage() || {}), type: "done", total: res.total ?? res.sale.total, change: res.change || 0 });
      // Fire-and-forget so a slow/missing drawer never holds up the next
      // customer — but a failure is surfaced, since the cashier then needs
      // to open the drawer by hand.
      if (HardwareManager.shouldOpenDrawerFor(payment)) {
        HardwareManager.openDrawer().then((r) => { if (!r.ok) toast.err(`Drawer didn't open: ${r.message}`); });
      }

      // Print immediately — no manual "Print receipt" step — then hand
      // the cashier straight back to the sales screen for the next
      // customer, unless an admin turned auto-print off in Settings →
      // Hardware & Devices (e.g. till has no printer attached).
      // printReceipt() isn't awaited: it does its own Firestore reads
      // (settings/company profile) before the popup even opens, and that
      // popup/print pipeline runs in its own window regardless of what
      // this modal does — waiting on it here would only delay
      // "immediately" for no benefit. A failed print surfaces as a toast
      // instead of blocking the cashier, since the sale itself already
      // succeeded and can be reprinted from Order History.
      const autoPrint = HardwareManager.getConfig("receiptPrinter").autoPrintAfterSale;
      if (autoPrint) {
        printReceipt(res.sale, { companyName: session?.companyName, branchName: session?.branchName })
          .catch((e) => toast.err(`Receipt didn't print (${e.message}) — reprint it from Order History.`));
        toast.ok(`Sale ${res.sale.receiptNo || res.sale.id} complete — printing receipt.`);
      } else {
        toast.ok(`Sale ${res.sale.receiptNo || res.sale.id} complete.`);
      }
      onClose();
    } catch (err) {
      setError(err.message || "Checkout failed.");
      setSubmitting(false);
    }
  }

  function completeSale() {
    let payment = { paymentMethod: payMethod };
    if (payMethod === "cash") {
      payment.amountTendered = parseFloat(cashGiven) || 0;
      if (payment.amountTendered < total) { setError(t("Cash received is less than the total due.")); return; }
    } else if (payMethod === "split") {
      if (splitRemaining !== 0) { setError(splitRemaining > 0 ? "Split payments don't add up to the total yet." : "Split payments add up to more than the total."); return; }
      const used = splits.filter((s) => (Number(s.amount) || 0) > 0);
      if (used.some((s) => s.method === "giftcard" && !cleanGiftCode(s.code))) { setError("Type the gift card code for the gift card part."); return; }
      payment.splits = used.map((s) => ({ method: s.method, amount: Number(s.amount), ...(s.method === "giftcard" ? { code: cleanGiftCode(s.code) } : {}) }));
      payment.amountTendered = splitSum;
    } else if (payMethod === "giftcard") {
      const code = cleanGiftCode(giftCode);
      if (!code) { setError("Type the gift card code."); return; }
      payment.giftCardCode = code;
      payment.amountTendered = total;
    } else if (payMethod === "credit" && !customerId) {
      setError("Select a customer above before charging to credit.");
      return;
    } else {
      payment.paymentReference = paymentReference.trim() || null;
    }
    submit(payment);
  }

  function exactCash() {
    setCashGiven(String(total));
    submit({ paymentMethod: "cash", amountTendered: total });
  }

  // ---- Cart summary + payment method + submit (the only screen) ---------
  return (
    <Modal title={t("Checkout")} wide onClose={onClose}>
      <div className="grid grid-2">
        <div>
          <h2 style={{ marginTop: 0 }}>{t("Order summary")}</h2>
          <table><tbody>
            {lines.map((l, i) => (
              <tr key={i}>
                <td>{l.name}{l.variantLabel && <span className="hint"> ({l.variantLabel})</span>}</td>
                <td className="num mono">{l.qty} &times; {fmtMoney(l.price)}</td>
                <td className="num money">{fmtMoney(Cart.lineTotal(l))}</td>
              </tr>
            ))}
          </tbody></table>
          <div style={{ borderTop: "1px solid var(--line)", margin: "12px 0" }}></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Subtotal")}</span><span className="money">{fmtMoney(subtotal)}</span></div>
          {promoResult.applied.map((a) => (
            <div key={a.id} style={{ display: "flex", justifyContent: "space-between", color: "var(--ok, #2e7d32)", fontSize: 12 }}><span>{a.name}</span><span className="money">-{fmtMoney(a.discount)}</span></div>
          ))}
          {salesTax > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: 12 }}><span>{t("Sales Tax")}</span><span className="money">{fmtMoney(salesTax)}</span></div>}
          {serviceTax > 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: 12 }}><span>{t("Service Tax")}</span><span className="money">{fmtMoney(serviceTax)}</span></div>}
          {redeemedReward && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ok, #2e7d32)", fontSize: 12 }}><span>{redeemedReward.name} ({redeemedReward.pointsCost} pts)</span><span className="money">-{fmtMoney(redemptionDiscount)}</span></div>}
          {roundingAdj !== 0 && <div style={{ display: "flex", justifyContent: "space-between", color: "var(--ink-soft)", fontSize: 12 }}><span>{t("Rounding Adj.")}</span><span className="money">{roundingAdj > 0 ? "+" : "-"}{fmtMoney(Math.abs(roundingAdj))}</span></div>}
          <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 20, marginTop: 6 }}><span>{t("Total due")}</span><span className="money">{fmtMoney(total)}</span></div>
          {customer && <p className="hint" style={{ marginTop: 10 }}>Customer: <strong>{customer.name}</strong> — {customerPoints} pts</p>}
          {customer && redeemableRewards.length > 0 && (
            <div style={{ marginTop: 10 }}>
              <label style={{ fontWeight: 600, fontSize: 13 }}>{t("Redeem points")}</label>
              <select value={redeemedRewardId || ""} onChange={(e) => setRedeemedRewardId(e.target.value || null)} style={{ width: "100%" }}>
                <option value="">{t("Don't redeem")}</option>
                {redeemableRewards.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.pointsCost} pts for {fmtMoney(r.discountAmount)} off</option>)}
              </select>
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            {!appliedCode ? (
              <div style={{ display: "flex", gap: 6 }}>
                <input className="mono" placeholder={t("Promo code")} style={{ flex: 1 }} value={couponInput} onChange={(e) => setCouponInput(e.target.value)} />
                <button className="btn btn-sm" type="button" onClick={applyCoupon} disabled={!couponInput.trim()}>{t("Apply")}</button>
              </div>
            ) : (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span className="hint">Code <strong className="mono">{appliedCode}</strong> applied</span>
                <button className="btn btn-sm btn-ghost" type="button" onClick={clearCoupon}>Remove</button>
              </div>
            )}
          </div>
        </div>

        <div>
          <h2 style={{ marginTop: 0 }}>{t("Payment")}</h2>
          <div className="pill-row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
            {METHODS.map((m) => (
              <button key={m.id} className={`pill ${payMethod === m.id ? "active" : ""}`} type="button" onClick={() => { setPayMethod(m.id); setError(""); }}>
                {t(m.label)}
              </button>
            ))}
          </div>

          {payMethod === "cash" && (
            <>
              <div className="field"><label>{t("Cash received")}</label>
                <input type="number" min="0" step="0.01" autoFocus value={cashGiven} placeholder="0.00" onChange={(e) => setCashGiven(e.target.value)} />
              </div>
              <p className="hint">{t("Change due")}: <span className="money">{fmtMoney(change)}</span></p>
              <FastPath method="cash" total={total} submitting={submitting} onExactCash={exactCash} />
            </>
          )}
          {payMethod === "credit" && (
            <p className="hint">
              {customer ? <>Charged to <strong>{customer.name}</strong>'s account.</> : "Charged to the selected customer's account — select a customer on the sales screen first; walk-ins can't use credit."}
            </p>
          )}
          {payMethod === "duitnow" && (
            <>
              <p className="hint">{t("Ask the customer to scan with their banking / e-wallet app.")}</p>
              <QrInline text={qrPayload} />
              <div className="field"><label>Transaction reference <span className="hint">(optional)</span></label>
                <input value={paymentReference} placeholder="e.g. bank reference number" onChange={(e) => setPaymentReference(e.target.value)} />
              </div>
            </>
          )}
          {payMethod === "split" && (
            <>
              {splits.map((s, i) => (
                <div className="field-row" key={i}>
                  <div className="field"><label>{t("Method")}</label>
                    <select value={s.method} onChange={(e) => updateSplit(i, { method: e.target.value })}>
                      {["cash", "card", "ewallet", "giftcard"].map((m) => <option key={m} value={m}>{m === "giftcard" ? "gift card" : m}</option>)}
                    </select>
                  </div>
                  {s.method === "giftcard" && (
                    <div className="field"><label>{t("Code")}</label>
                      <input className="mono" placeholder="GC-XXXX-XXXX" value={s.code || ""} onChange={(e) => updateSplit(i, { code: e.target.value })} />
                    </div>
                  )}
                  <div className="field"><label>{t("Amount")}</label>
                    <input type="number" step="0.01" value={s.amount || ""} onChange={(e) => updateSplit(i, { amount: parseFloat(e.target.value) || 0 })} />
                  </div>
                </div>
              ))}
              <button className="btn btn-sm" type="button" onClick={() => setSplits([...splits, { method: "cash", amount: 0 }])}>{t("+ Add payment")}</button>
              <p className={`hint ${splitRemaining !== 0 ? "text-danger" : ""}`} style={{ marginTop: 8 }}>
                {splitRemaining === 0 ? "Fully allocated." : splitRemaining > 0 ? `${fmtMoney(splitRemaining)} remaining` : `${fmtMoney(-splitRemaining)} over — reduce a payment`}
              </p>
            </>
          )}
          {payMethod === "giftcard" && <GiftCodeInput value={giftCode} onChange={setGiftCode} amount={total} />}
          {(payMethod === "card" || payMethod === "ewallet") && (
            <div className="field"><label>Reference / approval code <span className="hint">(optional)</span></label>
              <input value={paymentReference} placeholder="e.g. last 4 digits or approval code" onChange={(e) => setPaymentReference(e.target.value)} />
            </div>
          )}

          {error && <div className="error-banner" style={{ marginTop: 10 }}>{error}</div>}
          <button className="btn btn-primary btn-block" type="button" disabled={submitting} style={{ marginTop: 12 }} onClick={completeSale}>
            {submitting ? t("Processing…") : `${t("Complete sale")} — ${fmtMoney(total)}`}
          </button>
          <button className="btn btn-ghost btn-block" type="button" style={{ marginTop: 6 }} onClick={onClose}>{t("Back to cart")}</button>
        </div>
      </div>
    </Modal>
  );
}
