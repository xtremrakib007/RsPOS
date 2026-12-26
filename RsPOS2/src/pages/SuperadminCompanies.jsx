// SuperadminCompanies.jsx — the RsPOS operator's list of every company with
// its subscription: extend a trial, record a payment (paid until a date),
// suspend or reactivate. Payment itself happens outside the app for now
// (bank transfer / DuitNow / invoice) until a payment gateway is chosen;
// recording it here is what unlocks selling (src/lib/subscription.js and
// the canSell() check in firestore.rules).
import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, updateDoc, serverTimestamp, Timestamp } from "firebase/firestore";
import { RequireSuperAdmin } from "../components/RequireAuth.jsx";
import { SuperadminShell } from "../components/SuperadminShell.jsx";
import { db, auth } from "../firebase.js";
import { fmtDateOnly, downloadCsv, useToast } from "../lib/ui.jsx";
import { subscriptionState, PLANS as PLAN_LIST } from "../lib/subscription.js";

const PLANS = PLAN_LIST.map((p) => [p.id, `${p.name} (${p.note})`]);
const DAY = 86400000;
const STATE_CLASS = { active: "badge-ok", trial: "badge", grace: "badge-warn", expired: "badge-bad", suspended: "badge-bad" };

function CompaniesInner() {
  const toast = useToast();
  const [companies, setCompanies] = useState(null);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");

  useEffect(() => onSnapshot(collection(db, "companies"), (s) => setCompanies(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (e) => toast.err("Couldn't load companies: " + e.message)), [toast]);

  const rows = useMemo(() => (companies || []).map((c) => ({ c, st: subscriptionState(c) }))
    .filter(({ c, st }) => (filter === "all" || st.state === filter) && (!search || String(c.name || "").toLowerCase().includes(search.toLowerCase())))
    .sort((a, b) => (a.st.endsAt || 9e15) - (b.st.endsAt || 9e15)), [companies, filter, search]);

  async function setSub(c, patch, msg) {
    try {
      await updateDoc(doc(db, "companies", c.id), { subscription: { ...(c.subscription || {}), ...patch }, updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid });
      toast.ok(msg);
    } catch (e) { toast.err("Failed: " + e.message); }
  }
  const from = (c) => Math.max(Date.now(), subscriptionState(c).endsAt || 0);
  const extendTrial = (c) => setSub(c, { status: "trial", trialEndsAt: Timestamp.fromMillis(from(c) + 14 * DAY) }, `${c.name}: trial extended 14 days`);
  function recordPayment(c) {
    const months = Number(prompt(`Record payment for ${c.name}\nHow many months paid?`, "1"));
    if (!(months > 0)) return;
    const plan = prompt(`Plan: ${PLAN_LIST.map((p) => p.id).join(" / ")}`, c.subscription?.plan && c.subscription.plan !== "trial" ? c.subscription.plan : "starter");
    if (!plan) return;
    const start = c.subscription?.status === "active" ? from(c) : Date.now();
    const until = new Date(start); until.setMonth(until.getMonth() + months);
    setSub(c, { status: "active", plan: plan.trim().toLowerCase(), paidUntil: Timestamp.fromDate(until), lastPaymentAt: Timestamp.now(), lastPaymentMonths: months },
      `${c.name}: paid until ${fmtDateOnly(until)}`);
  }
  const suspend = (c) => { if (confirm(`Suspend ${c.name}? Their tills stop taking sales.`)) setSub(c, { status: "suspended", previousStatus: c.subscription?.status || "active" }, `${c.name} suspended`); };
  const reactivate = (c) => setSub(c, { status: c.subscription?.previousStatus && c.subscription.previousStatus !== "suspended" ? c.subscription.previousStatus : "active" }, `${c.name} reactivated`);

  return (
    <SuperadminShell title="Companies & plans">
      <div className="content">
        <div className="toolbar">
          <input placeholder="Search company…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter">
            {["all", "trial", "active", "grace", "expired", "suspended"].map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <div className="spacer"></div>
          <button className="btn" type="button" onClick={() => downloadCsv("companies.csv", ["Company", "Type", "Created", "Status", "Plan", "Ends", "Closure requested"],
            rows.map(({ c, st }) => [c.name, c.businessType || "", fmtDateOnly(c.createdAt || 0), st.state, c.subscription?.plan || "", st.endsAt ? fmtDateOnly(st.endsAt) : "", c.closureRequestedAt ? fmtDateOnly(c.closureRequestedAt) : ""]), toast)}>Export CSV</button>
        </div>
        <p className="hint">Online payments (Billplz / Stripe) update this list by themselves. Record bank transfer / DuitNow payments here after you receive them. Plans: {PLANS.map(([, l]) => l).join(" · ")}.</p>
        {!companies ? <p className="hint">Loading…</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Company</th><th>Status</th><th>Plan</th><th>Ends</th><th>Signed up</th><th></th></tr></thead>
            <tbody>{rows.map(({ c, st }) => (
              <tr key={c.id}>
                <td>{c.name}<div className="hint">{c.businessType || ""}{c.phone ? ` · ${c.phone}` : ""}{c.closureRequestedAt ? " · closure requested" : ""}</div></td>
                <td><span className={`badge ${STATE_CLASS[st.state] || ""}`}>{st.state}</span>{st.state === "grace" ? <div className="hint">{st.daysLeft} days grace left</div> : null}</td>
                <td>{c.subscription?.plan || "—"}{c.subscription?.billedBy === "platform" ? <div className="hint">billed with RsSmart plan ({c.platformCompany})</div> : c.subscription?.lastPaymentAt && !c.subscription?.lastPaymentMonths ? <div className="hint">paid online</div> : null}{c.subscription?.payUrl ? <div className="hint">payment due (Pay now shown)</div> : null}</td>
                <td>{st.endsAt ? fmtDateOnly(st.endsAt) : "—"}</td>
                <td>{c.createdAt ? fmtDateOnly(c.createdAt) : "—"}{c.createdVia === "signup" ? <div className="hint">self sign-up</div> : null}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  <button className="btn btn-sm" type="button" onClick={() => extendTrial(c)}>+14 days trial</button>{" "}
                  <button className="btn btn-sm btn-primary" type="button" onClick={() => recordPayment(c)}>Record payment</button>{" "}
                  {st.state === "suspended"
                    ? <button className="btn btn-sm" type="button" onClick={() => reactivate(c)}>Reactivate</button>
                    : <button className="btn btn-sm btn-ghost" type="button" onClick={() => suspend(c)}>Suspend</button>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </SuperadminShell>
  );
}

export default function SuperadminCompanies() {
  return <RequireSuperAdmin><CompaniesInner /></RequireSuperAdmin>;
}
