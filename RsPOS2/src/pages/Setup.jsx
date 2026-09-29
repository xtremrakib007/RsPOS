// Setup.jsx — first-run wizard for a newly signed-up shop (owner only):
// business details → tax & rounding → first products → receipt → done.
// Every step saves as it goes and can be skipped; everything here can be
// changed later in Settings / Products. Finishing sets company.setupDone.
import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { doc, getDoc, updateDoc } from "firebase/firestore";
import { db } from "../firebase.js";
import { RequireAuth } from "../components/RequireAuth.jsx";
import { Shell } from "../components/Shell.jsx";
import { TenantDB } from "../lib/tenantDb.js";
import { useSession } from "../lib/session.jsx";
import { useToast } from "../lib/ui.jsx";
import { bucketFor } from "../lib/stock.js";

const STEPS = ["Your business", "Tax & rounding", "First products", "Receipt", "Ready"];
const emptyRow = () => ({ name: "", barcode: "", price: "", costPrice: "", stock: "" });

function SetupInner() {
  const { session } = useSession();
  const toast = useToast();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [company, setCompany] = useState(null);
  const [biz, setBiz] = useState({ name: "", registrationNo: "", address: "", phone: "" });
  const [tax, setTax] = useState({ sst: false, taxNo: "", salesTaxRate: 0, serviceTaxRate: 0, cashRounding: true });
  const [rows, setRows] = useState([emptyRow(), emptyRow(), emptyRow()]);
  const [receipt, setReceipt] = useState({ footerMessage: "Thank you, come again!", receiptPolicy: "Goods sold are not returnable or refundable.", receiptLanguage: "en-ms" });
  const [busy, setBusy] = useState(false);
  const companyRef = doc(db, "companies", session.companyId);

  useEffect(() => {
    getDoc(companyRef).then((s) => {
      const c = s.data() || {};
      setCompany(c);
      setBiz({ name: c.name || "", registrationNo: c.registrationNo || "", address: c.address || "", phone: c.phone || "" });
      setTax({ sst: !!(c.taxNo || c.salesTaxRate || c.serviceTaxRate), taxNo: c.taxNo || "", salesTaxRate: c.salesTaxRate || 0, serviceTaxRate: c.serviceTaxRate || 0, cashRounding: c.cashRounding !== false });
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.companyId]);

  async function saveStep() {
    setBusy(true);
    try {
      if (step === 0) {
        if (!biz.name.trim()) throw new Error("Enter your shop name.");
        await updateDoc(companyRef, { name: biz.name.trim(), registrationNo: biz.registrationNo.trim(), address: biz.address.trim(), phone: biz.phone.trim() });
      } else if (step === 1) {
        await updateDoc(companyRef, {
          taxNo: tax.sst ? tax.taxNo.trim() : "",
          salesTaxRate: tax.sst ? Number(tax.salesTaxRate || 0) : 0, serviceTaxRate: tax.sst ? Number(tax.serviceTaxRate || 0) : 0,
          cashRounding: !!tax.cashRounding,
        });
      } else if (step === 2) {
        const bucket = bucketFor(session.branchId);
        const good = rows.filter((r) => r.name.trim() && r.price !== "");
        for (const r of good) {
          const stock = Number(r.stock || 0);
          await TenantDB.createDoc("products", {
            name: r.name.trim(), sku: "", barcode: r.barcode.trim(), plu: "", category: "General", brand: "", unit: "pcs",
            price: Number(r.price), costPrice: Number(r.costPrice || 0), wholesalePrice: null, memberPrice: null, dealerPrice: null,
            taxCategory: "sales", taxRateOverride: null, supplierId: null, reorderLevel: 0, stockQty: stock, branchStock: stock ? { [bucket]: stock } : {},
            variants: [], unitConversions: [], altBarcodes: [], qtyBreaks: [], trackSerials: false, openPrice: false, quickKey: false,
          });
        }
        if (good.length) toast.ok(`${good.length} product(s) added`);
      } else if (step === 3) {
        const exists = await TenantDB.getDocById("settings", "company");
        const payload = { footerMessage: receipt.footerMessage.trim(), receiptPolicy: receipt.receiptPolicy.trim(), receiptLanguage: receipt.receiptLanguage };
        if (exists) await TenantDB.updateDocById("settings", "company", payload);
        else await TenantDB.createDoc("settings", { paperWidth: "80mm", ...payload }, "company");
      }
      setStep((s) => s + 1);
    } catch (e) {
      toast.err(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function finish(to) {
    await updateDoc(companyRef, { setupDone: true }).catch(() => {});
    navigate(to);
  }

  if (!company) return <Shell title="Set up your shop"><div className="content"><p className="hint">Loading…</p></div></Shell>;
  const b = (k) => (e) => setBiz((x) => ({ ...x, [k]: e.target.value }));
  const tx = (k) => (e) => setTax((x) => ({ ...x, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  return (
    <Shell title="Set up your shop">
      <div className="content" style={{ maxWidth: 760 }}>
        <h1>Set up your shop</h1>
        <ol className="setup-steps">
          {STEPS.map((s, i) => <li key={s} className={i === step ? "active" : i < step ? "done" : ""}>{s}</li>)}
        </ol>
        <div className="card">
          {step === 0 && (
            <>
              <h2>Your business</h2>
              <p className="hint">Printed on receipts and invoices.</p>
              <div className="field"><label htmlFor="st-name">Shop / company name</label><input id="st-name" value={biz.name} onChange={b("name")} /></div>
              <div className="field"><label htmlFor="st-reg">SSM registration no. <span className="hint">(optional)</span></label><input id="st-reg" value={biz.registrationNo} placeholder="202601012345 (1234567-A)" onChange={b("registrationNo")} /></div>
              <div className="field"><label htmlFor="st-addr">Address</label><textarea id="st-addr" rows={2} value={biz.address} onChange={b("address")} /></div>
              <div className="field"><label htmlFor="st-phone">Phone</label><input id="st-phone" value={biz.phone} onChange={b("phone")} /></div>
            </>
          )}
          {step === 1 && (
            <>
              <h2>Tax &amp; rounding</h2>
              <label className="einv-check"><input type="checkbox" checked={tax.sst} onChange={tx("sst")} /><span>My business is registered for SST</span></label>
              {tax.sst && (
                <>
                  <div className="field"><label htmlFor="st-sst">SST registration no.</label><input id="st-sst" value={tax.taxNo} onChange={tx("taxNo")} /></div>
                  <div className="field-row">
                    <div className="field"><label htmlFor="st-str">Sales tax % <span className="hint">(5 or 10; basic groceries are usually exempt — set per product)</span></label><input id="st-str" type="number" min="0" step="0.01" value={tax.salesTaxRate} onChange={tx("salesTaxRate")} /></div>
                    <div className="field"><label htmlFor="st-svr">Service tax %</label><input id="st-svr" type="number" min="0" step="0.01" value={tax.serviceTaxRate} onChange={tx("serviceTaxRate")} /></div>
                  </div>
                </>
              )}
              <label className="einv-check"><input type="checkbox" checked={tax.cashRounding} onChange={tx("cashRounding")} /><span>Round cash bills to the nearest 5 sen</span></label>
              <p className="hint">e-Invoice (LHDN) can be turned on later in Settings → E-Invoice.</p>
            </>
          )}
          {step === 2 && (
            <>
              <h2>First products</h2>
              <p className="hint">Add a few now to try a sale. Have a list already? Import it from Excel in Products → Import after setup.</p>
              <div className="table-wrap"><table>
                <thead><tr><th>Name</th><th>Barcode</th><th className="num">Price</th><th className="num">Cost</th><th className="num">Stock</th></tr></thead>
                <tbody>{rows.map((r, i) => {
                  const up = (k) => (e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)));
                  return (
                    <tr key={i}>
                      <td><input aria-label={`Product ${i + 1} name`} value={r.name} onChange={up("name")} /></td>
                      <td><input aria-label={`Product ${i + 1} barcode`} value={r.barcode} onChange={up("barcode")} /></td>
                      <td><input aria-label={`Product ${i + 1} price`} type="number" step="0.01" style={{ width: 90 }} value={r.price} onChange={up("price")} /></td>
                      <td><input aria-label={`Product ${i + 1} cost`} type="number" step="0.01" style={{ width: 90 }} value={r.costPrice} onChange={up("costPrice")} /></td>
                      <td><input aria-label={`Product ${i + 1} stock`} type="number" style={{ width: 80 }} value={r.stock} onChange={up("stock")} /></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              <button className="btn btn-sm" type="button" onClick={() => setRows((rs) => [...rs, emptyRow()])}>+ Another product</button>
            </>
          )}
          {step === 3 && (
            <>
              <h2>Receipt</h2>
              <div className="field"><label htmlFor="st-policy">Returns / refund policy <span className="hint">(empty = none)</span></label><input id="st-policy" value={receipt.receiptPolicy} onChange={(e) => setReceipt((x) => ({ ...x, receiptPolicy: e.target.value }))} /></div>
              <div className="field"><label htmlFor="st-footer">Message at the bottom of receipts</label><input id="st-footer" value={receipt.footerMessage} onChange={(e) => setReceipt((x) => ({ ...x, footerMessage: e.target.value }))} /></div>
              <div className="field"><label htmlFor="st-lang">Receipt language</label>
                <select id="st-lang" value={receipt.receiptLanguage} onChange={(e) => setReceipt((x) => ({ ...x, receiptLanguage: e.target.value }))}>
                  <option value="en">English</option><option value="ms">Bahasa Melayu</option><option value="en-ms">English + Bahasa Melayu</option>
                </select>
              </div>
              <p className="hint">Connect a receipt printer, scanner, cash drawer or scale any time in <Link to="/hardware">Hardware &amp; Devices</Link>.</p>
            </>
          )}
          {step === 4 && (
            <>
              <h2>You're ready to sell</h2>
              <ul className="setup-next">
                <li><Link to="/employees">Add your staff</Link> — give each cashier their own login.</li>
                <li><Link to="/products">Import or add products</Link> — scan barcodes into the product form.</li>
                <li><Link to="/hardware">Connect your printer and scanner</Link>.</li>
                <li>Open the day in <b>Cash Register</b> with your opening float, then start selling.</li>
              </ul>
              <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
                <button className="btn btn-primary" type="button" onClick={() => finish("/cash-register")}>Open the till</button>
                <button className="btn" type="button" onClick={() => finish("/dashboard")}>Go to dashboard</button>
              </div>
            </>
          )}
          {step < 4 && (
            <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
              {step > 0 && <button className="btn" type="button" onClick={() => setStep((s) => s - 1)}>Back</button>}
              <span style={{ flex: 1 }}></span>
              {step > 0 && <button className="btn btn-ghost" type="button" onClick={() => setStep((s) => s + 1)}>Skip</button>}
              <button className="btn btn-primary" type="button" disabled={busy} onClick={saveStep}>{busy ? "Saving…" : "Save & continue"}</button>
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}

export default function Setup() {
  return <RequireAuth roles={["owner"]}><SetupInner /></RequireAuth>;
}
