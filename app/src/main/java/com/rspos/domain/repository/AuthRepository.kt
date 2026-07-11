package com.rspos.domain.repository

import com.rspos.core.util.Result
import com.rspos.domain.model.Session

interface AuthRepository {

    /** True if Firebase Auth already has a persisted signed-in user (no network needed). */
    suspend fun isSignedIn(): Boolean

    /**
     * Signs in with email/password, then verifies the resulting account actually
     * belongs to [companyId] and is active. Signs the user back out and returns
     * [Result.Error] on any mismatch -- a right password for the wrong company must
     * never succeed.
     */
    suspend fun login(companyId: String, email: String, password: String): Result<Session>

    /** Re-derives a [Session] for the already-signed-in Firebase Auth user, re-checking
     *  their company membership and active status. Used for auto-login on Splash. */
    suspend fun currentSession(): Result<Session>

    suspend fun logout()

    suspend fun sendPasswordReset(email: String): Result<Unit>

    suspend fun updateFcmToken(uid: String, token: String)
}
