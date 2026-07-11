package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.ProductBatch
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Calendar
import java.util.Date

class BatchExpiryRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private fun batchesRef(companyId: String, branchId: String) =
        firestore.collection("companies").document(companyId)
            .collection("branches").document(branchId)
            .collection("productBatches")

    suspend fun createBatch(
        companyId: String,
        branchId: String,
        productId: String,
        batchNumber: String,
        quantity: Double,
        unitCost: Double,
        expiryDate: Date?,
        supplierId: String,
        goodsReceiptId: String?
    ): AppResult<ProductBatch> = try {
        val ref = batchesRef(companyId, branchId).document()
        val batch = ProductBatch(
            id = ref.id,
            companyId = companyId,
            branchId = branchId,
            productId = productId,
            batchNumber = batchNumber,
            quantityReceived = quantity,
            quantityRemaining = quantity,
            unitCost = unitCost,
            expiryDate = expiryDate,
            supplierId = supplierId,
            receivedGoodsReceiptId = goodsReceiptId
        )
        ref.set(batch).await()
        AppResult.Success(batch)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /**
     * FEFO (First-Expiry-First-Out) consumption: deducts `quantity` starting
     * from the batch with the earliest expiry date. Call this from the sales
     * flow (Step 13/15 area) whenever a batch-tracked product is sold, in
     * addition to the plain stockOut() movement, so remaining batch quantities
     * stay accurate for expiry alerts.
     */
    suspend fun consumeFefo(companyId: String, branchId: String, productId: String, quantity: Double): AppResult<Unit> {
        return try {
            val batchesSnap = batchesRef(companyId, branchId)
                .whereEqualTo("productId", productId)
                .whereGreaterThan("quantityRemaining", 0.0)
                .get().await()

            val batches = batchesSnap.toObjects(ProductBatch::class.java)
                .sortedBy { it.expiryDate?.time ?: Long.MAX_VALUE }

            // A product with zero batches ever created for it isn't batch-tracked
            // at all — nothing to consume, so this is a no-op rather than an
            // insufficient-stock error. Plain quantityOnHand (via stockOut) is
            // already the source of truth for such products.
            if (batches.isEmpty()) {
                return AppResult.Success(Unit)
            }

            var remainingToConsume = quantity
            for (batch in batches) {
                if (remainingToConsume <= 0) break
                val consumeFromBatch = minOf(batch.quantityRemaining, remainingToConsume)
                batchesRef(companyId, branchId).document(batch.id)
                    .update("quantityRemaining", batch.quantityRemaining - consumeFromBatch)
                    .await()
                remainingToConsume -= consumeFromBatch
            }

            if (remainingToConsume > 0) {
                AppResult.Error(
                    AppError.InsufficientStock(productId, quantity - remainingToConsume, quantity)
                )
            } else {
                AppResult.Success(Unit)
            }
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    suspend fun getBatchesExpiringWithin(
        companyId: String,
        branchId: String,
        days: Int
    ): AppResult<List<ProductBatch>> = try {
        val cutoff = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, days) }.time
        val snap = batchesRef(companyId, branchId)
            .whereGreaterThan("quantityRemaining", 0.0)
            .whereLessThanOrEqualTo("expiryDate", cutoff)
            .get().await()
        AppResult.Success(
            snap.toObjects(ProductBatch::class.java)
                .filter { it.expiryDate != null }
                .sortedBy { it.expiryDate!!.time }
        )
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    suspend fun getBatchesForProduct(companyId: String, branchId: String, productId: String): AppResult<List<ProductBatch>> = try {
        val snap = batchesRef(companyId, branchId)
            .whereEqualTo("productId", productId)
            .get().await()
        AppResult.Success(snap.toObjects(ProductBatch::class.java).sortedBy { it.expiryDate?.time ?: Long.MAX_VALUE })
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
