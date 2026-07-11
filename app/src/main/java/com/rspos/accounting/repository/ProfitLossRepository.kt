package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.ExpenseCategory
import com.rspos.accounting.model.ProfitLossReport
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/** Profit & Loss. Pulls revenue/COGS from SalesLedgerRepository and expenses from ExpenseRepository, then persists the roll-up. */
class ProfitLossRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val salesLedgerRepository: SalesLedgerRepository = SalesLedgerRepository(firestore),
    private val expenseRepository: ExpenseRepository = ExpenseRepository(firestore)
) {
    private fun reportsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("profitLossReports")

    suspend fun generateReport(
        companyId: String,
        branchId: String,
        periodStart: Date,
        periodEnd: Date,
        generatedByUserId: String
    ): AppResult<ProfitLossReport> = try {
        val salesResult = salesLedgerRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        val expensesResult = expenseRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)

        if (salesResult is AppResult.Error) return salesResult
        if (expensesResult is AppResult.Error) return expensesResult

        val sales = (salesResult as AppResult.Success).data
        val expenses = (expensesResult as AppResult.Success).data

        val totalRevenue = sales.sumOf { it.total - it.taxTotal }
        val totalCogs = sales.sumOf { it.costOfGoodsSold }
        val grossProfit = totalRevenue - totalCogs

        val expensesByCategory = ExpenseCategory.values().associate { cat ->
            cat.name to expenses.filter { it.category == cat }.sumOf { it.amount }
        }.filterValues { it > 0.0 }
        val totalExpenses = expenses.sumOf { it.amount }
        val netProfit = grossProfit - totalExpenses

        val ref = reportsRef(companyId, branchId).document()
        val report = ProfitLossReport(
            id = ref.id, companyId = companyId, branchId = branchId, periodStart = periodStart, periodEnd = periodEnd,
            totalRevenue = totalRevenue, totalCostOfGoodsSold = totalCogs, grossProfit = grossProfit,
            expensesByCategory = expensesByCategory, totalExpenses = totalExpenses, netProfit = netProfit,
            generatedByUserId = generatedByUserId
        )
        ref.set(report).await()
        AppResult.Success(report)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listReports(companyId: String, branchId: String): AppResult<List<ProfitLossReport>> = try {
        val snap = reportsRef(companyId, branchId).get().await()
        AppResult.Success(snap.toObjects(ProfitLossReport::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
