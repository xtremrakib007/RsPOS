package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.IncomeEntry
import com.rspos.accounting.model.LedgerSourceType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Income. */
class IncomeRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun incomeRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("incomeEntries")

    suspend fun recordIncome(
        companyId: String,
        branchId: String,
        category: String,
        amount: Double,
        description: String,
        recordedByUserId: String,
        sourceType: LedgerSourceType = LedgerSourceType.MANUAL,
        sourceId: String? = null,
        entryDate: Date = Date()
    ): AppResult<IncomeEntry> = try {
        if (amount <= 0.0) return AppResult.Error(AppError.ValidationError("Income amount must be positive"))
        val ref = incomeRef(companyId, branchId).document()
        val entry = IncomeEntry(
            id = ref.id, companyId = companyId, branchId = branchId, category = category, amount = amount,
            description = description, sourceType = sourceType, sourceId = sourceId,
            recordedByUserId = recordedByUserId, entryDate = entryDate
        )
        ref.set(entry).await()
        AppResult.Success(entry)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForPeriod(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<IncomeEntry>> = try {
        val snap = incomeRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("entryDate", fromDate)
            .whereLessThanOrEqualTo("entryDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(IncomeEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun deleteEntry(companyId: String, branchId: String, entryId: String): AppResult<Unit> = try {
        incomeRef(companyId, branchId).document(entryId).delete().await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
