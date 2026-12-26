// Legal.jsx — public Terms of Service and Privacy Notice (Malaysia PDPA
// 2010), linked from sign-up, sign-in and Settings.
//
// This is a sensible starting text for a Malaysian POS subscription, NOT
// legal advice: have it reviewed by a lawyer and fill in the operator's
// details (LEGAL_ENTITY below) before selling.
import React from "react";
import { Link } from "react-router-dom";

export const TERMS_VERSION = "2026-09";
const LEGAL_ENTITY = {
  name: "[Your company name] (SSM [registration no.])",
  address: "[Business address, Malaysia]",
  email: "[support email]",
  phone: "[support phone / WhatsApp]",
};

function LegalShell({ title, children }) {
  return (
    <div className="einv-page">
      <div className="einv-card legal-card" style={{ maxWidth: 820 }}>
        <div className="einv-eyebrow">RsSmart POS · version {TERMS_VERSION}</div>
        <h1>{title}</h1>
        {children}
        <p className="hint" style={{ marginTop: 24 }}>
          <Link to="/terms">Terms of Service</Link> · <Link to="/privacy">Privacy Notice</Link> · <Link to="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}

export function Terms() {
  const e = LEGAL_ENTITY;
  return (
    <LegalShell title="Terms of Service">
      <p>These terms are between you (the business that signs up, "you") and {e.name}, {e.address} ("we"), for the RsSmart POS point-of-sale service ("the Service").</p>
      <h2>1. The Service</h2>
      <p>RsSmart POS is a cloud point-of-sale and back-office system: selling, inventory, purchasing, customers, accounting reports and LHDN e-Invoice tools. It runs in a web browser and needs an internet connection for most features; selling continues offline for a limited time and syncs when the connection returns.</p>
      <h2>2. Your account</h2>
      <ul>
        <li>You must give true details about your business and keep your login details secret. You are responsible for everything done under your company's accounts, including by staff you add.</li>
        <li>You decide who on your team gets which role. Remove access promptly when someone leaves.</li>
      </ul>
      <h2>3. Free trial, plans and payment</h2>
      <ul>
        <li>New companies get a free trial (currently 14 days). After the trial, continued use needs a paid plan.</li>
        <li>Fees, billing period and what each plan includes are as shown when you subscribe or on your invoice. Fees are payable in advance and are not refundable for part periods unless the law requires.</li>
        <li>If payment is overdue we may limit the Service (for example stop new sales) after notice and a grace period. Your data stays available to export during that time.</li>
      </ul>
      <h2>4. Your data</h2>
      <ul>
        <li>Your business data (products, sales, customers, staff) belongs to you. We process it only to provide the Service, as described in the <Link to="/privacy">Privacy Notice</Link>.</li>
        <li>You can export your data at any time (Backup &amp; Restore). When you close your account we delete your data within 60 days, except where the law requires us to keep records.</li>
        <li>You are responsible for having the right to collect and use personal data of your own customers and staff (for example consent for marketing) under the Personal Data Protection Act 2010.</li>
      </ul>
      <h2>5. Tax and e-Invoice</h2>
      <p>RsSmart POS helps you calculate SST, round cash bills and prepare LHDN e-Invoices, but you remain responsible for your tax registrations, the rates you set, and what you submit to LHDN and the Royal Malaysian Customs Department. Check your settings with your accountant.</p>
      <h2>6. Acceptable use</h2>
      <p>Do not use the Service for anything illegal, to sell prohibited goods, to attack or overload the Service, or to access other companies' data.</p>
      <h2>7. Availability and changes</h2>
      <p>We work to keep the Service available and backed up but cannot promise it will never be interrupted. We may improve or change features; we will give reasonable notice of changes that materially reduce what you pay for.</p>
      <h2>8. Liability</h2>
      <p>To the extent the law allows, we are not liable for indirect losses (such as lost profit or lost sales), and our total liability in any 12 months is limited to the fees you paid us in that period. Nothing in these terms limits rights you have under the Consumer Protection Act 1999 where it applies.</p>
      <h2>9. Ending</h2>
      <p>You can stop using the Service and close your account at any time. We may suspend or close an account that breaks these terms or stays unpaid, after notice.</p>
      <h2>10. Law</h2>
      <p>These terms are governed by the laws of Malaysia and the courts of Malaysia have jurisdiction.</p>
      <h2>Contact</h2>
      <p>{e.email} · {e.phone}</p>
    </LegalShell>
  );
}

export function Privacy() {
  const e = LEGAL_ENTITY;
  return (
    <LegalShell title="Privacy Notice (PDPA 2010)">
      <p>This notice explains how {e.name} ("we") handles personal data in RsSmart POS, as required by the Personal Data Protection Act 2010 (PDPA). <i>Notis ini juga boleh didapati dalam Bahasa Melayu — ringkasan di bawah.</i></p>
      <h2>Two kinds of personal data</h2>
      <ol>
        <li><b>Your account data</b> — the business owner's and staff's names, usernames, email, phone, role and sign-in activity. We are the data user for this.</li>
        <li><b>Data you keep in RsSmart POS about your customers, suppliers and staff</b> — for example customer names, phone numbers, addresses, MyKad / TIN for e-Invoices, purchase history. <b>You</b> are the data user for this; we process it for you only to provide the Service.</li>
      </ol>
      <h2>What we use it for</h2>
      <ul>
        <li>Running the Service: signing in, selling, receipts, reports, e-Invoice submission to LHDN when you turn it on.</li>
        <li>Support, security (preventing fraud and misuse), backups and fixing faults (crash reports).</li>
        <li>Billing and messages about your account. Marketing only if you agreed, and you can opt out any time.</li>
      </ul>
      <h2>Who we share it with</h2>
      <ul>
        <li>Our hosting and infrastructure provider (Google Cloud / Firebase), which stores data for us under contract. Data may be stored in data centres outside Malaysia with protection comparable to the PDPA.</li>
        <li>LHDN (MyInvois) — only e-Invoice details, and only when you use that feature.</li>
        <li>Payment providers for your subscription, and authorities where the law requires.</li>
      </ul>
      <p>We do not sell personal data.</p>
      <h2>How long we keep it</h2>
      <p>While your account is active, then up to 60 days after closure (backups may take a little longer to expire), except records the law requires to be kept longer (for example tax records, generally 7 years).</p>
      <h2>Security</h2>
      <p>Access is by login and role, data is encrypted in transit and at rest, each company's data is isolated by security rules, and secrets such as your MyInvois credentials are kept server-side.</p>
      <h2>Your rights</h2>
      <p>You may ask to access or correct your personal data, withdraw consent, or limit how it is used, by contacting us. The business owner can export all company data (Backup &amp; Restore) and ask us to close the account and delete the data. Customers of a shop should contact that shop first.</p>
      <h2>Ringkasan (Bahasa Melayu)</h2>
      <p>Kami memproses data peribadi dalam RsSmart POS untuk menyediakan perkhidmatan POS, sokongan, keselamatan dan bil. Data pelanggan kedai anda adalah milik anda; kami hanya memprosesnya bagi pihak anda. Kami tidak menjual data peribadi. Anda boleh meminta akses, pembetulan atau pemadaman data dengan menghubungi kami.</p>
      <h2>Contact</h2>
      <p>{e.email} · {e.phone} · {e.address}</p>
    </LegalShell>
  );
}
