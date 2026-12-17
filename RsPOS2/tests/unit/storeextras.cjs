// Gift cards, layby, clock-in and returns without a receipt (src/lib/storeExtras.js).
let fails = 0;
const t = (name, cond, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name} ${extra}`); if (!cond) fails++; };
(async () => {
  const X = await import("../../src/lib/storeExtras.js");
  const fs = require("fs");
  const read = (p) => fs.readFileSync(__dirname + "/../../" + p, "utf8");

  // gift cards
  let n = 0;
  const code = X.newGiftCode(() => (n++ % 31) / 31);
  t("a new code reads GC-XXXX-XXXX", /^GC-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), code);
  t("typed codes are cleaned", X.cleanGiftCode(" gc 7kq2m9xa ") === "GC-7KQ2-M9XA" && X.cleanGiftCode("7KQ2-M9XA") === "GC-7KQ2-M9XA");
  t("look-alike letters are not codes", X.cleanGiftCode("GC-0OI1-LLLL") === "" && X.cleanGiftCode("GC-12") === "");
  const card = { balance: 50, status: "active" };
  t("spend up to the balance", X.giftCardProblem(card, 50) === "" && /Only 50.00 left/.test(X.giftCardProblem(card, 50.01)));
  t("void and expired cards refused", /cancelled/.test(X.giftCardProblem({ ...card, status: "void" }, 1)) && /expired/.test(X.giftCardProblem({ ...card, expiresAt: 1 }, 1, 2)));
  t("unknown card refused", /No gift card/.test(X.giftCardProblem(null, 1)));
  const uses = X.giftCardUses({ paymentMethod: "split", splits: [{ method: "cash", amount: 10 }, { method: "giftcard", code: "gc7kq2m9xa", amount: 15 }, { method: "giftcard", code: "GC-7KQ2-M9XA", amount: 5 }] }, 30);
  t("split gift card parts add up per card", uses.length === 1 && uses[0].code === "GC-7KQ2-M9XA" && uses[0].amount === 20, JSON.stringify(uses));
  t("a gift card payment takes the total", X.giftCardUses({ paymentMethod: "giftcard", giftCardCode: "GC-7KQ2-M9XA" }, 12.3)[0].amount === 12.3);

  // layby
  const l = { total: 200, payments: [{ amount: 40 }], status: "open" };
  t("paid and balance", X.laybyPaid(l) === 40 && X.laybyBalance(l) === 160);
  t("deposit at least 20%", /at least 40.00/.test(X.laybyPaymentProblem({ total: 200, payments: [] }, 30, { first: true })) && X.laybyPaymentProblem({ total: 200, payments: [] }, 40, { first: true }) === "");
  t("never more than owed", /more than the 160.00/.test(X.laybyPaymentProblem(l, 161)) && X.laybyPaymentProblem(l, 160) === "");
  t("closed laybys take no payments", /closed/.test(X.laybyPaymentProblem({ ...l, status: "collected" }, 10)));

  // clock-in
  const h = (x) => Date.parse(`2026-12-17T${x}:00Z`);
  const recs = [
    { uid: "a", name: "Aina", inAt: h("01:00"), outAt: h("09:30") },
    { uid: "a", name: "Aina", inAt: h("10:00"), outAt: h("11:00") },
    { uid: "b", name: "Bala", inAt: h("02:00") },
    { uid: "c", name: "Chin", inAt: h("01:00"), outAt: h("05:00"), status: "void" },
  ];
  const hours = X.hoursByStaff(recs, h("04:00"));
  t("hours per person, open shift up to now, void left out", hours.length === 2 && hours[0].uid === "a" && hours[0].hours === 9.5 && hours[1].minutes === 120 && hours[1].open, JSON.stringify(hours));
  t("the open shift", X.openShift(recs, "b")?.name === "Bala" && X.openShift(recs, "a") === null);

  // returns without a receipt
  const ok = { lines: [{ productId: "p", qty: 2, price: 10 }], reason: "Lost receipt", approvedBy: "Mgr", limit: 100, method: "cash" };
  t("a return within the limit with approval", X.noReceiptProblem(ok) === "" && X.returnAmount(ok.lines) === 20);
  t("needs a manager", /manager/.test(X.noReceiptProblem({ ...ok, approvedBy: "" })));
  t("needs a reason", /reason/.test(X.noReceiptProblem({ ...ok, reason: " " })));
  t("up to the limit", /limited to 15.00/.test(X.noReceiptProblem({ ...ok, limit: 15 })));
  t("cash or store credit", /cash or store credit/.test(X.noReceiptProblem({ ...ok, method: "card" })));

  // wiring
  const rules = read("firebase/firestore.rules");
  for (const m of ["giftCards", "giftCardMoves", "laybys", "attendance", "noReceiptReturns"]) t(`rules for ${m}`, rules.includes(`match /${m}/{`));
  const co = read("src/lib/checkout.js");
  t("checkout takes gift card payments in the transaction", /giftCardUses\(payment, total\)/.test(co) && /giftCardProblem\(/.test(co));
  t("checkout collects a layby without taking stock twice", /payment\.laybyId/.test(co));
  t("refunds can be given as store credit", /opts\.storeCredit/.test(co));
  const app = read("src/App.jsx");
  for (const p of ["/gift-cards", "/laybys", "/attendance"]) t(`page ${p}`, app.includes(`path="${p}"`));
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL  crashed " + e.message); process.exit(1); });
