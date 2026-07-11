package com.rspos.sync.data.local.entities

import androidx.room.Entity
import androidx.room.PrimaryKey
import java.util.UUID

/**
 * A durable outbox of pending operations. Decoupling this from SaleEntity lets us
 * sync deletes, edits, and creates uniformly, and lets us process a strict FIFO
 * queue instead of scanning the whole sales table on every sync pass.
 */
@Entity(tableName = "sync_queue")
data class SyncQueueEntity(
    @PrimaryKey val queueId: String = UUID.randomUUID().toString(),
    val entityType: String,      // e.g. "SALE", "PRODUCT", "CUSTOMER"
    val entityLocalId: String,   // FK to the local row (e.g. SaleEntity.localId)
    val operation: String,       // "CREATE" | "UPDATE" | "DELETE"
    val payload: String,         // JSON snapshot of the entity at enqueue time
    val createdAt: Long = System.currentTimeMillis(),
    val attempts: Int = 0,
    val nextRetryAt: Long = 0L,  // epoch millis; worker skips rows not yet due
    val lastError: String? = null
)
