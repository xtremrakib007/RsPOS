// EInvoice.jsx — LHDN e-Invoice work for a business using consolidated
// e-invoicing:
//   Monthly tab — every walk-in sale of a month that no customer asked an
//     e-invoice for goes into ONE consolidated e-invoice, due within 7 days
//     after the month ends. Submit it through the MyInvois API, or (without
//     API credentials) download the figures, submit in the MyInvois Portal
//     and record the UUID here.
//   Requests tab — customers who asked for their own e-invoice (receipt QR
//     or at the counter): issue, retry, or record one issued in the Portal.
import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { doc, getDoc, writeBatch, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { Modal, useToast, fmtMoney, fmtDate } from "../lib/ui.jsx";
import { useSession } from "../lib/session.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { db } from "../firebase.js";
import { BuyerForm, EMPTY_BUYER } from "../components/BuyerForm.jsx";
import {
  monthBounds, previousMonth, summarizeMonth, consolidationCsv, consolidateMonth, checkEInvoiceStatus,
  submitEInvoice, submitRefundNote, checkRefundNote, refundNotesOf, EINVOICE_STATUS_LABELS, EINVOICE_STATUS_BADGE, MY_STATES, BUYER_ID_TYPES,
} from "../lib/einvoice.js";
import "../styles/einvoice.css";

const CONS_STATUS = {
  submitted: ["badge-warn", "Submitted — awaiting validation"],
  validated: ["badge-ok", "Validated by LHDN"],
  partly_rejected: ["badge-bad", "Partly rejected — resubmit"],
  rejected: ["badge-bad", "Rejected — resubmit"],
  recorded: ["badge-ok", "Submitted in MyInvois Portal"],
};

function download(name, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function RecordPortalModal({ month, summary, onClose, onDone }) {
  const toast = useToast();
  const { session } = useSession();
  const [uuid, setUuid] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    if (uuid.trim().length < 10) { toast.err("Enter the document UUID MyInvois gave you."); return; }
    setSaving(true);
    try {
      const pending = summary.pendingSales;
      for (let i = 0; i < pending.length; i += 450) {
        const batch = writeBatch(db);
        pending.slice(i, i + 450).forEach((s) => batch.update(doc(db, "companies", session.companyId, "sales", s.id), {
          einvoiceStatus: "consolidated",
          einvoiceConsolidation: { month, codeNumber: "PORTAL", uuid: uuid.trim(), manual: true },
        }));
        await batch.commit();
      }
      await setDoc(doc(db, "companies", session.companyId, "einvoiceConsolidations", month), {
        month, method: "portal", status: "recorded",
        documents: [{ codeNumber: "PORTAL", uuid: uuid.trim(), status: "recorded", saleCount: summary.lines.length, total: summary.total, tax: summary.tax, submittedAt: new Date().toISOString() }],
        saleCount: summary.lines.length, total: summary.total, tax: summary.tax,
        updatedAt: serverTimestamp(), updatedBy: session.uid,
      }, { merge: true });
      toast.ok(`Recorded — ${pending.length} receipts marked as consolidated.`);
      onDone();
    } catch (e) {
      toast.err("Couldn't record it: " + e.message);
    }
    setSaving(false);
  }

  return (
    <Modal title={`Record Portal submission — ${month}`} onClose={onClose}>
      <ol className="hint" style={{ paddingLeft: 18 }}>
        <li>Download the CSV below for the figures.</li>
        <li>In the MyInvois Portal create a consolidated e-Invoice: buyer <strong>General Public</strong>, TIN <span className="mono">EI00000000010</span>, classification <strong>004</strong>, one line per receipt (or per continuous range of receipts).</li>
        <li>Paste the document UUID MyInvois gives you here.</li>
      </ol>
      <div className="field"><label>Document UUID</label><input className="mono" value={uuid} onChange={(e) => setUuid(e.target.value)} placeholder="e.g. F9D425P6DS7D8IU..." /></div>
      <p className="hint">This marks the month's {summary.pendingSales.length} receipts ({fmtMoney(summary.total)}) as consolidated.</p>
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Record submission"}</button>
    </Modal>
  );
}

function MonthTab({ company, canWrite, canSubmit }) {
  const toast = useToast();
  const [month, setMonth] = useState(previousMonth());
  const [sales, setSales] = useState(null);
  const [cons, setCons] = useState(null);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [tick, setTick] = useState(0);
  const hasApi = !!company.einvoice?.credentialsConfigured;

  useEffect(() => {
    let live = true;
    setSales(null);
    const { start, end } = monthBounds(month);
    Promise.all([
      TenantDB.listDocs("sales", [TenantDB.where("createdAt", ">=", start), TenantDB.where("createdAt", "<", end)]),
      TenantDB.getDocById("einvoiceConsolidations", month).catch(() => null),
    ]).then(([list, c]) => { if (live) { setSales(list); setCons(c); } })
      .catch((e) => { if (live) { setSales([]); toast.err("Couldn't load sales: " + e.message); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, tick]);

  const summary = useMemo(() => {
    if (!sales) return null;
    const s = summarizeMonth(sales);
    return { ...s, pendingSales: sales.filter((x) => x.einvoiceStatus === "pending") };
  }, [sales]);

  const { end, deadline } = monthBounds(month);
  const ended = Date.now() >= end.getTime();
  const overdue = ended && Date.now() > deadline.getTime();

  async function submit() {
    setBusy(true);
    try {
      const res = await consolidateMonth(month);
      if (res.rejected?.length) toast.err(`LHDN rejected ${res.rejected.length} document(s): ${res.rejected[0].error}`);
      else toast.ok(`Consolidated e-Invoice submitted — ${res.receipts} receipts.`);
      setTick((t) => t + 1);
    } catch (e) {
      toast.err(e.message);
    }
    setBusy(false);
  }

  async function checkStatus() {
    setBusy(true);
    try {
      const res = await checkEInvoiceStatus({ month });
      toast.ok(`LHDN status: ${CONS_STATUS[res.status]?.[1] || res.status}`);
      setTick((t) => t + 1);
    } catch (e) {
      toast.err(e.message);
    }
    setBusy(false);
  }

  const [consCls, consText] = cons?.status ? CONS_STATUS[cons.status] || ["badge-muted", cons.status] : [];

  return (
    <div className="card">
      <div className="hw-card-head" style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
        <div>
          <h2 style={{ margin: 0 }}>Monthly consolidated e-Invoice</h2>
          <p className="hint" style={{ margin: "4px 0 0" }}>Walk-in sales nobody asked an e-Invoice for, reported to LHDN as one e-Invoice per month (buyer "General Public"). Due within 7 days after the month ends.</p>
        </div>
        <div className="field" style={{ margin: 0 }}><label>Month</label><input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} /></div>
      </div>

      {!summary ? <p className="hint">Loading…</p> : (
        <>
          <div className="einv-stats">
            <div><div className="label">Receipts to consolidate</div><div className="value">{summary.lines.length}</div></div>
            <div><div className="label">Amount excl. tax</div><div className="value">{fmtMoney(summary.excludingTax)}</div></div>
            <div><div className="label">Tax</div><div className="value">{fmtMoney(summary.tax)}</div></div>
            <div><div className="label">Total</div><div className="value">{fmtMoney(summary.total)}</div></div>
          </div>
          <p className="hint">
            {summary.consolidated ? `${summary.consolidated} receipts already consolidated. ` : ""}
            {summary.individual ? `${summary.individual} have their own e-Invoice. ` : ""}
            {summary.refundedInFull ? `${summary.refundedInFull} refunded in full (left out). ` : ""}
            {summary.notRequired ? `${summary.notRequired} from before e-Invoice was turned on. ` : ""}
          </p>
          {summary.requests.length > 0 && (
            <div className="einv-note">{summary.requests.length} customer request(s) from this month still need their own e-Invoice — see the Customer requests tab. They're not in the consolidated one.</div>
          )}
          {cons && (
            <div style={{ margin: "10px 0" }}>
              <span className="hint">This month: </span><span className={`badge ${consCls}`}>{consText}</span>
              <table style={{ marginTop: 8 }}><thead><tr><th>Document</th><th>Status</th><th className="num">Receipts</th><th className="num">Total</th></tr></thead><tbody>
                {(cons.documents || []).map((d) => (
                  <tr key={d.codeNumber + (d.uuid || "")}>
                    <td className="mono">{d.codeNumber}{d.uuid ? <div className="hint">{d.uuid}</div> : null}</td>
                    <td>{d.status}{d.error ? <div className="hint" style={{ color: "var(--bad, #b42318)" }}>{d.error}</div> : null}</td>
                    <td className="num">{d.saleCount}</td>
                    <td className="num money">{fmtMoney(d.total)}</td>
                  </tr>
                ))}
              </tbody></table>
            </div>
          )}
          {!ended && <div className="einv-note">This month hasn't ended yet. Submit it between the 1st and the 7th of next month.</div>}
          {ended && summary.lines.length > 0 && (
            <div className={overdue ? "einv-note" : "hint"} style={{ margin: "8px 0" }}>
              {overdue ? "Past the due date " : "Due by "}{deadline.toLocaleDateString()}.
            </div>
          )}
          <div className="einv-actions">
            {hasApi && canSubmit && (
              <button className="btn btn-primary" type="button" disabled={busy || !ended || !summary.lines.length} onClick={submit}>
                {busy ? "Working…" : cons?.status?.includes("rejected") ? "Resubmit to LHDN" : "Submit to LHDN"}
              </button>
            )}
            <button className="btn" type="button" disabled={!summary.lines.length} onClick={() => download(`consolidated-einvoice-${month}.csv`, consolidationCsv(month, summary, company))}>Download CSV</button>
            {canWrite && (
              <button className="btn" type="button" disabled={!ended || !summary.lines.length} onClick={() => setRecording(true)}>Record MyInvois Portal submission</button>
            )}
            {hasApi && cons?.documents?.some((d) => d.status === "submitted") && (
              <button className="btn" type="button" disabled={busy} onClick={checkStatus}>Check status with LHDN</button>
            )}
          </div>
          {!hasApi && <p className="hint">MyInvois API isn't set up, so submit this in the MyInvois Portal and record it here — or add API credentials in <Link to="/settings?tab=einvoice">Settings → E-Invoice</Link> to submit with one click.</p>}
        </>
      )}
      {recording && summary && <RecordPortalModal month={month} summary={summary} onClose={() => setRecording(false)} onDone={() => { setRecording(false); setTick((t) => t + 1); }} />}
    </div>
  );
}

function buyerLines(b) {
  if (!b) return [];
  const state = MY_STATES.find(([k]) => k === b.state)?.[1] || b.state;
  const idType = BUYER_ID_TYPES.find(([k]) => k === b.idType)?.[1] || b.idType;
  return [
    ["Name", b.name], ["ID type", idType], ["ID no.", b.idValue], ["TIN", b.tin || "EI00000000010 (individual)"],
    ["SST no.", b.sstNo || "—"], ["Address", `${b.addressLine}, ${b.postcode} ${b.city}, ${state}`], ["Email", b.email], ["Phone", b.phone],
  ];
}

function RequestModal({ sale, hasApi, canWrite, onClose, onChanged }) {
  const toast = useToast();
  const { session } = useSession();
  const [editing, setEditing] = useState(!sale.einvoiceBuyer);
  const [buyer, setBuyer] = useState({ ...EMPTY_BUYER, ...(sale.einvoiceBuyer || {}) });
  const [uuid, setUuid] = useState("");
  const [busy, setBusy] = useState(false);

  async function send(withBuyer) {
    setBusy(true);
    try {
      const res = await submitEInvoice(sale.id, withBuyer ? buyer : null);
      if (res.status === "submitted") toast.ok("Sent to LHDN.");
      else if (res.status === "requested") toast.ok(res.error || "Details saved.");
      else toast.err("LHDN rejected it: " + (res.error || "see status"));
      onChanged();
    } catch (e) {
      toast.err(e.message);
    }
    setBusy(false);
  }

  async function check() {
    setBusy(true);
    try {
      const res = await checkEInvoiceStatus({ saleId: sale.id });
      toast.ok(EINVOICE_STATUS_LABELS[res.status] || res.status);
      onChanged();
    } catch (e) { toast.err(e.message); }
    setBusy(false);
  }

  async function recordPortal() {
    if (uuid.trim().length < 10) { toast.err("Enter the document UUID from MyInvois."); return; }
    setBusy(true);
    try {
      await updateDoc(doc(db, "companies", session.companyId, "sales", sale.id), {
        einvoiceStatus: "validated", einvoiceUuid: uuid.trim(), einvoiceError: null, einvoiceIssuedManually: true,
        einvoiceValidatedAt: serverTimestamp(),
      });
      toast.ok("Recorded as issued.");
      onChanged();
    } catch (e) { toast.err(e.message); }
    setBusy(false);
  }

  const status = sale.einvoiceStatus;
  return (
    <Modal title={`e-Invoice — receipt ${sale.receiptNo || sale.id.slice(0, 8)}`} onClose={onClose}>
      <p><span className={`badge ${EINVOICE_STATUS_BADGE[status] || "badge-muted"}`}>{EINVOICE_STATUS_LABELS[status] || status}</span> · {fmtMoney(sale.total)} · {fmtDate(sale.createdAt)}</p>
      {sale.einvoiceError && <p className="hint" style={{ color: "var(--bad, #b42318)" }}>{sale.einvoiceError}</p>}
      {editing ? (
        <>
          <BuyerForm value={buyer} onChange={setBuyer} idPrefix="rq" />
          <button className="btn btn-primary btn-block" type="button" disabled={busy} onClick={() => send(true)}>
            {busy ? "Working…" : hasApi ? "Save and send to LHDN" : "Save details"}
          </button>
        </>
      ) : (
        <>
          <table><tbody>{buyerLines(sale.einvoiceBuyer).map(([k, val]) => <tr key={k}><td className="hint">{k}</td><td>{val}</td></tr>)}</tbody></table>
          <div className="einv-actions">
            {hasApi && (status === "requested" || status === "rejected") && <button className="btn btn-primary" type="button" disabled={busy} onClick={() => send(false)}>{status === "rejected" ? "Retry" : "Send to LHDN"}</button>}
            {hasApi && status === "submitted" && <button className="btn" type="button" disabled={busy} onClick={check}>Check status</button>}
            {status !== "submitted" && status !== "validated" && <button className="btn" type="button" onClick={() => setEditing(true)}>Edit details</button>}
          </div>
        </>
      )}
      {canWrite && (status === "requested" || status === "rejected") && (
        <>
          <div style={{ borderTop: "1px solid var(--line)", margin: "14px 0" }}></div>
          <h3 style={{ marginTop: 0 }}>Issued it in the MyInvois Portal?</h3>
          <div className="field-row">
            <input className="mono" placeholder="Document UUID" value={uuid} onChange={(e) => setUuid(e.target.value)} />
            <button className="btn btn-sm" type="button" disabled={busy} onClick={recordPortal}>Record</button>
          </div>
        </>
      )}
    </Modal>
  );
}

function RequestsTab({ company, canWrite }) {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const [tick, setTick] = useState(0);
  const hasApi = !!company.einvoice?.credentialsConfigured;

  useEffect(() => {
    let live = true;
    TenantDB.listDocs("sales", [TenantDB.where("einvoiceStatus", "in", ["requested", "rejected", "submitted"])])
      .then((list) => { if (live) setRows(list.sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0))); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [tick]);

  return (
    <div className="card">
      <h2>Customer requests</h2>
      <p className="hint">Customers who asked for their own e-Invoice — by scanning the QR on their receipt, or at the counter (Order History → the sale → e-Invoice). {hasApi ? "Requests are sent to LHDN automatically; anything rejected shows here to fix." : "Issue each one in the MyInvois Portal with the details shown, then record its UUID here."}</p>
      {!rows ? <p className="hint">Loading…</p> : !rows.length ? <p className="hint">Nothing waiting.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Receipt</th><th>Date</th><th>Buyer</th><th className="num">Total</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} style={{ cursor: "pointer" }} onClick={() => setOpen(s)}>
                <td className="mono">{s.receiptNo || s.id.slice(0, 8)}</td>
                <td>{fmtDate(s.createdAt)}</td>
                <td>{s.einvoiceBuyer?.name || "—"}</td>
                <td className="num money">{fmtMoney(s.total)}</td>
                <td><span className={`badge ${EINVOICE_STATUS_BADGE[s.einvoiceStatus]}`}>{EINVOICE_STATUS_LABELS[s.einvoiceStatus]}</span></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {open && <RequestModal sale={open} hasApi={hasApi} canWrite={canWrite} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); setTick((t) => t + 1); }} />}
    </div>
  );
}

const NOTE_STATUS = {
  none: ["badge-warn", "Refund note needed"],
  submitted: ["badge-warn", "Submitted — awaiting validation"],
  validated: ["badge-ok", "Validated by LHDN"],
  rejected: ["badge-bad", "Rejected — retry"],
  recorded: ["badge-ok", "Issued in MyInvois Portal"],
};

function RefundNotesTab({ company, canWrite }) {
  const toast = useToast();
  const { session } = useSession();
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(null);
  const [recording, setRecording] = useState(null);
  const [uuid, setUuid] = useState("");
  const [tick, setTick] = useState(0);
  const hasApi = !!company.einvoice?.credentialsConfigured;
  const canSend = ["owner", "manager", "supervisor", "accountant"].includes(session.role);

  useEffect(() => {
    let live = true;
    const since = new Date(Date.now() - 180 * 86400000);
    TenantDB.listDocs("sales", [TenantDB.where("lastRefundAt", ">=", since)])
      .then((list) => { if (live) setRows(refundNotesOf(list).sort((a, b) => String(b.refund.at).localeCompare(String(a.refund.at)))); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, [tick]);

  async function send(r) {
    setBusy(`${r.sale.id}:${r.index}`);
    try {
      const res = await submitRefundNote(r.sale.id, r.index);
      if (res.status === "rejected") toast.err("LHDN rejected it: " + (res.error || "")); else toast.ok("Refund note sent.");
      setTick((t) => t + 1);
    } catch (e) { toast.err(e.message); }
    setBusy(null);
  }

  async function check(r) {
    setBusy(`${r.sale.id}:${r.index}`);
    try { const res = await checkRefundNote(r.sale.id, r.index); toast.ok(NOTE_STATUS[res.status]?.[1] || res.status); setTick((t) => t + 1); } catch (e) { toast.err(e.message); }
    setBusy(null);
  }

  async function record() {
    if (uuid.trim().length < 10) { toast.err("Enter the document UUID from MyInvois."); return; }
    try {
      const ref = doc(db, "companies", session.companyId, "sales", recording.sale.id);
      const snap = await getDoc(ref);
      const refunds = [...(snap.data().refunds || [])];
      refunds[recording.index] = { ...refunds[recording.index], einvoice: { status: "recorded", uuid: uuid.trim(), at: new Date().toISOString(), by: session.name } };
      await updateDoc(ref, { refunds });
      toast.ok("Recorded.");
      setRecording(null); setUuid(""); setTick((t) => t + 1);
    } catch (e) { toast.err(e.message); }
  }

  return (
    <div className="card">
      <h2>Refund notes</h2>
      <p className="hint">A refund on a sale that's already on an e-Invoice (the customer's own, or a month already consolidated) needs an LHDN refund note. {hasApi ? "They're sent automatically after each refund; anything that failed shows here." : "Issue each one in the MyInvois Portal, then record its UUID here."} Refunds made before a month is consolidated need nothing — they're netted off.</p>
      {!rows ? <p className="hint">Loading…</p> : !rows.length ? <p className="hint">No refunds that need a refund note (last 6 months).</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Receipt</th><th>Refunded</th><th className="num">Amount</th><th>Corrects</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const st = r.note?.status || "none";
              const [cls, text] = NOTE_STATUS[st] || ["badge-muted", st];
              const key = `${r.sale.id}:${r.index}`;
              return (
                <tr key={key}>
                  <td className="mono">{r.sale.receiptNo || r.sale.id.slice(0, 8)}</td>
                  <td>{fmtDate(r.refund.at)}</td>
                  <td className="num money">{fmtMoney(r.refund.amount)}</td>
                  <td>{r.sale.einvoiceStatus === "consolidated" ? `Consolidated ${r.sale.einvoiceConsolidation?.month || ""}` : `Own e-Invoice${r.sale.einvoiceBuyer?.name ? ` (${r.sale.einvoiceBuyer.name})` : ""}`}</td>
                  <td><span className={`badge ${cls}`}>{text}</span>{r.note?.error ? <div className="hint" style={{ color: "var(--bad, #b42318)" }}>{r.note.error}</div> : null}</td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                    {hasApi && canSend && (st === "none" || st === "rejected") && <button className="btn btn-sm btn-primary" type="button" disabled={busy === key} onClick={() => send(r)}>{st === "rejected" ? "Retry" : "Send"}</button>}
                    {hasApi && st === "submitted" && <button className="btn btn-sm" type="button" disabled={busy === key} onClick={() => check(r)}>Check</button>}
                    {canWrite && (st === "none" || st === "rejected") && <button className="btn btn-sm" type="button" onClick={() => setRecording(r)}>Record</button>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
      {recording && (
        <Modal title={`Record refund note — ${recording.sale.receiptNo || ""}`} onClose={() => setRecording(null)}>
          <p className="hint">In the MyInvois Portal, create a Refund Note of {fmtMoney(recording.refund.amount)} referring to e-Invoice UUID <span className="mono">{recording.sale.einvoiceUuid || recording.sale.einvoiceConsolidation?.uuid}</span>, then paste the refund note's UUID here.</p>
          <div className="field"><label>Refund note UUID</label><input className="mono" value={uuid} onChange={(e) => setUuid(e.target.value)} /></div>
          <button className="btn btn-primary btn-block" type="button" onClick={record}>Record</button>
        </Modal>
      )}
    </div>
  );
}

function EInvoiceInner() {
  const { session } = useSession();
  const [tab, setTab] = useState("month");
  const [company, setCompany] = useState(null);
  const canWrite = ["owner", "manager"].includes(session?.role);
  const canSubmit = ["owner", "manager", "accountant"].includes(session?.role);

  useEffect(() => {
    getDoc(doc(db, "companies", session.companyId))
      .then((s) => setCompany(s.data() || {}))
      .catch(() => setCompany({}));
  }, [session.companyId]);

  return (
    <Shell title="E-Invoice (LHDN)">
      <div className="content">
        {company && !company.einvoice?.enabled && (
          <div className="card"><p>e-Invoice is turned off for this company. {session.role === "owner" ? <>Turn it on in <Link to="/settings?tab=einvoice">Settings → E-Invoice (LHDN)</Link>.</> : "Ask the owner to turn it on in Settings."}</p></div>
        )}
        {company?.einvoice?.enabled && (
          <>
            <div className="tabs">
              <button className={`tab ${tab === "month" ? "active" : ""}`} type="button" onClick={() => setTab("month")}>Monthly consolidated</button>
              <button className={`tab ${tab === "requests" ? "active" : ""}`} type="button" onClick={() => setTab("requests")}>Customer requests</button>
              <button className={`tab ${tab === "refunds" ? "active" : ""}`} type="button" onClick={() => setTab("refunds")}>Refund notes</button>
            </div>
            {tab === "month" && <MonthTab company={company} canWrite={canWrite} canSubmit={canSubmit} />}
            {tab === "requests" && <RequestsTab company={company} canWrite={canWrite} />}
            {tab === "refunds" && <RefundNotesTab company={company} canWrite={canWrite} />}
          </>
        )}
      </div>
    </Shell>
  );
}

export default function EInvoice() {
  return <RequireAuth page="einvoice"><EInvoiceInner /></RequireAuth>;
}
