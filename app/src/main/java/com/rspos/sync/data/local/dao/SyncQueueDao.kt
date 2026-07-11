package com.rspos.sync.data.local.dao

import androidx.room.*
import com.rspos.sync.data.local.entities.SyncQueueEntity

@Dao
interface SyncQueueDao {

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun enqueue(entry: SyncQueueEntity)

    @Query("""
        SELECT * FROM sync_queue
        WHERE nextRetryAt <= :now
        ORDER BY createdAt ASC
        LIMIT :batchSize
    """)
    suspend fun getDueBatch(now: Long, batchSize: Int = 25): List<SyncQueueEntity>

    @Query("SELECT COUNT(*) FROM sync_queue")
    suspend fun pendingCount(): Int

    @Query("DELETE FROM sync_queue WHERE queueId = :queueId")
    suspend fun remove(queueId: String)

    @Query("""
        UPDATE sync_queue
        SET attempts = :attempts, nextRetryAt = :nextRetryAt, lastError = :error
        WHERE queueId = :queueId
    """)
    suspend fun reschedule(queueId: String, attempts: Int, nextRetryAt: Long, error: String?)

    @Query("DELETE FROM sync_queue WHERE entityLocalId = :entityLocalId")
    suspend fun clearForEntity(entityLocalId: String)
}
