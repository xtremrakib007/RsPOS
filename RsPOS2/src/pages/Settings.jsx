// Settings.jsx — ported from src/pages/settings.html + src/js/settings/settings.js.
// Company-level fields (name, currency, salesTaxRate/serviceTaxRate, address,
// registration/tax number, logo) live on the root companies/{companyId} doc
// — the same doc checkout.js's taxEngine reads from — so this page is what
// actually makes tax-inclusive checkout correct; before this existed, tax
// could only ever compute as 0. Printer/receipt preferences are
// tenant-scoped operational settings, stored via TenantDB under
// settings/company. The E-Invoice tab below is the odd one out: its
// sensitive half (MyInvois client secret) never touches this doc at all —
// see EInvoiceTab's own comment.
import React, { useEffect, useState } from "react";
import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { ref as storageRef, uploadBytes, getDownloadURL } from "firebase/storage";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell, ROLE_LABELS, ALL_ROLES } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useToast } from "../lib/ui.jsx";
import { Session, useSession } from "../lib/session.jsx";
import { db, storage } from "../firebase.js";
import { Link, useSearchParams } from "react-router-dom";
import { PAGE_KEYS, PAGE_LABELS, mergePermissions } from "../lib/permissions.js";
import { resolveCompanyTax } from "../lib/taxEngine.js";
import { saveEinvoiceCredentials, MY_STATES } from "../lib/einvoice.js";
import { APPROVAL_ACTIONS, policyFor, MyApprovalPinCard } from "../lib/approvals.jsx";
import { useCompany } from "../lib/useCompany.jsx";
import { DEFAULT_RECEIPT_FOOTER, DEFAULT_RECEIPT_POLICY } from "../lib/print.js";
import { subscriptionState, BILLING, PLANS, planPrice, payProvider } from "../lib/subscription.js";
import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase.js";

const CONFIGURABLE_ROLES = ALL_ROLES.filter((r) => r !== "owner");
const CURRENCIES = ["MYR", "USD", "SGD", "IDR"];

