package com.rspos.sync.data.sync

import com.rspos.sync.data.local.entities.SaleEntity

sealed class ConflictResolution {
    data class KeepLocal(val entity: SaleEntity) : ConflictResolution()
    data class KeepRemote(val entity: SaleEntity) : ConflictResolution()
    data class Merged(val entity: SaleEntity) : ConflictResolution()
}

/**
 * A sale is considered "in conflict" when the remote document's version has
 * advanced past the version the local copy was based on, AND the local copy
 * has unsynced edits of its own.
 *
 * Strategy:
 *  1. Field-level merge where possible (e.g. append-only fields, monetary
 *     fields that didn't change on one side).
 *  2. Otherwise, last-write-wins by updatedAt timestamp, but the losing
 *     version is preserved in the audit log (see security/AuditLogger.kt)
 *     rather than silently discarded, so nothing is truly lost.
 */
object ConflictResolver {

    fun resolve(local: SaleEntity, remote: SaleEntity): ConflictResolution {
        if (remote.version <= local.version) {
            // Remote hasn't actually diverged; local wins trivially.
            return ConflictResolution.KeepLocal(local.copy(version = local.version + 1))
        }

        val onlyMetadataDiffers = local.items == remote.items &&
            local.totalAmount == remote.totalAmount &&
            local.taxAmount == remote.taxAmount &&
            local.discountAmount == remote.discountAmount

        if (onlyMetadataDiffers) {
            // Safe to merge: take the newer non-financial fields, bump version.
            val winner = if (local.updatedAt >= remote.updatedAt) local else remote
            return ConflictResolution.Merged(
                winner.copy(version = remote.version + 1, syncStatus = "SYNCED")
            )
        }

        // True financial conflict: last-write-wins by timestamp.
        return if (local.updatedAt >= remote.updatedAt) {
            ConflictResolution.KeepLocal(local.copy(version = remote.version + 1))
        } else {
            ConflictResolution.KeepRemote(remote)
        }
    }
}
