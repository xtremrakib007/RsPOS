// CustomerDisplay.jsx — the screen the customer sees: items as they're
// scanned, the total, and "Thank you" with the change after payment.
// Opened from POS → Customer display on the till's second monitor.
// It only shows what the till sends (lib/customerDisplay.js); it reads
// nothing from the database, so it needs no sign-in of its own.
import React, { useEffect, useState } from "react";
import { lastDisplayMessage, subscribeDisplay } from "../lib/customerDisplay.js";
import "../styles/customer-display.css";

const money = (n, c = "RM") => `${c} ${(Number(n) || 0).toFixed(2)}`;

export default function CustomerDisplay() {
  const [msg, setMsg] = useState(() => lastDisplayMessage());
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => subscribeDisplay(setMsg), []);
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 30000); return () => clearInterval(t); }, []);
  // "Thank you" stays up for 10 seconds, then back to the welcome screen.
  useEffect(() => {
    if (msg?.type !== "done") return undefined;
    const t = setTimeout(() => setMsg((m) => (m?.type === "done" ? { ...m, type: "idle" } : m)), 10000);
    return () => clearTimeout(t);
  }, [msg]);

  const company = msg?.companyName || "";
  const cur = msg?.currencyPrefix || "RM";
  const lines = msg?.type === "cart" ? msg.lines || [] : [];

  return (
    <div className="cd-page">
      <header className="cd-head">
        <div className="cd-brand">{msg?.logoUrl ? <img src={msg.logoUrl} alt="" /> : null}<span>{company}</span></div>
        <div className="cd-clock">{clock.toLocaleTimeString("en-MY", { hour: "2-digit", minute: "2-digit" })}</div>
      </header>

      {msg?.type === "done" ? (
        <main className="cd-center">
          <div className="cd-thanks">Terima kasih! Thank you!</div>
          <div className="cd-paid">Paid {money(msg.total, cur)}</div>
          {Number(msg.change) > 0 && <div className="cd-change">Change / Baki <b>{money(msg.change, cur)}</b></div>}
        </main>
      ) : lines.length ? (
        <main className="cd-cart">
          <div className="cd-lines">
            {lines.slice(-12).map((l, i) => (
              <div className="cd-line" key={i}>
                <span className="cd-qty">{l.qty}×</span>
                <span className="cd-name">{l.name}</span>
                <span className="cd-amt">{money(l.total, cur)}</span>
              </div>
            ))}
            {lines.length > 12 && <div className="cd-more">+ {lines.length - 12} more item(s)</div>}
          </div>
          <aside className="cd-total">
            {msg.customerName && <div className="cd-cust">{msg.customerName}</div>}
            {Number(msg.discount) > 0 && <div className="cd-row"><span>Discount</span><span>-{money(msg.discount, cur)}</span></div>}
            {Number(msg.tax) > 0 && <div className="cd-row"><span>Tax</span><span>{money(msg.tax, cur)}</span></div>}
            <div className="cd-label">TOTAL</div>
            <div className="cd-big">{money(msg.total, cur)}</div>
            <div className="cd-count">{msg.itemCount} item(s)</div>
          </aside>
        </main>
      ) : (
        <main className="cd-center">
          <div className="cd-welcome">Selamat datang</div>
          <div className="cd-welcome-sub">Welcome{company ? ` to ${company}` : ""}</div>
        </main>
      )}
    </div>
  );
}
