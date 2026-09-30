// Customers.jsx — ported from src/pages/customers.html + src/js/customers/customers.js.
// Full Customer Module: dashboard KPIs, Individual/Business customer types
// with the full field set, managed Customer Groups, filters, extended
// search, Credit Management (manual payment/adjustment against an
// append-only ledger, blacklisting), a tabbed Customer Profile, and Bulk
// Actions (export, import, change group, activate/deactivate, delete,
// print QR/barcode labels).
//
// Deliberately NOT duplicated here (already live elsewhere, same data):
// loyalty earn-rate/manual adjustment/top-points list -> Loyalty.jsx;
// company-wide "Top customers" -> Dashboard; Sales/Finance/Tax reporting
// -> Reports.jsx's own Customers tab.
import React, { useEffect, useMemo, useState } from "react";
import { serverTimestamp, writeBatch } from "firebase/firestore";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { recordCreditTransaction } from "../lib/credit.js";
import { Modal, useToast, fmtMoney, fmtDate, downloadCsv, debounce } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { db, storage } from "../firebase.js";
import { attachWedge, CameraScannerModal } from "../lib/barcode.jsx";
import { readSpreadsheetRows } from "../lib/spreadsheetImport.js";
import { printCustomerLabels, sendWhatsAppPaymentReminder } from "../lib/print.js";
import { creditStatus, RequestIncreaseModal } from "../lib/creditLimit.jsx";
import { PRICE_TIERS } from "../lib/pricing.js";
import { saleNet } from "../lib/saleMath.js";

const IMPORT_COLUMNS = ["type", "name", "phone", "email", "icNumber", "companyName", "regNo", "groupName", "creditLimit", "city", "state"];

function displayName(c) { return c.name || c.companyName || "Unnamed"; }
function groupNameOf(c, groups) {
  const g = groups.find((x) => x.id === c.groupId);
  return g ? g.name : (c.tier || "");
}
function nextCustomerCode(customers) {
  const max = customers.reduce((m, c) => {
    const n = /^C-(\d+)$/.exec(c.code || "");
    return n ? Math.max(m, parseInt(n[1], 10)) : m;
  }, 0);
  return `C-${String(max + 1).padStart(6, "0")}`;
}
function statusBadge(c) {
  if (c.blacklisted) return <span className="badge badge-bad">Blacklisted</span>;
  if (c.active === false) return <span className="badge badge-muted">Inactive</span>;
  return <span className="badge badge-ok">Active</span>;
}
function checkDuplicate(customers, payload, excludeId) {
  const phone = (payload.phone || payload.contactPhone || "").trim();
  const email = (payload.email || "").trim().toLowerCase();
  return customers.find((c) => {
    if (c.id === excludeId) return false;
    const cPhone = (c.phone || c.contactPhone || "").trim();
    const cEmail = (c.email || "").trim().toLowerCase();
    return (phone && cPhone && cPhone === phone) || (email && cEmail && cEmail === email);
  });
}

function KpiBar({ customers }) {
  const todayStart = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }, []);
  const total = customers.length;
  const newToday = customers.filter((c) => {
    const d = c.createdAt?.toDate ? c.createdAt.toDate() : (c.createdAt ? new Date(c.createdAt) : null);
    return d && d >= todayStart;
  }).length;
  const active = customers.filter((c) => c.active !== false && !c.blacklisted).length;
  const inactive = total - active;
  const creditCustomers = customers.filter((c) => c.isCreditCustomer);
  const totalOutstanding = creditCustomers.reduce((s, c) => s + Number(c.creditBalance || 0), 0);
  const loyaltyMembers = customers.filter((c) => Number(c.loyaltyPoints || 0) > 0).length;
  const totalPoints = customers.reduce((s, c) => s + Number(c.loyaltyPoints || 0), 0);

  const tiles = [
    ["Total customers", total, "mono"],
    ["New today", newToday, "mono"],
    ["Active", active, "mono"],
    ["Inactive", inactive, "mono"],
    ["Credit customers", creditCustomers.length, "mono"],
    ["Outstanding credit", fmtMoney(totalOutstanding), "money" + (totalOutstanding > 0 ? " text-danger" : "")],
    ["Loyalty members", loyaltyMembers, "mono"],
    ["Reward points", totalPoints.toLocaleString(), "mono"],
  ];
  return (
    <div className="grid grid-4" style={{ marginBottom: 16 }}>
      {tiles.map(([label, value, cls]) => (
        <div className="stat" key={label}><div className="stat-label">{label}</div><div className={`stat-value ${cls}`}>{value}</div></div>
      ))}
    </div>
  );
}

function FilterPills({ state, setState }) {
  const typeChips = [["all", "All types"], ["individual", "Individual"], ["business", "Business"]];
  return (
    <div className="pill-row" style={{ marginBottom: 8 }}>
      {typeChips.map(([v, label]) => (
        <button key={v} className={`pill ${state.type === v ? "active" : ""}`} type="button" onClick={() => setState((s) => ({ ...s, type: v }))}>{label}</button>
      ))}
      <button className={`pill ${state.creditOnly ? "active" : ""}`} type="button" onClick={() => setState((s) => ({ ...s, creditOnly: !s.creditOnly }))}>Credit customers</button>
      {["active", "inactive", "blacklisted", "all"].map((v) => (
        <button key={v} className={`pill ${state.activeState === v ? "active" : ""}`} type="button" onClick={() => setState((s) => ({ ...s, activeState: v }))}>{v === "all" ? "All statuses" : v.charAt(0).toUpperCase() + v.slice(1)}</button>
      ))}
    </div>
  );
}

function GroupsModal({ groups, setGroups, customers, isOwnerMgr, onLoadMoreGroups, groupsHasMore, loadingMoreGroups, onClose }) {
  const toast = useToast();
  const [newName, setNewName] = useState("");
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState(() => Object.fromEntries(groups.map((g) => [g.id, g.name])));

  async function rename(g) {
    const name = (drafts[g.id] || "").trim();
    if (!name || name === g.name) return;
    try {
      await TenantDB.updateDocById("customerGroups", g.id, { name });
      setGroups((gs) => gs.map((x) => (x.id === g.id ? { ...x, name } : x)));
      toast.ok("Group renamed");
    } catch (err) {
      toast.err("Rename failed: " + err.message);
      setDrafts((d) => ({ ...d, [g.id]: g.name }));
    }
  }

  async function removeGroup(g) {
    const inUse = customers.filter((c) => c.groupId === g.id).length;
    if (inUse && !confirm(`${inUse} customer(s) are in this group. Delete it anyway? They'll show as ungrouped.`)) return;
    try {
      await TenantDB.deleteDocById("customerGroups", g.id);
      setGroups((gs) => gs.filter((x) => x.id !== g.id));
      toast.ok("Group deleted");
    } catch (err) {
      toast.err("Delete failed: " + err.message);
    }
  }

  async function addGroup() {
    setError("");
    const name = newName.trim();
    if (!name) { setError("Group name is required."); return; }
    if (groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) { setError("A group with that name already exists."); return; }
    try {
      const id = await TenantDB.createDoc("customerGroups", { name });
      setGroups((gs) => [...gs, { id, name }]);
      setDrafts((d) => ({ ...d, [id]: name }));
      setNewName("");
      toast.ok("Group added");
    } catch (err) {
      setError("Failed: " + err.message);
    }
  }

  return (
    <Modal title="Customer groups" onClose={onClose}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
        {groups.length ? groups.map((g) => (
          <div className="field-row" key={g.id} style={{ alignItems: "center" }}>
            <div className="field" style={{ margin: 0, flex: 1 }}>
              <input value={drafts[g.id] ?? g.name} disabled={!isOwnerMgr}
                onChange={(e) => setDrafts((d) => ({ ...d, [g.id]: e.target.value }))}
                onBlur={() => rename(g)} />
            </div>
            <span className="hint" style={{ minWidth: 70 }}>{customers.filter((c) => c.groupId === g.id).length} members</span>
            {isOwnerMgr && <button className="btn btn-sm btn-ghost" type="button" onClick={() => removeGroup(g)}>Delete</button>}
          </div>
        )) : <p className="hint">No groups yet.</p>}
      </div>
      {groupsHasMore && <button className="btn btn-sm" type="button" disabled={loadingMoreGroups} onClick={onLoadMoreGroups}>{loadingMoreGroups ? "Loading…" : "Load more groups"}</button>}
      {isOwnerMgr ? (
        <>
          <div className="field-row" style={{ alignItems: "flex-end" }}>
            <div className="field" style={{ margin: 0, flex: 1 }}><label>New group name</label><input placeholder="e.g. Wholesale, VIP" value={newName} onChange={(e) => setNewName(e.target.value)} /></div>
            <button className="btn" type="button" onClick={addGroup}>Add</button>
          </div>
          {error && <div className="error-banner">{error}</div>}
        </>
      ) : <p className="hint">Only an owner or manager can edit groups.</p>}
    </Modal>
  );
}

