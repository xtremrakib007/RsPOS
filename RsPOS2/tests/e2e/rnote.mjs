import { launch, login, BASE } from "./lib.mjs";
import { openDayIfNeeded, gotoPos, scan, pay } from "./pos.mjs";
import { ok, q, saleByNo, receiptNo, results } from "./p1lib.mjs";
const fake = (path, body = "") => fetch("http://127.0.0.1:7788" + path, { method: "POST", body }).then((r) => r.json());
q('(async () => { await db.doc(`companies/${cid}`).set({ einvoice: { enabled: true, credentialsConfigured: true, tin: "C2584563200", idType: "BRN", idValue: "201901012345", msicCode: "47190", environment: "sandbox" } }, { merge: true }); await db.doc(`companies/${cid}/private/einvoice`).set({ clientId: "c", clientSecret: "good-secret", environment: "sandbox" }); return 1; })()');
const c = await launch();
await login(c.page, "cashier1", "Passw0rd!");
await openDayIfNeeded(c.page); await gotoPos(c.page);
await scan(c.page, "9556001234567"); await scan(c.page, "9556001234567");
const A = saleByNo(receiptNo(await pay(c.page, "Card")));
await gotoPos(c.page); await scan(c.page, "9556001234567");
const B = saleByNo(receiptNo(await pay(c.page, "Card")));
const o = await launch();
await login(o.page, "owner1", "Passw0rd!");
await o.page.goto(BASE + "/einvoice"); await o.page.waitForTimeout(2000);
const buyer = { name: "Ali bin Abu", idType: "NRIC", idValue: "900101145678", addressLine: "5 Jalan Mawar", city: "Shah Alam", postcode: "40000", state: "10", email: "ali@example.com", phone: "0123456789" };
const sub = await o.page.evaluate(async ([id, b]) => (await import("/src/lib/einvoice.js")).submitEInvoice(id, b), [A.id, buyer]);
ok("sale A issued its own e-Invoice", sub.status === "submitted", JSON.stringify(sub));
// B: pretend its month was already consolidated.
q(`(async () => { await db.doc(\`companies/\${cid}/sales/${B.id}\`).update({ einvoiceStatus: "consolidated", einvoiceConsolidation: { month: "2026-08", codeNumber: "CONS-202608-01", uuid: "CONSUUID0000000000000000001" } }); return 1; })()`);
const res = await o.page.evaluate(async ([id]) => {
  const { refundSaleLines } = await import("/src/lib/checkout.js");
  const { submitRefundNote } = await import("/src/lib/einvoice.js");
  await refundSaleLines(id, [{ index: 0, qty: 1 }], { reason: "damaged", till: null });
  return submitRefundNote(id, 0);
}, [A.id]);
const docs = await fake("/__docs");
const inv = docs[res.uuid]?.json.Invoice[0];
ok("refund note sent: type 04, refers to A's e-Invoice, RM25.50, same buyer",
  res.status === "submitted" && inv?.InvoiceTypeCode[0]._ === "04" && inv.BillingReference[0].InvoiceDocumentReference[0].UUID[0]._ === sub.uuid
  && inv.LegalMonetaryTotal[0].PayableAmount[0]._ === 25.5 && inv.AccountingCustomerParty[0].Party[0].PartyLegalEntity[0].RegistrationName[0]._ === "Ali bin Abu",
  JSON.stringify({ res, pay: inv?.LegalMonetaryTotal?.[0]?.PayableAmount }));
const A2 = saleByNo(A.receiptNo);
ok("refund note status saved on the refund", A2.refunds[0].einvoice?.status === "submitted" && A2.refunds[0].einvoice.codeNumber === `RN-${A.receiptNo}-1`);
await o.page.evaluate(async ([id]) => { const { refundSaleLines } = await import("/src/lib/checkout.js"); await refundSaleLines(id, null, { reason: "x", till: null }); }, [B.id]);
await o.page.goto(BASE + "/einvoice"); await o.page.waitForTimeout(2000);
await o.page.getByRole("button", { name: "Refund notes" }).click(); await o.page.waitForTimeout(2500);
const body = await o.page.locator("body").innerText();
ok("Refund notes tab lists both refunds with their status", body.includes(A.receiptNo) && body.includes(B.receiptNo) && /Refund note needed/.test(body) && /Consolidated 2026-08/.test(body), body.slice(0, 300));
await o.page.locator("tr", { hasText: B.receiptNo }).getByRole("button", { name: "Send" }).click(); await o.page.waitForTimeout(3500);
const rnB = Object.values(await fake("/__docs")).filter((d) => d.codeNumber === `RN-${B.receiptNo}-1`).at(-1)?.json.Invoice[0];
ok("refund note for a consolidated sale: General Public, refers to the consolidated e-Invoice, class 004",
  rnB && rnB.AccountingCustomerParty[0].Party[0].PartyIdentification[0].ID[0]._ === "EI00000000010"
  && rnB.BillingReference[0].InvoiceDocumentReference[0].UUID[0]._ === "CONSUUID0000000000000000001"
  && rnB.InvoiceLine[0].Item[0].CommodityClassification[0].ItemClassificationCode[0]._ === "004");
await o.page.locator("tr", { hasText: A.receiptNo }).getByRole("button", { name: "Check" }).click(); await o.page.waitForTimeout(3000);
ok("status check marks A's refund note validated", saleByNo(A.receiptNo).refunds[0].einvoice.status === "validated");
await gotoPos(c.page); await scan(c.page, "9556001234567");
const C = saleByNo(receiptNo(await pay(c.page, "Card")));
const err = await o.page.evaluate(async ([id]) => {
  const { refundSaleLines } = await import("/src/lib/checkout.js");
  const { submitRefundNote } = await import("/src/lib/einvoice.js");
  await refundSaleLines(id, null, { reason: "x", till: null });
  try { await submitRefundNote(id, 0); return "sent"; } catch (e) { return e.message; }
}, [C.id]);
ok("refund on a not-yet-consolidated sale needs no note", /netted off the monthly consolidated/.test(err), err);
ok("no page errors", o.errors.length === 0 && c.errors.length === 0, [...o.errors, ...c.errors].join(" | "));
console.log(`\n${results.filter((x) => x.startsWith("PASS")).length}/${results.length} passed`);
await o.browser.close(); await c.browser.close();
