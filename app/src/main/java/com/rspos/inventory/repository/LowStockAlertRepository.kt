package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.LowStockAlert
import com.rspos.inventory.model.StockLevel
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await

class LowStockAlertRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun alertsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("lowStockAlerts")

    private fun stockLevelsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("stockLevels")

    /**
     * Called by StockMovementRepository right after a movement pushes a
     * product at/below its reorder threshold. Idempotent: won't create a
     * duplicate open alert for the same product.
     */
    suspend fun raiseAlert(companyId: String, branchId: String, productId: String): AppResult<Unit> = try {
        val existing = alertsRef(companyId, branchId)
            .whereEqualTo("productId", productId)
            .whereEqualTo("isResolved", false)
            .get().await()

        if (existing.isEmpty) {
            val levelSnap = stockLevelsRef(companyId, branchId).document(productId).get().await()
            val level = levelSnap.toObject(StockLevel::class.java)
            val ref = alertsRef(companyId, branchId).document()
            val alert = LowStockAlert(
                id = ref.id,
                companyId = companyId,
                branchId = branchId,
                productId = productId,
                currentQuantity = level?.quantityOnHand ?: 0.0,
                reorderThreshold = level?.reorderThreshold ?: 0.0,
                reorderQuantitySuggested = level?.reorderQuantity ?: 0.0,
                isResolved = false
            )
            ref.set(alert).await()
        }
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun resolveAlert(companyId: String, branchId: String, alertId: String): AppResult<Unit> = try {
        alertsRef(companyId, branchId).document(alertId)
            .update(mapOf("isResolved" to true, "resolvedAt" to java.util.Date()))
            .await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getActiveAlerts(companyId: String, branchId: String): AppResult<List<LowStockAlert>> = try {
        val snap = alertsRef(companyId, branchId).whereEqualTo("isResolved", false).get().await()
        AppResult.Success(snap.toObjects(LowStockAlert::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /**
     * Full sweep across every product's stock level, for cases where a
     * threshold was lowered/raised without a stock movement happening
     * (e.g. settings change). Intended to run from a scheduled WorkManager
     * job (see LowStockSweepWorker) rather than on every app open.
     */
    suspend fun sweepAllProducts(companyId: String, branchId: String): AppResult<Int> = try {
        val levels = stockLevelsRef(companyId, branchId).get().await().toObjects(StockLevel::class.java)
        var raised = 0
        for (level in levels) {
            if (level.reorderThreshold > 0 && level.quantityOnHand <= level.reorderThreshold) {
                raiseAlert(companyId, branchId, level.productId)
                raised++
            }
        }
        AppResult.Success(raised)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