// Payments / adjustments go through recordCreditTransaction (lib/credit.js):
// a transaction, because a POS credit sale can move the same balance at the
// same moment.
function CreditActionModal({ cust, kind, onClose }) {
  const toast = useToast();
  const isPayment = kind === "payment";
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    const amt = Number(amount || 0);
    if (!(amt > 0)) { setError("Enter an amount greater than zero."); return; }
    if (isPayment && amt > Number(cust.creditBalance || 0)) { setError("Payment can't exceed the outstanding balance."); return; }
    setSaving(true);
    try {
      await recordCreditTransaction(cust, { kind: isPayment ? "payment" : "adjustment", amount: amt, reason });
      toast.ok(isPayment ? "Payment recorded" : "Credit adjusted");
      onClose();
    } catch (err) {
      setError("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`${isPayment ? "Record payment" : "Adjust credit balance"} — ${displayName(cust)}`} onClose={onClose}>
      <p className="hint">Current outstanding balance: <strong className="money">{fmtMoney(cust.creditBalance || 0)}</strong> of a {fmtMoney(cust.creditLimit || 0)} limit.</p>
      <div className="field"><label>{isPayment ? "Payment amount" : "Adjustment amount"}</label>
        <input type="number" step="0.01" min="0.01" max={isPayment ? (cust.creditBalance || 0) : undefined} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      {!isPayment && <p className="hint">A positive adjustment increases the amount owed (e.g. a correction); to reduce it, use Record payment instead.</p>}
      <div className="field"><label>{isPayment ? "Reference / note" : "Reason"}</label><input placeholder={isPayment ? "e.g. Bank transfer ref" : "e.g. Billing correction"} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : (isPayment ? "Record payment" : "Apply adjustment")}</button>
    </Modal>
  );
}

