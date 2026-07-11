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
        val collection = salesCollection(companyId)
        val docRef = if (remoteId != null) collection.document(remoteId) else collection.document()

        val result = firestore.runTransaction { txn ->
            val snapshot = txn.get(docRef)
            val currentVersion = (snapshot.getLong("version") ?: 0L).toInt()

            if (snapshot.exists() && currentVersion > expectedVersion) {
                // Signal conflict back to caller; caller decides resolution.
                throw SyncConflictException(currentVersion)
            }

            val payload = data.toMutableMap().apply {
                put("version", expectedVersion + 1)
                put("updatedAt", System.currentTimeMillis())
            }
            txn.set(docRef, payload, SetOptions.merge())
            payload
        }.await()

        return RemoteSale(
            remoteId = docRef.id,
            companyId = companyId,
            data = result,
            version = (result["version"] as Number).toInt(),
            updatedAt = (result["updatedAt"] as Number).toLong()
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
        salesCollection(companyId).document(remoteId)
            .set(mapOf("isDeleted" to true, "updatedAt" to System.currentTimeMillis()), SetOptions.merge())
            .await()
    }
}

class SyncConflictException(val remoteVersion: Int) : Exception("Remote version $remoteVersion is ahead of local")
