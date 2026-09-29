// BuyerForm.jsx — the buyer details LHDN needs on an individual e-invoice.
// Used by the public receipt-QR request page and by staff (Order History,
// E-Invoice page) entering details for a customer at the counter.
import React from "react";
import { MY_STATES, BUYER_ID_TYPES } from "../lib/einvoice.js";

export const EMPTY_BUYER = { name: "", idType: "NRIC", idValue: "", tin: "", sstNo: "", addressLine: "", city: "", postcode: "", state: "", email: "", phone: "" };

export function BuyerForm({ value, onChange, idPrefix = "bf" }) {
  const b = value;
  const set = (patch) => onChange({ ...b, ...patch });
  const business = b.idType === "BRN";
  const f = (key) => `${idPrefix}-${key}`;
  return (
    <>
      <div className="field"><label htmlFor={f("name")}>{business ? "Company name (as registered)" : "Full name (as in MyKad / passport)"}</label>
        <input id={f("name")} value={b.name} autoComplete="name" onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor={f("idType")}>ID type</label>
          <select id={f("idType")} value={b.idType} onChange={(e) => set({ idType: e.target.value })}>
            {BUYER_ID_TYPES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor={f("idValue")}>{business ? "Registration no. (BRN)" : b.idType === "NRIC" ? "MyKad no. (12 digits)" : "ID / passport no."}</label>
          <input id={f("idValue")} className="mono" value={b.idValue} inputMode={b.idType === "NRIC" ? "numeric" : "text"} placeholder={b.idType === "NRIC" ? "900101145678" : ""} onChange={(e) => set({ idValue: e.target.value })} />
        </div>
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor={f("tin")}>Tax ID (TIN){business ? "" : <span className="hint"> — optional for individuals</span>}</label>
          <input id={f("tin")} className="mono" value={b.tin} placeholder={business ? "C1234567890" : "IG12345678901"} onChange={(e) => set({ tin: e.target.value })} />
        </div>
        <div className="field"><label htmlFor={f("sst")}>SST registration no. <span className="hint">— if any</span></label>
          <input id={f("sst")} className="mono" value={b.sstNo} onChange={(e) => set({ sstNo: e.target.value })} />
        </div>
      </div>
      <div className="field"><label htmlFor={f("addr")}>Address</label>
        <input id={f("addr")} value={b.addressLine} autoComplete="street-address" onChange={(e) => set({ addressLine: e.target.value })} />
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor={f("city")}>City</label><input id={f("city")} value={b.city} autoComplete="address-level2" onChange={(e) => set({ city: e.target.value })} /></div>
        <div className="field"><label htmlFor={f("pc")}>Postcode</label><input id={f("pc")} className="mono" inputMode="numeric" maxLength={5} value={b.postcode} autoComplete="postal-code" onChange={(e) => set({ postcode: e.target.value.replace(/\D/g, "") })} /></div>
      </div>
      <div className="field"><label htmlFor={f("state")}>State</label>
        <select id={f("state")} value={b.state} onChange={(e) => set({ state: e.target.value })}>
          <option value="">Choose…</option>
          {MY_STATES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor={f("email")}>Email <span className="hint">— LHDN sends the e-invoice here</span></label><input id={f("email")} type="email" value={b.email} autoComplete="email" onChange={(e) => set({ email: e.target.value })} /></div>
        <div className="field"><label htmlFor={f("phone")}>Phone</label><input id={f("phone")} type="tel" value={b.phone} autoComplete="tel" placeholder="0123456789" onChange={(e) => set({ phone: e.target.value })} /></div>
      </div>
    </>
  );
}
