package com.rspos.reports

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.rspos.reports.*
import kotlinx.coroutines.tasks.await
import java.text.SimpleDateFormat
import java.util.*

/**
 * Handles Step 13 – Reports.
 * All functions are suspend + branchId is nullable (null = all branches).
 */
class ReportsRepository(
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance()
) {

    // ---------- helpers ----------

    private fun startOf(period: ReportPeriod, anchor: Date = Date()): Date {
        val cal = Calendar.getInstance()
        cal.time = anchor
        cal.set(Calendar.HOUR_OF_DAY, 0); cal.set(Calendar.MINUTE, 0)
        cal.set(Calendar.SECOND, 0); cal.set(Calendar.MILLISECOND, 0)
        when (period) {
            ReportPeriod.DAILY -> {}
            ReportPeriod.WEEKLY -> cal.set(Calendar.DAY_OF_WEEK, cal.firstDayOfWeek)
            ReportPeriod.MONTHLY -> cal.set(Calendar.DAY_OF_MONTH, 1)
            ReportPeriod.YEARLY -> cal.set(Calendar.DAY_OF_YEAR, 1)
            ReportPeriod.CUSTOM -> {}
        }
        return cal.time
    }

    private fun endOf(period: ReportPeriod, anchor: Date = Date()): Date {
        val cal = Calendar.getInstance()
        cal.time = startOf(period, anchor)
        when (period) {
            ReportPeriod.DAILY -> cal.add(Calendar.DAY_OF_MONTH, 1)
            ReportPeriod.WEEKLY -> cal.add(Calendar.WEEK_OF_YEAR, 1)
            ReportPeriod.MONTHLY -> cal.add(Calendar.MONTH, 1)
            ReportPeriod.YEARLY -> cal.add(Calendar.YEAR, 1)
            ReportPeriod.CUSTOM -> {}
        }
        return cal.time
    }

    private suspend fun fetchSales(
        from: Date,
        to: Date,
        branchId: String? = null
    ): List<Sale> {
        var q: Query = db.collection("sales")
            .whereGreaterThanOrEqualTo("createdAt", Timestamp(from))
            .whereLessThan("createdAt", Timestamp(to))
        if (branchId != null) q = q.whereEqualTo("branchId", branchId)
        return q.get().await().toObjects(Sale::class.java)
    }

    private suspend fun fetchExpenses(
        from: Date,
        to: Date,
        branchId: String? = null
    ): List<Expense> {
        var q: Query = db.collection("expenses")
            .whereGreaterThanOrEqualTo("createdAt", Timestamp(from))
            .whereLessThan("createdAt", Timestamp(to))
        if (branchId != null) q = q.whereEqualTo("branchId", branchId)
        return q.get().await().toObjects(Expense::class.java)
    }

    private val labelFmt = SimpleDateFormat("yyyy-MM-dd", Locale.US)

    // ---------- 1. SALES REPORTS (daily/weekly/monthly/yearly) ----------

    /** One row per calendar bucket inside [from, to). bucketing = DAILY/WEEKLY/MONTHLY/YEARLY */
    suspend fun salesReport(
        bucketing: ReportPeriod,
        from: Date,
        to: Date,
        branchId: String? = null
    ): ReportResult<SalesReportRow> {
        val sales = fetchSales(from, to, branchId)
        val cal = Calendar.getInstance()
        val buckets = linkedMapOf<String, MutableList<Sale>>()

        for (sale in sales) {
            cal.time = sale.createdAt.toDate()
            val key = when (bucketing) {
                ReportPeriod.DAILY -> labelFmt.format(cal.time)
                ReportPeriod.WEEKLY -> "${cal.get(Calendar.YEAR)}-W${cal.get(Calendar.WEEK_OF_YEAR)}"
                ReportPeriod.MONTHLY -> "${cal.get(Calendar.YEAR)}-${cal.get(Calendar.MONTH) + 1}"
                ReportPeriod.YEARLY -> "${cal.get(Calendar.YEAR)}"
                ReportPeriod.CUSTOM -> "custom"
            }
            buckets.getOrPut(key) { mutableListOf() }.add(sale)
        }

        val rows = buckets.map { (label, list) ->
            SalesReportRow(
                periodLabel = label,
                transactionCount = list.size,
                grossSales = list.sumOf { it.subTotal },
                discountTotal = list.sumOf { it.discount },
                taxTotal = list.sumOf { it.tax },
                netSales = list.sumOf { it.total }
            )
        }.sortedBy { it.periodLabel }

        return ReportResult(
            title = "${bucketing.name.lowercase().replaceFirstChar { it.uppercase() }} Sales Report",
            columns = listOf("Period", "Transactions", "Gross Sales", "Discounts", "Tax", "Net Sales"),
            rows = rows,
            toRowValues = {
                listOf(it.periodLabel, it.transactionCount.toString(),
                    "%.2f".format(it.grossSales), "%.2f".format(it.discountTotal),
                    "%.2f".format(it.taxTotal), "%.2f".format(it.netSales))
            }
        )
    }

    // convenience wrappers driven off "now"
    suspend fun dailySalesReport(branchId: String? = null) =
        salesReport(ReportPeriod.DAILY, startOf(ReportPeriod.DAILY), endOf(ReportPeriod.DAILY), branchId)

    suspend fun weeklySalesReport(branchId: String? = null) =
        salesReport(ReportPeriod.WEEKLY, startOf(ReportPeriod.WEEKLY), endOf(ReportPeriod.WEEKLY), branchId)

    suspend fun monthlySalesReport(branchId: String? = null) =
        salesReport(ReportPeriod.MONTHLY, startOf(ReportPeriod.MONTHLY), endOf(ReportPeriod.MONTHLY), branchId)

    suspend fun yearlySalesReport(branchId: String? = null) =
        salesReport(ReportPeriod.YEARLY, startOf(ReportPeriod.YEARLY), endOf(ReportPeriod.YEARLY), branchId)

    // ---------- 2. PROFIT REPORT ----------

    suspend fun profitReport(
        bucketing: ReportPeriod,
        from: Date,
        to: Date,
        branchId: String? = null
    ): ReportResult<ProfitReportRow> {
        val sales = fetchSales(from, to, branchId)
        val expenses = fetchExpenses(from, to, branchId)
        val cal = Calendar.getInstance()

        fun bucketKey(d: Date): String {
            cal.time = d
            return when (bucketing) {
                ReportPeriod.DAILY -> labelFmt.format(cal.time)
                ReportPeriod.WEEKLY -> "${cal.get(Calendar.YEAR)}-W${cal.get(Calendar.WEEK_OF_YEAR)}"
                ReportPeriod.MONTHLY -> "${cal.get(Calendar.YEAR)}-${cal.get(Calendar.MONTH) + 1}"
                ReportPeriod.YEARLY -> "${cal.get(Calendar.YEAR)}"
                ReportPeriod.CUSTOM -> "custom"
            }
        }

        val revenueByBucket = linkedMapOf<String, Double>()
        val cogsByBucket = linkedMapOf<String, Double>()
        for (sale in sales) {
            val key = bucketKey(sale.createdAt.toDate())
            revenueByBucket[key] = (revenueByBucket[key] ?: 0.0) + sale.total
            val cogs = sale.items.sumOf { it.unitCost * it.quantity }
            cogsByBucket[key] = (cogsByBucket[key] ?: 0.0) + cogs
        }
        val expenseByBucket = linkedMapOf<String, Double>()
        for (exp in expenses) {
            val key = bucketKey(exp.createdAt.toDate())
            expenseByBucket[key] = (expenseByBucket[key] ?: 0.0) + exp.amount
        }

        val allKeys = (revenueByBucket.keys + expenseByBucket.keys).toSortedSet()
        val rows = allKeys.map { key ->
            val revenue = revenueByBucket[key] ?: 0.0
            val cogs = cogsByBucket[key] ?: 0.0
            val expense = expenseByBucket[key] ?: 0.0
            val gross = revenue - cogs
            ProfitReportRow(key, revenue, cogs, gross, expense, gross - expense)
        }

        return ReportResult(
            title = "Profit Report",
            columns = listOf("Period", "Revenue", "COGS", "Gross Profit", "Expenses", "Net Profit"),
            rows = rows,
            toRowValues = {
                listOf(it.periodLabel, "%.2f".format(it.revenue), "%.2f".format(it.cogs),
                    "%.2f".format(it.grossProfit), "%.2f".format(it.expenses), "%.2f".format(it.netProfit))
            }
        )
    }

    // ---------- 3. INVENTORY REPORT ----------

    suspend fun inventoryReport(branchId: String? = null): ReportResult<InventoryReportRow> {
        var q: Query = db.collection("inventory")
        if (branchId != null) q = q.whereEqualTo("branchId", branchId)
        val items = q.get().await().toObjects(InventoryItem::class.java)

        // pull cost prices in one shot
        val productIds = items.map { it.productId }.distinct()
        val costById = mutableMapOf<String, Double>()
        productIds.chunked(10).forEach { chunk ->
            val prods = db.collection("products")
                .whereIn(com.google.firebase.firestore.FieldPath.documentId(), chunk)
                .get().await().toObjects(Product::class.java)
            prods.forEach { costById[it.id] = it.costPrice }
        }

        val rows = items.map {
            val cost = costById[it.productId] ?: 0.0
            InventoryReportRow(
                branchId = it.branchId,
                productId = it.productId,
                productName = it.productName,
                quantityOnHand = it.quantityOnHand,
                reorderLevel = it.reorderLevel,
                stockValue = cost * it.quantityOnHand,
                lowStock = it.quantityOnHand <= it.reorderLevel
            )
        }.sortedBy { it.productName }

        return ReportResult(
            title = "Inventory Report",
            columns = listOf("Branch", "Product", "Qty On Hand", "Reorder Level", "Stock Value", "Low Stock?"),
            rows = rows,
            toRowValues = {
                listOf(it.branchId, it.productName, it.quantityOnHand.toString(),
                    it.reorderLevel.toString(), "%.2f".format(it.stockValue), if (it.lowStock) "YES" else "")
            }
        )
    }

    // ---------- 4. PRODUCT REPORT (units sold / revenue / profit per product) ----------

    suspend fun productReport(from: Date, to: Date, branchId: String? = null): ReportResult<ProductReportRow> {
        val sales = fetchSales(from, to, branchId)
        data class Acc(var units: Int = 0, var revenue: Double = 0.0, var profit: Double = 0.0, var name: String = "")
        val acc = linkedMapOf<String, Acc>()
        for (sale in sales) {
            for (item in sale.items) {
                val a = acc.getOrPut(item.productId) { Acc(name = item.productName) }
                a.units += item.quantity
                a.revenue += item.lineTotal
                a.profit += (item.unitPrice - item.unitCost) * item.quantity - item.discount
            }
        }
        val rows = acc.map { (id, a) -> ProductReportRow(id, a.name, a.units, a.revenue, a.profit) }
            .sortedByDescending { it.revenue }

        return ReportResult(
            title = "Product Report",
            columns = listOf("Product", "Units Sold", "Revenue", "Profit"),
            rows = rows,
            toRowValues = { listOf(it.productName, it.unitsSold.toString(), "%.2f".format(it.revenue), "%.2f".format(it.profit)) }
        )
    }

    // ---------- 5. CUSTOMER REPORT ----------

    suspend fun customerReport(from: Date, to: Date, branchId: String? = null): ReportResult<CustomerReportRow> {
        val sales = fetchSales(from, to, branchId).filter { it.customerId.isNotBlank() }
        data class Acc(var count: Int = 0, var total: Double = 0.0, var name: String = "")
        val acc = linkedMapOf<String, Acc>()
        for (sale in sales) {
            val a = acc.getOrPut(sale.customerId) { Acc(name = sale.customerName) }
            a.count += 1
            a.total += sale.total
        }
        val rows = acc.map { (id, a) ->
            CustomerReportRow(id, a.name, a.count, a.total, if (a.count > 0) a.total / a.count else 0.0)
        }.sortedByDescending { it.totalSpent }

        return ReportResult(
            title = "Customer Report",
            columns = listOf("Customer", "Orders", "Total Spent", "Avg Order Value"),
            rows = rows,
            toRowValues = { listOf(it.customerName, it.ordersCount.toString(), "%.2f".format(it.totalSpent), "%.2f".format(it.avgOrderValue)) }
        )
    }

    // ---------- 6. SUPPLIER REPORT ----------

    suspend fun supplierReport(): ReportResult<SupplierReportRow> {
        val suppliers = db.collection("suppliers").get().await().toObjects(Supplier::class.java)
        val products = db.collection("products").get().await().toObjects(Product::class.java)
        val countBySupplier = products.groupingBy { it.supplierId }.eachCount()

        val rows = suppliers.map {
            SupplierReportRow(
                supplierId = it.id,
                supplierName = it.name,
                totalPurchased = it.totalPurchased,
                productsSupplied = countBySupplier[it.id] ?: 0
            )
        }.sortedByDescending { it.totalPurchased }

        return ReportResult(
            title = "Supplier Report",
            columns = listOf("Supplier", "Total Purchased", "Products Supplied"),
            rows = rows,
            toRowValues = { listOf(it.supplierName, "%.2f".format(it.totalPurchased), it.productsSupplied.toString()) }
        )
    }

    // ---------- 7. STAFF REPORT ----------

    suspend fun staffReport(from: Date, to: Date, branchId: String? = null): ReportResult<StaffReportRow> {
        val sales = fetchSales(from, to, branchId)
        data class Acc(var count: Int = 0, var total: Double = 0.0, var name: String = "")
        val acc = linkedMapOf<String, Acc>()
        for (sale in sales) {
            val a = acc.getOrPut(sale.staffId) { Acc(name = sale.staffName) }
            a.count += 1
            a.total += sale.total
        }
        val rows = acc.map { (id, a) ->
            StaffReportRow(id, a.name, a.count, a.total, if (a.count > 0) a.total / a.count else 0.0)
        }.sortedByDescending { it.salesTotal }

        return ReportResult(
            title = "Staff Report",
            columns = listOf("Staff", "Sales Count", "Sales Total", "Avg Sale Value"),
            rows = rows,
            toRowValues = { listOf(it.staffName, it.salesCount.toString(), "%.2f".format(it.salesTotal), "%.2f".format(it.avgSaleValue)) }
        )
    }

    // ---------- 8. EXPENSE REPORT ----------

    suspend fun expenseReport(from: Date, to: Date, branchId: String? = null): ReportResult<ExpenseReportRow> {
        val expenses = fetchExpenses(from, to, branchId)
        val rows = expenses.map { ExpenseReportRow(it.category, it.description, it.amount, it.createdAt) }
            .sortedByDescending { it.date.seconds }

        return ReportResult(
            title = "Expense Report",
            columns = listOf("Category", "Description", "Amount", "Date"),
            rows = rows,
            toRowValues = {
                listOf(it.category, it.description, "%.2f".format(it.amount),
                    SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(it.date.toDate()))
            }
        )
    }
}
