package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.CustomerReceivable
import com.rspos.accounting.model.ReceivableStatus
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Customer Receivables. Mirrors Phase 3's CreditSale (kept as a denormalized
 * accounting-side copy, keyed by creditSaleId, so aging/receivables reports
 * don't cross into com.rspos.sales).
 */
class ReceivablesRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun receivablesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("customerReceivables")

    suspend fun upsertFromCreditSale(
        companyId: String,
        branchId: String,
        creditSaleId: String,
        customerId: String,
        originalAmount: Double,
        amountPaid: Double,
        dueDate: Date?
    ): AppResult<CustomerReceivable> = try {
        val balance = originalAmount - amountPaid
        val status = when {
            balance <= 0.01 -> ReceivableStatus.PAID
            amountPaid > 0 -> ReceivableStatus.PARTIALLY_PAID
            dueDate != null && dueDate.before(Date()) -> ReceivableStatus.OVERDUE
            else -> ReceivableStatus.OPEN
        }
        val receivable = CustomerReceivable(
            id = creditSaleId, companyId = companyId, branchId = branchId, customerId = customerId,
            creditSaleId = creditSaleId, originalAmount = originalAmount, amountPaid = amountPaid,
            balance = balance, dueDate = dueDate, status = status
        )
        receivablesRef(companyId, branchId).document(creditSaleId).set(receivable).await()
        AppResult.Success(receivable)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listOpenForCustomer(companyId: String, branchId: String, customerId: String): AppResult<List<CustomerReceivable>> = try {
        val snap = receivablesRef(companyId, branchId)
            .whereEqualTo("customerId", customerId)
            .whereIn("status", listOf(ReceivableStatus.OPEN.name, ReceivableStatus.PARTIALLY_PAID.name, ReceivableStatus.OVERDUE.name))
            .get().await()
        AppResult.Success(snap.toObjects(CustomerReceivable::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Aging buckets (0-30/31-60/61-90/90+) for the Customer Receivables report. */
    suspend fun getAgingBuckets(companyId: String, branchId: String): AppResult<Map<String, Double>> = try {
        val snap = receivablesRef(companyId, branchId)
            .whereIn("status", listOf(ReceivableStatus.OPEN.name, ReceivableStatus.PARTIALLY_PAID.name, ReceivableStatus.OVERDUE.name))
            .get().await()
        val now = Date()
        val buckets = linkedMapOf("0-30" to 0.0, "31-60" to 0.0, "61-90" to 0.0, "90+" to 0.0)
        for (doc in snap.toObjects(CustomerReceivable::class.java)) {
            val due = doc.dueDate ?: continue
            val daysOverdue = ((now.time - due.time) / (1000 * 60 * 60 * 24)).toInt()
            val bucket = when {
                daysOverdue <= 30 -> "0-30"
                daysOverdue <= 60 -> "31-60"
                daysOverdue <= 90 -> "61-90"
                else -> "90+"
            }
            buckets[bucket] = (buckets[bucket] ?: 0.0) + doc.balance
        }
        AppResult.Success(buckets)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
