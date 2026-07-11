package com.rspos.cash.model

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.ServerTimestamp
import java.util.Date

/**
 * Storage path: companies/{companyId}/branches/{branchId}/<collection>/{docId}
 * (same company-scoped convention as Phase 2/3).
 *
 * Phase 4 — Cash Register. One CashSession = one till float from
 * open to close (usually mapped 1:1 to a Shift, but kept as separate
 * entities since a shift could in theory span a session handover).
 */

enum class CashSessionStatus { OPEN, CLOSED }

data class CashSession(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val registerId: String = "", // physical/logical till identifier, e.g. "counter-1"
    val shiftId: String? = null,
    val openedByUserId: String = "",
    val openingFloat: Double = 0.0,
    val openingNote: String = "",
    val status: CashSessionStatus = CashSessionStatus.OPEN,
    val closedByUserId: String? = null,
    val expectedClosingCash: Double? = null, // openingFloat + cash sales + cash-in - cash-out - payouts
    val countedClosingCash: Double? = null, // physically counted by the closer
    val variance: Double? = null, // countedClosingCash - expectedClosingCash
    val closingNote: String = "",
    @ServerTimestamp val createdAt: Date? = null,
    val openedAt: Date? = null,
    val closedAt: Date? = null
)

enum class CashMovementType { CASH_IN, CASH_OUT, PETTY_CASH_OUT, PETTY_CASH_TOPUP, SALE_CASH, REFUND_CASH, PAYOUT, DEPOSIT_TO_BANK }

/**
 * A single ledger line against a CashSession's drawer. SALE_CASH/REFUND_CASH
 * lines are written automatically by SaleRepository/ReturnsRepository
 * (Phase 3) when a sale is paid/refunded in cash; everything else is
 * operator-entered (cash in/out, petty cash).
 */
data class CashMovement(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val sessionId: String = "",
    val type: CashMovementType = CashMovementType.CASH_IN,
    val amount: Double = 0.0, // always positive; sign/direction is implied by `type`
    val reason: String = "",
    val category: String? = null, // for petty cash: "stationery", "transport", etc.
    val relatedSaleId: String? = null,
    val relatedRefundId: String? = null,
    val performedByUserId: String = "",
    val approvedByUserId: String? = null, // petty cash payouts above a threshold may require approval
    val receiptPhotoUrl: String? = null,
    @ServerTimestamp val createdAt: Date? = null
)

enum class ShiftStatus { SCHEDULED, ACTIVE, ENDED }

data class Shift(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val registerId: String = "",
    val employeeUserId: String = "",
    val cashSessionId: String? = null,
    val status: ShiftStatus = ShiftStatus.SCHEDULED,
    val scheduledStart: Date? = null,
    val scheduledEnd: Date? = null,
    val actualStart: Date? = null,
    val actualEnd: Date? = null,
    @ServerTimestamp val createdAt: Date? = null
)

/** Denomination-level breakdown used when counting a drawer at close-out. */
data class CashDenominationCount(
    val denomination: Double = 0.0, // e.g. 100.0, 50.0, 1.0, 0.10
    val count: Int = 0
) {
    val subtotal: Double get() = denomination * count
}

data class CashDrawerReport(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val sessionId: String = "",
    val registerId: String = "",
    val openingFloat: Double = 0.0,
    val totalCashSales: Double = 0.0,
    val totalCashRefunds: Double = 0.0,
    val totalCashIn: Double = 0.0,
    val totalCashOut: Double = 0.0,
    val totalPettyCash: Double = 0.0,
    val totalPayouts: Double = 0.0,
    val expectedClosingCash: Double = 0.0,
    val countedClosingCash: Double = 0.0,
    val variance: Double = 0.0,
    val denominationBreakdown: List<CashDenominationCount> = emptyList(),
    val generatedByUserId: String = "",
    @ServerTimestamp val generatedAt: Date? = null
)

/**
 * Rolled-up, branch-wide summary for a single business day, aggregating
 * every CashSession that closed that day plus non-cash payment tenders
 * (feeds Phase 6 Accounting's Cash Book and Phase 8 Sales Reports).
 */
data class EndOfDayReport(
    @DocumentId val id: String = "",
    val companyId: String = "",
    val branchId: String = "",
    val businessDate: String = "", // "yyyy-MM-dd" in the branch's local timezone
    val sessionIds: List<String> = emptyList(),
    val totalGrossSales: Double = 0.0,
    val totalDiscounts: Double = 0.0,
    val totalTax: Double = 0.0,
    val totalNetSales: Double = 0.0,
    val totalRefunds: Double = 0.0,
    val salesByPaymentMethod: Map<String, Double> = emptyMap(), // PaymentMethod.name -> total
    val totalCashVariance: Double = 0.0,
    val transactionCount: Int = 0,
    val voidedTransactionCount: Int = 0,
    val generatedByUserId: String = "",
    @ServerTimestamp val generatedAt: Date? = null
)
