package com.rspos.sync.data.sync

import com.google.gson.Gson
import com.rspos.sync.data.local.dao.SaleDao
import com.rspos.sync.data.local.dao.SyncQueueDao
import com.rspos.sync.data.local.entities.SaleEntity
import com.rspos.sync.data.local.entities.SyncQueueEntity
import com.rspos.sync.data.remote.FirestoreSaleService
import com.rspos.sync.data.remote.SyncConflictException
import com.rspos.security.AuditLogger
import kotlinx.coroutines.flow.Flow
import javax.inject.Inject

sealed class SyncPassResult {
    data class Success(val synced: Int) : SyncPassResult()
    data class PartialFailure(val synced: Int, val failed: Int) : SyncPassResult()
    object NothingToSync : SyncPassResult()
}

class SyncRepository @Inject constructor(
    private val saleDao: SaleDao,
    private val syncQueueDao: SyncQueueDao,
    private val remoteService: FirestoreSaleService,
    private val auditLogger: AuditLogger,
    private val gson: Gson
) {
    fun observeUnsyncedCount(): Flow<Int> = saleDao.observeUnsyncedCount()

    /** Called by SyncWorker. Processes one batch of the outbox and returns a summary. */
    suspend fun runSyncPass(batchSize: Int = 25): SyncPassResult {
        val due = syncQueueDao.getDueBatch(System.currentTimeMillis(), batchSize)
        if (due.isEmpty()) return SyncPassResult.NothingToSync

        var synced = 0
        var failed = 0

        for (entry in due) {
            val outcome = processEntry(entry)
            if (outcome) synced++ else failed++
        }

        return if (failed == 0) SyncPassResult.Success(synced) else SyncPassResult.PartialFailure(synced, failed)
    }

    private suspend fun processEntry(entry: SyncQueueEntity): Boolean {
        val sale = saleDao.getByLocalId(entry.entityLocalId) ?: run {
            // Local row gone (e.g. deleted after enqueue) — drop the queue entry.
            syncQueueDao.remove(entry.queueId)
            return true
        }

        return try {
            saleDao.updateSyncState(sale.localId, "SYNCING", sale.syncAttempts, null)

            if (entry.operation == "DELETE") {
                sale.remoteId?.let { remoteService.softDelete(sale.companyId, it) }
                saleDao.updateSyncState(sale.localId, "SYNCED", 0, null)
            } else {
                val fieldMap = saleToMap(sale)
                val remote = remoteService.pushSale(
                    companyId = sale.companyId,
                    remoteId = sale.remoteId,
                    data = fieldMap,
                    expectedVersion = sale.version
                )
                saleDao.markSynced(sale.localId, remote.remoteId, "SYNCED", remote.version)
            }

            syncQueueDao.remove(entry.queueId)
            true
        } catch (conflict: SyncConflictException) {
            handleConflict(sale, conflict.remoteVersion)
            syncQueueDao.remove(entry.queueId) // resolution requeues its own entry if needed
            false
        } catch (e: Exception) {
            val attempts = entry.attempts + 1
            if (RetryPolicy.shouldGiveUp(attempts)) {
                saleDao.updateSyncState(sale.localId, "FAILED", attempts, e.message)
                syncQueueDao.remove(entry.queueId)
                auditLogger.log("SYNC_FAILED_PERMANENT", "sale:${sale.localId}", e.message ?: "unknown")
            } else {
                saleDao.updateSyncState(sale.localId, "PENDING", attempts, e.message)
                syncQueueDao.reschedule(
                    entry.queueId, attempts,
                    System.currentTimeMillis() + RetryPolicy.nextDelayMillis(attempts),
                    e.message
                )
            }
            false
        }
    }

    private suspend fun handleConflict(local: SaleEntity, remoteVersion: Int) {
        val remote = local.remoteId?.let { remoteService.fetchSale(local.companyId, it) }
        if (remote == null) {
            // Remote vanished between the transaction check and fetch; safe to retry as create.
            saleDao.updateSyncState(local.localId, "PENDING", 0, null)
            return
        }

        val remoteEntity = mapToSale(local, remote.data, remote.version, remote.remoteId)
        when (val resolution = ConflictResolver.resolve(local, remoteEntity)) {
            is ConflictResolution.KeepLocal -> {
                saleDao.upsert(resolution.entity.copy(syncStatus = "PENDING"))
                syncQueueDao.enqueue(
                    SyncQueueEntity(
                        entityType = "SALE",
                        entityLocalId = local.localId,
                        operation = "UPDATE",
                        payload = gson.toJson(resolution.entity)
                    )
                )
            }
            is ConflictResolution.KeepRemote -> {
                auditLogger.log("SYNC_CONFLICT_REMOTE_WINS", "sale:${local.localId}", "local update discarded in favor of remote v${remote.version}")
                saleDao.upsert(resolution.entity.copy(localId = local.localId, syncStatus = "SYNCED"))
            }
            is ConflictResolution.Merged -> {
                saleDao.upsert(resolution.entity.copy(localId = local.localId))
            }
        }
    }

    private fun saleToMap(sale: SaleEntity): Map<String, Any?> = mapOf(
        "companyId" to sale.companyId,
        "customerName" to sale.customerName,
        "items" to sale.items,
        "totalAmount" to sale.totalAmount,
        "taxAmount" to sale.taxAmount,
        "discountAmount" to sale.discountAmount,
        "paymentMethod" to sale.paymentMethod,
        "createdAt" to sale.createdAt,
        "isDeleted" to sale.isDeleted
    )

    private fun mapToSale(base: SaleEntity, data: Map<String, Any?>, version: Int, remoteId: String): SaleEntity = base.copy(
        remoteId = remoteId,
        customerName = data["customerName"] as? String,
        items = data["items"] as? String ?: base.items,
        totalAmount = (data["totalAmount"] as? Number)?.toDouble() ?: base.totalAmount,
        taxAmount = (data["taxAmount"] as? Number)?.toDouble() ?: base.taxAmount,
        discountAmount = (data["discountAmount"] as? Number)?.toDouble() ?: base.discountAmount,
        version = version,
        updatedAt = (data["updatedAt"] as? Number)?.toLong() ?: base.updatedAt
    )

    /** Called from the sale-creation UI flow when the device is offline (or always, then synced async). */
    suspend fun saveSaleOffline(sale: SaleEntity) {
        saleDao.upsert(sale)
        syncQueueDao.enqueue(
            SyncQueueEntity(
                entityType = "SALE",
                entityLocalId = sale.localId,
                operation = if (sale.remoteId == null) "CREATE" else "UPDATE",
                payload = gson.toJson(sale)
            )
        )
    }
}
