package com.rspos.integration

import com.rspos.inventory.repository.BatchExpiryRepository
import com.rspos.inventory.repository.StockMovementRepository
import com.rspos.inventory.model.StockMovementReason
import com.rspos.sales.repository.InventoryStockPort
import com.rspos.util.AppResult

/**
 * The real (non-test) implementation of Sales' InventoryStockPort, backed by
 * Inventory's Step 19 repositories. This is the one piece of glue code the
 * README for both Step 19 and Step 20 called out as needing to be written
 * by hand — it now lives here since both modules are merged.
 *
 * Batch-tracked products: this adapter doesn't know on its own whether a
 * product is batch-tracked. It attempts `consumeFefo` unconditionally on
 * deduct/restock; BatchExpiryRepository simply no-ops (consumes nothing,
 * returns Success) when a product has zero batches, so this is safe to call
 * for every product. If you want to skip the extra Firestore read for
 * non-batch-tracked products, add an `isBatchTracked: Boolean` flag to your
 * Product model and branch on it here.
 */
class RealInventoryStockPort(
    private val stockMovementRepository: StockMovementRepository = StockMovementRepository(),
    private val batchExpiryRepository: BatchExpiryRepository = BatchExpiryRepository()
) : InventoryStockPort {

    override suspend fun deductForSale(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        referenceId: String,
        performedByUserId: String
    ): AppResult<Unit> {
        val movementResult = stockMovementRepository.stockOut(
            companyId = companyId,
            branchId = branchId,
            productId = productId,
            quantity = quantity,
            reason = StockMovementReason.SALE,
            performedByUserId = performedByUserId,
            note = "Sale $referenceId",
            referenceType = "SALE",
            referenceId = referenceId
        )
        if (movementResult is AppResult.Error) return AppResult.Error(movementResult.error)

        // Consume FEFO batches too, so remaining batch quantities stay accurate
        // for expiry alerts. Safe no-op for products with no batches.
        return batchExpiryRepository.consumeFefo(companyId, branchId, productId, quantity)
    }

    override suspend fun restockForReturn(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        referenceId: String,
        performedByUserId: String
    ): AppResult<Unit> {
        val movementResult = stockMovementRepository.stockIn(
            companyId = companyId,
            branchId = branchId,
            productId = productId,
            quantity = quantity,
            reason = StockMovementReason.CUSTOMER_RETURN,
            unitCost = null,
            performedByUserId = performedByUserId,
            note = "Return $referenceId",
            referenceType = "SALE_RETURN",
            referenceId = referenceId
        )
        // Returned stock isn't re-added to its original batch (the batch it
        // came from may already be depleted/expired) — it lands as plain
        // stockIn. If you need returned goods to re-enter batch tracking,
        // create a fresh ProductBatch here instead.
        return movementResult
    }
}
