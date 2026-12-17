// Laybys.jsx — goods set aside on a deposit (made from the sales screen's
// "Layby" button). Take more payments, collect the goods once it's paid
// in full (this rings it up as a sale paid by "layby", with the receipt),
// or cancel it: the goods go back into stock and what was paid is given
// back in cash, as store credit, or kept per the shop's terms
// (owner/manager). Logic: src/lib/storeExtras.js; writes: storeOps.js.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { Cart } from "../lib/cart.jsx";
import { completeCheckout } from "../lib/checkout.js";
import { printReceipt } from "../lib/print.js";
import { payLayby, laybyToCart, cancelLayby } from "../lib/storeOps.js";
import { laybyPaid, laybyBalance } from "../lib/storeExtras.js";

function PayModal({ layby, onClose }) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(laybyBalance(layby)));
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await payLayby(layby.id, parseFloat(amount) || 0, method); toast.ok(`Payment of ${fmtMoney(amount)} taken on ${layby.no}.`); onClose(); }
    catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Payment on ${layby.no}`} onClose={onClose}>
      <p className="hint">Total {fmtMoney(layby.total)}, paid {fmtMoney(laybyPaid(layby))}, <strong>{fmtMoney(laybyBalance(layby))} to pay</strong>.</p>
      <div className="field-row">
        <div className="field"><label>Amount</label><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
        <div className="field"><label>Paid by</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-Wallet</option><option value="duitnow">DuitNow QR</option>
          </select>
        </div>
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={save}>{busy ? "Working…" : "Take payment"}</button>
    </Modal>
  );
}

function CancelModal({ layby, manager, onClose }) {
  const toast = useToast();
  const [refund, setRefund] = useState("store_credit");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const credit = await cancelLayby(layby.id, { refund, reason });
      toast.ok(credit ? `${layby.no} cancelled — store credit ${credit.code} for ${fmtMoney(credit.amount)}.` : `${layby.no} cancelled; the goods are back in stock.`);
      onClose();
    } catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Cancel ${layby.no}`} onClose={onClose}>
      <p className="hint">The goods go back into stock. The customer has paid {fmtMoney(laybyPaid(layby))}.</p>
      <div className="field"><label>The money paid</label>
        <select value={refund} onChange={(e) => setRefund(e.target.value)}>
          <option value="store_credit">Give it back as store credit</option>
          <option value="cash">Give it back in cash from this drawer</option>
          {manager && <option value="keep">Keep it (as per the layby terms)</option>}
        </select>
      </div>
      <div className="field"><label>Reason</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. customer changed their mind, not collected in time" /></div>
      <button className="btn btn-danger btn-block" type="button" disabled={busy} onClick={save}>{busy ? "Working…" : "Cancel layby"}</button>
    </Modal>
  );
}

function LaybysInner() {
  const toast = useToast();
  const { session } = useSession();
  const manager = ["owner", "manager"].includes(session?.role);
  const canCancel = ["owner", "manager", "supervisor"].includes(session?.role);
  const [list, setList] = useState([]);
  const [status, setStatus] = useState("open");
  const [find, setFind] = useState("");
  const [paying, setPaying] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [busyId, setBusyId] = useState(null);

  useEffect(() => TenantDB.watchDocs("laybys", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], setList, () => setList([])), []);

  const q = find.trim().toLowerCase();
  const shown = list.filter((l) => (status === "all" || l.status === status) &&
    (!q || (l.no || "").toLowerCase().includes(q) || (l.customerName || "").toLowerCase().includes(q) || (l.phone || "").includes(q)));
  const today = new Date();
  const overdue = (l) => l.status === "open" && l.dueDate && new Date(l.dueDate + "T23:59:59") < today;

  async function collect(l) {
    if (Cart.getState().lines.length && !window.confirm("The cart on this till has items in it. Collecting the layby replaces them. Go on?")) return;
    setBusyId(l.id);
    try {
      const payment = await laybyToCart(l);
      const res = await completeCheckout(payment);
      printReceipt(res.sale, { companyName: session?.companyName, branchName: session?.branchName })
        .catch((e) => toast.err(`Receipt didn't print (${e.message}) — reprint it from Order History.`));
      toast.ok(`${l.no} collected — sale ${res.sale.receiptNo || res.sale.id}.`);
    } catch (e) {
      Cart.clear();
      toast.err(e.message);
    }
    setBusyId(null);
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Layby</h2>
        <p className="hint">Make a layby from the sales screen (the <strong>Layby</strong> button under the keypad). The goods are out of stock while they're set aside.</p>
        <div className="toolbar">
          <input className="search-input" placeholder="Layby no., customer or phone" value={find} onChange={(e) => setFind(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="open">Open</option><option value="collected">Collected</option><option value="cancelled">Cancelled</option><option value="all">All</option>
          </select>
        </div>
        {!shown.length ? <div className="empty-state"><h3>No laybys</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>No.</th><th>Customer</th><th>Made</th><th>Collect by</th><th className="num">Total</th><th className="num">Paid</th><th className="num">To pay</th><th></th></tr></thead>
            <tbody>{shown.slice(0, 300).map((l) => (
              <tr key={l.id}>
                <td className="mono">{l.no}</td>
                <td>{l.customerName}{l.phone ? <span className="hint"> · {l.phone}</span> : null}<div className="hint">{(l.lines || []).map((x) => `${x.qty}× ${x.name}`).join(", ")}</div></td>
                <td>{l.createdAt ? fmtDate(l.createdAt) : ""}</td>
                <td>{l.dueDate || "—"}{overdue(l) && <span className="badge badge-bad" style={{ marginLeft: 6 }}>overdue</span>}</td>
                <td className="num money">{fmtMoney(l.total)}</td>
                <td className="num money">{fmtMoney(laybyPaid(l))}</td>
                <td className="num money">{l.status === "open" ? fmtMoney(laybyBalance(l)) : <span className="badge">{l.status}</span>}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  {l.status === "open" && laybyBalance(l) > 0.005 && <button className="btn btn-sm" type="button" onClick={() => setPaying(l)}>Take payment</button>}
                  {l.status === "open" && laybyBalance(l) <= 0.005 && <button className="btn btn-sm btn-primary" type="button" disabled={busyId === l.id} onClick={() => collect(l)}>{busyId === l.id ? "…" : "Collect"}</button>}
                  {l.status === "open" && canCancel && <button className="btn btn-sm btn-danger" type="button" onClick={() => setCancelling(l)}>Cancel</button>}
                  {l.storeCredit && <span className="hint mono"> credit {l.storeCredit}</span>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {paying && <PayModal layby={paying} onClose={() => setPaying(null)} />}
      {cancelling && <CancelModal layby={cancelling} manager={manager} onClose={() => setCancelling(null)} />}
    </div>
  );
}

export default function Laybys() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="laybys">
      <Shell title="Layby">
        <LaybysInner />
      </Shell>
    </RequireAuth>
  );
}