function CompanyTab({ company, setCompany, isOwner }) {
  const toast = useToast();
  const { session } = useSession();
  const [name, setName] = useState(company.name || "");
  const [reg, setReg] = useState(company.registrationNo || "");
  const [taxNo, setTaxNo] = useState(company.taxNo || "");
  const [address, setAddress] = useState(company.address || "");
  const [phone, setPhone] = useState(company.phone || "");
  const [currency, setCurrency] = useState(company.currency || "MYR");
  const [salesTaxRate, setSalesTaxRate] = useState(() => resolveCompanyTax(company).salesTaxRate);
  const [serviceTaxRate, setServiceTaxRate] = useState(() => resolveCompanyTax(company).serviceTaxRate);
  const [floatTarget, setFloatTarget] = useState(company.openingFloatTarget ?? 200);
  const [cashRounding, setCashRounding] = useState(company.cashRounding !== false);
  const [noReceiptLimit, setNoReceiptLimit] = useState(company.noReceiptReturnLimit ?? 100);
  const [laybyDepositPct, setLaybyDepositPct] = useState(company.laybyDepositPct ?? 20);
  const [logoFile, setLogoFile] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    setError("");
    const payload = {
      name: name.trim(), registrationNo: reg.trim(), taxNo: taxNo.trim(),
      address: address.trim(), phone: phone.trim(), currency,
      salesTaxRate: Number(salesTaxRate || 0), serviceTaxRate: Number(serviceTaxRate || 0),
      openingFloatTarget: Number(floatTarget || 200),
      cashRounding,
      noReceiptReturnLimit: Math.max(0, Number(noReceiptLimit || 0)),
      laybyDepositPct: Math.min(100, Math.max(0, Number(laybyDepositPct || 0))),
    };
    if (!payload.name) { setError("Company name is required."); return; }
    if (!(payload.openingFloatTarget > 0)) { setError("Opening float target must be greater than 0."); return; }
    setSaving(true);
    try {
      const companyId = session.companyId;
      await updateDoc(doc(db, "companies", companyId), payload);
      if (logoFile) {
        const r = storageRef(storage, `companies/${companyId}/logo/logo.jpg`);
        await uploadBytes(r, logoFile, { contentType: logoFile.type });
        payload.logoUrl = await getDownloadURL(r);
        await updateDoc(doc(db, "companies", companyId), { logoUrl: payload.logoUrl });
      }
      setCompany((c) => ({ ...c, ...payload }));
      await Session.activateCompany(session.uid, session.companyId, { branchId: session.branchId, branchName: session.branchName });
      toast.ok("Company profile saved");
    } catch (err) {
      setError("Save failed: " + err.message);
    }
    setSaving(false);
  }

  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2>Company profile</h2>
      {!isOwner && <p className="hint">Only the company admin can edit these — you're viewing them read-only.</p>}
      <div className="field"><label>Registered name</label><input value={name} onChange={(e) => setName(e.target.value)} disabled={!isOwner} /></div>
      <div className="field-row">
        <div className="field"><label>Registration number</label><input value={reg} onChange={(e) => setReg(e.target.value)} disabled={!isOwner} /></div>
        <div className="field"><label>Tax / SST number</label><input value={taxNo} placeholder="optional" onChange={(e) => setTaxNo(e.target.value)} disabled={!isOwner} /></div>
      </div>
      <div className="field"><label>Address</label><input value={address} onChange={(e) => setAddress(e.target.value)} disabled={!isOwner} /></div>
      <div className="field-row">
        <div className="field"><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} disabled={!isOwner} /></div>
        <div className="field"><label>Currency</label>
          <select value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={!isOwner}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
      </div>
      <div className="field-row">
        <div className="field"><label>Sales tax rate (%) <span className="hint">— SST on goods, applied to products whose Tax category is "Sales tax"</span></label><input type="number" step="0.01" value={salesTaxRate} onChange={(e) => setSalesTaxRate(e.target.value)} disabled={!isOwner} /></div>
        <div className="field"><label>Service tax rate (%) <span className="hint">— SST on services</span></label><input type="number" step="0.01" value={serviceTaxRate} onChange={(e) => setServiceTaxRate(e.target.value)} disabled={!isOwner} /></div>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, margin: "4px 0 12px" }}>
        <input type="checkbox" checked={cashRounding} onChange={(e) => setCashRounding(e.target.checked)} disabled={!isOwner || currency !== "MYR"} />
        <span>Round cash bills to the nearest 5 sen <span className="hint">(Bank Negara rounding — card/e-wallet stay exact)</span></span>
      </label>
      <div className="field"><label>Opening float target (RM) <span className="hint">— the exact amount a cashier must count at Open Day</span></label><input type="number" step="0.01" min="0" value={floatTarget} onChange={(e) => setFloatTarget(e.target.value)} disabled={!isOwner} /></div>
      <div className="field-row">
        <div className="field"><label>Return without a receipt — limit (RM) <span className="hint">— per return, with a manager's approval; 0 turns it off</span></label><input type="number" step="1" min="0" value={noReceiptLimit} onChange={(e) => setNoReceiptLimit(e.target.value)} disabled={!isOwner} /></div>
        <div className="field"><label>Layby minimum deposit (%)</label><input type="number" step="1" min="0" max="100" value={laybyDepositPct} onChange={(e) => setLaybyDepositPct(e.target.value)} disabled={!isOwner} /></div>
      </div>
      <div className="field">
        <label>Company logo</label>
        <input type="file" accept="image/*" disabled={!isOwner} onChange={(e) => setLogoFile(e.target.files[0] || null)} />
        <div style={{ marginTop: 8 }}>{company.logoUrl && <img src={company.logoUrl} style={{ height: 48, borderRadius: 6 }} alt="Company logo" />}</div>
      </div>
      {error && <div className="error-banner">{error}</div>}
      {isOwner && <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>}
    </div>
  );
}

/** Owner: pick a plan and pay online — Billplz (FPX / card) for MYR, Stripe
 * (card, renews by itself) for other currencies. functions/payments.js marks
 * the plan paid when the payment arrives. */
