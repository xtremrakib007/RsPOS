package com.rspos.branch

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.reports.*
import kotlinx.coroutines.tasks.await

/**
 * Handles Step 14 – Branch Management.
 * Collections used:
 *   branches            (Branch)
 *   inventory           (InventoryItem) doc id = "{branchId}_{productId}"
 *   sales               (Sale, filtered by branchId)
 *   stockTransfers      (StockTransfer)
 */
class BranchRepository(
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance()
) {

    // ---------- Branch CRUD ----------

    suspend fun createBranch(branch: Branch): String {
        val ref = db.collection("branches").document()
        val toSave = branch.copy(id = ref.id, createdAt = Timestamp.now())
        ref.set(toSave).await()
        return ref.id
    }

    suspend fun updateBranch(branch: Branch) {
        require(branch.id.isNotBlank()) { "Branch id required for update" }
        db.collection("branches").document(branch.id).set(branch).await()
    }

    suspend fun deactivateBranch(branchId: String) {
        db.collection("branches").document(branchId).update("active", false).await()
    }

    suspend fun listBranches(activeOnly: Boolean = true): List<Branch> {
        var q = db.collection("branches") as com.google.firebase.firestore.Query
        if (activeOnly) q = q.whereEqualTo("active", true)
        return q.get().await().toObjects(Branch::class.java)
    }

    suspend fun getBranch(branchId: String): Branch? =
        db.collection("branches").document(branchId).get().await().toObject(Branch::class.java)

    // ---------- Branch Inventory ----------

    private fun inventoryDocId(branchId: String, productId: String) = "${branchId}_$productId"

    suspend fun getBranchInventory(branchId: String): List<InventoryItem> =
        db.collection("inventory").whereEqualTo("branchId", branchId)
            .get().await().toObjects(InventoryItem::class.java)

    suspend fun adjustStock(branchId: String, productId: String, productName: String, delta: Int) {
        val docRef = db.collection("inventory").document(inventoryDocId(branchId, productId))
        db.runTransaction { txn ->
            val snap = txn.get(docRef)
            val current = snap.toObject(InventoryItem::class.java)?.quantityOnHand ?: 0
            val updated = current + delta
            require(updated >= 0) { "Insufficient stock at branch $branchId for product $productId" }
            val item = InventoryItem(
                id = docRef.id,
                branchId = branchId,
                productId = productId,
                productName = productName,
                quantityOnHand = updated,
                reorderLevel = snap.toObject(InventoryItem::class.java)?.reorderLevel ?: 0,
                lastUpdated = Timestamp.now()
            )
            txn.set(docRef, item)
        }.await()
    }

    suspend fun setReorderLevel(branchId: String, productId: String, level: Int) {
        db.collection("inventory").document(inventoryDocId(branchId, productId))
            .update("reorderLevel", level).await()
    }

    // ---------- Branch Sales ----------

    suspend fun getBranchSales(branchId: String, limit: Long = 50): List<Sale> =
        db.collection("sales")
            .whereEqualTo("branchId", branchId)
            .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .get().await().toObjects(Sale::class.java)

    suspend fun recordSale(sale: Sale): String {
        // 1. write the sale
        val ref = db.collection("sales").document()
        val toSave = sale.copy(id = ref.id, createdAt = Timestamp.now())
        ref.set(toSave).await()
        // 2. decrement stock for each item at that branch
        for (item in sale.items) {
            adjustStock(sale.branchId, item.productId, item.productName, -item.quantity)
        }
        return ref.id
    }

    // ---------- Branch Transfers ----------

    suspend fun requestTransfer(transfer: StockTransfer): String {
        require(transfer.fromBranchId != transfer.toBranchId) { "Source and destination branch must differ" }
        val ref = db.collection("stockTransfers").document()
        val toSave = transfer.copy(id = ref.id, status = "pending", createdAt = Timestamp.now())
        ref.set(toSave).await()
        return ref.id
    }

    suspend fun approveAndShipTransfer(transferId: String) {
        val ref = db.collection("stockTransfers").document(transferId)
        val transfer = ref.get().await().toObject(StockTransfer::class.java)
            ?: error("Transfer $transferId not found")
        require(transfer.status == "pending") { "Transfer is not pending" }
        // deduct from source
        adjustStock(transfer.fromBranchId, transfer.productId, transfer.productName, -transfer.quantity)
        ref.update("status", "in_transit").await()
    }

    suspend fun completeTransfer(transferId: String) {
        val ref = db.collection("stockTransfers").document(transferId)
        val transfer = ref.get().await().toObject(StockTransfer::class.java)
            ?: error("Transfer $transferId not found")
        require(transfer.status == "in_transit") { "Transfer is not in transit" }
        // add to destination
        adjustStock(transfer.toBranchId, transfer.productId, transfer.productName, transfer.quantity)
        ref.update(mapOf("status" to "completed", "completedAt" to Timestamp.now())).await()
    }

    suspend fun cancelTransfer(transferId: String) {
        val ref = db.collection("stockTransfers").document(transferId)
        val transfer = ref.get().await().toObject(StockTransfer::class.java)
            ?: error("Transfer $transferId not found")
        if (transfer.status == "in_transit") {
            // stock already left source; return it
            adjustStock(transfer.fromBranchId, transfer.productId, transfer.productName, transfer.quantity)
        }
        ref.update("status", "cancelled").await()
    }

    suspend fun listTransfers(branchId: String? = null, status: String? = null): List<StockTransfer> {
        var q: com.google.firebase.firestore.Query = db.collection("stockTransfers")
        if (status != null) q = q.whereEqualTo("status", status)
        val all = q.get().await().toObjects(StockTransfer::class.java)
        return if (branchId == null) all
        else all.filter { it.fromBranchId == branchId || it.toBranchId == branchId }
    }

    // ---------- Branch Reports (comparison across branches) ----------

    data class BranchSummary(
        val branchId: String,
        val branchName: String,
        val salesTotal: Double,
        val transactionCount: Int,
        val lowStockCount: Int
    )

    suspend fun branchComparisonReport(from: java.util.Date, to: java.util.Date): List<BranchSummary> {
        val branches = listBranches()
        val result = mutableListOf<BranchSummary>()
        for (branch in branches) {
            val sales = db.collection("sales")
                .whereEqualTo("branchId", branch.id)
                .whereGreaterThanOrEqualTo("createdAt", Timestamp(from))
                .whereLessThan("createdAt", Timestamp(to))
                .get().await().toObjects(Sale::class.java)
            val inventory = getBranchInventory(branch.id)
            val lowStock = inventory.count { it.quantityOnHand <= it.reorderLevel }
            result.add(
                BranchSummary(
                    branchId = branch.id,
                    branchName = branch.name,
                    salesTotal = sales.sumOf { it.total },
                    transactionCount = sales.size,
                    lowStockCount = lowStock
                )
            )
        }
        return result.sortedByDescending { it.salesTotal }
    }
}
