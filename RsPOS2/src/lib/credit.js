// credit.js — money in/out of a credit customer's account (payments on
// account, manual adjustments). Balance is moved in a transaction so a
// sale landing at the same moment isn't overwritten; the append-only
// creditTransactions row is the ledger entry.
import { doc, runTransaction, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase.js";
import { Session } from "./session.jsx";
import { TenantDB } from "./tenantDb.js";

export async function recordCreditTransaction(cust, { kind, amount, reason, method, reference }) {
  const s = Session.get();
  const custRef = doc(db, "companies", s.companyId, "customers", cust.id);
  const delta = kind === "payment" ? -Math.abs(amount) : Math.abs(amount);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(custRef);
    if (!snap.exists()) throw new Error("Customer no longer exists.");
    const newBalance = Math.max(0, Number(snap.data().creditBalance || 0) + delta);
    tx.update(custRef, { creditBalance: newBalance, updatedAt: serverTimestamp(), updatedBy: s.uid });
  });
  await TenantDB.createDoc("creditTransactions", {
    customerId: cust.id, customerName: cust.name || cust.companyName || "Unnamed", kind, amount: Math.abs(amount), reason: reason || "",
    ...(method ? { method } : {}), ...(reference ? { reference } : {}),
  });
}