function PayOnline({ company, companyId }) {
  const toast = useToast();
  const [params] = useSearchParams();
  const currency = company.currency || "MYR";
  const current = company.subscription?.plan && company.subscription.plan !== "trial" ? company.subscription.plan : "starter";
  const [plan, setPlan] = useState(current);
  const [period, setPeriod] = useState("month");
  const [busy, setBusy] = useState(false);
  const money = (p) => { try { return new Intl.NumberFormat("en-MY", { style: "currency", currency: p.currency, maximumFractionDigits: 0 }).format(p.amount); } catch { return `${p.currency} ${p.amount}`; } };
  const chosen = planPrice(plan, currency, period);
  const payUrl = /^https:\/\//.test(company.subscription?.payUrl || "") ? company.subscription.payUrl : "";
  async function pay() {
    setBusy(true);
    try {
      const { data } = await httpsCallable(functions, "startPayment")({ companyId, plan, period, returnUrl: location.origin });
      if (!/^https:\/\//.test(data?.url || "")) throw new Error("No payment page came back");
      location.href = data.url;
    } catch (e) { toast.err(e.message); setBusy(false); }
  }
  return (
    <>
      {params.get("paid") === "1" && <p className="badge badge-ok">Thank you! Your plan updates here as soon as the payment is confirmed (usually within a minute).</p>}
      {payUrl && <p><b>A payment is due.</b> <a className="btn btn-primary btn-sm" href={payUrl} target="_blank" rel="noopener noreferrer">Pay now</a></p>}
      <h3>Plans</h3>
      <div className="table-wrap"><table><tbody>
        {PLANS.map((p) => { const pr = planPrice(p.id, currency, period); return (
          <tr key={p.id}>
            <td><label><input type="radio" name="plan" checked={plan === p.id} onChange={() => setPlan(p.id)} /> <span className="bold">{p.name}</span></label></td>
            <td>{p.note}</td><td className="num">{pr ? `${money(pr)} / ${period === "year" ? "year" : "month"}` : "—"}</td>
          </tr>); })}
      </tbody></table></div>
      <div className="toolbar">
        <label><input type="radio" name="period" checked={period === "month"} onChange={() => setPeriod("month")} /> Monthly</label>
        <label><input type="radio" name="period" checked={period === "year"} onChange={() => setPeriod("year")} /> Yearly (2 months free)</label>
        <div className="spacer"></div>
        <button className="btn btn-primary" type="button" disabled={busy || !chosen} onClick={pay}>{busy ? "Opening…" : chosen ? `Pay ${money(chosen)} online` : "Pay online"}</button>
      </div>
      <p className="hint">{payProvider(currency) === "billplz"
        ? "You pay through Billplz: FPX online banking or card. Paying early adds the time on to your current period. Before each period ends you get a new bill here."
        : "You pay by card through Stripe. It renews by itself every period until you cancel; if a payment fails you see Pay now here."}</p>
    </>
  );
}

/** Owner: subscription status, how to pay, data export, closing the account. */
function AccountTab() {
  const toast = useToast();
  const { session } = useSession();
  const company = useCompany(session.companyId);
  if (!company) return <p className="hint">Loading…</p>;
  const st = subscriptionState(company);
  const label = { active: "Active", trial: "Free trial", grace: "Payment overdue", expired: "Expired", suspended: "Suspended" }[st.state];
  const ref = doc(db, "companies", session.companyId);
  async function requestClosure(on) {
    if (on && !confirm("Ask RsSmart POS to close this account and delete its data? Export a backup first — this can't be undone once processed. You can cancel the request until then.")) return;
    try {
      await updateDoc(ref, { closureRequestedAt: on ? new Date().toISOString() : null });
      toast.ok(on ? "Closure requested — we'll contact you to confirm." : "Closure request cancelled");
    } catch (e) { toast.err("Failed: " + e.message); }
  }
  return (
    <div className="card" style={{ maxWidth: 640 }}>
      <h2>Your plan</h2>
      <p><span className={`badge ${st.canSell ? "badge-ok" : "badge-bad"}`}>{label}</span>{company.subscription?.plan && company.subscription.plan !== "trial" ? ` · ${company.subscription.plan}` : ""}{st.endsAt ? ` · until ${new Date(st.endsAt).toLocaleDateString("en-MY", { dateStyle: "medium" })}` : ""}</p>
      {st.message && <p className="hint">{st.message}</p>}
      {company.subscription?.billedBy === "platform"
        ? <p>RsSmart POS is paid together with your RsSmart plan{company.platformCompany ? ` (${company.platformCompany})` : ""}. Pay and change the plan there.</p>
        : <PayOnline company={company} companyId={session.companyId} />}
      {company.subscription?.billedBy !== "platform" && <p className="hint" style={{ whiteSpace: "pre-line" }}><b>Or pay by bank transfer</b> to:{"\n"}{BILLING.payTo}{"\n"}and send the receipt with your shop name to {BILLING.email}{BILLING.whatsapp ? <> or <a href={`https://wa.me/${BILLING.whatsapp}?text=${encodeURIComponent(`RsSmart POS payment — ${company.name}`)}`} target="_blank" rel="noreferrer">WhatsApp us</a></> : null}. Your account is updated within one working day.</p>}

      <h2 style={{ marginTop: 20 }}>Your data</h2>
      <p className="hint">Your shop's data belongs to you. Download everything any time as a backup file.</p>
      <Link className="btn" to="/backup-restore">Export all data (Backup)</Link>

      <h2 style={{ marginTop: 20 }}>Close account</h2>
      {company.closureRequestedAt
        ? <><p>Closure requested on {new Date(company.closureRequestedAt).toLocaleDateString("en-MY", { dateStyle: "medium" })}. We'll contact you before deleting anything.</p>
            <button className="btn" type="button" onClick={() => requestClosure(false)}>Cancel closure request</button></>
        : <><p className="hint">Stops the service and deletes your company's data within 60 days (tax records we must keep by law excepted). See the <Link to="/privacy">Privacy Notice</Link>.</p>
            <button className="btn btn-ghost text-danger" type="button" onClick={() => requestClosure(true)}>Request account closure</button></>}
      <p className="hint" style={{ marginTop: 16 }}><Link to="/terms">Terms of Service</Link> · <Link to="/privacy">Privacy Notice</Link>{company.legal?.acceptedAt ? " · accepted at sign-up" : ""}</p>
    </div>
  );
}

function PrinterTab({ printerCfg, setPrinterCfg }) {
  const toast = useToast();
  const [paperWidth, setPaperWidth] = useState(printerCfg.paperWidth || "80mm");
  const [printerName, setPrinterName] = useState(printerCfg.printerName || "");
  const [footerMessage, setFooterMessage] = useState(!printerCfg.footerMessage || printerCfg.footerMessage === "Thank you!" ? DEFAULT_RECEIPT_FOOTER : printerCfg.footerMessage);
  const [receiptPolicy, setReceiptPolicy] = useState(printerCfg.receiptPolicy ?? DEFAULT_RECEIPT_POLICY);
  const [receiptLanguage, setReceiptLanguage] = useState(printerCfg.receiptLanguage || "en");
  const [showLogo, setShowLogo] = useState(printerCfg.showLogoOnReceipt !== false);
  const [showTaxInfo, setShowTaxInfo] = useState(printerCfg.showTaxInfoOnReceipt !== false);
  const [headerColor, setHeaderColor] = useState(printerCfg.headerColor && printerCfg.headerColor !== "#14201d" ? printerCfg.headerColor : "#ffffff");
  const [invoiceTitle, setInvoiceTitle] = useState(printerCfg.invoice?.invoiceTitle || "TAX INVOICE");
  const [bankDetails, setBankDetails] = useState(printerCfg.invoice?.bankDetails || "");
  const [invoiceFooter, setInvoiceFooter] = useState(printerCfg.invoice?.footer || "");

  async function save() {
    const payload = {
      paperWidth, printerName: printerName.trim(), footerMessage: footerMessage.trim(), receiptPolicy: receiptPolicy.trim(), receiptLanguage, headerColor, showLogoOnReceipt: showLogo, showTaxInfoOnReceipt: showTaxInfo,
      invoice: { invoiceTitle: invoiceTitle.trim() || "TAX INVOICE", bankDetails: bankDetails.trim(), footer: invoiceFooter.trim() },
    };
    try {
      const exists = await TenantDB.getDocById("settings", "company");
      if (exists) await TenantDB.updateDocById("settings", "company", payload);
      else await TenantDB.createDoc("settings", payload, "company");
      setPrinterCfg((c) => ({ ...c, ...payload }));
      toast.ok("Printer settings saved");
    } catch (err) {
      toast.err("Save failed: " + err.message);
    }
  }

  async function resetHeaderColor() {
    setHeaderColor("#ffffff");
    try {
      await TenantDB.updateDocById("settings", "company", { headerColor: "" });
      setPrinterCfg((c) => ({ ...c, headerColor: "" }));
      toast.ok("Header colour reset — refresh other pages to see it");
    } catch (err) {
      toast.err("Reset failed: " + err.message);
    }
  }

  return (
    <>
    <div className="card" style={{ maxWidth: 480 }}>
      <h2>Receipt printer</h2>
      <p className="hint">Printing goes through your browser's print dialog, which works with any 58mm/80mm thermal printer or regular printer already set up on this device or network — no pairing flow needed here. Paper width just controls the receipt layout width.</p>
      <div className="field"><label>Paper width</label>
        <select value={paperWidth} onChange={(e) => setPaperWidth(e.target.value)}>
          {["58mm", "80mm"].map((w) => <option key={w}>{w}</option>)}
        </select>
      </div>
      <div className="field"><label>Printer label <span className="hint">(for your reference only)</span></label><input value={printerName} placeholder="e.g. Counter 1 — EPSON TM-T82" onChange={(e) => setPrinterName(e.target.value)} /></div>
      <div className="field"><label htmlFor="pr-policy">Returns / refund policy <span className="hint">(printed above the footer; leave empty for none)</span></label><input id="pr-policy" value={receiptPolicy} placeholder="e.g. Goods sold are not returnable or refundable." onChange={(e) => setReceiptPolicy(e.target.value)} /></div>
      <div className="field"><label htmlFor="pr-footer">Receipt footer message</label><input id="pr-footer" value={footerMessage} onChange={(e) => setFooterMessage(e.target.value)} /></div>
      <p className="hint">The default wording prints in the receipt language (Bahasa Melayu too); your own wording prints as typed.</p>
      <div className="field"><label>Receipt language</label>
        <select value={receiptLanguage} onChange={(e) => setReceiptLanguage(e.target.value)}>
          <option value="en">English</option>
          <option value="ms">Bahasa Melayu</option>
          <option value="en-ms">English + Bahasa Melayu</option>
        </select>
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={showLogo} onChange={(e) => setShowLogo(e.target.checked)} />
        <span>Show company logo on receipt <span className="hint">(needs a logo uploaded on the Company profile tab)</span></span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
        <input type="checkbox" checked={showTaxInfo} onChange={(e) => setShowTaxInfo(e.target.checked)} />
        <span>Show address / tax &amp; registration numbers on receipt</span>
      </label>
      <button className="btn btn-primary btn-block" type="button" onClick={save}>Save printer settings</button>
      <div style={{ borderTop: "1px solid var(--line)", margin: "18px 0" }}></div>
      <h2 style={{ marginTop: 0 }}>Appearance</h2>
      <div className="field-row" style={{ alignItems: "flex-end" }}>
        <div className="field"><label>Header colour</label><input type="color" value={headerColor} style={{ height: 38, padding: 2 }} onChange={(e) => setHeaderColor(e.target.value)} /></div>
        <button className="btn btn-ghost" type="button" style={{ height: 38 }} onClick={resetHeaderColor}>Reset to default</button>
      </div>
      <div style={{ borderTop: "1px solid var(--line)", margin: "18px 0" }}></div>
      <h2 style={{ marginTop: 0 }}>Cash drawer, scanner, label printer &amp; scale</h2>
      <p className="hint">Connect and configure the cash drawer, barcode scanner, barcode label printer, and weighing scale in <Link to="/hardware">Settings → Hardware &amp; Devices</Link>, which also includes a Hardware Test Center.</p>
    </div>
    <div className="card" style={{ maxWidth: 480, marginTop: 14 }}>
      <h2>A4 invoices &amp; statements</h2>
      <p className="hint">Used on A4 tax invoices, delivery orders and statements of account (Accounting → Invoices &amp; Aging). The company name, address, SSM, TIN and SST numbers come from the Company profile.</p>
      <div className="field"><label>Invoice title</label><input value={invoiceTitle} onChange={(e) => setInvoiceTitle(e.target.value)} placeholder="TAX INVOICE" /></div>
      <div className="field"><label>Payment details <span className="hint">(bank, account no., DuitNow)</span></label><textarea rows={3} value={bankDetails} placeholder={"Maybank 5123 4567 8901\nRS Trading Sdn Bhd"} onChange={(e) => setBankDetails(e.target.value)} /></div>
      <div className="field"><label>Invoice footer / terms</label><textarea rows={3} value={invoiceFooter} placeholder="Goods sold are not returnable. Interest of 1.5% per month on overdue accounts." onChange={(e) => setInvoiceFooter(e.target.value)} /></div>
      <button className="btn btn-primary" type="button" onClick={save}>Save</button>
    </div>
    </>
  );
}

function RolesTab({ isOwner }) {
  const toast = useToast();
  const { session } = useSession();
  const [roleTab, setRoleTab] = useState(CONFIGURABLE_ROLES[0]);
  const [rolePermDoc, setRolePermDoc] = useState(null);
  const [checks, setChecks] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOwner || !session?.companyId) return;
    getDoc(doc(db, "companies", session.companyId, "rolePermissions", roleTab))
      .then((snap) => setRolePermDoc(snap.exists() ? snap.data() : null))
      .catch(() => setRolePermDoc(null));
  }, [roleTab, isOwner, session?.companyId]);

  useEffect(() => {
    setChecks(mergePermissions(roleTab, rolePermDoc, null));
  }, [roleTab, rolePermDoc]);

  if (!isOwner) return <div className="card"><p className="hint">Only the company admin can edit role permissions.</p></div>;

  async function save() {
    setSaving(true);
    const map = {};
    for (const k of PAGE_KEYS) {
      if (k === "backup") continue;
      map[k] = !!checks[k];
    }
    try {
      await setDoc(doc(db, "companies", session.companyId, "rolePermissions", roleTab), map);
      setRolePermDoc(map);
      toast.ok(`Defaults saved for ${ROLE_LABELS[roleTab]}`);
    } catch (err) {
      toast.err("Save failed: " + err.message);
    }
    setSaving(false);
  }

  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2>Role permissions</h2>
      <p className="hint">Sets the default pages each role sees. An owner can still fine-tune access for one specific person from Employees &amp; Access &gt; Edit access.</p>
      <div className="field"><label>Role</label>
        <select value={roleTab} onChange={(e) => setRoleTab(e.target.value)}>
          {CONFIGURABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, margin: "12px 0", maxWidth: 360 }}>
        {PAGE_KEYS.filter((k) => k !== "backup").map((k) => (
          <label key={k} style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, padding: "6px 4px" }}>
            <input type="checkbox" checked={!!checks[k]} onChange={(e) => setChecks((c) => ({ ...c, [k]: e.target.checked }))} />
            <span>{PAGE_LABELS[k]}</span>
          </label>
        ))}
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save defaults for this role"}</button>
    </div>
  );
}

