// GiftCards.jsx — gift cards and store credit (one kind of card: a code
// with a balance, spent at the till with the "Gift card" payment). Sell a
// card, top one up, look up a balance and its history, cancel a lost one
// (owner/manager), or give one as goodwill (owner/manager). Refunds and
// returns can also hand out store credit; those show up here too.
// Logic: src/lib/storeExtras.js; writes: src/lib/storeOps.js.
import React, { useEffect, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, useToast, fmtMoney, fmtDate, downloadCsv } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { issueGiftCard, topUpGiftCard, voidGiftCard } from "../lib/storeOps.js";
import { cleanGiftCode } from "../lib/storeExtras.js";

const SOURCE = { sold: "Sold", goodwill: "Goodwill", refund: "Refund credit", layby: "Layby credit", return: "Return credit" };
const MOVE = { issue: "Issued", topup: "Top-up", spend: "Spent", refund: "Refunded back", void: "Cancelled" };

function IssueModal({ manager, onClose }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [customerName, setCustomerName] = useState("");
  const [note, setNote] = useState("");
  const [months, setMonths] = useState("12");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const r = await issueGiftCard({ amount: parseFloat(amount) || 0, method, customerName: customerName.trim() || null, note, months: Number(months) || 0 });
      toast.ok(`Card ${r.code} — ${fmtMoney(r.amount)}. Give the customer the code.`);
      onClose(r);
    } catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <Modal title="Sell a gift card" onClose={() => onClose(null)}>
      <div className="field-row">
        <div className="field"><label>Value</label><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
        <div className="field"><label>Paid by</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-Wallet</option><option value="duitnow">DuitNow QR</option>
            {manager && <option value="goodwill">Goodwill (no payment)</option>}
          </select>
        </div>
      </div>
      <div className="field"><label>Customer <span className="hint">(optional)</span></label><input value={customerName} onChange={(e) => setCustomerName(e.target.value)} /></div>
      <div className="field-row">
        <div className="field"><label>Expires after</label>
          <select value={months} onChange={(e) => setMonths(e.target.value)}>
            <option value="0">Never</option><option value="6">6 months</option><option value="12">12 months</option><option value="24">24 months</option>
          </select>
        </div>
        <div className="field"><label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={save}>{busy ? "Working…" : "Issue card"}</button>
    </Modal>
  );
}

function TopUpModal({ card, onClose }) {
  const toast = useToast();
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState("cash");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { await topUpGiftCard(card.code, parseFloat(amount) || 0, method); toast.ok(`Added ${fmtMoney(amount)} to ${card.code}.`); onClose(); }
    catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <Modal title={`Top up ${card.code}`} onClose={onClose}>
      <p className="hint">Balance now {fmtMoney(card.balance)}.</p>
      <div className="field-row">
        <div className="field"><label>Amount</label><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></div>
        <div className="field"><label>Paid by</label>
          <select value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option><option value="card">Card</option><option value="ewallet">E-Wallet</option><option value="duitnow">DuitNow QR</option>
          </select>
        </div>
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={save}>{busy ? "Working…" : "Top up"}</button>
    </Modal>
  );
}

