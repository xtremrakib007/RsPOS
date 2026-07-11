package com.rspos.offline.local

import androidx.room.*
import com.rspos.offline.model.*
import kotlinx.coroutines.flow.Flow

// ---------- Type converters ----------
class Converters {
    @TypeConverter fun fromDiscountType(v: DiscountType): String = v.name
    @TypeConverter fun toDiscountType(v: String): DiscountType = DiscountType.valueOf(v)

    @TypeConverter fun fromPaymentMethod(v: PaymentMethod): String = v.name
    @TypeConverter fun toPaymentMethod(v: String): PaymentMethod = PaymentMethod.valueOf(v)

    @TypeConverter fun fromSaleStatus(v: SaleStatus): String = v.name
    @TypeConverter fun toSaleStatus(v: String): SaleStatus = SaleStatus.valueOf(v)

    @TypeConverter fun fromSyncStatus(v: SyncStatus): String = v.name
    @TypeConverter fun toSyncStatus(v: String): SyncStatus = SyncStatus.valueOf(v)
}

// ---------- DAOs ----------
@Dao
interface ProductDao {
    @Query("SELECT * FROM products WHERE branchId = :branchId AND isActive = 1 ORDER BY name")
    fun observeProducts(branchId: String): Flow<List<OfflineProductEntity>>

    @Query("""SELECT * FROM products WHERE branchId = :branchId AND isActive = 1 AND
              (name LIKE '%' || :query || '%' OR sku LIKE '%' || :query || '%' OR barcode = :query)
              LIMIT 50""")
    suspend fun search(branchId: String, query: String): List<OfflineProductEntity>

    @Query("SELECT * FROM products WHERE barcode = :barcode AND branchId = :branchId LIMIT 1")
    suspend fun findByBarcode(barcode: String, branchId: String): OfflineProductEntity?

    @Upsert
    suspend fun upsertAll(products: List<OfflineProductEntity>)

    @Query("UPDATE products SET stockQty = stockQty - :qty WHERE id = :productId")
    suspend fun decrementStock(productId: String, qty: Double)

    @Query("UPDATE products SET stockQty = stockQty + :qty WHERE id = :productId")
    suspend fun incrementStock(productId: String, qty: Double)
}

@Dao
interface SaleDao {
    @Insert
    suspend fun insertSale(sale: OfflineSaleEntity)

    @Insert
    suspend fun insertItems(items: List<SaleItemEntity>)

    @Insert
    suspend fun insertPayments(payments: List<SalePaymentEntity>)

    @Update
    suspend fun updateSale(sale: OfflineSaleEntity)

    @Query("SELECT * FROM sales WHERE status = 'HELD' AND branchId = :branchId ORDER BY createdAt DESC")
    fun observeHeldSales(branchId: String): Flow<List<OfflineSaleEntity>>

    @Query("SELECT * FROM sales WHERE id = :id")
    suspend fun getSale(id: String): OfflineSaleEntity?

    @Query("SELECT * FROM sale_items WHERE saleId = :saleId")
    suspend fun getItems(saleId: String): List<SaleItemEntity>

    @Query("SELECT * FROM sale_payments WHERE saleId = :saleId")
    suspend fun getPayments(saleId: String): List<SalePaymentEntity>

    @Query("SELECT * FROM sales WHERE syncStatus = 'PENDING'")
    suspend fun getUnsyncedSales(): List<OfflineSaleEntity>

    @Query("UPDATE sales SET syncStatus = :status WHERE id = :saleId")
    suspend fun updateSyncStatus(saleId: String, status: SyncStatus)

    @Query("""SELECT * FROM sales WHERE branchId = :branchId AND createdAt BETWEEN :from AND :to
              AND status != 'HELD' ORDER BY createdAt DESC""")
    fun observeSalesInRange(branchId: String, from: Long, to: Long): Flow<List<OfflineSaleEntity>>

    @Query("SELECT invoiceNumber FROM sales ORDER BY createdAt DESC LIMIT 1")
    suspend fun getLastInvoiceNumber(): String?
}

@Database(
    entities = [OfflineProductEntity::class, OfflineSaleEntity::class, SaleItemEntity::class, SalePaymentEntity::class],
    version = 1,
    exportSchema = true
)
@TypeConverters(Converters::class)
abstract class OfflineSalesDatabase : RoomDatabase() {
    abstract fun productDao(): ProductDao
    abstract fun saleDao(): SaleDao
}
