package com.rspos.notifications

import com.google.firebase.Timestamp
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.messaging.FirebaseMessaging
import com.rspos.branch.DeviceToken
import com.rspos.branch.NotificationRecord
import kotlinx.coroutines.tasks.await

/**
 * Handles device token lifecycle + topic subscriptions for Step 15 FCM notifications,
 * and reads the notification log written by the backend Cloud Functions
 * (see functions/index.js in this package for the send side).
 */
class NotificationRepository(
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance()
) {
    private val tokensCol get() = db.collection("deviceTokens")
    private val notificationsCol get() = db.collection("notifications")

    /** Call from onNewToken() and once at app startup/login. */
    suspend fun registerToken(userId: String, branchId: String, topics: List<String> = listOf("low_stock", "daily_summary")) {
        val token = FirebaseMessaging.getInstance().token.await()
        val record = DeviceToken(
            id = token,
            userId = userId,
            branchId = branchId,
            topics = topics,
            updatedAt = Timestamp.now()
        )
        tokensCol.document(token).set(record).await()
        topics.forEach { FirebaseMessaging.getInstance().subscribeToTopic(it).await() }
    }

    suspend fun unregisterToken() {
        val token = FirebaseMessaging.getInstance().token.await()
        tokensCol.document(token).delete().await()
    }

    suspend fun subscribeTopic(topic: String) {
        FirebaseMessaging.getInstance().subscribeToTopic(topic).await()
    }

    suspend fun unsubscribeTopic(topic: String) {
        FirebaseMessaging.getInstance().unsubscribeFromTopic(topic).await()
    }

    // ---------- Notification log (in-app inbox) ----------

    suspend fun listNotifications(branchId: String? = null, limit: Long = 50): List<NotificationRecord> {
        var q: com.google.firebase.firestore.Query = notificationsCol
            .orderBy("createdAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
        if (branchId != null) q = q.whereEqualTo("targetBranchId", branchId)
        return q.limit(limit).get().await().toObjects(NotificationRecord::class.java)
    }

    suspend fun markRead(notificationId: String) {
        notificationsCol.document(notificationId).update("read", true).await()
    }

    suspend fun unreadCount(branchId: String? = null): Int {
        var q: com.google.firebase.firestore.Query = notificationsCol.whereEqualTo("read", false)
        if (branchId != null) q = q.whereEqualTo("targetBranchId", branchId)
        return q.get().await().size()
    }
}
