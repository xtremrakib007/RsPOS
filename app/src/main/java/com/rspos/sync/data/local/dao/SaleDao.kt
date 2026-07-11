package com.rspos.sync.data.local.dao

import androidx.paging.PagingSource
import androidx.room.*
import com.rspos.sync.data.local.entities.SaleEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface SaleDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(sale: SaleEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(sales: List<SaleEntity>)

    @Query("SELECT * FROM sales WHERE localId = :localId")
    suspend fun getByLocalId(localId: String): SaleEntity?

    @Query("SELECT * FROM sales WHERE remoteId = :remoteId LIMIT 1")
    suspend fun getByRemoteId(remoteId: String): SaleEntity?

    // Paged, lazily-loaded list for the sales history screen (Step 18 pagination requirement)
    @Query("SELECT * FROM sales WHERE companyId = :companyId AND isDeleted = 0 ORDER BY createdAt DESC")
    fun pagingSource(companyId: String): PagingSource<Int, SaleEntity>

    @Query("SELECT * FROM sales WHERE companyId = :companyId AND isDeleted = 0 ORDER BY createdAt DESC")
    fun observeAll(companyId: String): Flow<List<SaleEntity>>

    @Query("SELECT * FROM sales WHERE syncStatus = :status")
    suspend fun getByStatus(status: String): List<SaleEntity>

    @Query("SELECT COUNT(*) FROM sales WHERE syncStatus IN ('PENDING','FAILED','CONFLICT')")
    fun observeUnsyncedCount(): Flow<Int>

    @Query("""
        UPDATE sales
        SET syncStatus = :status, syncAttempts = :attempts, lastSyncError = :error
        WHERE localId = :localId
    """)
    suspend fun updateSyncState(localId: String, status: String, attempts: Int, error: String?)

    @Query("""
        UPDATE sales
        SET remoteId = :remoteId, syncStatus = :status, version = :version, lastSyncError = NULL
        WHERE localId = :localId
    """)
    suspend fun markSynced(localId: String, remoteId: String, status: String, version: Int)

    @Delete
    suspend fun delete(sale: SaleEntity)
}