function HistoryModal({ card, onClose }) {
  const [moves, setMoves] = useState(null);
  useEffect(() => {
    TenantDB.listDocs("giftCardMoves", [TenantDB.where("code", "==", card.code)])
      .then((list) => setMoves(list.sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0))))
      .catch(() => setMoves([]));
  }, [card.code]);
  return (
    <Modal title={`${card.code} — history`} wide onClose={onClose}>
      {!moves ? <p className="hint">Loading…</p> : !moves.length ? <p className="hint">Nothing yet.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>What</th><th className="num">Amount</th><th className="num">Balance</th><th>By</th><th>Note</th></tr></thead>
          <tbody>{moves.map((m) => (
            <tr key={m.id}>
              <td>{m.createdAt ? fmtDate(m.createdAt) : ""}</td>
              <td>{MOVE[m.type] || m.type}</td>
              <td className="num money">{fmtMoney(m.amount)}</td>
              <td className="num money">{fmtMoney(m.balanceAfter)}</td>
              <td>{m.byName || ""}</td>
              <td>{m.reason || (m.saleId ? `Sale ${m.saleId.slice(0, 8)}` : "")}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </Modal>
  );
}

function GiftCardsInner() {
  const toast = useToast();
  const { session } = useSession();
  const manager = ["owner", "manager"].includes(session?.role);
  const canSell = ["owner", "manager", "supervisor", "cashier"].includes(session?.role);
  const [cards, setCards] = useState([]);
  const [find, setFind] = useState("");
  const [status, setStatus] = useState("active");
  const [issuing, setIssuing] = useState(false);
  const [topUp, setTopUp] = useState(null);
  const [history, setHistory] = useState(null);

  useEffect(() => TenantDB.watchDocs("giftCards", [TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(500)], setCards, () => setCards([])), []);

  const q = find.trim().toUpperCase();
  const code = cleanGiftCode(find);
  const shown = cards.filter((c) => (status === "all" || c.status === status) &&
    (!q || c.code === code || c.code.includes(q) || (c.customerName || "").toUpperCase().includes(q)));
  const outstanding = cards.filter((c) => c.status === "active").reduce((s, c) => s + Number(c.balance || 0), 0);

  async function cancel(c) {
    const reason = window.prompt(`Cancel ${c.code} (balance ${fmtMoney(c.balance)})? Why?`);
    if (!reason || !reason.trim()) return;
    try { await voidGiftCard(c.code, reason); toast.ok(`${c.code} cancelled.`); } catch (e) { toast.err(e.message); }
  }
  function exportCsv() {
    downloadCsv("gift-cards.csv", ["Code", "Type", "Customer", "Value", "Balance", "Status", "Issued", "Expires"],
      shown.map((c) => [c.code, SOURCE[c.source] || c.source, c.customerName || "", Number(c.initialValue || 0).toFixed(2), Number(c.balance || 0).toFixed(2), c.status,
        c.createdAt ? fmtDate(c.createdAt) : "", c.expiresAt ? fmtDate(c.expiresAt) : ""]), toast);
  }

  return (
    <div className="content">
      <div className="card">
        <h2>Gift cards &amp; store credit</h2>
        <p className="hint">Still to be spent on active cards: <strong className="money">{fmtMoney(outstanding)}</strong> — money already taken that the shop owes in goods.</p>
        <div className="toolbar">
          <input className="search-input mono" placeholder="Code (GC-XXXX-XXXX) or customer" value={find} onChange={(e) => setFind(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option><option value="void">Cancelled</option><option value="all">All</option>
          </select>
          {canSell && <button className="btn btn-primary" type="button" onClick={() => setIssuing(true)}>+ Sell a card</button>}
          <button className="btn" type="button" onClick={exportCsv}>Export CSV</button>
        </div>
        {!shown.length ? <div className="empty-state"><h3>No cards</h3></div> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Code</th><th>Type</th><th>Customer</th><th className="num">Value</th><th className="num">Balance</th><th>Issued</th><th>Expires</th><th></th></tr></thead>
            <tbody>{shown.slice(0, 300).map((c) => (
              <tr key={c.id}>
                <td className="mono">{c.code}</td>
                <td>{SOURCE[c.source] || c.source}{c.status === "void" && <span className="badge badge-bad" style={{ marginLeft: 6 }}>cancelled</span>}</td>
                <td>{c.customerName || ""}</td>
                <td className="num money">{fmtMoney(c.initialValue)}</td>
                <td className="num money">{fmtMoney(c.balance)}</td>
                <td>{c.createdAt ? fmtDate(c.createdAt) : ""}</td>
                <td>{c.expiresAt ? fmtDate(c.expiresAt) : "—"}</td>
                <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm btn-ghost" type="button" onClick={() => setHistory(c)}>History</button>
                  {c.status === "active" && canSell && <button className="btn btn-sm" type="button" onClick={() => setTopUp(c)}>Top up</button>}
                  {c.status === "active" && manager && <button className="btn btn-sm btn-danger" type="button" onClick={() => cancel(c)}>Cancel</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {issuing && <IssueModal manager={manager} onClose={() => setIssuing(false)} />}
      {topUp && <TopUpModal card={topUp} onClose={() => setTopUp(null)} />}
      {history && <HistoryModal card={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

export default function GiftCards() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "accountant", "auditor"]} page="gift-cards">
      <Shell title="Gift Cards">
        <GiftCardsInner />
      </Shell>
    </RequireAuth>
  );
}
