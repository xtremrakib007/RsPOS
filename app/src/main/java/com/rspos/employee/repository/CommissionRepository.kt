package com.rspos.employee.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.employee.model.CommissionBasis
import com.rspos.employee.model.CommissionEntry
import com.rspos.employee.model.CommissionRule
import com.rspos.employee.model.CommissionStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Commission rules + earned entries. Call `recordEarnedCommission` right
 * after a sale completes (Phase 3), matching the rule for the cashier's
 * role/the sold category, so commissions accrue automatically.
 */
class CommissionRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun rulesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("commissionRules")

    private fun entriesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("commissionEntries")

    suspend fun createRule(rule: CommissionRule): AppResult<CommissionRule> = try {
        val ref = rulesRef(rule.companyId, rule.branchId).document()
        val withId = rule.copy(id = ref.id)
        ref.set(withId).await()
        AppResult.Success(withId)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listActiveRules(companyId: String, branchId: String): AppResult<List<CommissionRule>> = try {
        val snap = rulesRef(companyId, branchId).whereEqualTo("isActive", true).get().await()
        AppResult.Success(snap.toObjects(CommissionRule::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** `baseAmount` is the sale total (or margin, if the matched rule's basis is PERCENT_OF_PRODUCT_MARGIN). */
    suspend fun recordEarnedCommission(
        companyId: String,
        branchId: String,
        employeeUserId: String,
        saleId: String,
        rule: CommissionRule,
        baseAmount: Double
    ): AppResult<CommissionEntry> = try {
        val commissionAmount = when (rule.basis) {
            CommissionBasis.FLAT_PER_SALE -> rule.rate
            CommissionBasis.PERCENT_OF_SALE, CommissionBasis.PERCENT_OF_PRODUCT_MARGIN -> baseAmount * (rule.rate / 100.0)
        }
        val ref = entriesRef(companyId, branchId).document()
        val entry = CommissionEntry(
            id = ref.id, companyId = companyId, branchId = branchId, employeeUserId = employeeUserId,
            saleId = saleId, ruleId = rule.id, baseAmount = baseAmount, commissionAmount = commissionAmount,
            status = CommissionStatus.ACCRUED
        )
        ref.set(entry).await()
        AppResult.Success(entry)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun approveAndBatchForPayout(companyId: String, branchId: String, entryIds: List<String>, payoutBatchId: String): AppResult<Int> = try {
        var count = 0
        for (id in entryIds) {
            entriesRef(companyId, branchId).document(id)
                .update(mapOf("status" to CommissionStatus.APPROVED.name, "payoutBatchId" to payoutBatchId)).await()
            count++
        }
        AppResult.Success(count)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun markPaid(companyId: String, branchId: String, payoutBatchId: String): AppResult<Int> = try {
        val snap = entriesRef(companyId, branchId).whereEqualTo("payoutBatchId", payoutBatchId).get().await()
        var count = 0
        for (doc in snap.documents) {
            doc.reference.update(mapOf("status" to CommissionStatus.PAID.name, "paidAt" to Date())).await()
            count++
        }
        AppResult.Success(count)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForEmployee(companyId: String, branchId: String, employeeUserId: String, fromDate: Date, toDate: Date): AppResult<List<CommissionEntry>> = try {
        val snap = entriesRef(companyId, branchId)
            .whereEqualTo("employeeUserId", employeeUserId)
            .whereGreaterThanOrEqualTo("createdAt", fromDate)
            .whereLessThanOrEqualTo("createdAt", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(CommissionEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
