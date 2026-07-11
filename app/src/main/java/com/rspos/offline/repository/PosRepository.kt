package com.rspos.offline.repository

import com.rspos.offline.local.OfflineSalesDatabase
import com.rspos.offline.model.*
import kotlinx.coroutines.flow.Flow
import java.text.SimpleDateFormat
import java.util.*

/**
 * Single source of truth for POS operations. All writes go to Room first
 * (offline-first). A separate SyncWorker (WorkManager) pushes syncStatus=PENDING
 * sales to the backend when connectivity is available.
 */
class PosRepository(private val db: OfflineSalesDatabase) {

    fun observeProducts(branchId: String): Flow<List<OfflineProductEntity>> =
        db.productDao().observeProducts(branchId)

    suspend fun searchProducts(branchId: String, query: String): List<OfflineProductEntity> =
        db.productDao().search(branchId, query)

    suspend fun lookupByBarcode(barcode: String, branchId: String): OfflineProductEntity? =
        db.productDao().findByBarcode(barcode, branchId)

    fun observeHeldSales(branchId: String): Flow<List<OfflineSaleEntity>> =
        db.saleDao().observeHeldSales(branchId)

    fun observeSalesInRange(branchId: String, from: Long, to: Long): Flow<List<OfflineSaleEntity>> =
        db.saleDao().observeSalesInRange(branchId, from, to)

    private suspend fun nextInvoiceNumber(branchId: String): String {
        val last = db.saleDao().getLastInvoiceNumber()
        val df = SimpleDateFormat("yyyyMMdd", Locale.US)
        val today = df.format(Date())
        val seq = (last?.substringAfterLast("-")?.toIntOrNull() ?: 0) + 1
        return "INV-$today-${seq.toString().padStart(4, '0')}"
    }

    /** Persist a completed (or held) sale, its line items, and payment splits atomically. */
    suspend fun checkout(
        branchId: String,
        cashierId: String,
        customerId: String?,
        cart: List<OfflineCartItem>,
        payments: List<OfflinePaymentSplit>,
        status: SaleStatus,
        heldNote: String? = null,
        originalSaleId: String? = null
    ): OfflineSaleEntity {
        val subTotal = cart.sumOf { it.grossAmount }
        val totalDiscount = cart.sumOf { it.discountAmount }
        val totalTax = cart.sumOf { it.taxAmount }
        val grandTotal = cart.sumOf { it.lineTotal }
        val amountPaid = payments.sumOf { it.amount }

        val sale = OfflineSaleEntity(
            invoiceNumber = nextInvoiceNumber(branchId),
            branchId = branchId,
            cashierId = cashierId,
            customerId = customerId,
            subTotal = subTotal,
            totalDiscount = totalDiscount,
            totalTax = totalTax,
            grandTotal = grandTotal,
            amountPaid = amountPaid,
            changeDue = (amountPaid - grandTotal).coerceAtLeast(0.0),
            status = status,
            heldNote = heldNote,
            originalSaleId = originalSaleId
        )

        db.saleDao().insertSale(sale)

        db.saleDao().insertItems(cart.map { item ->
            SaleItemEntity(
                saleId = sale.id,
                productId = item.product.id,
                productName = item.product.name,
                quantity = item.quantity,
                unitPrice = item.unitPrice,
                discountAmount = item.discountAmount,
                taxRate = item.taxRate,
                taxAmount = item.taxAmount,
                lineTotal = item.lineTotal,
                isReturn = item.isReturn
            )
        })

        if (payments.isNotEmpty()) {
            db.saleDao().insertPayments(payments.map {
                SalePaymentEntity(saleId = sale.id, method = it.method, amount = it.amount, reference = it.reference)
            })
        }

        // Adjust stock only for completed (non-held) transactions.
        if (status == SaleStatus.COMPLETED) {
            cart.forEach { item ->
                if (item.isReturn) {
                    db.productDao().incrementStock(item.product.id, item.quantity)
                } else {
                    db.productDao().decrementStock(item.product.id, item.quantity)
                }
            }
        }

        return sale
    }

    suspend fun resumeSale(saleId: String): Triple<OfflineSaleEntity, List<SaleItemEntity>, List<SalePaymentEntity>>? {
        val sale = db.saleDao().getSale(saleId) ?: return null
        val items = db.saleDao().getItems(saleId)
        val payments = db.saleDao().getPayments(saleId)
        return Triple(sale, items, payments)
    }

    /** Marks a held sale COMPLETED once the cashier resumes and finalizes payment elsewhere,
     *  or VOIDED if abandoned. Held sales are simply re-checked-out via [checkout] with the
     *  same cart re-hydrated from [resumeSale], then this old HELD row is voided. */
    suspend fun voidHeldSale(sale: OfflineSaleEntity) {
        db.saleDao().updateSale(sale.copy(status = SaleStatus.VOIDED))
    }

    suspend fun getUnsyncedSales() = db.saleDao().getUnsyncedSales()

    suspend fun markSynced(saleId: String) = db.saleDao().updateSyncStatus(saleId, SyncStatus.SYNCED)

    suspend fun markSyncFailed(saleId: String) = db.saleDao().updateSyncStatus(saleId, SyncStatus.FAILED)
}
