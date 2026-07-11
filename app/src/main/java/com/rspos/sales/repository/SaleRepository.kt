package com.rspos.sales.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.sales.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * Covers Hold/Resume Sales and Split Payments. Returns & Refunds, QR Payments,
 * Credit Sales, and Quotations each have their own repository file since they
 * touch other collections (SaleReturn, QrPaymentRequest, CreditSale, Quotation).
 */
class SaleRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val inventoryStockPort: InventoryStockPort
) {
    private fun salesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("sales")

    private suspend fun nextSaleNumber(companyId: String, branchId: String): String {
        val counterRef = firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("counters").document("sale")
        val next = firestore.runTransaction { txn ->
            val snap = txn.get(counterRef)
            val current = snap.getLong("value") ?: 0L
            val updated = current + 1
            txn.set(counterRef, mapOf("value" to updated))
            updated
        }.await()
        return "SALE-%07d".format(next)
    }

    /** Hold: parks an in-progress cart so the till can move to the next customer. */
    suspend fun holdSale(
        companyId: String,
        branchId: String,
        cashierUserId: String,
        items: List<SaleLineItem>,
        heldLabel: String?,
        customerId: String? = null
    ): AppResult<Sale> = try {
        val subtotal = items.sumOf { it.lineTotal }
        val ref = salesRef(companyId, branchId).document()
        val sale = Sale(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            saleNumber = nextSaleNumber(companyId, branchId),
            cashierUserId = cashierUserId,
            customerId = customerId,
            items = items,
            subtotal = subtotal,
            total = subtotal,
            status = SaleStatus.HELD,
            heldLabel = heldLabel,
            heldAt = Date()
        )
        ref.set(sale).await()
        AppResult.Success(sale)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getHeldSales(companyId: String, branchId: String): AppResult<List<Sale>> = try {
        val snap = salesRef(companyId, branchId).whereEqualTo("status", SaleStatus.HELD.name).get().await()
        AppResult.Success(snap.toObjects(Sale::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Resume: just fetches the held sale so the UI can reload it into the cart; update items via updateHeldSale(). */
    suspend fun resumeSale(companyId: String, branchId: String, saleId: String): AppResult<Sale> = try {
        val snap = salesRef(companyId, branchId).document(saleId).get().await()
        val sale = snap.toObject(Sale::class.java)
        if (sale != null && sale.status == SaleStatus.HELD) AppResult.Success(sale)
        else AppResult.Error(AppError.NotFound("Held sale $saleId not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun updateHeldSale(companyId: String, branchId: String, saleId: String, items: List<SaleLineItem>): AppResult<Unit> = try {
        val subtotal = items.sumOf { it.lineTotal }
        salesRef(companyId, branchId).document(saleId)
            .update(mapOf("items" to items, "subtotal" to subtotal, "total" to subtotal))
            .await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun voidHeldSale(companyId: String, branchId: String, saleId: String): AppResult<Unit> = try {
        salesRef(companyId, branchId).document(saleId).update("status", SaleStatus.VOIDED.name).await()
        AppResult.Success(Unit)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /**
     * Completes a sale, supporting Split Payments (any combination of methods
     * as long as they sum to the total) and Credit Sales (partial/zero payment
     * leaves `amountDue` outstanding — the caller is expected to also call
     * CreditSaleRepository.createFromSale() when `isCreditSale` is true).
     *
     * Stock is deducted here via the InventoryStockPort, one call per line item.
     */
    suspend fun completeSale(
        companyId: String,
        branchId: String,
        saleId: String,
        payments: List<Payment>,
        isCreditSale: Boolean = false
    ): AppResult<Sale> {
        val snap = salesRef(companyId, branchId).document(saleId).get().await()
        val sale = snap.toObject(Sale::class.java)
            ?: return AppResult.Error(AppError.NotFound("Sale $saleId not found"))

        if (sale.status != SaleStatus.HELD) {
            return AppResult.Error(AppError.ValidationError("Sale must be HELD to complete (was ${sale.status})"))
        }

        val amountPaid = payments.sumOf { it.amount }
        val amountDue = sale.total - amountPaid

        if (!isCreditSale && amountDue > 0.01) {
            return AppResult.Error(
                AppError.PaymentMismatch("Payments ($amountPaid) don't cover total (${sale.total}); mark as credit sale to allow partial payment")
            )
        }
        if (amountPaid > sale.total + 0.01) {
            return AppResult.Error(AppError.PaymentMismatch("Payments ($amountPaid) exceed sale total (${sale.total})"))
        }

        // Deduct stock for every line item before marking the sale complete.
        for (item in sale.items) {
            val result = inventoryStockPort.deductForSale(companyId, branchId, item.productId, item.quantity, saleId, sale.cashierUserId)
            if (result is AppResult.Error) return AppResult.Error(result.error)
        }

        return try {
            val timestampedPayments = payments.map { it.copy(receivedAt = it.receivedAt ?: Date()) }
            salesRef(companyId, branchId).document(saleId).update(
                mapOf(
                    "status" to SaleStatus.COMPLETED.name,
                    "payments" to timestampedPayments,
                    "amountPaid" to amountPaid,
                    "amountDue" to maxOf(amountDue, 0.0),
                    "isCreditSale" to isCreditSale,
                    "completedAt" to Date()
                )
            ).await()
            AppResult.Success(
                sale.copy(
                    status = SaleStatus.COMPLETED,
                    payments = timestampedPayments,
                    amountPaid = amountPaid,
                    amountDue = maxOf(amountDue, 0.0),
                    isCreditSale = isCreditSale
                )
            )
        } catch (e: Exception) {
            // Note: stock was already deducted. In production, wrap this in a
            // compensating-transaction job or move stock deduction into the
            // same Firestore transaction as the status update where possible.
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun getById(companyId: String, branchId: String, saleId: String): AppResult<Sale> = try {
        val snap = salesRef(companyId, branchId).document(saleId).get().await()
        val sale = snap.toObject(Sale::class.java)
        if (sale != null) AppResult.Success(sale) else AppResult.Error(AppError.NotFound("Sale not found"))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
