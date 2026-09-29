// Loyalty.jsx — ported from src/pages/loyalty.html + src/js/loyalty/loyalty.js.
// The earn rate saved here is read directly by lib/checkout.js
// (companies/{id}.loyalty.pointsPerCurrency) — this page is what turns
// accrual, already wired into checkout, into something a company can
// actually configure instead of it being permanently off. Manual
// adjustment covers correcting a mistaken accrual or a goodwill bonus
// without needing a fake sale.
//
// Reward catalogue (Phase B): a fixed-discount-for-points-cost menu a
// cashier redeems from at checkout (CheckoutModal.jsx) — see checkout.js's
// `redeemedReward` handling. Deliberately just "N points -> $X off",
// not free-product/percent-off rewards — see FEATURE_GAP_ROADMAP.md /
// the Phase B update doc for why that's scoped out here.
import React, { useEffect, useState } from "react";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useSession } from "../lib/session.jsx";
import { db } from "../firebase.js";
import { useToast } from "../lib/ui.jsx";

function LoyaltyInner() {
  const toast = useToast();
  const { session } = useSession();
  const [rate, setRate] = useState(0);
  const [customers, setCustomers] = useState([]);
  const [customerCursor, setCustomerCursor] = useState(null);
  const [customerHasMore, setCustomerHasMore] = useState(false);
  const [customerLoadingMore, setCustomerLoadingMore] = useState(false);
  const [custId, setCustId] = useState("");
  const [points, setPoints] = useState("");
  const [rewards, setRewards] = useState([]);
  const [rewardName, setRewardName] = useState("");
  const [rewardCost, setRewardCost] = useState("");
  const [rewardDiscount, setRewardDiscount] = useState("");

  const canEditRate = ["owner", "manager"].includes(session?.role);

  useEffect(() => {
    if (!session?.companyId) return;
    getDoc(doc(db, "companies", session.companyId)).then((snap) => {
      setRate(snap.data()?.loyalty?.pointsPerCurrency ?? 0);
    });
  }, [session?.companyId]);

  useEffect(() => {
    TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100).then((page) => {
      setCustomers(page.rows);
      setCustomerCursor(page.cursor);
      setCustomerHasMore(page.hasMore);
      if (page.rows.length) setCustId(page.rows[0].id);
    }).catch(() => {});
  }, []);

  async function loadMoreCustomers() {
    if (!customerCursor || !customerHasMore || customerLoadingMore) return;
    setCustomerLoadingMore(true);
    try {
      const page = await TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100, customerCursor);
      setCustomers((current) => {
        const merged = new Map(current.map((row) => [row.id, row]));
        page.rows.forEach((row) => merged.set(row.id, row));
        return Array.from(merged.values());
      });
      setCustomerCursor(page.cursor);
      setCustomerHasMore(page.hasMore);
    } finally {
      setCustomerLoadingMore(false);
    }
  }

  useEffect(() => TenantDB.watchDocs("loyaltyRewards", [TenantDB.orderBy("pointsCost")], setRewards), []);

  async function addReward() {
    const cost = parseInt(rewardCost, 10);
    const discount = Number(rewardDiscount);
    if (!rewardName.trim() || !cost || !discount) { toast.err("Fill in a name, points cost, and discount amount."); return; }
    try {
      await TenantDB.createDoc("loyaltyRewards", { name: rewardName.trim(), pointsCost: cost, discountAmount: discount, createdAt: TenantDB.serverTimestamp() });
      toast.ok("Reward added");
      setRewardName(""); setRewardCost(""); setRewardDiscount("");
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  async function removeReward(id) {
    if (!confirm("Delete this reward? This cannot be undone.")) return;
    try { await TenantDB.deleteDocById("loyaltyRewards", id); toast.ok("Reward deleted"); }
    catch (e) { toast.err("Delete failed: " + e.message); }
  }

  async function saveRate() {
    try {
      await updateDoc(doc(db, "companies", session.companyId), { loyalty: { pointsPerCurrency: Number(rate || 0) } });
      toast.ok("Earn rate saved");
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  async function applyAdjustment() {
    const delta = parseInt(points, 10);
    if (!custId || !delta) { toast.err("Pick a customer and a non-zero point amount."); return; }
    const cust = customers.find((c) => c.id === custId);
    const nextPoints = Math.max(0, (cust.loyaltyPoints || 0) + delta);
    try {
      await TenantDB.updateDocById("customers", custId, { loyaltyPoints: nextPoints });
      toast.ok("Points adjusted");
      setCustomers((cs) => cs.map((c) => (c.id === custId ? { ...c, loyaltyPoints: nextPoints } : c)));
      setPoints("");
    } catch (e) {
      toast.err("Failed: " + e.message);
    }
  }

  const top = [...customers]
    .filter((c) => c.loyaltyPoints > 0)
    .sort((a, b) => (b.loyaltyPoints || 0) - (a.loyaltyPoints || 0))
    .slice(0, 8);

  return (
    <Shell title="Loyalty">
      <div className="content">
        <div className="grid grid-2">
          <div className="card">
            <h2>Earn rate</h2>
            <p className="hint">Points are awarded automatically at checkout when a customer is selected.</p>
            <div className="field">
              <label>Currency spent per 1 point</label>
              <input type="number" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!canEditRate} />
            </div>
            <p className="hint">Set to 0 to turn the loyalty program off.</p>
            {canEditRate && <button className="btn btn-primary btn-block" type="button" onClick={saveRate}>Save</button>}
          </div>
          <div className="card">
            <h2>Top members</h2>
            {top.length ? (
              top.map((c) => (
                <div key={c.id} style={{ display: "flex", justifyContent: "space-between", padding: "6px 0", borderBottom: "1px solid #eceeec" }}>
                  <span>{c.name}</span><span className="mono">{c.loyaltyPoints} pts</span>
                </div>
              ))
            ) : (
              <p className="hint">No points earned yet.</p>
            )}
          </div>
        </div>
        <div className="card" style={{ marginTop: 14 }}>
          <h2>Manual adjustment</h2>
          <div className="field-row">
            <div className="field">
              <label>Customer</label>
              <select value={custId} onChange={(e) => setCustId(e.target.value)}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.loyaltyPoints ?? 0} pts)</option>)}
              </select>
          {customerHasMore && <button type="button" className="btn btn-sm" disabled={customerLoadingMore} onClick={() => loadMoreCustomers().catch((e) => toast.err("Couldn't load more customers: " + e.message))}>
            {customerLoadingMore ? "Loading customers…" : "Load more customers"}
          </button>}
            </div>
            <div className="field"><label>Points (+/-)</label><input type="number" value={points} onChange={(e) => setPoints(e.target.value)} /></div>
          </div>
          <button className="btn" type="button" onClick={applyAdjustment}>Apply adjustment</button>
        </div>
        <div className="card" style={{ marginTop: 14 }}>
          <h2>Reward catalogue</h2>
          <p className="hint">What a customer's points can be redeemed for at checkout — see the "Redeem points" section in Checkout when a customer with enough points is selected.</p>
          {rewards.length ? (
            <table><tbody>
              {rewards.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td className="mono">{r.pointsCost} pts</td>
                  <td className="money">{r.discountAmount} off</td>
                  {canEditRate && <td style={{ textAlign: "right" }}><button className="btn btn-sm btn-ghost" type="button" onClick={() => removeReward(r.id)}>Delete</button></td>}
                </tr>
              ))}
            </tbody></table>
          ) : <p className="hint">No rewards set up yet.</p>}
          {canEditRate && (
            <div className="field-row" style={{ marginTop: 10 }}>
              <div className="field"><label>Reward name</label><input value={rewardName} onChange={(e) => setRewardName(e.target.value)} placeholder="e.g. RM5 off" /></div>
              <div className="field"><label>Points cost</label><input type="number" value={rewardCost} onChange={(e) => setRewardCost(e.target.value)} /></div>
              <div className="field"><label>Discount amount</label><input type="number" step="0.01" value={rewardDiscount} onChange={(e) => setRewardDiscount(e.target.value)} /></div>
              <div className="field" style={{ alignSelf: "flex-end" }}><button className="btn" type="button" onClick={addReward}>+ Add reward</button></div>
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function Loyalty() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="loyalty">
      <LoyaltyInner />
    </RequireAuth>
  );
}
