package com.rspos.opsreports.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.SalesLedgerEntry
import com.rspos.accounting.repository.SalesLedgerRepository
import com.rspos.opsreports.model.ProductSalesLine
import com.rspos.opsreports.model.SalesReportSummary
import com.rspos.util.AppError
import com.rspos.util.AppResult
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Sales Reports. Reads from Phase 6's SalesLedgerRepository (the
 * denormalized per-sale ledger), so this stays a pure aggregation over
 * already-committed data rather than re-deriving from Phase 3 Sale docs.
 * `topProducts` and per-payment-method splits need line-item/payment detail
 * that isn't on SalesLedgerEntry, so callers that need those should pass
 * Sale objects in via `buildFromSales` instead.
 */
class SalesReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val salesLedgerRepository: SalesLedgerRepository = SalesLedgerRepository(firestore)
) {
    private val dayFormat = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    suspend fun generateSummary(companyId: String, branchId: String, periodStart: Date, periodEnd: Date): AppResult<SalesReportSummary> {
        val result = salesLedgerRepository.listForPeriod(companyId, branchId, periodStart, periodEnd)
        if (result is AppResult.Error) return result
        val entries = (result as AppResult.Success).data
        return AppResult.Success(summarize(entries, periodStart, periodEnd))
    }

    private fun summarize(entries: List<SalesLedgerEntry>, periodStart: Date, periodEnd: Date): SalesReportSummary {
        val totalSales = entries.sumOf { it.total }
        val totalTax = entries.sumOf { it.taxTotal }
        val totalDiscounts = entries.sumOf { it.discountTotal }
        val salesByDay = entries.filter { it.saleDate != null }
            .groupBy { dayFormat.format(it.saleDate!!) }
            .mapValues { (_, v) -> v.sumOf { it.total } }

        return SalesReportSummary(
            periodStart = periodStart, periodEnd = periodEnd, totalSales = totalSales,
            totalTransactions = entries.size,
            averageBasketSize = if (entries.isEmpty()) 0.0 else totalSales / entries.size,
            totalDiscounts = totalDiscounts, totalTax = totalTax,
            salesByDay = salesByDay
        )
    }

    /** Richer variant when the caller already has full Sale objects (from Phase 3) with line items and payments. */
    fun buildFromSales(sales: List<com.rspos.sales.model.Sale>, periodStart: Date, periodEnd: Date): SalesReportSummary {
        val totalSales = sales.sumOf { it.total }
        val totalDiscounts = sales.sumOf { it.discountTotal }
        val totalTax = sales.sumOf { it.taxTotal }
        val salesByDay = sales.mapNotNull { it.completedAt }
            .groupBy { dayFormat.format(it) }
            .mapValues { (day, _) -> sales.filter { it.completedAt != null && dayFormat.format(it.completedAt) == day }.sumOf { it.total } }
        val salesByPaymentMethod = sales.flatMap { it.payments }
            .groupBy { it.method.name }
            .mapValues { (_, v) -> v.sumOf { it.amount } }
        val topProducts = sales.flatMap { it.items }
            .groupBy { it.productId to it.productName }
            .map { (key, lines) ->
                ProductSalesLine(productId = key.first, productName = key.second, quantitySold = lines.sumOf { it.quantity }, revenue = lines.sumOf { it.lineTotal })
            }
            .sortedByDescending { it.revenue }
            .take(20)

        return SalesReportSummary(
            periodStart = periodStart, periodEnd = periodEnd, totalSales = totalSales,
            totalTransactions = sales.size, averageBasketSize = if (sales.isEmpty()) 0.0 else totalSales / sales.size,
            totalDiscounts = totalDiscounts, totalTax = totalTax, salesByPaymentMethod = salesByPaymentMethod,
            salesByDay = salesByDay, topProducts = topProducts
        )
    }
}
