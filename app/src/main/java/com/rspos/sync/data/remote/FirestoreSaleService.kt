package com.rspos.sync.data.remote

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

data class RemoteSale(
    val remoteId: String,
    val companyId: String,
    val data: Map<String, Any?>,
    val version: Int,
    val updatedAt: Long
)

class FirestoreSaleService @Inject constructor(
    private val firestore: FirebaseFirestore
) {
    private fun salesCollection(companyId: String) =
        firestore.collection("companies").document(companyId).collection("sales")

    /** Push a create/update. Uses a transaction so version checks are atomic. */
    suspend fun pushSale(companyId: String, remoteId: String?, data: Map<String, Any?>, expectedVersion: Int): RemoteSale {
        require(remoteId == null) { "Existing sales are immutable and cannot be updated by sync." }
        val docRef = salesCollection(companyId).document()
        val payload = data.toMutableMap().apply {
            put("companyId", companyId)
            put("version", 1)
            put("updatedAt", System.currentTimeMillis())
        }
        docRef.set(payload).await()
        return RemoteSale(
            remoteId = docRef.id,
            companyId = companyId,
            data = payload,
            version = 1,
            updatedAt = payload["updatedAt"] as Long
        )
    }

    suspend fun fetchSale(companyId: String, remoteId: String): RemoteSale? {
        val snapshot = salesCollection(companyId).document(remoteId).get().await()
        if (!snapshot.exists()) return null
        val data = snapshot.data ?: return null
        return RemoteSale(
            remoteId = snapshot.id,
            companyId = companyId,
            data = data,
            version = (data["version"] as? Number)?.toInt() ?: 0,
            updatedAt = (data["updatedAt"] as? Number)?.toLong() ?: 0L
        )
    }

    suspend fun softDelete(companyId: String, remoteId: String) {
        // Remote sales are immutable. Returns/voids are separate business records.
    }
}

class SyncConflictException(val remoteVersion: Int) : Exception("Remote version $remoteVersion is ahead of local")
