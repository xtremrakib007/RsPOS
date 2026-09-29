// Deliveries.jsx — home deliveries taken at the till (POS → Home Delivery).
//
// Each delivery lives on its sale as `delivery` { name, phone, address,
// date, slot, note, status, driverUid, driverName, … }:
//   pending → out (driver on the way) → delivered | failed (→ pending to retry)
// The counter assigns a driver (or a driver takes the job), prints the
// delivery order, and the driver marks it out / delivered from their phone
// with call, WhatsApp and Google Maps buttons. Drivers and cashiers can only
// change the `delivery` part of a sale (firestore.rules).
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { Modal, fmtMoney, fmtDate, useToast } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { printDeliveryOrder } from "../lib/print.js";
import "../styles/einvoice.css";

const STATUS = {
  pending: { label: "To deliver", cls: "badge badge-warn" },
  out: { label: "Out for delivery", cls: "badge" },
  delivered: { label: "Delivered", cls: "badge badge-ok" },
  failed: { label: "Not delivered", cls: "badge badge-bad" },
};
const DISPATCH_ROLES = ["owner", "manager", "supervisor", "cashier"];
const DAY = 86400000;
const ms = (v) => (v?.toMillis ? v.toMillis() : v ? new Date(v).getTime() : 0);

function waLink(phone, text) {
  let p = String(phone || "").replace(/\D/g, "");
  if (p.startsWith("0")) p = "6" + p;
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}

function DoneModal({ sale, failed, onClose, onSave }) {
  const [receivedBy, setReceivedBy] = useState(sale.delivery?.name || "");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <Modal title={failed ? "Couldn't deliver" : "Delivered"} onClose={onClose}>
      {failed
        ? <div className="field"><label htmlFor="dn-note">What happened?</label><input id="dn-note" placeholder="e.g. Nobody home, wrong address" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        : <div className="field"><label htmlFor="dn-recv">Received by</label><input id="dn-recv" value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} /></div>}
      <button className="btn btn-primary btn-block" type="button" disabled={saving || (failed && !note.trim())}
        onClick={async () => { setSaving(true); await onSave(failed ? { failReason: note.trim() } : { receivedBy: receivedBy.trim() }); }}>
        {saving ? "Saving…" : failed ? "Mark not delivered" : "Mark delivered"}
      </button>
    </Modal>
  );
}

