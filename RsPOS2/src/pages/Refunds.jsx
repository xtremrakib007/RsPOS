// Refunds.jsx — PRD "Refunds & Exchanges". Full-sale refund is a real,
// transactional operation (see lib/checkout.js's refundSale — restocks
// every line variant-aware, reverses loyalty points and credit balance).
// An "exchange" here is refund-then-start-a-new-sale for the same
// customer, which covers uneven exchanges correctly without a separate
// swap-item code path; line-level partial refunds are a reasonable next
// step, noted rather than half-built (see MERGE_AND_UPGRADE_STATUS.md).
// Ported from src/pages/refunds.html + src/js/pos/refunds.js.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate, debounce } from "../lib/ui.jsx";
import { Cart } from "../lib/cart.jsx";
import { refundSaleLines } from "../lib/checkout.js";
import { saleOnEinvoice, submitRefundNote } from "../lib/einvoice.js";
import { refundableLines, planRefund, saleNet } from "../lib/saleMath.js";
import { useOpenTill, TillGuardBlock } from "../lib/tillGuard.jsx";
import { attachWedge, CameraScannerModal } from "../lib/barcode.jsx";
import { returnWithoutReceipt } from "../lib/storeOps.js";
import { returnAmount, noReceiptProblem } from "../lib/storeExtras.js";
import { verifyManagerApproval } from "../lib/managerApproval.js";
import { useSession } from "../lib/session.jsx";
import { useCompany } from "../lib/useCompany.jsx";

/** Goods back without a receipt: items, a reason, cash or store credit,
 * and an owner/manager typing their login — up to the company's limit
 * (Settings, default RM 100). */
