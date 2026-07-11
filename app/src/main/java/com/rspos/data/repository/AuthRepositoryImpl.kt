package com.rspos.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.SetOptions
import com.google.firebase.messaging.FirebaseMessaging
import com.rspos.core.util.Result
import com.rspos.domain.model.Session
import com.rspos.domain.model.UserRole
import com.rspos.domain.repository.AuthRepository
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

class AuthRepositoryImpl @Inject constructor(
    private val firebaseAuth: FirebaseAuth,
    private val firestore: FirebaseFirestore,
    private val messaging: FirebaseMessaging
) : AuthRepository {

    override suspend fun isSignedIn(): Boolean = firebaseAuth.currentUser != null

    override suspend fun login(companyId: String, email: String, password: String): Result<Session> {
        return try {
            val authResult = firebaseAuth.signInWithEmailAndPassword(email.trim(), password).await()
            val uid = authResult.user?.uid ?: return Result.Error("Login failed: no UID returned")

            when (val sessionResult = loadAndVerifySession(uid, expectedCompanyId = companyId)) {
                is Result.Success -> {
                    onSessionEstablished(sessionResult.data)
                    sessionResult
                }
                is Result.Error -> {
                    // Right credentials, wrong (or inactive) company -- do not leave a
                    // signed-in session lying around that a caller might mistakenly trust.
                    firebaseAuth.signOut()
                    sessionResult
                }
                Result.Loading -> Result.Loading
            }
        } catch (e: Exception) {
            Result.Error(e.message ?: "Login failed", e)
        }
    }

    override suspend fun currentSession(): Result<Session> {
        val uid = firebaseAuth.currentUser?.uid ?: return Result.Error("Not signed in")
        return when (val result = loadAndVerifySession(uid, expectedCompanyId = null)) {
            is Result.Success -> {
                onSessionEstablished(result.data)
                result
            }
            is Result.Error -> {
                firebaseAuth.signOut()
                result
            }
            Result.Loading -> Result.Loading
        }
    }

    override suspend fun logout() {
        val uid = firebaseAuth.currentUser?.uid
        if (uid != null) {
            runCatching {
                val doc = firestore.collection("users").document(uid).get().await()
                val companyId = doc.getString("companyId")
                if (companyId != null) {
                    messaging.unsubscribeFromTopic(companyTopic(companyId)).await()
                }
            }
        }
        firebaseAuth.signOut()
    }

    override suspend fun sendPasswordReset(email: String): Result<Unit> {
        return try {
            firebaseAuth.sendPasswordResetEmail(email.trim()).await()
            Result.Success(Unit)
        } catch (e: Exception) {
            Result.Error(e.message ?: "Couldn't send reset email", e)
        }
    }

    override suspend fun updateFcmToken(uid: String, token: String) {
        firestore.collection("users").document(uid)
            .set(mapOf("fcmToken" to token), SetOptions.merge())
            .await()
    }

    /**
     * Single choke point every login path (fresh sign-in, auto-login) funnels through.
     * Reads the user's own profile doc, confirms it's active, and -- when the caller
     * supplied an [expectedCompanyId] (i.e. the person verified a company code before
     * typing their password) -- confirms it matches. This is what makes "right
     * password, wrong company" and "deactivated account" both fail closed.
     */
    private suspend fun loadAndVerifySession(uid: String, expectedCompanyId: String?): Result<Session> {
        val userDoc = firestore.collection("users").document(uid).get().await()
        if (!userDoc.exists()) {
            return Result.Error("No account found for this login.")
        }

        val companyId = userDoc.getString("companyId")
            ?: return Result.Error("This account isn't linked to a company.")

        if (expectedCompanyId != null && companyId != expectedCompanyId) {
            return Result.Error("This account isn't registered under that company code.")
        }

        val active = userDoc.getBoolean("active") ?: true
        if (!active) {
            return Result.Error("This account has been disabled. Contact your company admin.")
        }

        val role = runCatching { UserRole.valueOf(userDoc.getString("role") ?: "CASHIER") }
            .getOrDefault(UserRole.CASHIER)

        return Result.Success(
            Session(
                uid = uid,
                email = userDoc.getString("email") ?: firebaseAuth.currentUser?.email.orEmpty(),
                displayName = userDoc.getString("displayName") ?: "",
                role = role,
                companyId = companyId,
                companyCode = userDoc.getString("companyCode") ?: "",
                companyName = userDoc.getString("companyName") ?: ""
            )
        )
    }

    /** Best-effort side effects after a session is confirmed valid; never fail login over these. */
    private suspend fun onSessionEstablished(session: Session) {
        runCatching { updateFcmToken(session.uid, messaging.token.await()) }
        runCatching { messaging.subscribeToTopic(companyTopic(session.companyId)).await() }
    }

    companion object {
        fun companyTopic(companyId: String) = "company_${companyId}_all"
    }
}