// EInvoiceTab — configures LHDN e-Invoice (MyInvois) submission for this
// company. Deliberately split across two different writes with two
// different privilege levels, because the two halves have very different
// sensitivity:
//   - Non-secret settings (enabled, TIN, ID type/value, MSIC code) are
//     ordinary company-profile fields — same owner-only updateDoc as
//     CompanyTab uses, stored directly on companies/{companyId}.einvoice.
//   - The client ID/secret NEVER go through updateDoc. They're sent to
//     the saveEinvoiceCredentials Cloud Function (src/lib/einvoice.js),
//     which writes them into a Firestore path firestore.rules denies to
//     every client outright (companies/{id}/private/einvoice) — so even
//     the owner who just typed the secret in can't read it back out
//     afterward, by design. See EINVOICE_SST_UPDATE.md.
function EInvoiceTab({ company, setCompany, isOwner }) {
  const toast = useToast();
  const { session } = useSession();
  const [enabled, setEnabled] = useState(!!company.einvoice?.enabled);
  const [tin, setTin] = useState(company.einvoice?.tin || "");
  const [idType, setIdType] = useState(company.einvoice?.idType || "BRN");
  const [idValue, setIdValue] = useState(company.einvoice?.idValue || "");
  const [msicCode, setMsicCode] = useState(company.einvoice?.msicCode || "");
  const [environment, setEnvironment] = useState(company.einvoice?.environment || "sandbox");
  const [extra, setExtra] = useState(() => ({
    msicDescription: company.einvoice?.msicDescription || "",
    sstNo: company.einvoice?.sstNo || company.taxNo || "",
    addressLine: company.einvoice?.addressLine || company.address || "",
    city: company.einvoice?.city || "",
    postcode: company.einvoice?.postcode || "",
    state: company.einvoice?.state || "",
    email: company.einvoice?.email || company.email || "",
    phone: company.einvoice?.phone || company.phone || "",
    qrOnReceipt: company.einvoice?.qrOnReceipt !== false,
  }));
  const setX = (patch) => setExtra((x) => ({ ...x, ...patch }));
  const [savingProfile, setSavingProfile] = useState(false);

  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [savingCreds, setSavingCreds] = useState(false);
  const configured = !!company.einvoice?.credentialsConfigured;

  async function saveProfile() {
    setSavingProfile(true);
    try {
      const trimmed = Object.fromEntries(Object.entries(extra).map(([k, val]) => [k, typeof val === "string" ? val.trim() : val]));
      const einvoice = { ...(company.einvoice || {}), ...trimmed, enabled, tin: tin.trim().toUpperCase(), idType, idValue: idValue.trim(), msicCode: msicCode.trim(), environment };
      await updateDoc(doc(db, "companies", session.companyId), { einvoice });
      setCompany((c) => ({ ...c, einvoice }));
      toast.ok("E-Invoice settings saved");
    } catch (err) {
      toast.err("Save failed: " + err.message);
    }
    setSavingProfile(false);
  }

  async function saveCredentials(e) {
    e.preventDefault();
    setSavingCreds(true);
    try {
      const result = await saveEinvoiceCredentials({ clientId: clientId.trim(), clientSecret: clientSecret.trim(), environment });
      setCompany((c) => ({ ...c, einvoice: { ...(c.einvoice || {}), credentialsConfigured: result.configured, environment } }));
      setClientId(""); setClientSecret("");
      toast.ok(result.configured ? "MyInvois credentials saved" : "MyInvois credentials cleared");
    } catch (err) {
      toast.err("Save failed: " + err.message);
    }
    setSavingCreds(false);
  }

  if (!isOwner) return <div className="card"><p className="hint">Only the company admin can configure e-Invoice.</p></div>;

  return (
    <div className="card" style={{ maxWidth: 620 }}>
      <h2>E-Invoice (LHDN / MyInvois)</h2>
      <p className="hint">
        With e-Invoice on, walk-in sales go into one <strong>consolidated e-Invoice per month</strong> (E-Invoice page, due within
        7 days after the month ends), and a customer who needs their own e-Invoice requests it by scanning the QR on their
        receipt, or at the counter from Order History. The MyInvois API is optional — without it you submit in the MyInvois
        Portal and record it in the app. Test in Sandbox first; documents are sent as version 1.0 (unsigned) — see
        EINVOICE_SST_UPDATE.md.
      </p>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, margin: "10px 0" }}>
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>This business issues LHDN e-Invoices</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 400, margin: "10px 0" }}>
        <input type="checkbox" checked={extra.qrOnReceipt} onChange={(e) => setX({ qrOnReceipt: e.target.checked })} />
        <span>Print a QR code on every receipt (digital receipt, and the e-Invoice request form while e-Invoice is on)</span>
      </label>
      <div className="field-row">
        <div className="field"><label>Environment</label>
          <select value={environment} onChange={(e) => setEnvironment(e.target.value)}>
            <option value="sandbox">Sandbox (testing)</option>
            <option value="production">Production</option>
          </select>
        </div>
        <div className="field"><label>MSIC code <span className="hint">— your business activity classification</span></label><input value={msicCode} onChange={(e) => setMsicCode(e.target.value)} placeholder="e.g. 47190" /></div>
      </div>
      <div className="field-row">
        <div className="field"><label>Tax Identification Number (TIN)</label><input value={tin} onChange={(e) => setTin(e.target.value)} /></div>
        <div className="field"><label>ID type</label>
          <select value={idType} onChange={(e) => setIdType(e.target.value)}>
            <option value="BRN">Business Registration No.</option>
            <option value="NRIC">NRIC</option>
            <option value="PASSPORT">Passport</option>
            <option value="ARMY">Army ID</option>
          </select>
        </div>
      </div>
      <div className="field-row">
        <div className="field"><label>{idType === "BRN" ? "Business Registration No." : "ID value"}</label><input value={idValue} onChange={(e) => setIdValue(e.target.value)} /></div>
        <div className="field"><label>SST registration no. <span className="hint">— if registered</span></label><input value={extra.sstNo} onChange={(e) => setX({ sstNo: e.target.value })} /></div>
      </div>
      <div className="field"><label>Business activity description <span className="hint">— for the MSIC code</span></label><input value={extra.msicDescription} placeholder="e.g. Retail sale in non-specialized stores" onChange={(e) => setX({ msicDescription: e.target.value })} /></div>
      <div className="field"><label>Address (as registered)</label><input value={extra.addressLine} onChange={(e) => setX({ addressLine: e.target.value })} /></div>
      <div className="field-row">
        <div className="field"><label>City</label><input value={extra.city} onChange={(e) => setX({ city: e.target.value })} /></div>
        <div className="field"><label>Postcode</label><input value={extra.postcode} inputMode="numeric" maxLength={5} onChange={(e) => setX({ postcode: e.target.value.replace(/\D/g, "") })} /></div>
        <div className="field"><label>State</label>
          <select value={extra.state} onChange={(e) => setX({ state: e.target.value })}>
            <option value="">Choose…</option>
            {MY_STATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
      </div>
      <div className="field-row">
        <div className="field"><label>Email</label><input type="email" value={extra.email} onChange={(e) => setX({ email: e.target.value })} /></div>
        <div className="field"><label>Phone</label><input type="tel" value={extra.phone} onChange={(e) => setX({ phone: e.target.value })} /></div>
      </div>
      <button className="btn btn-primary btn-block" type="button" disabled={savingProfile} onClick={saveProfile} style={{ marginTop: 8 }}>{savingProfile ? "Saving…" : "Save e-Invoice settings"}</button>

      <div style={{ borderTop: "1px solid var(--line)", margin: "18px 0" }}></div>
      <h2 style={{ marginTop: 0 }}>MyInvois API credentials</h2>
      <p className="hint">
        {configured
          ? "Credentials are saved for this company. Enter new values below to replace them, or save with an empty Client Secret to remove them."
          : "Not configured yet — get a Client ID and Client Secret from the MyInvois developer portal for your chosen environment."}
      </p>
      <form onSubmit={saveCredentials}>
        <div className="field-row">
          <div className="field"><label>Client ID</label><input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" /></div>
          <div className="field"><label>Client Secret</label><input type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" /></div>
        </div>
        <button className="btn btn-block" type="submit" disabled={savingCreds}>{savingCreds ? "Saving…" : configured ? "Replace credentials" : "Save credentials"}</button>
      </form>
    </div>
  );
}

