package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.ExpenseCategory
import com.rspos.accounting.repository.ExpenseRepository
import com.rspos.opsreports.model.ExpenseReportSummary
import com.rspos.util.AppError
import com.rspos.util.AppResult
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Expense Reports. */
class ExpenseReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val expenseRepository: ExpenseRepository = ExpenseRepository(firestore)
) {
    private val monthFormat = SimpleDateFormat("yyyy-MM", Locale.US)

    suspend fun generateSummary(companyId: String, branchId: String, periodStart: Date, periodEnd: Date): AppResult<ExpenseReportSummary> {
        val result = expenseRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        if (result is AppResult.Error) return result
        val expenses = (result as AppResult.Success).data

        val byCategory = ExpenseCategory.values().associate { cat ->
            cat.name to expenses.filter { it.category == cat }.sumOf { it.amount }
        }.filterValues { it > 0.0 }

        val byMonth = expenses.filter { it.entryDate != null }
            .groupBy { monthFormat.format(it.entryDate!!) }
            .mapValues { (_, v) -> v.sumOf { it.amount } }

        return AppResult.Success(
            ExpenseReportSummary(
                totalExpenses = expenses.sumOf { it.amount },
                expensesByCategory = byCategory,
                expensesByMonth = byMonth
            )
        )
    }
}