function DeliveriesInner() {
  const toast = useToast();
  const { session } = useSession();
  const isDriver = session.role === "delivery_driver";
  const canDispatch = DISPATCH_ROLES.includes(session.role);
  const [sales, setSales] = useState(null);
  const [salesCursor, setSalesCursor] = useState(null);
  const [salesHasMore, setSalesHasMore] = useState(false);
  const [salesLoadingMore, setSalesLoadingMore] = useState(false);
  const [deliveryCounts, setDeliveryCounts] = useState({ pending: 0, out: 0, failed: 0 });
  const [drivers, setDrivers] = useState([]);
  const [view, setView] = useState(isDriver ? "mine" : "open");
  const [done, setDone] = useState(null); // { sale, failed }

  const load = useCallback(async () => {
    const page = await TenantDB.listPage(
      "sales",
      [TenantDB.where("delivery.status", "in", ["pending", "out", "delivered", "failed"])],
      100
    );
    setSales(page.rows);
    setSalesCursor(page.cursor);
    setSalesHasMore(page.hasMore);
  }, []);

  const loadMore = useCallback(async () => {
    if (!salesCursor || !salesHasMore || salesLoadingMore) return;
    setSalesLoadingMore(true);
    try {
      const page = await TenantDB.listPage(
        "sales",
        [TenantDB.where("delivery.status", "in", ["pending", "out", "delivered", "failed"])],
        100,
        salesCursor
      );
      setSales((current) => {
        const merged = new Map((current || []).map((row) => [row.id, row]));
        page.rows.forEach((row) => merged.set(row.id, row));
        return Array.from(merged.values());
      });
      setSalesCursor(page.cursor);
      setSalesHasMore(page.hasMore);
    } finally {
      setSalesLoadingMore(false);
    }
  }, [salesCursor, salesHasMore, salesLoadingMore]);

  useEffect(() => {
    load().catch((e) => toast.err("Couldn't load deliveries: " + e.message));
    Promise.all(["pending", "out", "failed"].map((status) =>
      TenantDB.countDocs("sales", [TenantDB.where("delivery.status", "==", status)])
    )).then(([pending, out, failed]) => {
      setDeliveryCounts({ pending: pending.count, out: out.count, failed: failed.count });
    }).catch(() => {});
    if (canDispatch) {
      TenantDB.listDocs("members").then((m) => setDrivers(m.filter((x) => x.role === "delivery_driver" && x.active !== false))).catch(() => {});
    }
  }, [load, toast, canDispatch]);

  async function patch(sale, fields) {
    const updates = {};
    Object.entries(fields).forEach(([k, v]) => { updates[`delivery.${k}`] = v; });
    updates["delivery.updatedAt"] = new Date().toISOString();
    try {
      await TenantDB.updateDocById("sales", sale.id, updates);
      setSales((list) => list.map((s) => (s.id === sale.id ? { ...s, delivery: { ...s.delivery, ...fields } } : s)));
      if (fields.status && fields.status !== sale.delivery?.status) {
        setDeliveryCounts((current) => {
          const next = { ...current };
          if (next[sale.delivery?.status] != null) next[sale.delivery.status] = Math.max(0, next[sale.delivery.status] - 1);
          if (next[fields.status] != null) next[fields.status] += 1;
          return next;
        });
      }
      return true;
    } catch (err) {
      toast.err("Couldn't update: " + err.message);
      return false;
    }
  }

  const assign = (sale, uid) => {
    const d = drivers.find((x) => x.id === uid);
    return patch(sale, { driverUid: uid || null, driverName: d ? (d.name || d.email || "Driver") : null });
  };
  const takeJob = (sale) => patch(sale, { driverUid: session.uid, driverName: session.name || session.email || "Driver" });

  const rows = useMemo(() => {
    if (!sales) return [];
    const weekAgo = Date.now() - 7 * DAY;
    return sales.filter((s) => {
      const st = s.delivery?.status;
      if (view === "open") return st === "pending" || st === "out" || st === "failed";
      if (view === "mine") return (s.delivery?.driverUid === session.uid && st !== "delivered") || (!s.delivery?.driverUid && st === "pending");
      return st === "delivered" && ms(s.delivery?.deliveredAt || s.createdAt) >= weekAgo;
    }).sort((a, b) => String(a.delivery?.date || "").localeCompare(String(b.delivery?.date || "")) || ms(a.createdAt) - ms(b.createdAt));
  }, [sales, view, session.uid]);

  const counts = deliveryCounts;

  return (
    <Shell title="Deliveries">
      <div className="content">
        <h1>Deliveries</h1>
        {canDispatch && <p className="hint">Take a delivery at the till: New Sale → <b>Home Delivery</b> → enter address and date → take payment (or Credit). Add a "Delivery charge" open-price product to charge a fee.</p>}
        <div className="einv-stats">
          <div><div className="label">To deliver</div><div className="value">{counts.pending}</div></div>
          <div><div className="label">Out now</div><div className="value">{counts.out}</div></div>
          <div><div className="label">Not delivered</div><div className="value">{counts.failed}</div></div>
        </div>
        {salesHasMore && <p className="hint">Showing the first {sales?.length || 0} delivery records. Load more to view older records.</p>}
        <div className="tabs">
          {isDriver && <button className={`tab ${view === "mine" ? "active" : ""}`} type="button" onClick={() => setView("mine")}>My deliveries</button>}
          <button className={`tab ${view === "open" ? "active" : ""}`} type="button" onClick={() => setView("open")}>All open</button>
          <button className={`tab ${view === "done" ? "active" : ""}`} type="button" onClick={() => setView("done")}>Delivered (7 days)</button>
          <div className="spacer"></div>
          <button className="btn btn-sm" type="button" onClick={() => load()}>Refresh</button>
        </div>

        {!sales ? <p className="hint">Loading…</p> : !rows.length ? <div className="empty-state"><h3>Nothing here</h3></div> : (
          <div className="dl-list">
            {rows.map((s) => {
              const d = s.delivery || {};
              const st = STATUS[d.status] || STATUS.pending;
              const mine = d.driverUid === session.uid;
              return (
                <div className="card dl-card" key={s.id}>
                  <div className="dl-head">
                    <div>
                      <div className="bold">{d.name || s.customerName || "Customer"} <span className={st.cls}>{st.label}</span></div>
                      <div className="hint">{s.receiptNo} · {d.date}{d.slot ? ` ${d.slot}` : ""} · {s.lines?.length || 0} item(s) · {fmtMoney(s.total)}{s.paymentMethod === "credit" ? " on credit" : ""}</div>
                    </div>
                    <div className="dl-driver">
                      {canDispatch && d.status !== "delivered" ? (
                        <select aria-label="Driver" value={d.driverUid || ""} onChange={(e) => assign(s, e.target.value)}>
                          <option value="">— No driver —</option>
                          {drivers.map((x) => <option key={x.id} value={x.id}>{x.name || x.email}</option>)}
                        </select>
                      ) : <span className="hint">{d.driverName ? `Driver: ${d.driverName}` : "No driver yet"}</span>}
                    </div>
                  </div>
                  <div className="dl-addr">{d.address}</div>
                  {d.note && <div className="hint">Note: {d.note}</div>}
                  {d.failReason && d.status === "failed" && <div className="hint text-danger">Not delivered: {d.failReason}</div>}
                  {d.status === "delivered" && <div className="hint">Delivered {d.deliveredAt ? fmtDate(d.deliveredAt) : ""}{d.receivedBy ? ` · received by ${d.receivedBy}` : ""}</div>}
                  <div className="dl-actions">
                    {d.phone && <a className="btn btn-sm" href={`tel:${d.phone}`}>Call</a>}
                    {d.phone && <a className="btn btn-sm" href={waLink(d.phone, `Hi${d.name ? " " + d.name : ""}, your order ${s.receiptNo} from ${session.companyName || "us"} is on the way.`)} target="_blank" rel="noreferrer">WhatsApp</a>}
                    <a className="btn btn-sm" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.address || "")}`} target="_blank" rel="noreferrer">Map</a>
                    <button className="btn btn-sm" type="button" onClick={() => printDeliveryOrder(s).catch((e) => toast.err("Print failed: " + e.message))}>Print DO</button>
                    <span className="spacer"></span>
                    {isDriver && !d.driverUid && d.status === "pending" && <button className="btn btn-sm" type="button" onClick={() => takeJob(s)}>Take this delivery</button>}
                    {(canDispatch || mine) && (d.status === "pending" || d.status === "failed") && (
                      <button className="btn btn-sm btn-primary" type="button" onClick={() => patch(s, { status: "out", outAt: new Date().toISOString(), ...(isDriver && !d.driverUid ? { driverUid: session.uid, driverName: session.name || "Driver" } : {}) })}>Out for delivery</button>
                    )}
                    {(canDispatch || mine) && d.status === "out" && (
                      <>
                        <button className="btn btn-sm" type="button" onClick={() => setDone({ sale: s, failed: true })}>Couldn't deliver</button>
                        <button className="btn btn-sm btn-primary" type="button" onClick={() => setDone({ sale: s, failed: false })}>Delivered</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {salesHasMore && (
          <div style={{ marginTop: 12, textAlign: "center" }}>
            <button className="btn" type="button" disabled={salesLoadingMore} onClick={() => loadMore().catch((e) => toast.err("Couldn't load more deliveries: " + e.message))}>
              {salesLoadingMore ? "Loading deliveries…" : "Load more deliveries"}
            </button>
          </div>
        )}
      </div>
      {done && (
        <DoneModal sale={done.sale} failed={done.failed} onClose={() => setDone(null)}
          onSave={async (extra) => {
            const ok = await patch(done.sale, done.failed
              ? { status: "failed", ...extra }
              : { status: "delivered", deliveredAt: new Date().toISOString(), ...extra });
            if (ok) { toast.ok(done.failed ? "Marked not delivered" : "Delivered"); setDone(null); }
          }} />
      )}
    </Shell>
  );
}

export default function Deliveries() {
  return (
    <RequireAuth roles={["owner", "manager", "supervisor", "cashier", "delivery_driver"]} page="deliveries">
      <DeliveriesInner />
    </RequireAuth>
  );
}
