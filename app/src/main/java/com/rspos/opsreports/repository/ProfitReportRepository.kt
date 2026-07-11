package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.repository.ExpenseRepository
import com.rspos.accounting.repository.SalesLedgerRepository
import com.rspos.opsreports.model.ProfitReportSummary
import com.rspos.util.AppError
import com.rspos.util.AppResult
import java.util.Date

/** Profit Reports. Thin read-side wrapper around Phase 6's ProfitLossRepository math, shaped for Phase 8 export. */
class ProfitReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val salesLedgerRepository: SalesLedgerRepository = SalesLedgerRepository(firestore),
    private val expenseRepository: ExpenseRepository = ExpenseRepository(firestore)
) {
    suspend fun generateSummary(companyId: String, branchId: String, periodStart: Date, periodEnd: Date): AppResult<ProfitReportSummary> {
        val salesResult = salesLedgerRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        val expensesResult = expenseRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        if (salesResult is AppResult.Error) return salesResult
        if (expensesResult is AppResult.Error) return expensesResult

        val sales = (salesResult as AppResult.Success).data
        val expenses = (expensesResult as AppResult.Success).data

        val totalRevenue = sales.sumOf { it.total - it.taxTotal }
        val totalCogs = sales.sumOf { it.costOfGoodsSold }
        val grossProfit = totalRevenue - totalCogs
        val totalExpenses = expenses.sumOf { it.amount }
        val netProfit = grossProfit - totalExpenses

        return AppResult.Success(
            ProfitReportSummary(
                totalRevenue = totalRevenue, totalCostOfGoodsSold = totalCogs, grossProfit = grossProfit,
                grossMarginPercent = if (totalRevenue == 0.0) 0.0 else (grossProfit / totalRevenue) * 100.0,
                totalExpenses = totalExpenses, netProfit = netProfit,
                netMarginPercent = if (totalRevenue == 0.0) 0.0 else (netProfit / totalRevenue) * 100.0
            )
        )
    }
}
