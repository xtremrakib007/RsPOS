package com.rspos.offline.repository

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import androidx.work.WorkManager
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.Constraints
import androidx.work.NetworkType
import java.util.concurrent.TimeUnit

/**
 * Runs periodically (or can be triggered immediately on network reconnect via
 * a ConnectivityManager.NetworkCallback) to push any sale created while offline
 * to the backend API, then marks it SYNCED. Held sales are never synced until
 * they are resumed and completed.
 */
class SyncWorker(
    context: Context,
    params: WorkerParameters,
    private val repo: PosRepository,
    private val api: SalesApi
) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val pending = repo.getUnsyncedSales()
        var anyFailed = false
        for (sale in pending) {
            try {
                api.pushSale(sale)
                repo.markSynced(sale.id)
            } catch (e: Exception) {
                repo.markSyncFailed(sale.id)
                anyFailed = true
            }
        }
        return if (anyFailed) Result.retry() else Result.success()
    }

    companion object {
        fun schedule(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val request = PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES)
                .setConstraints(constraints)
                .build()
            WorkManager.getInstance(context).enqueue(request)
        }
    }
}

/** Thin interface — implement against your backend (Retrofit/Ktor client). */
interface SalesApi {
    suspend fun pushSale(sale: com.rspos.offline.model.OfflineSaleEntity)
}
