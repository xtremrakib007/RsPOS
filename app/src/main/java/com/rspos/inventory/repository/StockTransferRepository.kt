package com.rspos.inventory.repository

import com.google.firebase.firestore.FirebaseFirestore
import com.rspos.inventory.model.*
import com.rspos.util.AppError
import com.rspos.util.AppResult
import kotlinx.coroutines.tasks.await
import java.util.Date

/**
 * State machine: PENDING -> IN_TRANSIT -> COMPLETED
 *                PENDING -> CANCELLED
 *                IN_TRANSIT -> CANCELLED (goods returned to source branch)
 *
 * Stock is deducted from the source branch at dispatch time (IN_TRANSIT) and
 * credited to the destination branch at receipt time (COMPLETED). This means
 * stock "in transit" is not counted at either branch, which matches how most
 * retailers reconcile physical counts.
 */
class StockTransferRepository(
    private val firestore: FirebaseFirestore = FirebaseFirestore.getInstance(),
    private val stockMovementRepository: StockMovementRepository = StockMovementRepository(firestore)
) {
    private fun transfersRef(companyId: String) =
        firestore.collection("companies").document(companyId).collection("stockTransfers")

    suspend fun createTransfer(
        companyId: String,
        fromBranchId: String,
        toBranchId: String,
        items: List<StockTransferItem>,
        requestedByUserId: String,
        note: String = ""
    ): AppResult<StockTransfer> = try {
        if (fromBranchId == toBranchId) {
            return AppResult.Error(AppError.ValidationError("Source and destination branch must differ"))
        }
        val ref = transfersRef(companyId).document()
        val transfer = StockTransfer(
            id = ref.id,
            companyId = companyId,
            fromBranchId = fromBranchId,
            toBranchId = toBranchId,
            items = items,
            status = TransferStatus.PENDING,
            requestedByUserId = requestedByUserId,
            note = note
        )
        ref.set(transfer).await()
        AppResult.Success(transfer)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }

    /** Dispatch: deducts stock from source branch, moves status to IN_TRANSIT. */
    suspend fun dispatch(companyId: String, transferId: String, dispatchedByUserId: String): AppResult<Unit> {
        val transfer = getTransfer(companyId, transferId) ?: return AppResult.Error(AppError.NotFound("Transfer not found"))
        if (transfer.status != TransferStatus.PENDING) {
            return AppResult.Error(AppError.ValidationError("Transfer must be PENDING to dispatch"))
        }
        for (item in transfer.items) {
            val result = stockMovementRepository.stockOut(
                companyId, transfer.fromBranchId, item.productId, item.quantity,
                StockMovementReason.TRANSFER, dispatchedByUserId,
                note = "Transfer ${transfer.id} to branch ${transfer.toBranchId}",
                referenceType = "STOCK_TRANSFER", referenceId = transfer.id
            )
            if (result is AppResult.Error) return AppResult.Error(result.error)
        }
        return try {
            transfersRef(companyId).document(transferId).update(
                mapOf(
                    "status" to TransferStatus.IN_TRANSIT.name,
                    "dispatchedByUserId" to dispatchedByUserId,
                    "dispatchedAt" to Date()
                )
            ).await()
            AppResult.Success(Unit)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    /** Receive: credits stock to destination branch, moves status to COMPLETED. */
    suspend fun receive(companyId: String, transferId: String, receivedByUserId: String): AppResult<Unit> {
        val transfer = getTransfer(companyId, transferId) ?: return AppResult.Error(AppError.NotFound("Transfer not found"))
        if (transfer.status != TransferStatus.IN_TRANSIT) {
            return AppResult.Error(AppError.ValidationError("Transfer must be IN_TRANSIT to receive"))
        }
        for (item in transfer.items) {
            val result = stockMovementRepository.stockIn(
                companyId, transfer.toBranchId, item.productId, item.quantity,
                StockMovementReason.TRANSFER, null, receivedByUserId,
                note = "Transfer ${transfer.id} from branch ${transfer.fromBranchId}",
                referenceType = "STOCK_TRANSFER", referenceId = transfer.id
            )
            if (result is AppResult.Error) return AppResult.Error(result.error)
        }
        return try {
            transfersRef(companyId).document(transferId).update(
                mapOf(
                    "status" to TransferStatus.COMPLETED.name,
                    "receivedByUserId" to receivedByUserId,
                    "completedAt" to Date()
                )
            ).await()
            AppResult.Success(Unit)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    /** Cancel: if already IN_TRANSIT, credits stock back to the source branch. */
    suspend fun cancel(companyId: String, transferId: String, cancelledByUserId: String): AppResult<Unit> {
        val transfer = getTransfer(companyId, transferId) ?: return AppResult.Error(AppError.NotFound("Transfer not found"))
        if (transfer.status == TransferStatus.COMPLETED || transfer.status == TransferStatus.CANCELLED) {
            return AppResult.Error(AppError.ValidationError("Cannot cancel a ${transfer.status} transfer"))
        }
        if (transfer.status == TransferStatus.IN_TRANSIT) {
            for (item in transfer.items) {
                val result = stockMovementRepository.stockIn(
                    companyId, transfer.fromBranchId, item.productId, item.quantity,
                    StockMovementReason.TRANSFER, null, cancelledByUserId,
                    note = "Transfer ${transfer.id} cancelled, stock returned",
                    referenceType = "STOCK_TRANSFER", referenceId = transfer.id
                )
                if (result is AppResult.Error) return AppResult.Error(result.error)
            }
        }
        return try {
            transfersRef(companyId).document(transferId).update("status", TransferStatus.CANCELLED.name).await()
            AppResult.Success(Unit)
        } catch (e: Exception) {
            AppResult.Error(AppError.Unknown(e))
        }
    }

    private suspend fun getTransfer(companyId: String, transferId: String): StockTransfer? =
        transfersRef(companyId).document(transferId).get().await().toObject(StockTransfer::class.java)

    suspend fun getTransfersForBranch(companyId: String, branchId: String): AppResult<List<StockTransfer>> = try {
        val outgoing = transfersRef(companyId).whereEqualTo("fromBranchId", branchId).get().await()
        val incoming = transfersRef(companyId).whereEqualTo("toBranchId", branchId).get().await()
        val combined = (outgoing.toObjects(StockTransfer::class.java) + incoming.toObjects(StockTransfer::class.java))
            .distinctBy { it.id }
        AppResult.Success(combined)
    } catch (e: Exception) {
        AppResult.Error(AppError.Unknown(e))
    }
}
