package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.ExpenseCategory
import com.rspos.accounting.model.ExpenseEntry
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Expenses. */
class ExpenseRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun expenseRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("expenseEntries")

    private val approvalThreshold = 500.0

    suspend fun recordExpense(
        companyId: String,
        branchId: String,
        category: ExpenseCategory,
        amount: Double,
        description: String,
        recordedByUserId: String,
        vendor: String? = null,
        paymentMethod: String = "cash",
        receiptPhotoUrl: String? = null,
        approvedByUserId: String? = null,
        entryDate: Date = Date()
    ): AppResult<ExpenseEntry> = try {
        if (amount <= 0.0) return AppResult.Error(AppError.ValidationError("Expense amount must be positive"))
        if (amount > approvalThreshold && approvedByUserId == null) {
            return AppResult.Error(AppError.ValidationError("Expenses over $approvalThreshold require approval"))
        }
        val ref = expenseRef(companyId, branchId).document()
        val entry = ExpenseEntry(
            id = ref.id, companyId = companyId, branchId = branchId, category = category, amount = amount,
            vendor = vendor, description = description, paymentMethod = paymentMethod,
            receiptPhotoUrl = receiptPhotoUrl, recordedByUserId = recordedByUserId,
            approvedByUserId = approvedByUserId, entryDate = entryDate
        )
        ref.set(entry).await()
        AppResult.Success(entry)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForPeriod(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<ExpenseEntry>> = try {
        val snap = expenseRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("entryDate", fromDate)
            .whereLessThanOrEqualTo("entryDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(ExpenseEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listByCategory(companyId: String, branchId: String, category: ExpenseCategory, fromDate: Date, toDate: Date): AppResult<List<ExpenseEntry>> = try {
        val snap = expenseRef(companyId, branchId)
            .whereEqualTo("category", category.name)
            .whereGreaterThanOrEqualTo("entryDate", fromDate)
            .whereLessThanOrEqualTo("entryDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(ExpenseEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun deleteEntry(companyId: String, branchId: String, entryId: String): AppResult<Unit> = try {
        expenseRef(companyId, branchId).document(entryId).delete().await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
