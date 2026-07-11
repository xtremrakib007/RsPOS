package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.PayableStatus
import com.rspos.accounting.model.SupplierPayable
import com.rspos.opsreports.model.SupplierReportSummary
import com.rspos.opsreports.model.SupplierSpendLine
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Supplier Reports. Combines Phase 2 purchase order totals with Phase 6 payables balances. */
class SupplierReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun suppliersRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("suppliers")

    private fun payablesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("supplierPayables")

    suspend fun generateSummary(
        companyId: String,
        branchId: String,
        periodStart: Date,
        periodEnd: Date,
        supplierNames: Map<String, String> = emptyMap()
    ): AppResult<SupplierReportSummary> = try {
        val totalSuppliers = suppliersRef(companyId, branchId).get().await().size()

        val periodPayables = payablesRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("createdAt", periodStart)
            .whereLessThanOrEqualTo("createdAt", periodEnd)
            .get().await().toObjects(SupplierPayable::class.java)

        val openPayables = payablesRef(companyId, branchId)
            .whereIn("status", listOf(PayableStatus.OPEN.name, PayableStatus.PARTIALLY_PAID.name, PayableStatus.OVERDUE.name))
            .get().await().toObjects(SupplierPayable::class.java)

        val totalOutstanding = openPayables.sumOf { it.balance }
        val totalPurchaseValue = periodPayables.sumOf { it.originalAmount }

        val bySupplier = (periodPayables + openPayables).distinctBy { it.id }
            .groupBy { it.supplierId }
            .map { (supplierId, payables) ->
                SupplierSpendLine(
                    supplierId = supplierId, supplierName = supplierNames[supplierId] ?: supplierId,
                    totalPurchased = payables.sumOf { it.originalAmount },
                    outstandingBalance = payables.filter { it.status != PayableStatus.PAID }.sumOf { it.balance }
                )
            }
            .sortedByDescending { it.totalPurchased }
            .take(20)

        AppResult.Success(
            SupplierReportSummary(
                totalSuppliers = totalSuppliers, totalOutstandingPayables = totalOutstanding,
                totalPurchaseValueInPeriod = totalPurchaseValue, topSuppliersBySpend = bySupplier
            )
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
