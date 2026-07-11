package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await

/**
 * Goods Receiving ties together three things in one atomic-ish operation:
 *  1. Records a GoodsReceipt document (what arrived, from whom, at what cost)
 *  2. Creates a ProductBatch per line item that has a batch number or expiry date
 *     (Batch & Expiry Tracking feature)
 *  3. Applies a STOCK_IN movement per line item via StockMovementRepository
 *  4. If tied to a Purchase Order, updates the PO's receivedQuantity/status
 *
 * Firestore doesn't support true multi-collection ACID transactions across
 * this many writes, so steps run sequentially and are individually safe to
 * retry; if a step fails partway, the GoodsReceipt document itself is the
 * source of truth for what was intended, letting a retry job reconcile.
 */
class GoodsReceivingRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val stockMovementRepository: StockMovementRepository = StockMovementRepository(firestore),
    private val batchRepository: BatchExpiryRepository = BatchExpiryRepository(firestore),
    private val purchaseOrderRepository: PurchaseOrderRepository = PurchaseOrderRepository(firestore)
) {
    private fun receiptsRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("goodsReceipts")

    suspend fun receiveGoods(
        companyId: String,
        branchId: String,
        supplierId: String,
        items: List<GoodsReceiptItem>,
        receivedByUserId: String,
        purchaseOrderId: String? = null,
        note: String = ""
    ): AppResult<GoodsReceipt> {
        val ref = receiptsRef(companyId, branchId).document()
        val receipt = GoodsReceipt(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            purchaseOrderId = purchaseOrderId,
            supplierId = supplierId,
            items = items,
            receivedByUserId = receivedByUserId,
            note = note
        )

        return try {
            ref.set(receipt).await()

            for (item in items) {
                // 1. Create a batch record if batch tracking info was provided
                var batchId: String? = null
                if (item.batchNumber != null || item.expiryDate != null) {
                    val batchResult = batchRepository.createBatch(
                        companyId, branchId, item.productId,
                        batchNumber = item.batchNumber ?: "AUTO-${ref.id.take(8)}",
                        quantity = item.quantity,
                        unitCost = item.unitCost,
                        expiryDate = item.expiryDate,
                        supplierId = supplierId,
                        goodsReceiptId = ref.id
                    )
                    if (batchResult is AppResult.Error) return AppResult.Error(batchResult.error)
                    batchId = (batchResult as AppResult.Success).data.id
                }

                // 2. Apply stock-in movement
                val movementResult = stockMovementRepository.stockIn(
                    companyId, branchId, item.productId, item.quantity,
                    StockMovementReason.GOODS_RECEIVING, item.unitCost, receivedByUserId,
                    note = "Goods receipt ${ref.id}" + (batchId?.let { " (batch $it)" } ?: ""),
                    referenceType = "GOODS_RECEIPT", referenceId = ref.id
                )
                if (movementResult is AppResult.Error) return AppResult.Error(movementResult.error)
            }

            // 3. Reconcile against PO if one was referenced
            if (purchaseOrderId != null) {
                val receivedByProduct = items.groupBy { it.productId }
                    .mapValues { (_, list) -> list.sumOf { it.quantity } }
                purchaseOrderRepository.applyReceivedQuantities(companyId, branchId, purchaseOrderId, receivedByProduct)
            }

            AppResult.Success(receipt)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun getReceiptHistory(companyId: String, branchId: String, limit: Long = 100): AppResult<List<GoodsReceipt>> = try {
        val snap = receiptsRef(companyId, branchId)
            .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .get().await()
        AppResult.Success(snap.toObjects(GoodsReceipt::class.java))
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
