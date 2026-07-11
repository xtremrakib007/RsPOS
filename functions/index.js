const { onDocumentUpdated, onDocumentCreated } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();
const db = getFirestore();
const messaging = getMessaging();

async function tokensFor(branchId, topic) {
  const snap = await db.collection("deviceTokens")
    .where("branchId", "in", [branchId, ""])
    .where("topics", "array-contains", topic)
    .get();
  return snap.docs.map((d) => d.id);
}

async function logAndSend({ title, body, type, targetBranchId, tokens, data = {} }) {
  await db.collection("notifications").add({
    title, body, type, targetBranchId, read: false, createdAt: FieldValue.serverTimestamp(),
  });
  if (tokens.length === 0) return;
  await messaging.sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: { type, ...data },
  });
}

// ---------- Low stock alert: fires when inventory quantity drops to/below reorder level ----------
exports.onLowStock = onDocumentUpdated("inventory/{docId}", async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (!after) return;
  const wasLow = before.quantityOnHand <= before.reorderLevel;
  const isLow = after.quantityOnHand <= after.reorderLevel;
  if (isLow && !wasLow) {
    const tokens = await tokensFor(after.branchId, "low_stock");
    await logAndSend({
      title: "Low stock alert",
      body: `${after.productName} is at ${after.quantityOnHand} units (reorder level ${after.reorderLevel}).`,
      type: "low_stock",
      targetBranchId: after.branchId,
      tokens,
      data: { productId: after.productId },
    });
  }
});

// ---------- Transfer status changes ----------
exports.onTransferStatusChange = onDocumentUpdated("stockTransfers/{docId}", async (event) => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (before.status === after.status) return;

  const branchId = after.status === "in_transit" ? after.toBranchId : after.fromBranchId;
  const tokens = await tokensFor(branchId, "transfer");
  await logAndSend({
    title: "Stock transfer update",
    body: `${after.productName} transfer is now "${after.status}".`,
    type: "transfer",
    targetBranchId: branchId,
    tokens,
    data: { transferId: event.params.docId },
  });
});

// ---------- New large expense alert (> configurable threshold) ----------
const EXPENSE_ALERT_THRESHOLD = 500;
exports.onLargeExpense = onDocumentCreated("expenses/{docId}", async (event) => {
  const expense = event.data.data();
  if (expense.amount < EXPENSE_ALERT_THRESHOLD) return;
  const tokens = await tokensFor(expense.branchId, "expense");
  await logAndSend({
    title: "Large expense recorded",
    body: `${expense.category}: ${expense.amount} — ${expense.description}`,
    type: "expense",
    targetBranchId: expense.branchId,
    tokens,
  });
});

// ---------- Daily sales summary, scheduled every day at 21:00 ----------
exports.sendDailySummary = onSchedule({ schedule: "0 21 * * *", timeZone: "UTC" }, async () => {
  const branchesSnap = await db.collection("branches").where("active", "==", true).get();
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  for (const branchDoc of branchesSnap.docs) {
    const branch = branchDoc.data();
    const salesSnap = await db.collection("sales")
      .where("branchId", "==", branchDoc.id)
      .where("createdAt", ">=", startOfDay)
      .get();
    const total = salesSnap.docs.reduce((sum, d) => sum + (d.data().total || 0), 0);
    const tokens = await tokensFor(branchDoc.id, "daily_summary");
    await logAndSend({
      title: `Daily summary — ${branch.name}`,
      body: `${salesSnap.size} transactions, total ${total.toFixed(2)}.`,
      type: "daily_summary",
      targetBranchId: branchDoc.id,
      tokens,
    });
  }
});