// ApprovalsTab — which till actions need a manager's PIN (owner edits),
// plus the signed-in approver's own PIN.
function ApprovalsTab({ company, setCompany, isOwner }) {
  const toast = useToast();
  const { session } = useSession();
  const [policy, setPolicy] = useState(() => policyFor(company));
  const [saving, setSaving] = useState(false);
  const set = (patch) => setPolicy((p) => ({ ...p, ...patch }));

  async function save() {
    setSaving(true);
    try {
      const approvals = { ...policy, discountLimitPct: Math.max(0, Number(policy.discountLimitPct) || 0) };
      await updateDoc(doc(db, "companies", session.companyId), { approvals });
      setCompany((c) => ({ ...c, approvals }));
      toast.ok("Till approvals saved");
    } catch (e) {
      toast.err("Save failed: " + e.message);
    }
    setSaving(false);
  }

  return (
    <>
      <div className="card" style={{ maxWidth: 620 }}>
        <h2>Till approvals</h2>
        <p className="hint">When a cashier does one of these at the till, an owner, manager or supervisor keys in their approval PIN. Those roles never need a PIN themselves. Every approval is saved on the sale (or as a void / no-sale record in the Audit Log).</p>
        <label className="checkbox-row"><input type="checkbox" checked={!!policy.enabled} disabled={!isOwner} onChange={(e) => set({ enabled: e.target.checked })} /><span><strong>Require manager approval at the till</strong></span></label>
        {Object.entries(APPROVAL_ACTIONS).map(([key, label]) => (
          <label key={key} className="checkbox-row" style={{ paddingLeft: 22 }}>
            <input type="checkbox" checked={!!policy[key]} disabled={!isOwner || !policy.enabled} onChange={(e) => set({ [key]: e.target.checked })} />
            <span>{label}</span>
          </label>
        ))}
        <div className="field" style={{ paddingLeft: 22, maxWidth: 280 }}><label>Discount limit without approval (%)</label>
          <input type="number" min="0" max="100" step="1" value={policy.discountLimitPct} disabled={!isOwner || !policy.enabled || !policy.bigDiscount} onChange={(e) => set({ discountLimitPct: e.target.value })} />
        </div>
        {isOwner ? <button className="btn btn-primary btn-block" type="button" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save till approvals"}</button>
          : <p className="hint">Only the company admin can change these.</p>}
      </div>
      <MyApprovalPinCard />
    </>
  );
}

