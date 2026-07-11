package com.rspos.reports

import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId

/* ---------------------------------------------------------
 *  CORE TRANSACTION MODELS
 *  Firestore collection: "sales"
 * --------------------------------------------------------- */
data class SaleItem(
    val productId: String = "",
    val productName: String = "",
    val quantity: Int = 0,
    val unitPrice: Double = 0.0,
    val unitCost: Double = 0.0,           // used for profit calc
    val discount: Double = 0.0,
    val lineTotal: Double = 0.0
)

data class Sale(
    @DocumentId val id: String = "",
    val branchId: String = "",
    val staffId: String = "",
    val staffName: String = "",
    val customerId: String = "",
    val customerName: String = "",
    val items: List<SaleItem> = emptyList(),
    val subTotal: Double = 0.0,
    val tax: Double = 0.0,
    val discount: Double = 0.0,
    val total: Double = 0.0,
    val paymentMethod: String = "cash",
    val createdAt: Timestamp = Timestamp.now()
)

/* ---------------------------------------------------------
 *  CATALOG / PARTY MODELS
 * --------------------------------------------------------- */
data class Product(
    @DocumentId val id: String = "",
    val sku: String = "",
    val name: String = "",
    val category: String = "",
    val costPrice: Double = 0.0,
    val sellPrice: Double = 0.0,
    val reorderLevel: Int = 0,
    val supplierId: String = ""
)

data class Customer(
    @DocumentId val id: String = "",
    val name: String = "",
    val phone: String = "",
    val email: String = "",
    val totalSpent: Double = 0.0,
    val loyaltyPoints: Int = 0,
    val createdAt: Timestamp = Timestamp.now()
)

data class Supplier(
    @DocumentId val id: String = "",
    val name: String = "",
    val phone: String = "",
    val email: String = "",
    val totalPurchased: Double = 0.0
)

data class Staff(
    @DocumentId val id: String = "",
    val name: String = "",
    val role: String = "",
    val branchId: String = "",
    val salesCount: Int = 0,
    val salesTotal: Double = 0.0
)

data class Expense(
    @DocumentId val id: String = "",
    val branchId: String = "",
    val category: String = "",
    val description: String = "",
    val amount: Double = 0.0,
    val createdAt: Timestamp = Timestamp.now()
)

/* ---------------------------------------------------------
 *  INVENTORY (per-branch stock, collection: "inventory")
 *  doc id convention: "{branchId}_{productId}"
 * --------------------------------------------------------- */
data class InventoryItem(
    @DocumentId val id: String = "",
    val branchId: String = "",
    val productId: String = "",
    val productName: String = "",
    val quantityOnHand: Int = 0,
    val reorderLevel: Int = 0,
    val lastUpdated: Timestamp = Timestamp.now()
)

/* ---------------------------------------------------------
 *  BRANCH MANAGEMENT
 * --------------------------------------------------------- */
data class Branch(
    @DocumentId val id: String = "",
    val name: String = "",
    val address: String = "",
    val phone: String = "",
    val managerId: String = "",
    val active: Boolean = true,
    val createdAt: Timestamp = Timestamp.now()
)

data class StockTransfer(
    @DocumentId val id: String = "",
    val fromBranchId: String = "",
    val toBranchId: String = "",
    val productId: String = "",
    val productName: String = "",
    val quantity: Int = 0,
    val status: String = "pending",   // pending | in_transit | completed | cancelled
    val requestedBy: String = "",
    val createdAt: Timestamp = Timestamp.now(),
    val completedAt: Timestamp? = null
)

/* ---------------------------------------------------------
 *  REPORT PERIOD + RESULT WRAPPERS
 * --------------------------------------------------------- */
enum class ReportPeriod { DAILY, WEEKLY, MONTHLY, YEARLY, CUSTOM }

data class SalesReportRow(
    val periodLabel: String,
    val transactionCount: Int,
    val grossSales: Double,
    val discountTotal: Double,
    val taxTotal: Double,
    val netSales: Double
)

data class ProfitReportRow(
    val periodLabel: String,
    val revenue: Double,
    val cogs: Double,          // cost of goods sold
    val grossProfit: Double,
    val expenses: Double,
    val netProfit: Double
)

data class InventoryReportRow(
    val branchId: String,
    val productId: String,
    val productName: String,
    val quantityOnHand: Int,
    val reorderLevel: Int,
    val stockValue: Double,
    val lowStock: Boolean
)

data class ProductReportRow(
    val productId: String,
    val productName: String,
    val unitsSold: Int,
    val revenue: Double,
    val profit: Double
)

data class CustomerReportRow(
    val customerId: String,
    val customerName: String,
    val ordersCount: Int,
    val totalSpent: Double,
    val avgOrderValue: Double
)

data class SupplierReportRow(
    val supplierId: String,
    val supplierName: String,
    val totalPurchased: Double,
    val productsSupplied: Int
)

data class StaffReportRow(
    val staffId: String,
    val staffName: String,
    val salesCount: Int,
    val salesTotal: Double,
    val avgSaleValue: Double
)

data class ExpenseReportRow(
    val category: String,
    val description: String,
    val amount: Double,
    val date: Timestamp
)

/** Generic wrapper any report type can be exported through. */
data class ReportResult<T>(
    val title: String,
    val generatedAt: Timestamp = Timestamp.now(),
    val columns: List<String>,
    val rows: List<T>,
    val toRowValues: (T) -> List<String>
)
