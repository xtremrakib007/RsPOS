package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.CashBookEntry
import com.rspos.accounting.model.CashBookEntryType
import com.rspos.accounting.model.LedgerSourceType
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Cash Book — running-balance ledger. Kept as its own append-only log (as
 * opposed to re-deriving from CashMovement + Income + Expense on every read)
 * so the running balance is stable and cheap to page through.
 */
class CashBookRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun cashBookRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashBookEntries")

    private fun metaRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashBookMeta").document("runningBalance")

    suspend fun appendEntry(
        companyId: String,
        branchId: String,
        entryType: CashBookEntryType,
        amount: Double,
        description: String,
        recordedByUserId: String,
        sourceType: LedgerSourceType = LedgerSourceType.MANUAL,
        sourceId: String? = null,
        entryDate: Date = Date()
    ): AppResult<CashBookEntry> = try {
        if (amount <= 0.0) return AppResult.Error(AppError.ValidationError("Amount must be positive"))
        val newBalance = firestore.runTransaction { txn ->
            val metaSnap = txn.get(metaRef(companyId, branchId))
            val currentBalance = (metaSnap.getDouble("balance")) ?: 0.0
            val delta = if (entryType == CashBookEntryType.DEBIT) amount else -amount
            val updatedBalance = currentBalance + delta

            val ref = cashBookRef(companyId, branchId).document()
            val entry = CashBookEntry(
                id = ref.id, companyId = companyId, branchId = branchId, entryType = entryType,
                amount = amount, runningBalance = updatedBalance, description = description,
                sourceType = sourceType, sourceId = sourceId, recordedByUserId = recordedByUserId,
                entryDate = entryDate
            )
            txn.set(ref, entry)
            txn.set(metaRef(companyId, branchId), mapOf("balance" to updatedBalance), com.google.firebase.firestore.SetOptions.merge())
            entry
        }.await()
        AppResult.Success(newBalance)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getCurrentBalance(companyId: String, branchId: String): AppResult<Double> = try {
        val snap = metaRef(companyId, branchId).get().await()
        AppResult.Success(snap.getDouble("balance") ?: 0.0)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForPeriod(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<CashBookEntry>> = try {
        val snap = cashBookRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("entryDate", fromDate)
            .whereLessThanOrEqualTo("entryDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(CashBookEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
