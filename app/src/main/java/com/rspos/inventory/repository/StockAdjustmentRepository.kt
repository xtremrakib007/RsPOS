package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.StockAdjustment
import com.rspos.inventory.model.StockMovementReason
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await

/**
 * Stock Adjustment is a two-step flow:
 *  1. createAdjustment() records the counted-vs-system difference as "pending"
 *  2. approveAndApply() applies it via StockMovementRepository (creates an audit
 *     trail movement of type ADJUSTMENT) and marks the adjustment "applied"
 *
 * Requiring approval keeps large discrepancies from silently changing stock —
 * managers/staff can create adjustments but only owner/manager roles approve
 * (enforce via Firestore security rules on the "approve" field, per Step 18).
 */
class StockAdjustmentRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val stockMovementRepository: StockMovementRepository = StockMovementRepository(firestore)
) {
    private fun adjustmentsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("stockAdjustments")

    suspend fun createAdjustment(
        companyId: String,
        branchId: String,
        productId: String,
        systemQuantity: Double,
        countedQuantity: Double,
        reason: StockMovementReason,
        note: String,
        performedByUserId: String
    ): AppResult<StockAdjustment> = try {
        val ref = adjustmentsRef(companyId, branchId).document()
        val adjustment = StockAdjustment(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            productId = productId,
            systemQuantity = systemQuantity,
            countedQuantity = countedQuantity,
            difference = countedQuantity - systemQuantity,
            reason = reason,
            note = note,
            status = "pending",
            performedByUserId = performedByUserId
        )
        ref.set(adjustment).await()
        AppResult.Success(adjustment)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun approveAndApply(
        companyId: String,
        branchId: String,
        adjustmentId: String,
        approvedByUserId: String
    ): AppResult<Unit> = try {
        val ref = adjustmentsRef(companyId, branchId).document(adjustmentId)
        val snap = ref.get().await()
        val adjustment = snap.toObject(StockAdjustment::class.java)
            ?: return AppResult.Error(AppError.NotFound("Adjustment $adjustmentId not found"))

        if (adjustment.status != "pending") {
            return AppResult.Error(AppError.ValidationError("Adjustment already ${adjustment.status}"))
        }

        val delta = adjustment.difference
        val movementResult = if (delta >= 0) {
            stockMovementRepository.stockIn(
                companyId, branchId, adjustment.productId, delta,
                adjustment.reason, null, approvedByUserId,
                note = "Adjustment approval: ${adjustment.note}",
                referenceType = "STOCK_ADJUSTMENT", referenceId = adjustmentId
            )
        } else {
            stockMovementRepository.stockOut(
                companyId, branchId, adjustment.productId, -delta,
                adjustment.reason, approvedByUserId,
                note = "Adjustment approval: ${adjustment.note}",
                referenceType = "STOCK_ADJUSTMENT", referenceId = adjustmentId
            )
        }

        when (movementResult) {
            is AppResult.Error -> AppResult.Error(movementResult.error)
            is AppResult.Success -> {
                ref.update(
                    mapOf(
                        "status" to "applied",
                        "approvedByUserId" to approvedByUserId
                    )
                ).await()
                AppResult.Success(Unit)
            }
        }
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getPendingAdjustments(companyId: String, branchId: String): AppResult<List<StockAdjustment>> = try {
        val snap = adjustmentsRef(companyId, branchId)
            .whereEqualTo("status", "pending")
            .get().await()
        AppResult.Success(snap.toObjects(StockAdjustment::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
