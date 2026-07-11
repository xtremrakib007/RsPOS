package com.rspos.pos.repository

import com.rspos.pos.model.Product
import com.rspos.pos.model.ReturnRecord
import com.rspos.pos.model.SaleTransaction
import com.rspos.pos.model.TaxRule

interface ProductRepository {
    suspend fun findByBarcode(barcode: String): Product?
    suspend fun search(query: String, limit: Int = 20): List<Product>
    suspend fun getTaxRule(taxRuleId: String): TaxRule?
}

interface SalesRepository {
    /** Persists a completed sale (offline-first: write to local cache, sync later). */
    suspend fun saveSale(sale: SaleTransaction): Result<Unit>

    /** Persists a held sale so it can be resumed later, even after app restart. */
    suspend fun saveHeldSale(sale: SaleTransaction): Result<Unit>

    suspend fun getHeldSales(outletId: String): List<SaleTransaction>

    suspend fun deleteHeldSale(saleId: String): Result<Unit>

    suspend fun saveReturn(record: ReturnRecord): Result<Unit>

    suspend fun getSaleById(saleId: String): SaleTransaction?
}
