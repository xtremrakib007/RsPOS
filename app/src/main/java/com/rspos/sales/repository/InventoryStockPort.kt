package com.rspos.sales.repository

import com.rspos.util.AppResult

/**
 * Sales needs to deduct/restock inventory but shouldn't hard-depend on the
 * com.rspos.inventory package's concrete Firestore repositories.
 * Implemented by com.rspos.integration.RealInventoryStockPort, which delegates
 * to StockMovementRepository.stockOut()/stockIn() and
 * BatchExpiryRepository.consumeFefo().
 *
 * This keeps the two feature modules independently testable and avoids a
 * circular dependency between "sales" and "inventory" packages.
 */
interface InventoryStockPort {

    /** Deduct stock for a completed sale. Should internally use FEFO if the product is batch-tracked. */
    suspend fun deductForSale(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        referenceId: String,
        performedByUserId: String
    ): AppResult<Unit>

    /** Restock a returned item. `restock = false` (e.g. defective goods) should be a no-op here. */
    suspend fun restockForReturn(
        companyId: String,
        branchId: String,
        productId: String,
        quantity: Double,
        referenceId: String,
        performedByUserId: String
    ): AppResult<Unit>
}

/**
 * No-op default used only for previews/tests where inventory isn't wired up.
 * Never use this in production — it silently drops stock changes.
 */
class NoOpInventoryStockPort : InventoryStockPort {
    override suspend fun deductForSale(
        companyId: String, branchId: String, productId: String, quantity: Double,
        referenceId: String, performedByUserId: String
    ): AppResult<Unit> = AppResult.Success(Unit)

    override suspend fun restockForReturn(
        companyId: String, branchId: String, productId: String, quantity: Double,
        referenceId: String, performedByUserId: String
    ): AppResult<Unit> = AppResult.Success(Unit)
}