function ProfileModal({ cust, groups, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const [tab, setTab] = useState("overview");
  const [sales, setSales] = useState([]);
  const [creditTx, setCreditTx] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [creditAction, setCreditAction] = useState(null); // "payment" | "adjustment" | null
  const [requestingIncrease, setRequestingIncrease] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, ct] = await Promise.all([
        TenantDB.listDocs("sales", [TenantDB.where("customerId", "==", cust.id), TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(50)]),
        cust.isCreditCustomer ? TenantDB.listDocs("creditTransactions", [TenantDB.where("customerId", "==", cust.id), TenantDB.orderBy("createdAt", "desc"), TenantDB.limit(50)]) : Promise.resolve([]),
      ]);
      if (cancelled) return;
      setSales(s); setCreditTx(ct); setLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [cust.id]);

  const totalSpend = sales.filter((s) => s.status === "completed").reduce((s, x) => s + saleNet(x), 0);
  const canRecordPayment = ["owner", "manager", "supervisor", "cashier", "sales_rep"].includes(session?.role);
  const canAdjustCredit = ["owner", "manager"].includes(session?.role);

  return (
    <Modal title={displayName(cust)} wide onClose={onClose}>
      <div className="tabs">
        <button className={`tab ${tab === "overview" ? "active" : ""}`} type="button" onClick={() => setTab("overview")}>Overview</button>
        <button className={`tab ${tab === "history" ? "active" : ""}`} type="button" onClick={() => setTab("history")}>Purchase history</button>
        {cust.isCreditCustomer && <button className={`tab ${tab === "credit" ? "active" : ""}`} type="button" onClick={() => setTab("credit")}>Credit ledger</button>}
      </div>
      {!loaded ? <p className="hint">Loading…</p> : (
        <>
          {tab === "overview" && (
            <>
              <div className="grid grid-3" style={{ marginBottom: 14 }}>
                <div className="stat"><div className="stat-label">Lifetime spend</div><div className="stat-value money">{fmtMoney(totalSpend)}</div></div>
                <div className="stat"><div className="stat-label">Orders</div><div className="stat-value mono">{sales.length}</div></div>
                <div className="stat"><div className="stat-label">Loyalty points</div><div className="stat-value mono">{cust.loyaltyPoints ?? 0}</div></div>
              </div>
              <div className="grid grid-2">
                <div>
                  <h3 style={{ marginTop: 0 }}>Details</h3>
                  <div style={{ fontSize: 13, lineHeight: 1.9 }}>
                    <div><span className="text-muted">Code</span> <span className="mono">{cust.code || "—"}</span></div>
                    <div><span className="text-muted">Type</span> {cust.type === "business" ? "Business" : "Individual"}</div>
                    <div><span className="text-muted">Phone</span> {cust.phone || cust.contactPhone || "—"}</div>
                    <div><span className="text-muted">Email</span> {cust.email || "—"}</div>
                    <div><span className="text-muted">Group</span> {groupNameOf(cust, groups) || "—"}</div>
                    <div><span className="text-muted">Status</span> {statusBadge(cust)}</div>
                    {cust.remarks && <div><span className="text-muted">Remarks</span> {cust.remarks}</div>}
                  </div>
                </div>
                <div>
                  <h3 style={{ marginTop: 0 }}>Credit</h3>
                  {cust.isCreditCustomer ? (
                    <>
                      <div style={{ fontSize: 13, lineHeight: 1.9 }}>
                        <div><span className="text-muted">Limit</span> <strong className="money">{fmtMoney(cust.creditLimit || 0)}</strong></div>
                        <div><span className="text-muted">Outstanding</span> <strong className={`money ${Number(cust.creditBalance || 0) > 0 ? "text-danger" : ""}`}>{fmtMoney(cust.creditBalance || 0)}</strong></div>
                        <div><span className="text-muted">Terms</span> {cust.paymentTerms || "—"}</div>
                      </div>
                      {creditStatus(cust).nearLimit && (
                        <p className={creditStatus(cust).atLimit ? "text-danger" : "text-warn"} style={{ fontSize: 12.5, marginTop: 6 }}>
                          {creditStatus(cust).atLimit ? "At their credit limit." : "Close to their credit limit."}
                        </p>
                      )}
                      <div style={{ marginTop: 10, display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {canRecordPayment && (
                          <button className="btn btn-sm" type="button" onClick={() => setCreditAction("payment")}>Record payment</button>
                        )}
                        {canAdjustCredit && (
                          <button className="btn btn-sm btn-ghost" type="button" onClick={() => setCreditAction("adjustment")}>Adjust</button>
                        )}
                        {!canAdjustCredit && ["cashier", "sales_rep"].includes(session?.role) && (
                          <button className="btn btn-sm" type="button" onClick={() => setRequestingIncrease(true)}>Request higher limit</button>
                        )}
                        {Number(cust.creditBalance || 0) > 0 && (
                          <button className="btn btn-sm btn-ghost" type="button" onClick={() => {
                            const ok = sendWhatsAppPaymentReminder(cust, { companyName: session?.companyName });
                            if (!ok) toast.err("No phone number on file for this customer.");
                          }}>Send payment reminder (WhatsApp)</button>
                        )}
                      </div>
                    </>
                  ) : <p className="hint">Not a credit customer.</p>}
                </div>
              </div>
            </>
          )}
          {tab === "history" && (
            sales.length ? (
              <div className="table-wrap"><table>
                <thead><tr><th>Date</th><th>Items</th><th className="num">Total</th><th>Status</th></tr></thead>
                <tbody>
                  {sales.map((s) => (
                    <tr key={s.id}><td>{fmtDate(s.createdAt)}</td><td>{(s.lines || []).length}</td><td className="num money">{fmtMoney(s.total)}</td>
                      <td><span className={`badge ${s.status === "completed" ? "badge-ok" : s.status === "refunded" ? "badge-bad" : "badge-muted"}`}>{s.status}</span></td></tr>
                  ))}
                </tbody>
              </table></div>
            ) : <div className="empty-state"><h3>No purchases yet</h3></div>
          )}
          {tab === "credit" && (
            !cust.isCreditCustomer ? <p className="hint">Not a credit customer.</p>
            : creditTx.length ? (
              <div className="table-wrap"><table>
                <thead><tr><th>Date</th><th>Type</th><th className="num">Amount</th><th>Note</th></tr></thead>
                <tbody>
                  {creditTx.map((t) => (
                    <tr key={t.id}><td>{fmtDate(t.createdAt)}</td>
                      <td><span className={`badge ${t.kind === "payment" ? "badge-ok" : "badge-warn"}`}>{t.kind === "payment" ? "Payment" : "Adjustment"}</span></td>
                      <td className="num money">{fmtMoney(t.amount)}</td><td>{t.reason || ""}</td></tr>
                  ))}
                </tbody>
              </table></div>
            ) : <div className="empty-state"><h3>No credit transactions yet</h3></div>
          )}
        </>
      )}
      {creditAction && <CreditActionModal cust={cust} kind={creditAction} onClose={() => setCreditAction(null)} />}
      {requestingIncrease && <RequestIncreaseModal customer={cust} onClose={() => setRequestingIncrease(false)} />}
    </Modal>
  );
}

const GENDERS = ["", "Male", "Female", "Other"];
const MARITAL_STATUSES = ["", "Single", "Married", "Divorced", "Widowed"];
const PAYMENT_PREFS = ["", "Cash", "Card", "E-wallet", "Credit"];

function PriceOverridesEditor({ overrides, setOverrides }) {
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [productMap, setProductMap] = useState({});
  const searchRequest = React.useRef(0);

  // Load only products already referenced by this customer's negotiated prices.
  // This preserves existing overrides without loading the entire product catalog.
  React.useEffect(() => {
    let cancelled = false;
    const ids = Object.keys(overrides || {});
    if (!ids.length) { setProductMap({}); return undefined; }
    Promise.all(ids.map((id) => TenantDB.getDocById("products", id).catch(() => null))).then((rows) => {
      if (cancelled) return;
      setProductMap((current) => {
        const next = { ...current };
        rows.forEach((p) => { if (p) next[p.id] = p; });
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [overrides]);

  async function onSearchChange(e) {
    const term = e.target.value;
    setSearch(term);
    if (!term.trim()) { setHits([]); setShowDropdown(false); return; }
    const requestId = ++searchRequest.current;
    setShowDropdown(true);
    try {
      const [nameHits, skuHits] = await Promise.all([
        TenantDB.prefixLookup("products", "name", term.trim(), 10),
        TenantDB.prefixLookup("products", "sku", term.trim(), 10),
      ]);
      if (requestId !== searchRequest.current) return;
      const merged = new Map([...nameHits, ...skuHits].map((p) => [p.id, p]));
      setHits(Array.from(merged.values()).filter((p) => !overrides[p.id]).slice(0, 6));
    } catch {
      if (requestId === searchRequest.current) setHits([]);
    }
  }

  function addOverride(p) {
    setProductMap((m) => ({ ...m, [p.id]: p }));
    setOverrides((o) => ({ ...o, [p.id]: Number(p.price) }));
    setSearch(""); setHits([]); setShowDropdown(false);
  }
  function setPrice(id, value) {
    setOverrides((o) => ({ ...o, [id]: value }));
  }
  function removeOverride(id) {
    setOverrides((o) => { const next = { ...o }; delete next[id]; return next; });
    setProductMap((m) => { const next = { ...m }; delete next[id]; return next; });
  }

  const rows = Object.keys(overrides || {}).map((id) => ({ id, product: productMap[id] })).filter((r) => r.product);

  return (
    <div>
      <div className="field" style={{ position: "relative" }}>
        <label>Negotiated price for a specific product <span className="hint">— wins over both retail and wholesale, for this customer only</span></label>
        <input className="search-input mono" placeholder="Search product to add an override…" autoComplete="off" value={search} onChange={onSearchChange} />
        {showDropdown && (
          <div className="search-dropdown">
            {hits.length ? hits.map((p) => (
              <div className="search-dropdown-item" key={p.id} onClick={() => addOverride(p)}>
                <div className="sdi-main"><div className="sdi-name">{p.name}</div><div className="sdi-meta">{p.sku || ""}</div></div>
                <div className="sdi-side money">{fmtMoney(p.price)}</div>
              </div>
            )) : <div className="search-dropdown-empty">No matching products.</div>}
          </div>
        )}
      </div>
      {rows.length > 0 && (
        <div className="table-wrap"><table>
          <thead><tr><th>Product</th><th>Usual price</th><th className="num">Negotiated price</th><th></th></tr></thead>
          <tbody>
            {rows.map(({ id, product }) => (
              <tr key={id}>
                <td>{product.name}</td>
                <td className="num money">{fmtMoney(product.price)}</td>
                <td className="num"><input type="number" step="0.01" style={{ width: 90 }} value={overrides[id]} onChange={(e) => setPrice(id, e.target.value)} /></td>
                <td><button className="btn btn-sm btn-ghost" type="button" onClick={() => removeOverride(id)}>&times;</button></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </div>
  );
}

function CustomerEditor({ cust, customers, groups, branches, groupsHasMore, branchesHasMore, onLoadMoreGroups, onLoadMoreBranches, onClose }) {
  const toast = useToast();
  const { session } = useSession();
  const isNew = !cust;
  const [type, setType] = useState(cust?.type || "individual");
  const isBusiness = type === "business";

  // Shared fields
  const [name, setName] = useState(cust?.name || "");
  const [phone, setPhone] = useState(cust?.phone || "");
  const [altPhone, setAltPhone] = useState(cust?.altPhone || "");
  const [email, setEmail] = useState(cust?.email || "");
  const [groupId, setGroupId] = useState(cust?.groupId || "");
  const [preferredBranchId, setPreferredBranchId] = useState(cust?.preferredBranchId || "");
  const [preferredPayment, setPreferredPayment] = useState(cust?.preferredPayment || "");
  const [isCreditCustomer, setIsCreditCustomer] = useState(!!cust?.isCreditCustomer);
  const [creditLimit, setCreditLimit] = useState(cust?.creditLimit ?? 0);
  const [paymentTerms, setPaymentTerms] = useState(cust?.paymentTerms || "");
  const [termsDays, setTermsDays] = useState(cust?.termsDays ?? "");
  const [priceTier, setPriceTier] = useState(cust?.priceTier || "retail");
  const [negotiatedPrices, setNegotiatedPrices] = useState(cust?.negotiatedPrices || {});
  const [qrCode, setQrCode] = useState(cust?.qrCode || "");
  const [whatsapp, setWhatsapp] = useState(cust?.whatsapp || "");
  const [remarks, setRemarks] = useState(cust?.remarks || "");
  const [marketingConsent, setMarketingConsent] = useState(!!cust?.marketingConsent);
  const [active, setActive] = useState(cust?.active !== false);
  const [blacklisted, setBlacklisted] = useState(!!cust?.blacklisted);
  const [photoUrl, setPhotoUrl] = useState(cust?.photoUrl || null);
  const [pendingPhotoFile, setPendingPhotoFile] = useState(null);
  const [showScanner, setShowScanner] = useState(false);

  // Individual-only
  const [icNumber, setIcNumber] = useState(cust?.icNumber || "");
  const [dob, setDob] = useState(cust?.dob || "");
  const [gender, setGender] = useState(cust?.gender || "");
  const [maritalStatus, setMaritalStatus] = useState(cust?.maritalStatus || "");
  const [nationality, setNationality] = useState(cust?.nationality || "");
  const [occupation, setOccupation] = useState(cust?.occupation || "");
  const [emName, setEmName] = useState(cust?.emergency?.name || "");
  const [emRel, setEmRel] = useState(cust?.emergency?.relationship || "");
  const [emPhone, setEmPhone] = useState(cust?.emergency?.phone || "");
  const [addr1, setAddr1] = useState(cust?.address?.line1 || "");
  const [addr2, setAddr2] = useState(cust?.address?.line2 || "");
  const [city, setCity] = useState(cust?.address?.city || "");
  const [addrState, setAddrState] = useState(cust?.address?.state || "");
  const [postcode, setPostcode] = useState(cust?.address?.postcode || "");
  const [country, setCountry] = useState(cust?.address?.country || "Malaysia");

  // Business-only
  const [regNo, setRegNo] = useState(cust?.regNo || "");
  const [sstNo, setSstNo] = useState(cust?.sstNo || "");
  const [contactPerson, setContactPerson] = useState(cust?.contactPerson || "");
  const [contactPhone, setContactPhone] = useState(cust?.contactPhone || "");
  const [companyAddress, setCompanyAddress] = useState(cust?.companyAddress || "");
  const [billingAddress, setBillingAddress] = useState(cust?.billingAddress || "");
  const [shippingAddress, setShippingAddress] = useState(cust?.shippingAddress || "");

  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const qrInputRef = React.useRef(null);
  React.useEffect(() => attachWedge(qrInputRef.current, setQrCode), []);

  async function save() {
    setError("");
    const payload = {
      type,
      name: name.trim(),
      phone: phone.trim(), altPhone: altPhone.trim(), email: email.trim(),
      groupId: groupId || null, preferredBranchId: preferredBranchId || null, preferredPayment: preferredPayment || "",
      isCreditCustomer, creditLimit: Number(creditLimit || 0), paymentTerms: paymentTerms.trim(),
      termsDays: termsDays === "" ? null : Math.max(0, Math.round(Number(termsDays) || 0)),
      priceTier,
      negotiatedPrices: Object.fromEntries(Object.entries(negotiatedPrices).map(([id, v]) => [id, Number(v) || 0])),
      qrCode: qrCode.trim(), whatsapp: whatsapp.trim(), remarks: remarks.trim(),
      marketingConsent, active, blacklisted,
    };
    if (isBusiness) {
      Object.assign(payload, {
        regNo: regNo.trim(), sstNo: sstNo.trim(),
        contactPerson: contactPerson.trim(), contactPhone: contactPhone.trim(),
        companyAddress: companyAddress.trim(), billingAddress: billingAddress.trim(), shippingAddress: shippingAddress.trim(),
      });
    } else {
      Object.assign(payload, {
        icNumber: icNumber.trim(), dob, gender, maritalStatus,
        nationality: nationality.trim(), occupation: occupation.trim(),
        emergency: { name: emName.trim(), relationship: emRel.trim(), phone: emPhone.trim() },
        address: { line1: addr1.trim(), line2: addr2.trim(), city: city.trim(), state: addrState.trim(), postcode: postcode.trim(), country: country.trim() },
      });
    }

    if (!payload.name) { setError(`${isBusiness ? "Company" : "Full"} name is required.`); return; }
    if (!isBusiness && !payload.phone) { setError("Mobile number is required."); return; }
    const dupe = checkDuplicate(customers, payload, cust?.id);
    if (dupe) { setError(`This phone or email already belongs to "${displayName(dupe)}".`); return; }
    // Unchecking "Credit customer" while a balance is still owed would hide
    // that debt from both the table and the KPI (which filter on
    // isCreditCustomer) without actually clearing it in Firestore. Require
    // the balance to be settled via Record payment first.
    if (!payload.isCreditCustomer && cust && Number(cust.creditBalance || 0) > 0) {
      setError(`Can't turn off Credit customer with an outstanding balance of ${fmtMoney(cust.creditBalance)}. Record the payment first, then update this.`);
      return;
    }

    setSaving(true);
    try {
      let id = cust?.id;
      if (isNew) {
        payload.code = nextCustomerCode(customers);
        // Auto-issue a scannable QR/barcode for every new customer so
        // lookup-by-scan works out of the box, even if staff never scan in
        // an existing physical card. A manually scanned/typed code above
        // still wins — this only fills the gap when that field was left
        // blank.
        if (!payload.qrCode) payload.qrCode = payload.code;
        payload.loyaltyPoints = 0;
        payload.creditBalance = 0;
        id = await TenantDB.createDoc("customers", payload);
      } else {
        await TenantDB.updateDocById("customers", id, payload);
      }
      if (pendingPhotoFile) {
        const path = `companies/${session.companyId}/customers/${id}/photo.jpg`;
        const r = storageRef(storage, path);
        await uploadBytes(r, pendingPhotoFile, { contentType: pendingPhotoFile.type });
        const url = await getDownloadURL(r);
        await TenantDB.updateDocById("customers", id, { photoUrl: url });
      }
      toast.ok(`Customer ${isNew ? "created" : "updated"}`);
      onClose();
    } catch (err) {
      setError("Save failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={isNew ? "Add customer" : `Edit ${displayName(cust)}`} wide onClose={onClose}>
      <div className="field"><label>Customer type</label>
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="individual">Individual</option>
          <option value="business">Business</option>
        </select>
      </div>

      {isBusiness ? (
        <>
          <div className="field-row">
            <div className="field"><label>Company name *</label><input value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div className="field"><label>Registration no.</label><input className="mono" value={regNo} onChange={(e) => setRegNo(e.target.value)} /></div>
          </div>
          <div className="field-row"><div className="field"><label>SST no.</label><input className="mono" value={sstNo} onChange={(e) => setSstNo(e.target.value)} /></div></div>
          <h3 style={{ marginTop: 16 }}>Contact person</h3>
          <div className="field-row">
            <div className="field"><label>Name</label><input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} /></div>
            <div className="field"><label>Phone</label><input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} /></div>
          </div>
          <h3 style={{ marginTop: 16 }}>Company address</h3>
          <div className="field"><input value={companyAddress} placeholder="Registered address" onChange={(e) => setCompanyAddress(e.target.value)} /></div>
          <div className="field-row">
            <div className="field"><label>Billing address</label><input value={billingAddress} onChange={(e) => setBillingAddress(e.target.value)} /></div>
            <div className="field"><label>Shipping address</label><input value={shippingAddress} onChange={(e) => setShippingAddress(e.target.value)} /></div>
          </div>
        </>
      ) : (
        <>
          <div className="field-row">
            <div className="field"><label>Full name *</label><input value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div className="field"><label>IC / Passport no.</label><input className="mono" value={icNumber} onChange={(e) => setIcNumber(e.target.value)} /></div>
          </div>
          <div className="field-row">
            <div className="field"><label>Date of birth</label><input type="date" value={dob} onChange={(e) => setDob(e.target.value)} /></div>
            <div className="field"><label>Gender</label>
              <select value={gender} onChange={(e) => setGender(e.target.value)}>{GENDERS.map((g) => <option key={g} value={g}>{g || "—"}</option>)}</select>
            </div>
            <div className="field"><label>Marital status</label>
              <select value={maritalStatus} onChange={(e) => setMaritalStatus(e.target.value)}>{MARITAL_STATUSES.map((g) => <option key={g} value={g}>{g || "—"}</option>)}</select>
            </div>
          </div>
          <div className="field-row">
            <div className="field"><label>Nationality</label><input value={nationality} onChange={(e) => setNationality(e.target.value)} /></div>
            <div className="field"><label>Occupation</label><input value={occupation} onChange={(e) => setOccupation(e.target.value)} /></div>
          </div>
          <h3 style={{ marginTop: 16 }}>Emergency contact</h3>
          <div className="field-row">
            <div className="field"><label>Name</label><input value={emName} onChange={(e) => setEmName(e.target.value)} /></div>
            <div className="field"><label>Relationship</label><input value={emRel} onChange={(e) => setEmRel(e.target.value)} /></div>
            <div className="field"><label>Phone</label><input value={emPhone} onChange={(e) => setEmPhone(e.target.value)} /></div>
          </div>
        </>
      )}

      <div className="field-row">
        <div className="field"><label>{isBusiness ? "General phone" : "Mobile number *"}</label><input value={phone} required={!isBusiness} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="field"><label>Alternate phone</label><input value={altPhone} onChange={(e) => setAltPhone(e.target.value)} /></div>
        <div className="field"><label>Email</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      </div>

      {!isBusiness && (
        <>
          <h3 style={{ marginTop: 16 }}>Address</h3>
          <div className="field"><input value={addr1} placeholder="Address line 1" onChange={(e) => setAddr1(e.target.value)} /></div>
          <div className="field"><input value={addr2} placeholder="Address line 2" onChange={(e) => setAddr2(e.target.value)} /></div>
          <div className="field-row">
            <div className="field"><label>City</label><input value={city} onChange={(e) => setCity(e.target.value)} /></div>
            <div className="field"><label>State</label><input value={addrState} onChange={(e) => setAddrState(e.target.value)} /></div>
            <div className="field"><label>Postcode</label><input value={postcode} onChange={(e) => setPostcode(e.target.value)} /></div>
          </div>
          <div className="field"><label>Country</label><input value={country} onChange={(e) => setCountry(e.target.value)} /></div>
        </>
      )}

      <h3 style={{ marginTop: 16 }}>Loyalty &amp; group</h3>
      <div className="field-row">
        <div className="field"><label>Customer group</label>
          <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
            <option value="">— No group —</option>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {groupsHasMore && <button className="btn btn-sm" type="button" style={{ marginTop: 6 }} onClick={onLoadMoreGroups}>Load more groups</button>}
        </div>
        <div className="field"><label>Preferred branch</label>
          <select value={preferredBranchId} onChange={(e) => setPreferredBranchId(e.target.value)}>
            <option value="">—</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          {branchesHasMore && <button className="btn btn-sm" type="button" style={{ marginTop: 6 }} onClick={onLoadMoreBranches}>Load more branches</button>}
        </div>
        <div className="field"><label>Preferred payment</label>
          <select value={preferredPayment} onChange={(e) => setPreferredPayment(e.target.value)}>{PAYMENT_PREFS.map((p) => <option key={p} value={p}>{p || "—"}</option>)}</select>
        </div>
      </div>

      <h3 style={{ marginTop: 16 }}>Credit</h3>
      <div className="checkbox-row"><input type="checkbox" id="c-iscredit" checked={isCreditCustomer} onChange={(e) => setIsCreditCustomer(e.target.checked)} /><label htmlFor="c-iscredit" style={{ margin: 0 }}>Credit customer</label></div>
      <div className="field-row">
        <div className="field"><label>Credit limit</label><input type="number" step="0.01" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} /></div>
        <div className="field"><label>Payment terms</label><input placeholder="e.g. Net 30" value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value)} /></div>
        <div className="field"><label>Credit days <span className="hint">— invoice due date; blank = from terms</span></label><input type="number" min="0" step="1" placeholder="30" value={termsDays} onChange={(e) => setTermsDays(e.target.value)} /></div>
      </div>

      <h3 style={{ marginTop: 16 }}>Pricing</h3>
      <div className="field-row">
        <div className="field"><label>Price level <span className="hint">— Member / Wholesale / Dealer pay that price where a product has one set</span></label>
          <select value={priceTier} onChange={(e) => setPriceTier(e.target.value)}>
            {PRICE_TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
      </div>
      <PriceOverridesEditor overrides={negotiatedPrices} setOverrides={setNegotiatedPrices} />

      <h3 style={{ marginTop: 16 }}>Identification &amp; contact</h3>
      <div className="field-row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label>QR / barcode <span className="hint">(scan lookup at checkout)</span></label><input ref={qrInputRef} className="mono" placeholder={isNew ? "Leave blank to auto-generate on save…" : "Scan or type…"} autoComplete="off" value={qrCode} onChange={(e) => setQrCode(e.target.value)} /></div>
        <button className="btn" type="button" style={{ marginBottom: 14 }} onClick={() => setShowScanner(true)}>&#128247; Scan</button>
      </div>
      <div className="field-row"><div className="field"><label>WhatsApp number</label><input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} /></div></div>
      <div className="field">
        <label>Photo</label>
        <input type="file" accept="image/*" onChange={(e) => setPendingPhotoFile(e.target.files[0] || null)} />
        <div style={{ marginTop: 8 }}>
          {pendingPhotoFile ? <span className="hint">{pendingPhotoFile.name} — will upload on save</span>
            : photoUrl ? <img src={photoUrl} style={{ width: 56, height: 56, objectFit: "cover", borderRadius: "50%", border: "1px solid var(--line)" }} alt="" /> : null}
        </div>
      </div>
      <div className="field"><label>Remarks</label><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></div>
      <div className="checkbox-row"><input type="checkbox" id="c-marketing" checked={marketingConsent} onChange={(e) => setMarketingConsent(e.target.checked)} /><label htmlFor="c-marketing" style={{ margin: 0 }}>Consents to marketing communications</label></div>
      <div className="field-row" style={{ alignItems: "center" }}>
        <div className="checkbox-row" style={{ margin: 0 }}><input type="checkbox" id="c-active" checked={active} onChange={(e) => setActive(e.target.checked)} /><label htmlFor="c-active" style={{ margin: 0 }}>Active</label></div>
        <div className="checkbox-row" style={{ margin: 0 }}><input type="checkbox" id="c-blacklisted" checked={blacklisted} onChange={(e) => setBlacklisted(e.target.checked)} /><label htmlFor="c-blacklisted" style={{ margin: 0 }}>Blacklisted</label></div>
      </div>

      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : (isNew ? "Create customer" : "Save changes")}</button>
      {showScanner && <CameraScannerModal onScan={(code) => { setQrCode(code); toast.ok(`Scanned ${code}`); setShowScanner(false); }} onClose={() => setShowScanner(false)} />}
    </Modal>
  );
}

function downloadImportTemplate(toast) {
  downloadCsv("customers-import-template.csv", IMPORT_COLUMNS, [
    ["individual", "Ahmad bin Ali", "0123456789", "ahmad@example.com", "", "", "", "Retail", "0", "Kuala Lumpur", "Selangor"],
    ["business", "", "", "info@abctrading.com", "", "ABC Trading Sdn Bhd", "202301012345", "Wholesale", "5000", "Johor Bahru", "Johor"],
  ], toast);
}

function mapImportRow(raw, rowNum, groups) {
  const get = (key) => {
    const foundKey = Object.keys(raw).find((k) => k.trim().toLowerCase() === key.toLowerCase());
    return foundKey ? String(raw[foundKey]).trim() : "";
  };
  const type = get("type").toLowerCase() === "business" ? "business" : "individual";
  const name = type === "business" ? get("companyName") : get("name");
  const errors = [];
  if (!name) errors.push(`missing ${type === "business" ? "companyName" : "name"}`);
  if (type === "individual" && !get("phone")) errors.push("missing phone");

  const groupNameRaw = get("groupName");
  const group = groupNameRaw ? groups.find((g) => g.name.toLowerCase() === groupNameRaw.toLowerCase()) : null;

  const docBase = {
    type, name,
    phone: get("phone"),
    email: get("email"),
    groupId: group?.id || null,
    creditLimit: Number(get("creditLimit") || 0),
    isCreditCustomer: Number(get("creditLimit") || 0) > 0,
    address: { city: get("city"), state: get("state") },
    loyaltyPoints: 0,
    creditBalance: 0,
    active: true,
  };
  if (type === "business") { docBase.companyName = name; docBase.regNo = get("regNo"); }
  else { docBase.icNumber = get("icNumber"); }

  return { rowNum, errors, name, doc: docBase, groupUnmatched: !!groupNameRaw && !group };
}

async function bulkCreateCustomers(rows, customers) {
  const s = Session.get();
  const CHUNK = 400;
  let created = 0;
  let nextCodeNum = customers.reduce((m, c) => { const n = /^C-(\d+)$/.exec(c.code || ""); return n ? Math.max(m, parseInt(n[1], 10)) : m; }, 0) + 1;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const batch = writeBatch(db);
    for (const row of chunk) {
      const ref = TenantDB.doc(TenantDB.collection("customers"));
      batch.set(ref, {
        ...row.doc, code: `C-${String(nextCodeNum++).padStart(6, "0")}`,
        companyId: s.companyId,
        createdAt: serverTimestamp(), createdBy: s.uid,
        updatedAt: serverTimestamp(), updatedBy: s.uid,
      });
    }
    await batch.commit();
    created += chunk.length;
  }
  await TenantDB.createDoc("activityLogs", {
    action: "bulk_import", collectionPath: "customers", count: created,
    performedBy: s.uid, performedByName: s.name,
  }).catch((e) => console.warn("bulk import audit log failed", e));
  return created;
}

function ImportModal({ groups, customers, onClose }) {
  const toast = useToast();
  const [parsedRows, setParsedRows] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [importing, setImporting] = useState(false);

  async function onFileChange(e) {
    const file = e.target.files[0];
    if (!file) return;
    setError("");
    setPreview({ loading: true });
    try {
      const { rows } = await readSpreadsheetRows(file);
      if (!rows.length) throw new Error("No rows found in that file.");
      const mapped = rows.map((r, i) => mapImportRow(r, i + 2, groups));
      setParsedRows(mapped);
      const bad = mapped.filter((r) => r.errors.length);
      const good = mapped.filter((r) => !r.errors.length);
      const unmatchedGroups = good.filter((r) => r.groupUnmatched).length;
      const possibleDupes = good.filter((r) => checkDuplicate(customers, r.doc, null)).length;
      setPreview({ good, bad, unmatchedGroups, possibleDupes });
    } catch (err) {
      setError("Couldn't read that file: " + err.message);
      setPreview(null);
    }
  }

  async function doImport() {
    const good = preview?.good || [];
    if (!good.length) return;
    setImporting(true);
    try {
      const count = await bulkCreateCustomers(good, customers);
      toast.ok(`Imported ${count} customer${count === 1 ? "" : "s"}`);
      onClose();
    } catch (err) {
      setError("Import failed: " + err.message);
      setImporting(false);
    }
  }

  const good = preview?.good || [];
  const bad = preview?.bad || [];

  return (
    <Modal title="Import customers" wide onClose={onClose}>
      <p className="hint">Upload a .csv or Excel file. Columns: <span className="mono">{IMPORT_COLUMNS.join(", ")}</span> — <strong>type</strong> + <strong>name</strong> (individual) or <strong>companyName</strong> (business) are required, plus <strong>phone</strong> for individuals.{" "}
        <a href="#" onClick={(e) => { e.preventDefault(); downloadImportTemplate(toast); }}>Download a template</a>.</p>
      <div className="field"><input type="file" accept=".csv,.xlsx,.xls" onChange={onFileChange} /></div>
      {preview?.loading && <p className="hint">Reading file…</p>}
      {preview && !preview.loading && (
        <>
          <p>{good.length} of {parsedRows.length} rows look ready to import.{preview.unmatchedGroups ? ` ${preview.unmatchedGroups} row(s) named a group that doesn't match an existing one — they'll import ungrouped.` : ""}</p>
          {preview.possibleDupes > 0 && (
            <div className="error-banner" style={{ position: "static", marginBottom: 10 }}>{preview.possibleDupes} row(s) share a phone or email with an existing customer and will import as separate, duplicate records.</div>
          )}
          {bad.length > 0 && (
            <div className="error-banner" style={{ position: "static", marginBottom: 10 }}>{bad.length} row(s) will be skipped: {bad.slice(0, 8).map((r) => `row ${r.rowNum} (${r.errors.join(", ")})`).join("; ")}{bad.length > 8 ? "…" : ""}</div>
          )}
          <div className="table-wrap" style={{ maxHeight: 240, overflow: "auto" }}><table>
            <thead><tr><th>Type</th><th>Name</th><th>Phone</th><th className="num">Credit limit</th></tr></thead>
            <tbody>
              {good.slice(0, 50).map((r, i) => (
                <tr key={i}><td>{r.doc.type}</td><td>{r.doc.name}</td><td className="mono">{r.doc.phone || ""}</td><td className="num money">{fmtMoney(r.doc.creditLimit)}</td></tr>
              ))}
            </tbody>
          </table></div>
          {good.length > 50 && <p className="hint">…and {good.length - 50} more.</p>}
        </>
      )}
      {error && <div className="error-banner">{error}</div>}
      <button className="btn btn-primary btn-block" type="button" disabled={!good.length || importing} onClick={doImport}>
        {importing ? "Importing…" : !preview ? "Choose a file first" : !good.length ? "No valid rows to import" : `Import ${good.length} customer${good.length === 1 ? "" : "s"}`}
      </button>
    </Modal>
  );
}

function BulkBar({ n, visibleCount, onExport, onGroup, onActivate, onDeactivate, onLabels, onDelete, onClear }) {
  if (!n) return null;
  return (
    <div className="bulk-bar">
      <span>{n} of {visibleCount} selected</span>
      <div className="spacer"></div>
      <button className="btn btn-sm" type="button" onClick={onExport}>Export</button>
      <button className="btn btn-sm" type="button" onClick={onGroup}>Change group</button>
      <button className="btn btn-sm" type="button" onClick={onActivate}>Activate</button>
      <button className="btn btn-sm" type="button" onClick={onDeactivate}>Deactivate</button>
      <button className="btn btn-sm" type="button" onClick={onLabels}>Print QR labels</button>
      <button className="btn btn-sm btn-ghost" type="button" onClick={onDelete}>Delete</button>
      <button className="btn btn-sm btn-ghost" type="button" onClick={onClear}>Clear</button>
    </div>
  );
}

function ChangeGroupModal({ rows, groups, onClose }) {
  const toast = useToast();
  const [groupId, setGroupId] = useState("");
  const [saving, setSaving] = useState(false);

  async function apply() {
    setSaving(true);
    try {
      await Promise.all(rows.map((c) => TenantDB.updateDocById("customers", c.id, { groupId: groupId || null })));
      toast.ok(`Group updated for ${rows.length} customer(s)`);
      onClose();
    } catch (err) {
      toast.err("Failed: " + err.message);
      setSaving(false);
    }
  }

  return (
    <Modal title={`Change group for ${rows.length} customer(s)`} onClose={onClose}>
      <div className="field"><label>Move to group</label>
        <select value={groupId} onChange={(e) => setGroupId(e.target.value)}>
          <option value="">— No group —</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={apply}>{saving ? "Applying…" : `Apply to ${rows.length} customer(s)`}</button>
    </Modal>
  );
}

function CustomersInner() {
  const toast = useToast();
  const { session } = useSession();
  const [customers, setCustomers] = useState([]);
  const [pageCursor, setPageCursor] = useState(null);
  const [cursorHistory, setCursorHistory] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingPage, setLoadingPage] = useState(true);
  const [groups, setGroups] = useState([]);
  const [groupsCursor, setGroupsCursor] = useState(null);
  const [groupsHasMore, setGroupsHasMore] = useState(false);
  const [loadingMoreGroups, setLoadingMoreGroups] = useState(false);
  const [branches, setBranches] = useState([]);
  const [branchesCursor, setBranchesCursor] = useState(null);
  const [branchesHasMore, setBranchesHasMore] = useState(false);
  const [loadingMoreBranches, setLoadingMoreBranches] = useState(false);
  const [filters, setFilters] = useState({ type: "all", groupId: "all", creditOnly: false, activeState: "active" });
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, cust = edit
  const [showGroups, setShowGroups] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showChangeGroup, setShowChangeGroup] = useState(false);
  const [profileCust, setProfileCust] = useState(null);
  const [showListScanner, setShowListScanner] = useState(false);
  const listSearchRef = React.useRef(null);
  React.useEffect(() => attachWedge(listSearchRef.current, (code) => { setSearchInput(code); onScannedCode(code); }), [customers]);

  /** Shared by both the USB/Bluetooth wedge (Enter-terminated) and the
   * camera scanner: an exact code/qrCode match jumps straight into that
   * customer's profile instead of just filtering the table, since a scan
   * is almost always meant to pull up one specific person. Falls back to
   * filtering by the raw scanned text (already in the search haystack)
   * when nothing matches exactly. */
  function onScannedCode(code) {
    const hit = customers.find((c) => c.qrCode === code || c.code === code);
    setSearch(code);
    if (hit) { setProfileCust(hit); toast.ok(`Found ${displayName(hit)}`); }
    else toast.info(`No exact match for "${code}" — showing closest matches.`);
  }

  async function loadCustomerPage(cursor = null, history = []) {
    setLoadingPage(true);
    try {
      const result = await TenantDB.listPage("customers", [TenantDB.orderBy("name")], 100, cursor);
      setCustomers(result.rows);
      setPageCursor(result.cursor);
      setHasMore(result.hasMore);
      setCursorHistory(history);
    } catch (err) {
      setCustomers([]);
      setHasMore(false);
      toast.err("Couldn't load customers: " + err.message);
    } finally {
      setLoadingPage(false);
    }
  }
  useEffect(() => { loadCustomerPage(); }, []);
  async function goNext() {
    if (!pageCursor || !hasMore || loadingPage) return;
    await loadCustomerPage(pageCursor, [...cursorHistory, pageCursor]);
  }
  async function goPrevious() {
    if (loadingPage || !cursorHistory.length) return;
    const history = [...cursorHistory];
    history.pop();
    await loadCustomerPage(history.length ? history[history.length - 1] : null, history);
  }
  useEffect(() => {
    TenantDB.listPage("customerGroups", [TenantDB.orderBy("name")], 100).then((p) => {
      setGroups(p.rows); setGroupsCursor(p.cursor); setGroupsHasMore(p.hasMore);
    }).catch(() => setGroups([]));
  }, []);
  useEffect(() => {
    TenantDB.listPage("branches", [TenantDB.orderBy("name")], 100).then((p) => {
      setBranches(p.rows); setBranchesCursor(p.cursor); setBranchesHasMore(p.hasMore);
    }).catch(() => setBranches([]));
  }, []);

  async function loadMoreGroups() {
    if (loadingMoreGroups || !groupsHasMore || !groupsCursor) return;
    setLoadingMoreGroups(true);
    try {
      const p = await TenantDB.listPage("customerGroups", [TenantDB.orderBy("name")], 100, groupsCursor);
      setGroups((rows) => [...new Map([...rows, ...p.rows].map((x) => [x.id, x])).values()]);
      setGroupsCursor(p.cursor); setGroupsHasMore(p.hasMore);
    } catch (err) { toast.err("Couldn't load more groups: " + err.message); }
    finally { setLoadingMoreGroups(false); }
  }
  async function loadMoreBranches() {
    if (loadingMoreBranches || !branchesHasMore || !branchesCursor) return;
    setLoadingMoreBranches(true);
    try {
      const p = await TenantDB.listPage("branches", [TenantDB.orderBy("name")], 100, branchesCursor);
      setBranches((rows) => [...new Map([...rows, ...p.rows].map((x) => [x.id, x])).values()]);
      setBranchesCursor(p.cursor); setBranchesHasMore(p.hasMore);
    } catch (err) { toast.err("Couldn't load more branches: " + err.message); }
    finally { setLoadingMoreBranches(false); }
  }
  const debouncedSetSearch = useMemo(() => debounce((v) => setSearch(v), 150), []);
  function onSearchChange(e) { setSearchInput(e.target.value); debouncedSetSearch(e.target.value); }

  const filtered = useMemo(() => {
    const term = search.toLowerCase().trim();
    return customers.filter((c) => {
      if (filters.type !== "all" && (c.type || "individual") !== filters.type) return false;
      if (filters.groupId !== "all" && c.groupId !== filters.groupId) return false;
      if (filters.creditOnly && !c.isCreditCustomer) return false;
      if (filters.activeState === "active" && (c.active === false || c.blacklisted)) return false;
      if (filters.activeState === "inactive" && !(c.active === false && !c.blacklisted)) return false;
      if (filters.activeState === "blacklisted" && !c.blacklisted) return false;
      if (!term) return true;
      const haystack = [displayName(c), c.phone, c.altPhone, c.email, c.code, c.companyName, c.icNumber, c.regNo, c.qrCode, c.contactPerson]
        .filter(Boolean).join(" ").toLowerCase();
      return haystack.includes(term);
    });
  }, [customers, filters, search]);

  // Drop any selections that scrolled out of the current filter so the
  // bulk-action bar's count always matches what's actually checkable.
  useEffect(() => {
    setSelected((sel) => {
      const next = new Set([...sel].filter((id) => filtered.some((c) => c.id === id)));
      return next.size === sel.size ? sel : next;
    });
  }, [filtered]);

  function toggleSelect(id, checked) {
    setSelected((sel) => { const next = new Set(sel); if (checked) next.add(id); else next.delete(id); return next; });
  }
  function toggleSelectAll(checked) {
    setSelected((sel) => {
      const next = new Set(sel);
      filtered.forEach((c) => (checked ? next.add(c.id) : next.delete(c.id)));
      return next;
    });
  }

  async function del(cust) {
    if (!confirm(`Delete customer "${displayName(cust)}"? This cannot be undone.`)) return;
    try { await TenantDB.deleteDocById("customers", cust.id); toast.ok("Customer deleted"); }
    catch (err) { toast.err("Delete failed: " + err.message); }
  }

  const selectedCustomers = customers.filter((c) => selected.has(c.id));

  function bulkExport() {
    downloadCsv("customers-export.csv",
      ["Code", "Type", "Name", "Phone", "Email", "Group", "Credit limit", "Credit balance", "Loyalty points", "Status"],
      selectedCustomers.map((c) => [c.code || "", c.type || "individual", displayName(c), c.phone || c.contactPhone || "", c.email || "", groupNameOf(c, groups), c.creditLimit || 0, c.creditBalance || 0, c.loyaltyPoints || 0, c.blacklisted ? "Blacklisted" : c.active === false ? "Inactive" : "Active"]),
      toast);
  }
  async function bulkSetActive(activeVal) {
    if (!confirm(`${activeVal ? "Activate" : "Deactivate"} ${selectedCustomers.length} customer(s)?`)) return;
    try {
      await Promise.all(selectedCustomers.map((c) => TenantDB.updateDocById("customers", c.id, { active: activeVal })));
      toast.ok(`${selectedCustomers.length} customer(s) ${activeVal ? "activated" : "deactivated"}`);
      setSelected(new Set());
    } catch (err) { toast.err("Failed: " + err.message); }
  }
  async function bulkDelete() {
    if (!confirm(`Delete ${selectedCustomers.length} customer(s)? This cannot be undone.`)) return;
    try {
      await Promise.all(selectedCustomers.map((c) => TenantDB.deleteDocById("customers", c.id)));
      toast.ok(`${selectedCustomers.length} customer(s) deleted`);
      setSelected(new Set());
    } catch (err) { toast.err("Failed: " + err.message); }
  }
  function bulkPrintLabels() {
    const rows = selectedCustomers.filter((c) => c.qrCode || c.code);
    if (!rows.length) { toast.err("None of the selected customers have a QR code or customer code to print."); return; }
    printCustomerLabels(rows, session?.companyName).catch((e) => toast.err("Label print failed: " + e.message));
  }

  return (
    <Shell title="Customers">
      <div className="content customers-screen">
        <div className="page-hero compact-hero"><div><div className="eyebrow">Customer management</div><h1>Customers</h1><p>Manage relationships, credit, loyalty and customer records.</p></div><div className="toolbar-actions"><button className="btn" type="button" onClick={() => setShowGroups(true)}>Groups</button><button className="btn btn-primary" type="button" onClick={() => setEditing(null)}>+ Add customer</button></div></div>
        <KpiBar customers={customers} />
        <div className="card customer-directory">
          <div className="toolbar">
            <div><h2 style={{ margin: 0 }}>Customer directory</h2><p className="hint">Search, filter and manage your customer base.</p></div>
            <div className="spacer"></div>
            <input ref={listSearchRef} className="search-input" placeholder="Search or scan QR/barcode…" value={searchInput} onChange={onSearchChange} />
            <button className="btn" type="button" title="Scan a customer's QR/barcode with the camera" onClick={() => setShowListScanner(true)}>&#128247; Scan</button>
            <select style={{ maxWidth: 160 }} value={filters.groupId} onChange={(e) => setFilters((f) => ({ ...f, groupId: e.target.value }))}>
              <option value="all">All groups</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <button className="btn" type="button" onClick={() => setShowImport(true)}>Import CSV/Excel</button>
          </div>

          <FilterPills state={filters} setState={setFilters} />
          <BulkBar n={selected.size} visibleCount={filtered.length}
            onExport={bulkExport} onGroup={() => setShowChangeGroup(true)}
            onActivate={() => bulkSetActive(true)} onDeactivate={() => bulkSetActive(false)}
            onLabels={bulkPrintLabels} onDelete={bulkDelete} onClear={() => setSelected(new Set())} />

          <div className="table-wrap"><table>
            <thead><tr>
              <th style={{ width: 32 }}><input type="checkbox" checked={filtered.length > 0 && filtered.every((c) => selected.has(c.id))} onChange={(e) => toggleSelectAll(e.target.checked)} /></th>
              <th>Name</th><th>Code</th><th>Phone</th><th>Email</th>
              <th className="num">Points</th><th className="num">Credit limit</th><th className="num">Credit balance</th>
              <th>Status</th><th></th>
            </tr></thead>
            <tbody>
              {!filtered.length ? (
                <tr><td colSpan={10}><div className="empty-state"><h3>No customers found</h3><p>{customers.length ? "Try a different search or filter." : "Add your first customer to start."}</p></div></td></tr>
              ) : filtered.map((c) => {
                const overLimit = creditStatus(c).nearLimit;
                const gName = groupNameOf(c, groups);
                return (
                  <tr key={c.id}>
                    <td><input type="checkbox" checked={selected.has(c.id)} onChange={(e) => toggleSelect(c.id, e.target.checked)} /></td>
                    <td>
                      <a href="#" onClick={(e) => { e.preventDefault(); setProfileCust(c); }}>{displayName(c)}</a>
                      {gName && <span className="badge badge-muted" style={{ marginLeft: 6 }}>{gName}</span>}
                      {c.type === "business" && <span className="badge badge-muted" style={{ marginLeft: 6 }}>Business</span>}
                    </td>
                    <td className="mono">{c.code || ""}</td>
                    <td className="mono">{c.phone || c.contactPhone || ""}</td>
                    <td>{c.email || ""}</td>
                    <td className="num mono">{c.loyaltyPoints ?? 0}</td>
                    <td className="num money">{c.isCreditCustomer ? fmtMoney(c.creditLimit || 0) : "—"}</td>
                    <td className={`num money ${overLimit ? "text-danger" : ""}`}>{c.isCreditCustomer ? fmtMoney(c.creditBalance || 0) : "—"}</td>
                    <td>{statusBadge(c)}</td>
                    <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                      <button className="btn btn-sm" type="button" onClick={() => setEditing(c)}>Edit</button>{" "}
                      <button className="btn btn-sm btn-ghost" type="button" onClick={() => del(c)}>Delete</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        </div>
      </div>

      {editing !== undefined && <CustomerEditor cust={editing} customers={customers} groups={groups} branches={branches} groupsHasMore={groupsHasMore} branchesHasMore={branchesHasMore} onLoadMoreGroups={loadMoreGroups} onLoadMoreBranches={loadMoreBranches} onClose={() => setEditing(undefined)} />}
      {showGroups && <GroupsModal groups={groups} setGroups={setGroups} customers={customers} isOwnerMgr={["owner", "manager"].includes(session?.role)} onClose={() => setShowGroups(false)} />}
      {showImport && <ImportModal groups={groups} customers={customers} onClose={() => setShowImport(false)} />}
      {showChangeGroup && <ChangeGroupModal rows={selectedCustomers} groups={groups} onClose={() => { setShowChangeGroup(false); setSelected(new Set()); }} />}
      {profileCust && <ProfileModal cust={profileCust} groups={groups} onClose={() => setProfileCust(null)} />}
      {showListScanner && (
        <CameraScannerModal
          onScan={(code) => { onScannedCode(code); setShowListScanner(false); }}
          onClose={() => setShowListScanner(false)}
        />
      )}
    </Shell>
  );
}

export default function Customers() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "sales_rep"]} page="customers">
      <CustomersInner />
    </RequireAuth>
  );
}
