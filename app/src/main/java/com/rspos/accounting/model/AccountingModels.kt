package com.rspos.accounting.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * Storage path: companies/{companyId}/branches/{branchId}/<collection>/{docId}.
 * Phase 6 — Accounting (POS). Income/Expense/CashBook entries are the raw
 * ledger; ProfitLossReport/CashFlowReport are computed roll-ups persisted
 * for fast re-display (and export via Phase 8).
 */

enum class LedgerSourceType { SALE, REFUND, MANUAL, PURCHASE, PAYROLL, COMMISSION_PAYOUT, BANK_TRANSACTION }

data class IncomeEntry(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val category: String = "", // e.g. "Sales", "Service Fee", "Other Income"
    val amount: Double = 0.0,
    val description: String = "",
    val sourceType: LedgerSourceType = LedgerSourceType.MANUAL,
    val sourceId: String? = null, // e.g. saleId when sourceType == SALE
    val recordedByUserId: String = "",
    val entryDate: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

enum class ExpenseCategory { RENT, UTILITIES, SALARY, SUPPLIES, MARKETING, MAINTENANCE, TRANSPORT, TAX, PETTY_CASH, OTHER }

data class ExpenseEntry(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val category: ExpenseCategory = ExpenseCategory.OTHER,
    val amount: Double = 0.0,
    val vendor: String? = null,
    val description: String = "",
    val paymentMethod: String = "cash", // free-text: cash | bank_transfer | card ...
    val receiptPhotoUrl: String? = null,
    val recordedByUserId: String = "",
    val approvedByUserId: String? = null,
    val entryDate: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

enum class CashBookEntryType { DEBIT, CREDIT } // DEBIT = cash in, CREDIT = cash out (double-entry convention)

/** Unified daily cash ledger — merges Phase 4's CashMovement stream with manual accounting entries. */
data class CashBookEntry(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val entryType: CashBookEntryType = CashBookEntryType.DEBIT,
    val amount: Double = 0.0,
    val runningBalance: Double = 0.0,
    val description: String = "",
    val sourceType: LedgerSourceType = LedgerSourceType.MANUAL,
    val sourceId: String? = null,
    val recordedByUserId: String = "",
    val entryDate: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

/** One row per completed sale, denormalized for fast ledger/report queries without re-reading Phase 3 Sale docs. */
data class SalesLedgerEntry(
    @DocumentId val id: String = "", // mirrors the saleId
    val companyId: String = "",
    val branchId: String = "",
    val saleId: String = "",
    val saleNumber: String = "",
    val customerId: String? = null,
    val subtotal: Double = 0.0,
    val discountTotal: Double = 0.0,
    val taxTotal: Double = 0.0,
    val total: Double = 0.0,
    val costOfGoodsSold: Double = 0.0,
    val grossProfit: Double = 0.0,
    val cashierUserId: String = "",
    val saleDate: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

enum class ReceivableStatus { OPEN, PARTIALLY_PAID, PAID, OVERDUE, WRITTEN_OFF }

/** Company-wide customer receivables view; mirrors Phase 3's CreditSale but keyed for accounting reports/aging buckets. */
data class CustomerReceivable(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val customerId: String = "",
    val creditSaleId: String = "",
    val originalAmount: Double = 0.0,
    val amountPaid: Double = 0.0,
    val balance: Double = 0.0,
    val dueDate: Date? = null,
    val status: ReceivableStatus = ReceivableStatus.OPEN,
    @ServerTimestamp val createdAt: Date? = null
)

enum class PayableStatus { OPEN, PARTIALLY_PAID, PAID, OVERDUE }

data class SupplierPayable(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val supplierId: String = "",
    val purchaseOrderId: String? = null, // links back to Phase 2's PurchaseOrderRepository
    val originalAmount: Double = 0.0,
    val amountPaid: Double = 0.0,
    val balance: Double = 0.0,
    val dueDate: Date? = null,
    val status: PayableStatus = PayableStatus.OPEN,
    @ServerTimestamp val createdAt: Date? = null
)

data class SupplierPayment(
    @DocumentId val id: String = "",
    val payableId: String = "",
    val amount: Double = 0.0,
    val method: String = "bank_transfer",
    val paidByUserId: String = "",
    val reference: String? = null,
    @ServerTimestamp val createdAt: Date? = null
)

data class BankAccount(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val bankName: String = "",
    val accountName: String = "",
    val accountNumber: String = "",
    val currency: String = "MYR",
    val currentBalance: Double = 0.0,
    val isActive: Boolean = true,
    @ServerTimestamp val createdAt: Date? = null
)

enum class BankTransactionType { DEPOSIT, WITHDRAWAL, TRANSFER_IN, TRANSFER_OUT, FEE, INTEREST }

data class BankTransaction(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val bankAccountId: String = "",
    val type: BankTransactionType = BankTransactionType.DEPOSIT,
    val amount: Double = 0.0,
    val runningBalance: Double = 0.0,
    val description: String = "",
    val reference: String? = null,
    val recordedByUserId: String = "",
    val transactionDate: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

data class ProfitLossReport(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val periodStart: Date? = null,
    val periodEnd: Date? = null,
    val totalRevenue: Double = 0.0,
    val totalCostOfGoodsSold: Double = 0.0,
    val grossProfit: Double = 0.0,
    val expensesByCategory: Map<String, Double> = emptyMap(), // ExpenseCategory.name -> total
    val totalExpenses: Double = 0.0,
    val netProfit: Double = 0.0,
    val generatedByUserId: String = "",
    @ServerTimestamp val generatedAt: Date? = null
)

data class CashFlowReport(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val periodStart: Date? = null,
    val periodEnd: Date? = null,
    val openingCashBalance: Double = 0.0,
    val cashInflows: Double = 0.0,
    val cashOutflows: Double = 0.0,
    val netCashFlow: Double = 0.0,
    val closingCashBalance: Double = 0.0,
    val inflowsByCategory: Map<String, Double> = emptyMap(),
    val outflowsByCategory: Map<String, Double> = emptyMap(),
    val generatedByUserId: String = "",
    @ServerTimestamp val generatedAt: Date? = null
)
