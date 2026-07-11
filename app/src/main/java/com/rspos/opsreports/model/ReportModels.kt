package com.rspos.opsreports.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * Phase 8 — Reports. These are read-side aggregation DTOs, not new
 * write-side ledgers — most are computed on demand from the ledgers/
 * repositories in Phases 2, 3, 4, 5, 6, 7 and optionally cached here for
 * fast re-display. `ReportTable` is the generic shape every report reduces
 * to before being handed to the exporter (com.rspos.opsreports.export).
 */

enum class ReportFormat { PDF, EXCEL, CSV }

data class ReportColumn(
    val key: String,
    val label: String,
    val isNumeric: Boolean = false
)

/** Generic tabular shape all Phase 8 reports normalize into before export. */
data class ReportTable(
    val title: String,
    val subtitle: String = "", // e.g. date range, branch name
    val columns: List<ReportColumn>,
    val rows: List<Map<String, String>>,
    val totalsRow: Map<String, String>? = null, // optional footer row, e.g. grand totals
    val generatedAt: Date = Date()
)

data class SalesReportSummary(
    val periodStart: Date? = null,
    val periodEnd: Date? = null,
    val totalSales: Double = 0.0,
    val totalTransactions: Int = 0,
    val averageBasketSize: Double = 0.0,
    val totalDiscounts: Double = 0.0,
    val totalTax: Double = 0.0,
    val salesByPaymentMethod: Map<String, Double> = emptyMap(),
    val salesByDay: Map<String, Double> = emptyMap(), // "yyyy-MM-dd" -> total
    val topProducts: List<ProductSalesLine> = emptyList()
)

data class ProductSalesLine(
    val productId: String = "",
    val productName: String = "",
    val quantitySold: Double = 0.0,
    val revenue: Double = 0.0
)

data class InventoryReportSummary(
    val totalProducts: Int = 0,
    val totalStockValue: Double = 0.0,
    val lowStockCount: Int = 0,
    val outOfStockCount: Int = 0,
    val nearExpiryCount: Int = 0,
    val stockMovementsByType: Map<String, Int> = emptyMap()
)

data class CustomerReportSummary(
    val totalCustomers: Int = 0,
    val newCustomersInPeriod: Int = 0,
    val totalOutstandingReceivables: Double = 0.0,
    val topCustomersBySpend: List<CustomerSpendLine> = emptyList()
)

data class CustomerSpendLine(
    val customerId: String = "",
    val customerName: String = "",
    val totalSpend: Double = 0.0,
    val transactionCount: Int = 0
)

data class SupplierReportSummary(
    val totalSuppliers: Int = 0,
    val totalOutstandingPayables: Double = 0.0,
    val totalPurchaseValueInPeriod: Double = 0.0,
    val topSuppliersBySpend: List<SupplierSpendLine> = emptyList()
)

data class SupplierSpendLine(
    val supplierId: String = "",
    val supplierName: String = "",
    val totalPurchased: Double = 0.0,
    val outstandingBalance: Double = 0.0
)

data class StaffReportSummary(
    val employeeCount: Int = 0,
    val totalCommissionPaid: Double = 0.0,
    val averageAttendanceRate: Double = 0.0,
    val topPerformers: List<StaffPerformanceLine> = emptyList()
)

data class StaffPerformanceLine(
    val employeeUserId: String = "",
    val employeeName: String = "",
    val totalSales: Double = 0.0,
    val commissionEarned: Double = 0.0,
    val attendanceRate: Double = 0.0
)

data class ProfitReportSummary(
    val totalRevenue: Double = 0.0,
    val totalCostOfGoodsSold: Double = 0.0,
    val grossProfit: Double = 0.0,
    val grossMarginPercent: Double = 0.0,
    val totalExpenses: Double = 0.0,
    val netProfit: Double = 0.0,
    val netMarginPercent: Double = 0.0
)

data class ExpenseReportSummary(
    val totalExpenses: Double = 0.0,
    val expensesByCategory: Map<String, Double> = emptyMap(),
    val expensesByMonth: Map<String, Double> = emptyMap() // "yyyy-MM" -> total
)

/** Persisted record of a generated/exported report, for an audit trail of who pulled what and when. */
data class ReportExportLog(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val reportType: String = "", // "sales" | "inventory" | "customer" | "supplier" | "staff" | "profit" | "expense"
    val format: ReportFormat = ReportFormat.PDF,
    val periodStart: Date? = null,
    val periodEnd: Date? = null,
    val fileUrl: String? = null, // Firebase Storage URL once uploaded
    val exportedByUserId: String = "",
    @ServerTimestamp val exportedAt: Date? = null
)
