package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date
import java.util.UUID

/**
 * Handles Stock In and Stock Out. Both flow through the same transactional
 * primitive so quantityOnHand and StockMovement history never drift apart.
 */
class StockMovementRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val lowStockAlertRepository: LowStockAlertRepository = LowStockAlertRepository(firestore)
) {
    private fun branchRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)

    private fun stockLevelRef(companyId: String, branchId: String, productId: String) =
        branchRef(companyId, branchId).collection("stockLevels").document(productId)

    private fun movementsRef(companyId: String, branchId: String) =
        branchRef(companyId, branchId).collection("stockMovements")

    /** Stock In: increases quantityOnHand. Used for manual receiving, corrections, returns from customers. */
    suspend fun stockIn(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        reason: StockMovementReason,
        unitCost: Double?,
        performedByUserId: String,
        note: String = "",
        referenceType: String? = null,
        referenceId: String? = null
    ): AppResult<StockMovement> = applyMovement(
        companyId, branchId, productId, quantity, StockMovementType.STOCK_IN,
        reason, unitCost, performedByUserId, note, referenceType, referenceId
    )

    /** Stock Out: decreases quantityOnHand. Fails with InsufficientStock if quantity would go negative. */
    suspend fun stockOut(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        reason: StockMovementReason,
        performedByUserId: String,
        note: String = "",
        referenceType: String? = null,
        referenceId: String? = null
    ): AppResult<StockMovement> = applyMovement(
        companyId, branchId, productId, -quantity, StockMovementType.STOCK_OUT,
        reason, null, performedByUserId, note, referenceType, referenceId
    )

    /**
     * Core primitive: applies a signed quantity delta to a product's stock level
     * inside a Firestore transaction, writes the movement record, and returns
     * the resulting movement. Positive delta = increase, negative = decrease.
     */
    private suspend fun applyMovement(
        companyId: String,
        branchId: String,
        productId: String,
        delta: Double,
        type: StockMovementType,
        reason: StockMovementReason,
        unitCost: Double?,
        performedByUserId: String,
        note: String,
        referenceType: String?,
        referenceId: String?
    ): AppResult<StockMovement> {
        return try {
            val levelRef = stockLevelRef(companyId, branchId, productId)
            val movementRef = movementsRef(companyId, branchId).document()

            val movement = firestore.runTransaction { txn ->
                val snapshot = txn.get(levelRef)
                val before = snapshot.getDouble("quantityOnHand") ?: 0.0
                val after = before + delta

                if (after < 0) {
                    throw IllegalStateException("INSUFFICIENT_STOCK:$before:${-delta}")
                }

                val reorderThreshold = snapshot.getDouble("reorderThreshold") ?: 0.0

                if (snapshot.exists()) {
                    txn.update(
                        levelRef, mapOf(
                            "quantityOnHand" to after,
                            "lastMovementAt" to Date()
                        )
                    )
                } else {
                    txn.set(
                        levelRef, StockLevel(
                            productId = productId,
                            companyId = companyId,
                            branchId = branchId,
                            quantityOnHand = after,
                            reorderThreshold = 0.0,
                            reorderQuantity = 0.0,
                            lastMovementAt = Date()
                        )
                    )
                }

                val m = StockMovement(
                    id = movementRef.id,
                    companyId = companyId,
                    branchId = branchId,
                    productId = productId,
                    type = type,
                    reason = reason,
                    quantity = kotlin.math.abs(delta),
                    unitCost = unitCost,
                    quantityBefore = before,
                    quantityAfter = after,
                    referenceType = referenceType,
                    referenceId = referenceId,
                    note = note,
                    performedByUserId = performedByUserId
                )
                txn.set(movementRef, m)

                // stash threshold check result for after the transaction commits
                m to (after <= reorderThreshold && reorderThreshold > 0)
            }.await()

            val (result, shouldAlert) = movement
            if (shouldAlert) {
                lowStockAlertRepository.raiseAlert(companyId, branchId, productId)
            }
            AppResult.Success(result)
        } catch (e: Exception) {
            val msg = e.message ?: ""
            if (msg.startsWith("INSUFFICIENT_STOCK:")) {
                val parts = msg.split(":")
                AppResult.Error(
                    AppError.InsufficientStock(
                        productId,
                        parts.getOrNull(1)?.toDoubleOrNull() ?: 0.0,
                        parts.getOrNull(2)?.toDoubleOrNull() ?: 0.0
                    )
                )
            } else {
                AppResult.Error(AppError.Unknown(e))
            }
        }
    }

    suspend fun getMovementHistory(
        companyId: String,
        branchId: String,
        productId: String? = null,
        limit: Long = 100
    ): AppResult<List<StockMovement>> = try {
        var query = movementsRef(companyId, branchId)
            .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
        if (productId != null) {
            query = movementsRef(companyId, branchId)
                .whereEqualTo("productId", productId)
                .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
                .limit(limit)
        }
        val snap = query.get().await()
        AppResult.Success(snap.toObjects(StockMovement::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
