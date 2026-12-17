// LaybyModal.jsx — puts the cart on layby from the sales screen: the
// customer, a deposit (at least the company's minimum, default 20%), how
// it was paid and an optional collect-by date. The goods leave stock at
// once (set aside); see src/lib/storeOps.js createLayby.
import React, { useState } from "react";
import { Modal, useToast, fmtMoney } from "../lib/ui.jsx";
import { createLayby } from "../lib/storeOps.js";
import { minDeposit } from "../lib/storeExtras.js";
import { t } from "../lib/i18n.jsx";

export function LaybyModal({ total, customerId, customers, depositPct = 20, onClose }) {
  const toast = useToast();
  const chosen = customerId ? (customers || []).find((c) => c.id === customerId) : null;
  const [name, setName] = useState(chosen?.name || "");
  const [phone, setPhone] = useState(chosen?.phone || "");
  const [deposit, setDeposit] = useState(String(minDeposit(total, depositPct)));
  const [method, setMethod] = useState("cash");
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setError("");
    setBusy(true);
    try {
      const r = await createLayby({ customerId: chosen?.id || null, customerName: name, phone, deposit: parseFloat(deposit) || 0, method, dueDate, depositPct });
      toast.ok(`Layby ${r.no} made — ${fmtMoney(r.total)}, deposit ${fmtMoney(parseFloat(deposit) || 0)}.`);
      onClose(true);
    } catch (e) {
      setError(e.message || "Could not make the layby.");
      setBusy(false);
    }
  }

  return (
    <Modal title={t("Put on layby")} onClose={() => onClose(false)}>
      <p className="hint">Total about <strong className="money">{fmtMoney(total)}</strong>. The goods are set aside now; the customer collects them once it's paid in full. Minimum deposit {depositPct}% ({fmtMoney(minDeposit(total, depositPct))}).</p>
      <div className="field"><label>{t("Customer")}</label>
        <input value={name} disabled={!!chosen} onChange={(e) => setName(e.target.value)} placeholder="Name" />
      </div>
      <div className="field"><label>{t("Phone")}</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="01x-xxxxxxx" />
      </div>
      <div className="field-row">
        <div className="field"><label>{t("Deposit")}</label>
          <input type="number" min="0" step="0.01" value={deposit} onChange={(e) => setDeposit(e.target.value)} />
        </div>
        <div className="field"><label>{t("Paid by")}</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-Wallet</option><option value="duitnow">DuitNow QR</option>
          </select>
        </div>
      </div>
      <div className="field"><label>Collect by <span className="hint">(optional)</span></label>
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={save} style={{ marginTop: 10 }}>{busy ? t("Processing…") : t("Make layby")}</button>
    </Modal>
  );
}
