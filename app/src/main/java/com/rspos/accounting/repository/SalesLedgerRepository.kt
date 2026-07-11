package com.rspos.accounting.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.accounting.model.SalesLedgerEntry
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Sales Ledger. Populate via `recordSale()` right after Phase 3's
 * SaleRepository.completeSale() succeeds, passing the COGS computed from
 * the line items' batch/product cost. Denormalized so Phase 8's Sales/
 * Profit reports don't need to re-read every Sale document.
 */
class SalesLedgerRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun ledgerRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("salesLedger")

    suspend fun recordSale(entry: SalesLedgerEntry): AppResult<SalesLedgerEntry> = try {
        require(entry.saleId.isNotBlank()) { "saleId must be set" }
        val withId = entry.copy(id = entry.saleId, grossProfit = entry.total - entry.taxTotal - entry.costOfGoodsSold)
        ledgerRef(entry.companyId, entry.branchId).document(entry.saleId).set(withId).await()
        AppResult.Success(withId)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForPeriod(companyId: String, branchId: String, fromDate: Date, toDate: Date): AppResult<List<SalesLedgerEntry>> = try {
        val snap = ledgerRef(companyId, branchId)
            .whereGreaterThanOrEqualTo("saleDate", fromDate)
            .whereLessThanOrEqualTo("saleDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(SalesLedgerEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun listForCashier(companyId: String, branchId: String, cashierUserId: String, fromDate: Date, toDate: Date): AppResult<List<SalesLedgerEntry>> = try {
        val snap = ledgerRef(companyId, branchId)
            .whereEqualTo("cashierUserId", cashierUserId)
            .whereGreaterThanOrEqualTo("saleDate", fromDate)
            .whereLessThanOrEqualTo("saleDate", toDate)
            .get().await()
        AppResult.Success(snap.toObjects(SalesLedgerEntry::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
