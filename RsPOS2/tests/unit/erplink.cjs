// ERP link (functions/erpLink.js, src/lib/stock.js): a company linked to the
// STSB ERP sells from the ERP's stock.
const fs = require("fs");
const path = require("path");
const L = require("../../functions/erpLink.js");
let fails = 0;
const t = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) fails++; };

(async () => {
  const S = await import(path.join(__dirname, "../../src/lib/stock.js"));
  const good = { enabled: true, url: "https://us-central1-stfm-sales.cloudfunctions.net/rsposMovement", secret: "a".repeat(48) };
  t("a complete link is used", L.usableLink(good));
  t("switched off: not used", !L.usableLink({ ...good, enabled: false }));
  t("http (not https) is never called", !L.usableLink({ ...good, url: "http://us-central1-x.cloudfunctions.net/rsposMovement" }));
  t("a short secret is refused", !L.usableLink({ ...good, secret: "short" }));
  t("no link record: nothing is sent", !L.usableLink(undefined));
  t("only sales and refunds go to the ERP", [...L.POSTED_TYPES].sort().join() === "refund,sale");

  t("a product from the ERP is ERP-managed", S.erpManaged({ erpLinked: true }));
  t("the outlet's own product is not", !S.erpManaged({ name: "Roti" }));
  let msg = "";
  try { S.assertNotErpManaged([{ name: "Roti" }, { name: "Beras 5kg", erpLinked: true }]); } catch (e) { msg = e.message; }
  t("adjusting / receiving an ERP product is refused, naming it", /^Beras 5kg is managed in the ERP/.test(msg), msg);
  let ok = true;
  try { S.assertNotErpManaged([{ name: "Roti" }]); } catch { ok = false; }
  t("the outlet's own products are adjusted as before", ok);

  const rules = fs.readFileSync(path.join(__dirname, "../../firebase/firestore.rules"), "utf8");
  t("no rule opens erpLinks (the secret stays server-side)", !/erpLinks/.test(rules));
  const ops = fs.readFileSync(path.join(__dirname, "../../src/lib/stockOps.js"), "utf8");
  t("every Inventory stock change checks for ERP products", /assertNotErpManaged\(snaps/.test(ops));
  for (const f of ["PurchaseOrders.jsx", "PurchaseReturns.jsx"]) {
    t(`${f}: ERP products are received / returned in the ERP`, /assertNotErpManaged\(\[\.\.\.dataById\.values\(\)\]\)/.test(fs.readFileSync(path.join(__dirname, "../../src/pages", f), "utf8")));
  }
  const checkout = fs.readFileSync(path.join(__dirname, "../../src/lib/checkout.js"), "utf8");
  t("till sales are NOT blocked (they are what the ERP takes off its stock)", !/assertNotErpManaged/.test(checkout));
  console.log(fails ? `\n${fails} failed` : "\nall passed");
  process.exit(fails ? 1 : 0);
})();
