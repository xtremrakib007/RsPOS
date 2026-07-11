package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.CashBookEntryType
import com.rspos.accounting.model.CashFlowReport
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Cash Flow. Derived from CashBookRepository's ledger for the period. */
class CashFlowRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val cashBookRepository: CashBookRepository = CashBookRepository(firestore)
) {
    private fun reportsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashFlowReports")

    suspend fun generateReport(
        companyId: String,
        branchId: String,
        periodStart: Date,
        periodEnd: Date,
        openingCashBalance: Double,
        generatedByUserId: String
    ): AppResult<CashFlowReport> = try {
        val entriesResult = cashBookRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        if (entriesResult is AppResult.Error) return entriesResult
        val entries = (entriesResult as AppResult.Success).data

        val inflows = entries.filter { it.entryType == CashBookEntryType.DEBIT }
        val outflows = entries.filter { it.entryType == CashBookEntryType.CREDIT }

        val totalInflows = inflows.sumOf { it.amount }
        val totalOutflows = outflows.sumOf { it.amount }
        val netFlow = totalInflows - totalOutflows

        val inflowsByCategory = inflows.groupBy { it.sourceType.name }.mapValues { (_, v) -> v.sumOf { it.amount } }
        val outflowsByCategory = outflows.groupBy { it.sourceType.name }.mapValues { (_, v) -> v.sumOf { it.amount } }

        val ref = reportsRef(companyId, branchId).document()
        val report = CashFlowReport(
            id = ref.id, companyId = companyId, branchId = branchId, periodStart = periodStart, periodEnd = periodEnd,
            openingCashBalance = openingCashBalance, cashInflows = totalInflows, cashOutflows = totalOutflows,
            netCashFlow = netFlow, closingCashBalance = openingCashBalance + netFlow,
            inflowsByCategory = inflowsByCategory, outflowsByCategory = outflowsByCategory,
            generatedByUserId = generatedByUserId
        )
        ref.set(report).await()
        AppResult.Success(report)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listReports(companyId: String, branchId: String): AppResult<List<CashFlowReport>> = try {
        val snap = reportsRef(companyId, branchId).get().await()
        AppResult.Success(snap.toObjects(CashFlowReport::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
