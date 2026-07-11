package com.rspos.sync.data.local.entities

import androidx.room.Entity
import androidx.room.PrimaryKey
import java.util.UUID

/**
 * Local Room representation of a Sale.
 *
 * localId is the Room primary key (always present, generated on-device).
 * remoteId is the Firestore document ID once synced (null until first successful push).
 * updatedAt / version are used for conflict resolution (last-write-wins + version check).
 */
@Entity(tableName = "sales")
data class SaleEntity(
    @PrimaryKey val localId: String = UUID.randomUUID().toString(),
    val remoteId: String? = null,
    val companyId: String,
    val customerName: String?,
    val items: String, // JSON-encoded list of SaleItem, kept flat for Room simplicity
    val totalAmount: Double,
    val taxAmount: Double,
    val discountAmount: Double,
    val paymentMethod: String,
    val createdAt: Long,
    val updatedAt: Long,
    val version: Int = 1,
    val syncStatus: String = SyncStatus.PENDING.name,
    val syncAttempts: Int = 0,
    val lastSyncError: String? = null,
    val isDeleted: Boolean = false // soft delete, so deletions can also sync
)

enum class SyncStatus {
    PENDING,       // created/edited offline, not yet pushed
    SYNCING,       // currently being pushed
    SYNCED,        // confirmed written to Firestore
    CONFLICT,      // remote version changed since last pull; needs resolution
    FAILED         // exceeded retry attempts, needs manual attention
}
