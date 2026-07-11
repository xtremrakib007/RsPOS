package com.rspos.cash.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.cash.model.CashDenominationCount
import com.rspos.cash.model.CashDrawerReport
import com.rspos.cash.model.CashMovementType
import com.rspos.cash.model.CashSessionStatus
import com.rspos.cash.model.EndOfDayReport
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Cash Drawer Report (per-session close-out) and End-of-Day Report
 * (branch-wide roll-up across every session closed on a given business day).
 */
class CashDrawerReportRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val movementRepository: CashMovementRepository = CashMovementRepository(firestore)
) {
    private fun drawerReportsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashDrawerReports")

    private fun eodReportsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("endOfDayReports")

    private fun sessionsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("cashSessions")

    /** Computed live, before close, so the closer can be told what to expect in the drawer. */
    suspend fun computeExpectedCash(companyId: String, branchId: String, sessionId: String, openingFloat: Double): AppResult<Double> {
        val movementsResult = movementRepository.listForSession(companyId, branchId, sessionId)
        return when (movementsResult) {
            is AppResult.Error -> movementsResult
            is AppResult.Success -> {
                var total = openingFloat
                for (m in movementsResult.data) {
                    total += when (m.type) {
                        CashMovementType.SALE_CASH, CashMovementType.CASH_IN, CashMovementType.PETTY_CASH_TOPUP -> m.amount
                        CashMovementType.REFUND_CASH, CashMovementType.CASH_OUT, CashMovementType.PETTY_CASH_OUT,
                        CashMovementType.PAYOUT, CashMovementType.DEPOSIT_TO_BANK -> -m.amount
                    }
                }
                AppResult.Success(total)
            }
        }
    }

    suspend fun generateDrawerReport(
        companyId: String,
        branchId: String,
        sessionId: String,
        countedClosingCash: Double,
        denominationBreakdown: List<CashDenominationCount>,
        generatedByUserId: String
    ): AppResult<CashDrawerReport> = try {
        val sessionSnap = sessionsRef(companyId, branchId).document(sessionId).get().await()
        val session = sessionSnap.toObject(com.rspos.cash.model.CashSession::class.java)
            ?: return AppResult.Error(AppError.NotFound("Cash session $sessionId not found"))

        val movementsResult = movementRepository.listForSession(companyId, branchId, sessionId)
        if (movementsResult is AppResult.Error) return movementsResult

        val movements = (movementsResult as AppResult.Success).data
        fun sumOf(type: CashMovementType) = movements.filter { it.type == type }.sumOf { it.amount }

        val totalCashSales = sumOf(CashMovementType.SALE_CASH)
        val totalCashRefunds = sumOf(CashMovementType.REFUND_CASH)
        val totalCashIn = sumOf(CashMovementType.CASH_IN)
        val totalCashOut = sumOf(CashMovementType.CASH_OUT)
        val totalPettyCash = sumOf(CashMovementType.PETTY_CASH_OUT) - sumOf(CashMovementType.PETTY_CASH_TOPUP)
        val totalPayouts = sumOf(CashMovementType.PAYOUT)

        val expected = session.openingFloat + totalCashSales + totalCashIn - totalCashRefunds - totalCashOut - totalPettyCash - totalPayouts
        val variance = countedClosingCash - expected

        val ref = drawerReportsRef(companyId, branchId).document()
        val report = CashDrawerReport(
            id = ref.id, companyId = companyId, branchId = branchId, sessionId = sessionId,
            registerId = session.registerId, openingFloat = session.openingFloat,
            totalCashSales = totalCashSales, totalCashRefunds = totalCashRefunds,
            totalCashIn = totalCashIn, totalCashOut = totalCashOut, totalPettyCash = totalPettyCash,
            totalPayouts = totalPayouts, expectedClosingCash = expected, countedClosingCash = countedClosingCash,
            variance = variance, denominationBreakdown = denominationBreakdown, generatedByUserId = generatedByUserId
        )
        ref.set(report).await()
        AppResult.Success(report)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /**
     * Aggregates every CashSession that closed on `businessDate` for the
     * branch into a single EndOfDayReport. Sales/discount/tax/payment-method
     * totals should be supplied by the caller from Phase 3's Sale records
     * (kept as a parameter here rather than a cross-package query, so this
     * repository doesn't need a hard dependency on com.rspos.sales).
     */
    suspend fun generateEndOfDayReport(
        companyId: String,
        branchId: String,
        businessDate: String,
        totalGrossSales: Double,
        totalDiscounts: Double,
        totalTax: Double,
        totalRefunds: Double,
        salesByPaymentMethod: Map<String, Double>,
        transactionCount: Int,
        voidedTransactionCount: Int,
        generatedByUserId: String
    ): AppResult<EndOfDayReport> = try {
        val dayFormat = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
        val closedSessions = sessionsRef(companyId, branchId)
            .whereEqualTo("status", CashSessionStatus.CLOSED.name)
            .get().await()
            .toObjects(com.rspos.cash.model.CashSession::class.java)
            .filter { it.closedAt != null && dayFormat.format(it.closedAt) == businessDate }

        val totalVariance = closedSessions.sumOf { it.variance ?: 0.0 }
        val netSales = totalGrossSales - totalDiscounts

        val ref = eodReportsRef(companyId, branchId).document()
        val report = EndOfDayReport(
            id = ref.id, companyId = companyId, branchId = branchId, businessDate = businessDate,
            sessionIds = closedSessions.map { it.id }, totalGrossSales = totalGrossSales,
            totalDiscounts = totalDiscounts, totalTax = totalTax, totalNetSales = netSales,
            totalRefunds = totalRefunds, salesByPaymentMethod = salesByPaymentMethod,
            totalCashVariance = totalVariance, transactionCount = transactionCount,
            voidedTransactionCount = voidedTransactionCount, generatedByUserId = generatedByUserId
        )
        ref.set(report).await()
        AppResult.Success(report)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getEndOfDayReport(companyId: String, branchId: String, businessDate: String): AppResult<EndOfDayReport?> = try {
        val snap = eodReportsRef(companyId, branchId)
            .whereEqualTo("businessDate", businessDate)
            .limit(1)
            .get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(EndOfDayReport::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getDrawerReportForSession(companyId: String, branchId: String, sessionId: String): AppResult<CashDrawerReport?> = try {
        val snap = drawerReportsRef(companyId, branchId)
            .whereEqualTo("sessionId", sessionId)
            .limit(1)
            .get().await()
        AppResult.Success(snap.documents.firstOrNull()?.toObject(CashDrawerReport::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
