package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.ReceivableStatus
import com.rspos.opsreports.model.CustomerReportSummary
import com.rspos.opsreports.model.CustomerSpendLine
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Customer Reports. `topCustomersBySpend` needs per-sale customer names,
 * which live outside this module's Firestore collections, so callers should
 * pass a name-lookup map; falls back to the raw customerId when absent.
 */
class CustomerReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun customersRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("customers")

    private fun receivablesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("customerReceivables")

    private fun salesLedgerRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("salesLedger")

    suspend fun generateSummary(
        companyId: String,
        branchId: String,
        periodStart: Date,
        periodEnd: Date,
        customerNames: Map<String, String> = emptyMap()
    ): AppResult<CustomerReportSummary> = try {
        val totalCustomers = customersRef(companyId, branchId).get().await().size()
        val newCustomers = customersRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("createdAt", periodStart)
            .whereLessThanOrEqualTo("createdAt", periodEnd)
            .get().await().size()

        val openReceivables = receivablesRef(companyId, branchId)
            .whereIn("status", listOf(ReceivableStatus.OPEN.name, ReceivableStatus.PARTIALLY_PAID.name, ReceivableStatus.OVERDUE.name))
            .get().await()
            .toObjects(com.rspos.accounting.model.CustomerReceivable::class.java)
        val totalOutstanding = openReceivables.sumOf { it.balance }

        val ledgerEntries = salesLedgerRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("saleDate", periodStart)
            .whereLessThanOrEqualTo("saleDate", periodEnd)
            .get().await()
            .toObjects(com.rspos.accounting.model.SalesLedgerEntry::class.java)

        val topCustomers = ledgerEntries.filter { it.customerId != null }
            .groupBy { it.customerId!! }
            .map { (customerId, entries) ->
                CustomerSpendLine(
                    customerId = customerId, customerName = customerNames[customerId] ?: customerId,
                    totalSpend = entries.sumOf { it.total }, transactionCount = entries.size
                )
            }
            .sortedByDescending { it.totalSpend }
            .take(20)

        AppResult.Success(
            CustomerReportSummary(
                totalCustomers = totalCustomers, newCustomersInPeriod = newCustomers,
                totalOutstandingReceivables = totalOutstanding, topCustomersBySpend = topCustomers
            )
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