function NoReceiptModal({ limit, onClose, onDone }) {
  const toast = useToast();
  const [products, setProducts] = useState([]);
  const [find, setFind] = useState("");
  const [lines, setLines] = useState([]);
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("store_credit");
  const [mgrUser, setMgrUser] = useState("");
  const [mgrPass, setMgrPass] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { TenantDB.listDocs("products").then(setProducts).catch(() => setProducts([])); }, []);
  const hits = find.trim().length < 2 ? [] : products.filter((p) => (p.name || "").toLowerCase().includes(find.toLowerCase()) || (p.barcode || "") === find.trim()).slice(0, 8);
  const amount = returnAmount(lines);
  const setLine = (i, patch) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function submit() {
    const problem = noReceiptProblem({ lines, reason, approvedBy: "pending", method, limit });
    if (problem) { toast.err(problem); return; }
    setBusy(true);
    try {
      const ok = await verifyManagerApproval(mgrUser, mgrPass);
      if (!ok.ok) { toast.err(ok.error); setBusy(false); return; }
      const res = await returnWithoutReceipt({ lines, reason, approvedBy: ok.name, method, limit });
      onDone(res);
    } catch (e) {
      toast.err(e.message);
      setBusy(false);
    }
  }

  return (
    <Modal title="Return without a receipt" wide onClose={onClose}>
      <p className="hint">The items go back into stock. Limit {fmtMoney(limit)} per return; an owner or manager approves with their login.</p>
      <div className="field"><label>Add item</label>
        <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or barcode" />
        {hits.map((p) => (
          <button key={p.id} className="btn btn-sm btn-ghost" type="button" style={{ display: "block" }}
            onClick={() => { setLines([...lines, { productId: p.id, name: p.name, qty: 1, price: Number(p.price || 0) }]); setFind(""); }}>
            {p.name} — {fmtMoney(p.price || 0)}
          </button>
        ))}
      </div>
      {lines.length > 0 && (
        <div className="table-wrap"><table>
          <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Price</th><th></th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td>{l.name}</td>
              <td className="num" style={{ width: 90 }}><input type="number" min="0" step="1" value={l.qty} onChange={(e) => setLine(i, { qty: Number(e.target.value) || 0 })} /></td>
              <td className="num" style={{ width: 110 }}><input type="number" min="0" step="0.01" value={l.price} onChange={(e) => setLine(i, { price: Number(e.target.value) || 0 })} /></td>
              <td><button className="btn btn-sm btn-ghost" type="button" onClick={() => setLines(lines.filter((_, j) => j !== i))}>&#10005;</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="field"><label>Reason</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. gift, receipt lost" /></div>
      <div className="field"><label>Give back as</label>
        <select value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="store_credit">Store credit (a gift card code)</option>
          <option value="cash">Cash from this drawer</option>
        </select>
      </div>
      <div className="field-row">
        <div className="field"><label>Manager username</label><input value={mgrUser} onChange={(e) => setMgrUser(e.target.value)} autoComplete="off" /></div>
        <div className="field"><label>Password</label><input type="password" value={mgrPass} onChange={(e) => setMgrPass(e.target.value)} autoComplete="new-password" /></div>
      </div>
      <button className="btn btn-danger btn-block" type="button" disabled={busy || !lines.length} onClick={submit}>
        {busy ? "Working…" : `Return ${fmtMoney(amount)}`}
      </button>
    </Modal>
  );
}

/** Pick which items (and how many of each) to refund. Every line starts
 * at its full remaining quantity, so "Refund" with no changes refunds the
 * rest of the sale; lower a quantity to 0 to keep that item. */
function RefundModal({ sale, exchange, onClose, onDone }) {
  const toast = useToast();
  const rows = refundableLines(sale).filter((r) => r.remaining > 0);
  const [qtys, setQtys] = useState(() => Object.fromEntries(rows.map((r) => [r.index, r.remaining])));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [asCredit, setAsCredit] = useState(false);

  const selections = rows.map((r) => ({ index: r.index, qty: Number(qtys[r.index]) || 0 })).filter((x) => x.qty > 0);
  let plan = null;
  let planError = "";
  try { plan = selections.length ? planRefund(sale, selections) : null; } catch (e) { planError = e.message; }

  async function submit() {
    if (!plan) { toast.err(planError || "Choose at least one item to refund."); return; }
    setBusy(true);
    try {
      const res = await refundSaleLines(sale.id, selections, { reason, storeCredit: asCredit && !exchange });
      onDone(res);
    } catch (e) {
      toast.err("Refund failed: " + e.message);
      setBusy(false);
    }
  }

  return (
    <Modal title={`${exchange ? "Exchange" : "Refund"} — ${sale.receiptNo || sale.id.slice(0, 8)}`} wide onClose={onClose}>
      <p className="hint">Set how many of each item the customer is returning. Items set to 0 stay sold.</p>
      <div className="table-wrap"><table>
        <thead><tr><th>Item</th><th className="num">Sold</th><th className="num">Left to refund</th><th className="num">Refund qty</th><th className="num">Value</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.index}>
              <td>{r.line.name}{r.line.variantLabel ? ` (${r.line.variantLabel})` : ""}</td>
              <td className="num">{r.qty}</td>
              <td className="num">{r.remaining}</td>
              <td className="num" style={{ width: 110 }}>
                <input type="number" min="0" max={r.remaining} step={Number.isInteger(r.remaining) ? 1 : 0.001} value={qtys[r.index]}
                  aria-label={`Refund quantity for ${r.line.name}`}
                  onChange={(e) => setQtys({ ...qtys, [r.index]: e.target.value })} />
              </td>
              <td className="num money">{fmtMoney(r.unitValue * (Number(qtys[r.index]) || 0))}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="field" style={{ marginTop: 12 }}><label>Reason (optional)</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. damaged, wrong size" /></div>
      {!exchange && (
        <label className="hint" style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
          <input type="checkbox" checked={asCredit} onChange={(e) => setAsCredit(e.target.checked)} />
          Give it back as store credit (a gift card code) instead of cash / card
        </label>
      )}
      {planError && <div className="error-banner">{planError}</div>}
      {plan && (
        <div className="info-banner">
          Refund <strong className="money">{fmtMoney(plan.amount)}</strong>
          {" — "}{Object.entries(plan.byMethod).filter(([, v]) => v > 0).map(([m, v]) => `${m} ${fmtMoney(v)}`).join(", ")}
          {plan.closesSale ? ". This refunds the rest of the sale." : `. ${fmtMoney(saleNet(sale) - plan.amount)} stays sold.`}
        </div>
      )}
      <button className="btn btn-danger btn-block" type="button" disabled={busy || !plan} onClick={submit}>
        {busy ? "Refunding…" : exchange ? "Refund & start exchange sale" : "Refund"}
      </button>
    </Modal>
  );
}