function SettingsInner() {
  const { session } = useSession();
  // ?tab=einvoice (etc.) opens a tab directly — links from other pages use
  // it, since on a phone the later tabs sit off-screen in the tab row.
  const [params] = useSearchParams();
  const [tab, setTab] = useState(() => (["company", "printer", "roles", "approvals", "einvoice", "account"].includes(params.get("tab")) ? params.get("tab") : "company"));
  useEffect(() => {
    document.querySelector(".tabs .tab.active")?.scrollIntoView?.({ block: "nearest", inline: "center" });
  }, [tab]);
  const [company, setCompany] = useState({});
  const [printerCfg, setPrinterCfg] = useState({});
  const [loaded, setLoaded] = useState(false);
  const isOwner = session?.role === "owner";

  useEffect(() => {
    if (!session?.companyId) return;
    (async () => {
      const companySnap = await getDoc(doc(db, "companies", session.companyId));
      setCompany(companySnap.exists() ? companySnap.data() : {});
      setPrinterCfg((await TenantDB.getDocById("settings", "company").catch(() => null)) || {});
      setLoaded(true);
    })();
  }, [session?.companyId]);

  return (
    <Shell title="Settings">
      <div className="content">
        <div className="tabs">
          <button className={`tab ${tab === "company" ? "active" : ""}`} type="button" onClick={() => setTab("company")}>Company profile</button>
          <button className={`tab ${tab === "printer" ? "active" : ""}`} type="button" onClick={() => setTab("printer")}>Printer &amp; appearance</button>
          <button className={`tab ${tab === "roles" ? "active" : ""}`} type="button" onClick={() => setTab("roles")}>Role permissions</button>
          <button className={`tab ${tab === "approvals" ? "active" : ""}`} type="button" onClick={() => setTab("approvals")}>Till approvals</button>
          <button className={`tab ${tab === "einvoice" ? "active" : ""}`} type="button" onClick={() => setTab("einvoice")}>E-Invoice (LHDN)</button>
          {isOwner && <button className={`tab ${tab === "account" ? "active" : ""}`} type="button" onClick={() => setTab("account")}>Account &amp; plan</button>}
        </div>
        {loaded && (
          tab === "company" ? <CompanyTab company={company} setCompany={setCompany} isOwner={isOwner} />
          : tab === "printer" ? <PrinterTab printerCfg={printerCfg} setPrinterCfg={setPrinterCfg} />
          : tab === "roles" ? <RolesTab isOwner={isOwner} />
          : tab === "approvals" ? <ApprovalsTab company={company} setCompany={setCompany} isOwner={isOwner} />
          : tab === "account" && isOwner ? <AccountTab />
          : <EInvoiceTab company={company} setCompany={setCompany} isOwner={isOwner} />
        )}
      </div>
    </Shell>
  );
}

export default function Settings() {
  return (
    <RequireAuth roles={["owner", "manager"]} page="settings">
      <SettingsInner />
    </RequireAuth>
  );
}
