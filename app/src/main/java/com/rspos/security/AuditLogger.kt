package com.rspos.security

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FieldValue
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Step 18: Activity & Audit Logs.
 *
 * Every security-relevant or business-critical action (login, company
 * suspension, subscription change, sale edit/delete, permission change,
 * sync conflict) is written here. Entries are append-only: no update/delete
 * API is exposed on purpose, and Firestore rules should deny writes to this
 * collection from anything except the Cloud Function / trusted server path
 * where feasible, or at minimum deny update/delete entirely (see firestore.rules).
 */
@Singleton
class AuditLogger @Inject constructor(
    private val firestore: FirebaseFirestore
) {
    private val scope = CoroutineScope(Dispatchers.IO)

    fun log(action: String, targetRef: String, details: String, actorId: String? = null, companyId: String? = null) {
        val entry = hashMapOf(
            "action" to action,
            "targetRef" to targetRef,
            "details" to details,
            "actorId" to actorId,
            "companyId" to companyId,
            "timestamp" to FieldValue.serverTimestamp(),
            "clientTimestamp" to System.currentTimeMillis()
        )
        // Fire-and-forget: audit logging should never block or fail the user-facing action.
        scope.launch {
            runCatching {
                firestore.collection("audit_logs").add(entry)
            }
        }
    }
}
