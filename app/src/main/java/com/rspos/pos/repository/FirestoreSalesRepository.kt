package com.rspos.pos.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.core.session.SessionManager
import com.rspos.pos.model.*
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

/**
 * Firestore-backed [SalesRepository]. Writes completed/held sales to
 * `companies/{companyId}/sales/{saleId}` and returns to `companies/{companyId}/returns/{id}`.
 *
 * This is a direct online write, not the offline-first outbox pattern described in
 * `com.rspos.sync` (Step 16-18) -- wiring PosViewModel through that sync queue instead of
 * straight to Firestore is the natural next step once you need reliable offline checkout.
 * See MERGE_NOTES.md.
 */
class FirestoreSalesRepository @Inject constructor(
    private val firestore: FirebaseFirestore,
    private val sessionManager: SessionManager
) : SalesRepository {

    private suspend fun salesCollection() = sessionManager.currentOrNull()?.let { session ->
        firestore.collection("companies").document(session.companyId).collection("sales")
    }

    private suspend fun returnsCollection() = sessionManager.currentOrNull()?.let { session ->
        firestore.collection("companies").document(session.companyId).collection("returns")
    }

    override suspend fun saveSale(sale: SaleTransaction): Result<Unit> = runCatching {
        val col = salesCollection() ?: error("Not signed in")
        col.document(sale.id).set(sale.toFirestoreMap()).await()
    }

    override suspend fun saveHeldSale(sale: SaleTransaction): Result<Unit> = runCatching {
        val col = salesCollection() ?: error("Not signed in")
        col.document(sale.id).set(sale.copy(status = SaleStatus.HELD).toFirestoreMap()).await()
    }

    override suspend fun getHeldSales(outletId: String): List<SaleTransaction> {
        val col = salesCollection() ?: return emptyList()
        val snapshot = col
            .whereEqualTo("status", SaleStatus.HELD.name)
            .whereEqualTo("outletId", outletId)
            .get().await()
        return snapshot.documents.mapNotNull { it.toSaleTransaction() }
    }

    override suspend fun deleteHeldSale(saleId: String): Result<Unit> = runCatching {
        val col = salesCollection() ?: error("Not signed in")
        col.document(saleId).delete().await()
    }

    override suspend fun saveReturn(record: ReturnRecord): Result<Unit> = runCatching {
        val col = returnsCollection() ?: error("Not signed in")
        col.document(record.id).set(record.toFirestoreMap()).await()
        // Mark the original sale as (partially) returned so it's excluded from re-return lookups.
        val salesCol = salesCollection() ?: return@runCatching
        val original = salesCol.document(record.originalSaleId).get().await().toSaleTransaction()
        if (original != null) {
            val fullyReturned = record.lines.sumOf { it.quantity } >=
                original.items.sumOf { it.quantity }
            salesCol.document(record.originalSaleId)
                .update("status", (if (fullyReturned) SaleStatus.RETURNED else SaleStatus.PARTIALLY_RETURNED).name)
                .await()
        }
    }

    override suspend fun getSaleById(saleId: String): SaleTransaction? {
        val col = salesCollection() ?: return null
        return col.document(saleId).get().await().toSaleTransaction()
    }

    // ---------- mapping ----------

    private fun SaleTransaction.toFirestoreMap(): Map<String, Any?> = mapOf(
        "invoiceNo" to invoiceNo,
        "items" to items.map { it.toFirestoreMap() },
        "cartDiscount" to cartDiscount?.toFirestoreMap(),
        "taxLines" to taxLines,
        "payments" to payments.map { it.toFirestoreMap() },
        "customerId" to customerId,
        "outletId" to outletId,
        "cashierId" to cashierId,
        "status" to status.name,
        "createdAt" to createdAt,
        "heldLabel" to heldLabel
    )

    private fun CartItem.toFirestoreMap(): Map<String, Any?> = mapOf(
        "id" to id,
        "productId" to product.id,
        "productSku" to product.sku,
        "productBarcode" to product.barcode,
        "productName" to product.name,
        "productUnitPrice" to product.unitPrice,
        "productTaxRateId" to product.taxRateId,
        "productUnit" to product.unit,
        "quantity" to quantity,
        "unitPrice" to unitPrice,
        "lineDiscount" to lineDiscount?.toFirestoreMap()
    )

    private fun Discount.toFirestoreMap(): Map<String, Any?> = mapOf(
        "type" to type.name, "value" to value, "reason" to reason
    )

    private fun PaymentSplit.toFirestoreMap(): Map<String, Any?> = mapOf(
        "method" to method.name, "amount" to amount, "reference" to reference
    )

    private fun ReturnRecord.toFirestoreMap(): Map<String, Any?> = mapOf(
        "originalSaleId" to originalSaleId,
        "lines" to lines.map {
            mapOf(
                "originalCartItemId" to it.originalCartItemId,
                "productId" to it.product.id,
                "productName" to it.product.name,
                "quantity" to it.quantity,
                "unitPrice" to it.unitPrice,
                "reason" to it.reason.name
            )
        },
        "exchangeItems" to exchangeItems.map { it.toFirestoreMap() },
        "refundMethod" to refundMethod?.name,
        "refundAmount" to refundAmount,
        "createdAt" to createdAt,
        "staffId" to staffId
    )

    @Suppress("UNCHECKED_CAST")
    private fun com.google.firebase.firestore.DocumentSnapshot.toSaleTransaction(): SaleTransaction? {
        if (!exists()) return null
        val itemsRaw = get("items") as? List<Map<String, Any?>> ?: emptyList()
        val items = itemsRaw.map { m ->
            CartItem(
                id = m["id"] as? String ?: java.util.UUID.randomUUID().toString(),
                product = Product(
                    id = m["productId"] as? String ?: "",
                    sku = m["productSku"] as? String ?: "",
                    barcode = m["productBarcode"] as? String,
                    name = m["productName"] as? String ?: "",
                    unitPrice = (m["productUnitPrice"] as? Number)?.toDouble() ?: 0.0,
                    taxRateId = m["productTaxRateId"] as? String,
                    stockQty = 0.0,
                    unit = m["productUnit"] as? String ?: "pcs"
                ),
                quantity = (m["quantity"] as? Number)?.toDouble() ?: 1.0,
                unitPrice = (m["unitPrice"] as? Number)?.toDouble() ?: 0.0,
                lineDiscount = (m["lineDiscount"] as? Map<String, Any?>)?.toDiscount()
            )
        }
        return SaleTransaction(
            id = id,
            invoiceNo = getString("invoiceNo"),
            items = items,
            cartDiscount = (get("cartDiscount") as? Map<String, Any?>)?.toDiscount(),
            taxLines = (get("taxLines") as? Map<String, Any?>)?.mapValues {
                (it.value as? Number)?.toDouble() ?: 0.0
            } ?: emptyMap(),
            payments = (get("payments") as? List<Map<String, Any?>>)?.map { it.toPaymentSplit() } ?: emptyList(),
            customerId = getString("customerId"),
            outletId = getString("outletId").orEmpty(),
            cashierId = getString("cashierId").orEmpty(),
            status = runCatching { SaleStatus.valueOf(getString("status") ?: "COMPLETED") }
                .getOrDefault(SaleStatus.COMPLETED),
            createdAt = getLong("createdAt") ?: System.currentTimeMillis(),
            heldLabel = getString("heldLabel")
        )
    }

    private fun Map<String, Any?>.toDiscount(): Discount? {
        val typeStr = this["type"] as? String ?: return null
        return Discount(
            type = runCatching { DiscountType.valueOf(typeStr) }.getOrDefault(DiscountType.FLAT),
            value = (this["value"] as? Number)?.toDouble() ?: 0.0,
            reason = this["reason"] as? String
        )
    }

    private fun Map<String, Any?>.toPaymentSplit(): PaymentSplit = PaymentSplit(
        method = runCatching { PaymentMethod.valueOf(this["method"] as? String ?: "CASH") }
            .getOrDefault(PaymentMethod.CASH),
        amount = (this["amount"] as? Number)?.toDouble() ?: 0.0,
        reference = this["reference"] as? String
    )
}