function RefundsInner() {
  const toast = useToast();
  const navigate = useNavigate();
  const { checking, openTill } = useOpenTill();
  const [sales, setSales] = useState([]);
  const [term, setTerm] = useState("");
  const [termInput, setTermInput] = useState("");
  const [scanning, setScanning] = useState(false);
  const [refunding, setRefunding] = useState(null); // { sale, exchange }
  const [noReceipt, setNoReceipt] = useState(false);
  const { session } = useSession();
  const company = useCompany(session?.companyId);
  const noReceiptLimit = Number(company?.noReceiptReturnLimit ?? 100);
  const searchInputRef = useRef(null);

  useEffect(() => {
    if (!openTill) return;
    return TenantDB.watchDocs("sales", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(200)], setSales);
  }, [openTill]);

  // The receipt printed at checkout carries a barcode of the sale's full
  // document ID (see lib/print.js's printReceipt) — a USB/Bluetooth
  // scanner wedge or the camera scanner below both just need to land that
  // exact ID into the same search box the cashier can also type into.
  useEffect(() => attachWedge(searchInputRef.current, (code) => { setTermInput(code); setTerm(code); }), []);

  const debouncedSetTerm = useMemo(() => debounce(setTerm, 150), []);
  function onSearchChange(e) { setTermInput(e.target.value); debouncedSetTerm(e.target.value); }

  const filtered = term
    ? sales.filter((s) =>
        s.id.toLowerCase().includes(term.toLowerCase()) ||
        (s.receiptNo || "").toLowerCase().includes(term.toLowerCase()) ||
        (s.cashierName || "").toLowerCase().includes(term.toLowerCase()))
    : sales;

  function refundDone(res, { sale, exchange }) {
    setRefunding(null);
    // A refund on a sale that's already on an LHDN e-invoice needs a
    // refund note — sent straight away when the MyInvois API is set up.
    if (saleOnEinvoice(sale)) {
      const index = (sale.refunds || []).length;
      submitRefundNote(sale.id, index)
        .then((r) => (r.status === "rejected"
          ? toast.err(`LHDN rejected the refund note: ${r.error || "see E-Invoice → Refund notes"}`)
          : toast.ok("Refund note sent to LHDN.")))
        .catch(() => toast.info("This sale is on an LHDN e-Invoice — issue its refund note from E-Invoice → Refund notes."));
    }
    const note = res.cashOutRecorded ? " Cash recorded as paid out of this drawer." : "";
    if (exchange) {
      Cart.clear();
      if (sale.customerId) Cart.setCustomer(sale.customerId);
      toast.ok(`Refunded ${fmtMoney(res.amount)} — starting the exchange sale.${note}`);
      navigate("/pos");
    } else {
      toast.ok(`Refunded ${fmtMoney(res.amount)}${res.closesSale ? " — sale fully refunded" : ""}.${note}`);
      if (res.storeCredit) toast.ok(`Store credit ${res.storeCredit.code} — ${fmtMoney(res.storeCredit.amount)}. Write the code on the receipt.`);
    }
  }

  if (checking) return <div className="content"></div>;
  if (!openTill) {
    return (
      <div className="content">
        <TillGuardBlock action="refund" />
      </div>
    );
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Refunds &amp; exchanges</h2>
        <div className="toolbar">
          <input ref={searchInputRef} className="search-input mono" placeholder="Search by receipt ID or customer, or scan the receipt barcode…"
            value={termInput} onChange={onSearchChange} />
          <button className="btn" type="button" title="Scan the receipt's barcode with the camera" onClick={() => setScanning(true)}>&#128247; Scan receipt</button>
          <button className="btn" type="button" title="Goods back with no receipt — needs a manager" onClick={() => setNoReceipt(true)}>No receipt…</button>
        </div>
        {!filtered.length ? (
          <div className="empty-state"><h3>No matching sales</h3></div>
        ) : (
          <div className="table-wrap"><table>
            <thead><tr><th>Receipt</th><th>Date</th><th>Items</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {filtered.slice(0, 100).map((s) => (
                <tr key={s.id}>
                  <td className="mono">{s.receiptNo || s.id.slice(0, 8)}</td>
                  <td>{fmtDate(s.createdAt)}</td>
                  <td>{(s.lines || []).length}</td>
                  <td className="num money">{fmtMoney(s.total)}</td>
                  <td>
                    {s.status === "completed" && s.refundedTotal
                      ? <span className="badge badge-warn" title={`${fmtMoney(s.refundedTotal)} refunded`}>part-refunded</span>
                      : <span className={`badge ${s.status === "completed" ? "badge-ok" : "badge-bad"}`}>{s.status}</span>}
                  </td>
                  <td style={{ textAlign: "right" }}>
                    {s.status === "completed" && (
                      <>
                        <button className="btn btn-sm btn-danger" type="button" onClick={() => setRefunding({ sale: s, exchange: false })}>Refund</button>{" "}
                        <button className="btn btn-sm" type="button" onClick={() => setRefunding({ sale: s, exchange: true })}>Exchange</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
      {refunding && (
        <RefundModal sale={refunding.sale} exchange={refunding.exchange}
          onClose={() => setRefunding(null)} onDone={(res) => refundDone(res, refunding)} />
      )}
      {noReceipt && (
        <NoReceiptModal limit={noReceiptLimit} onClose={() => setNoReceipt(false)}
          onDone={(res) => {
            setNoReceipt(false);
            toast.ok(res.credit ? `Returned ${fmtMoney(res.amount)} as store credit ${res.credit.code}.` : `Returned ${fmtMoney(res.amount)} in cash.`);
          }} />
      )}
      {scanning && (
        <CameraScannerModal
          onScan={(code) => { setTermInput(code); setTerm(code); toast.ok("Scanned — showing matching sale(s)"); setScanning(false); }}
          onClose={() => setScanning(false)}
        />
      )}
    </div>
  );
}

export default function Refunds() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor"]} page="refunds">
      <Shell title="Refunds">
        <RefundsInner />
      </Shell>
    </RequireAuth>
  );
}
