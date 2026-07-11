package com.rspos.inventory.worker

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.repository.BatchExpiryRepository
import com.rspos.inventory.repository.LowStockAlertRepository
import com.rspos.util.AppResult

/**
 * Runs daily (schedule via PeriodicWorkRequest, e.g. from the app's WorkManager
 * setup alongside SyncWorker from Step 16) per branch to:
 *  - sweep stock levels for low-stock threshold breaches
 *  - flag batches expiring within EXPIRY_WARNING_DAYS so notifications
 *    (Step 15's PosFirebaseMessagingService) can alert branch managers
 *
 * Expects companyId and branchId as input data.
 */
class InventorySweepWorker(
    context: Context,
    params: WorkerParameters
) : CoroutineWorker(context, params) {

    companion object {
        const val KEY_COMPANY_ID = "companyId"
        const val KEY_BRANCH_ID = "branchId"
        const val EXPIRY_WARNING_DAYS = 14
    }

    private val firestore = FirebaseFirestore.getInstance()
    private val lowStockAlertRepository = LowStockAlertRepository(firestore)
    private val batchExpiryRepository = BatchExpiryRepository(firestore)

    override suspend fun doWork(): Result {
        val companyId = inputData.getString(KEY_COMPANY_ID) ?: return Result.failure()
        val branchId = inputData.getString(KEY_BRANCH_ID) ?: return Result.failure()

        val lowStockResult = lowStockAlertRepository.sweepAllProducts(companyId, branchId)
        val expiryResult = batchExpiryRepository.getBatchesExpiringWithin(companyId, branchId, EXPIRY_WARNING_DAYS)

        val lowStockOk = lowStockResult is AppResult.Success
        val expiryOk = expiryResult is AppResult.Success

        // Expiring batches are surfaced to the UI via a Firestore-observed query
        // rather than pushed from here; this worker's job is just to ensure the
        // low-stock alert documents are current. Retry on transient failure.
        return if (lowStockOk && expiryOk) Result.success() else Result.retry()
    }
}
