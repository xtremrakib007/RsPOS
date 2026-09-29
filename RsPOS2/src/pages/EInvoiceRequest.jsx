// EInvoiceRequest.jsx — public page behind the "Need an e-Invoice?" QR on
// receipts (/e-invoice?c=<company>&s=<sale>&t=<token>). No sign-in: the
// token printed on the receipt is what proves the customer holds it. The
// customer enters their details; the shop's e-invoice is then issued to
// them (straight away through the MyInvois API when the shop has it set
// up, otherwise by the shop in the MyInvois Portal).
import React, { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { einvoiceRequest } from "../lib/einvoice.js";
import { BuyerForm, EMPTY_BUYER } from "../components/BuyerForm.jsx";
import "../styles/einvoice.css";

const SAVED_KEY = "rspos.einvoiceBuyer";

function loadSaved() {
  try { return { ...EMPTY_BUYER, ...(JSON.parse(localStorage.getItem(SAVED_KEY) || "{}")) }; } catch { return { ...EMPTY_BUYER }; }
}

function fmt(amount, currency) {
  return `${currency === "MYR" ? "RM" : currency} ${Number(amount || 0).toFixed(2)}`;
}

export default function EInvoiceRequest() {
  const [params] = useSearchParams();
  const ids = { companyId: params.get("c") || "", saleId: params.get("s") || "", token: params.get("t") || "" };
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [buyer, setBuyer] = useState(loadSaved);
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    einvoiceRequest({ ...ids, action: "get" })
      .then(setInfo)
      .catch((e) => setLoadError(e.message || "Couldn't open this receipt."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e) {
    e.preventDefault();
    setError("");
    setSending(true);
    try {
      const res = await einvoiceRequest({ ...ids, action: "submit", buyer });
      try {
        if (remember) localStorage.setItem(SAVED_KEY, JSON.stringify(buyer));
        else localStorage.removeItem(SAVED_KEY);
      } catch { /* private mode */ }
      setInfo({ ...res, justSent: true });
    } catch (err) {
      setError(err.message || "Couldn't send your request. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="einv-page">
      <div className="einv-card">
        <div className="einv-eyebrow">{info && !info.canRequest && info.status === "not_required" ? "Receipt" : "Receipt · e-Invoice"}</div>
        {!info && !loadError && <p className="hint">Loading your receipt…</p>}
        {loadError && (
          <>
            <h1>Receipt not found</h1>
            <p>{loadError}</p>
          </>
        )}
        {info && (
          <>
            <h1>{info.companyName}</h1>
            <div className="einv-receipt">
              <div><span>Receipt</span><strong className="mono">{info.receiptNo}</strong></div>
              {info.date && <div><span>Date</span><strong>{new Date(info.date).toLocaleDateString()}</strong></div>}
            </div>
            {info.lines?.length > 0 && (
              <div className="einv-receipt einv-lines">
                {info.lines.map((l, i) => (
                  <div key={i}><span>{l.qty} × {l.name}{l.variantLabel ? ` (${l.variantLabel})` : ""}</span><span className="mono">{fmt(l.total, info.currency)}</span></div>
                ))}
                {info.promoDiscount > 0 && <div><span>Promotions</span><span className="mono">-{fmt(info.promoDiscount, info.currency)}</span></div>}
                {info.tax > 0 && <div><span>Tax</span><span className="mono">{fmt(info.tax, info.currency)}</span></div>}
                {info.roundingAdj !== 0 && <div><span>Rounding Adj.</span><span className="mono">{fmt(info.roundingAdj, info.currency)}</span></div>}
                <div className="einv-total"><strong>Total</strong><strong className="mono">{fmt(info.total, info.currency)}</strong></div>
                {info.paymentMethod && <div><span>Paid by</span><span>{String(info.paymentMethod).toUpperCase()}</span></div>}
                {info.refundedTotal > 0 && <div><span>Refunded</span><span className="mono">-{fmt(info.refundedTotal, info.currency)}</span></div>}
              </div>
            )}
            {!info.lines?.length && <div className="einv-receipt"><div><span>Total</span><strong className="mono">{fmt(info.total, info.currency)}</strong></div></div>}

            {info.justSent && (
              <div className="einv-done">
                {info.status === "submitted" || info.status === "validated"
                  ? <>Thank you — your e-Invoice has been sent to LHDN. LHDN will email it to <strong>{info.buyer?.email}</strong> once it's validated.</>
                  : <>Thank you — your request has been sent to {info.companyName}. They'll issue your e-Invoice, and LHDN will email it to <strong>{info.buyer?.email}</strong>.</>}
              </div>
            )}
            {!info.justSent && info.reason && <div className={info.status === "validated" ? "einv-done" : "einv-note"}>{info.reason}</div>}
            {info.link && <p><a href={info.link} target="_blank" rel="noreferrer">View your e-Invoice on MyInvois</a></p>}
            {!info.justSent && info.status === "requested" && info.buyer && (
              <div className="einv-note">Already requested for {info.buyer.name}. You can correct the details below and send again.</div>
            )}

            {info.canRequest && !info.justSent && (
              <form onSubmit={submit}>
                <p className="hint">Fill in your details exactly as registered with LHDN. Please request before the end of the month of purchase.</p>
                <BuyerForm value={buyer} onChange={setBuyer} idPrefix="ei" />
                <label className="einv-check">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  <span>Remember my details on this phone</span>
                </label>
                {error && <div className="error-banner">{error}</div>}
                <button className="btn btn-primary btn-block" type="submit" disabled={sending}>{sending ? "Sending…" : "Request e-Invoice"}</button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
