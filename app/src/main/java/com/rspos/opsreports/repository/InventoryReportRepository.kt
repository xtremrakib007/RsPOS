package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.StockLevel
import com.rspos.opsreports.model.InventoryReportSummary
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Calendar
import java.util.Date

/** Inventory Reports. Reads directly from Phase 2's inventory collections (stockLevels, lowStockAlerts, productBatches, stockMovements). */
class InventoryReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun stockLevelsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("stockLevels")

    private fun lowStockAlertsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("lowStockAlerts")

    private fun batchesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("productBatches")

    private fun movementsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("stockMovements")

    suspend fun generateSummary(companyId: String, branchId: String, fromDate: Date, toDate: Date, nearExpiryWithinDays: Int = 30): AppResult<InventoryReportSummary> = try {
        val stockLevels = stockLevelsRef(companyId, branchId).get().await().toObjects(StockLevel::class.java)
        val totalStockValue = stockLevels.sumOf { it.quantityOnHand * it.averageCost }
        val outOfStockCount = stockLevels.count { it.quantityOnHand <= 0.0 }

        val lowStockCount = lowStockAlertsRef(companyId, branchId)
            .whereEqualTo("isResolved", false)
            .get().await().size()

        val nearExpiryCutoff = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, nearExpiryWithinDays) }.time
        val batches = batchesRef(companyId, branchId).get().await().toObjects(com.rspos.inventory.model.ProductBatch::class.java)
        val nearExpiryCount = batches.count {
            it.quantityRemaining > 0.0 && it.expiryDate != null && it.expiryDate.before(nearExpiryCutoff) && it.expiryDate.after(Date())
        }

        val movements = movementsRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("createdAt", fromDate)
            .whereLessThanOrEqualTo("createdAt", toDate)
            .get().await().toObjects(com.rspos.inventory.model.StockMovement::class.java)
        val movementsByType = movements.groupBy { it.type.name }.mapValues { (_, v) -> v.size }

        AppResult.Success(
            InventoryReportSummary(
                totalProducts = stockLevels.size, totalStockValue = totalStockValue,
                lowStockCount = lowStockCount, outOfStockCount = outOfStockCount,
                nearExpiryCount = nearExpiryCount, stockMovementsByType = movementsByType
            )
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
