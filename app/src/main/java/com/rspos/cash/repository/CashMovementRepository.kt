package com.rspos.cash.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.cash.model.CashMovement
import com.rspos.cash.model.CashMovementType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await

/**
 * Cash In/Out and Petty Cash. SALE_CASH / REFUND_CASH entries are normally
 * written by Phase 3's SaleRepository/ReturnsRepository via recordSaleCash()/
 * recordRefundCash() right after a cash tender is completed, so the drawer
 * ledger stays consistent without those repositories needing to know about
 * Phase 4's models directly.
 */
class CashMovementRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun movementsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashMovements")

    private val pettyCashApprovalThreshold = 200.0 // amounts above this require approvedByUserId

    suspend fun recordCashIn(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        reason: String,
        performedByUserId: String
    ): AppResult<CashMovement> = record(companyId, branchId, sessionId, CashMovementType.CASH_IN, amount, reason, null, performedByUserId, null)

    suspend fun recordCashOut(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        reason: String,
        performedByUserId: String
    ): AppResult<CashMovement> = record(companyId, branchId, sessionId, CashMovementType.CASH_OUT, amount, reason, null, performedByUserId, null)

    suspend fun recordPettyCashOut(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        category: String,
        reason: String,
        performedByUserId: String,
        approvedByUserId: String? = null,
        receiptPhotoUrl: String? = null
    ): AppResult<CashMovement> {
        if (amount > pettyCashApprovalThreshold && approvedByUserId == null) {
            return AppResult.Error(AppError.ValidationError("Petty cash payouts over $pettyCashApprovalThreshold require approval"))
        }
        return record(companyId, branchId, sessionId, CashMovementType.PETTY_CASH_OUT, amount, reason, category, performedByUserId, approvedByUserId, receiptPhotoUrl)
    }

    suspend fun recordPettyCashTopup(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        reason: String,
        performedByUserId: String
    ): AppResult<CashMovement> = record(companyId, branchId, sessionId, CashMovementType.PETTY_CASH_TOPUP, amount, reason, null, performedByUserId, null)

    suspend fun recordSaleCash(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        saleId: String,
        performedByUserId: String
    ): AppResult<CashMovement> = try {
        val ref = movementsRef(companyId, branchId).document()
        val movement = CashMovement(
            id = ref.id, companyId = companyId, branchId = branchId, sessionId = sessionId,
            type = CashMovementType.SALE_CASH, amount = amount, reason = "Cash sale",
            relatedSaleId = saleId, performedByUserId = performedByUserId
        )
        ref.set(movement).await()
        AppResult.Success(movement)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun recordRefundCash(
        companyId: String,
        branchId: String,
        sessionId: String,
        amount: Double,
        refundId: String,
        performedByUserId: String
    ): AppResult<CashMovement> = try {
        val ref = movementsRef(companyId, branchId).document()
        val movement = CashMovement(
            id = ref.id, companyId = companyId, branchId = branchId, sessionId = sessionId,
            type = CashMovementType.REFUND_CASH, amount = amount, reason = "Cash refund",
            relatedRefundId = refundId, performedByUserId = performedByUserId
        )
        ref.set(movement).await()
        AppResult.Success(movement)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    private suspend fun record(
        companyId: String,
        branchId: String,
        sessionId: String,
        type: CashMovementType,
        amount: Double,
        reason: String,
        category: String?,
        performedByUserId: String,
        approvedByUserId: String?,
        receiptPhotoUrl: String? = null
    ): AppResult<CashMovement> {
        if (amount <= 0.0) return AppResult.Error(AppError.ValidationError("Amount must be positive"))
        return try {
            val ref = movementsRef(companyId, branchId).document()
            val movement = CashMovement(
                id = ref.id, companyId = companyId, branchId = branchId, sessionId = sessionId,
                type = type, amount = amount, reason = reason, category = category,
                performedByUserId = performedByUserId, approvedByUserId = approvedByUserId,
                receiptPhotoUrl = receiptPhotoUrl
            )
            ref.set(movement).await()
            AppResult.Success(movement)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun listForSession(companyId: String, branchId: String, sessionId: String): AppResult<List<CashMovement>> = try {
        val snap = movementsRef(companyId, branchId)
            .whereEqualTo("sessionId", sessionId)
            .get().await()
        AppResult.Success(snap.toObjects(CashMovement::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listPettyCashForSession(companyId: String, branchId: String, sessionId: String): AppResult<List<CashMovement>> = try {
        val snap = movementsRef(companyId, branchId)
            .whereEqualTo("sessionId", sessionId)
            .whereIn("type", listOf(CashMovementType.PETTY_CASH_OUT.name, CashMovementType.PETTY_CASH_TOPUP.name))
            .get().await()
        AppResult.Success(snap.toObjects(CashMovement::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
