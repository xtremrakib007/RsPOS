package com.rspos.data.repository

import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.messaging.FirebaseMessaging
import com.rspos.core.util.Result
import com.rspos.domain.model.Company
import com.rspos.domain.model.Session
import com.rspos.domain.model.UserRole
import com.rspos.domain.repository.CompanyRepository
import kotlinx.coroutines.tasks.await
import javax.inject.Inject

class CompanyRepositoryImpl @Inject constructor(
    private val firebaseAuth: FirebaseAuth,
    private val firestore: FirebaseFirestore,
    private val messaging: FirebaseMessaging
) : CompanyRepository {

    override suspend fun lookupByCode(code: String): Result<Company> {
        val normalized = normalizeCode(code)
        if (normalized.isBlank()) return Result.Error("Enter a company code.")

        return try {
            val doc = firestore.collection("companyCodes").document(normalized).get().await()
            if (!doc.exists()) return Result.Error("No company found for that code.")

            val companyId = doc.getString("companyId")
                ?: return Result.Error("This company code isn't set up correctly.")
            val active = doc.getBoolean("active") ?: true
            if (!active) return Result.Error("This company's account is currently inactive.")

            Result.Success(
                Company(
                    id = companyId,
                    code = normalized,
                    name = doc.getString("companyName") ?: normalized,
                    ownerUid = "", // not needed/exposed pre-auth; full doc has it if ever required
                    active = active
                )
            )
        } catch (e: Exception) {
            Result.Error(e.message ?: "Couldn't verify company code", e)
        }
    }

    override suspend fun registerCompany(
        companyName: String,
        desiredCode: String,
        ownerName: String,
        ownerEmail: String,
        ownerPassword: String
    ): Result<Session> {
        val normalizedCode = normalizeCode(desiredCode)
        if (normalizedCode.length < 4) {
            return Result.Error("Company code must be at least 4 characters.")
        }

        // Fail fast before touching Auth if the code is obviously taken -- avoids
        // creating (and having to roll back) an account for a doomed registration.
        val alreadyTaken = runCatching {
            firestore.collection("companyCodes").document(normalizedCode).get().await().exists()
        }.getOrDefault(false)
        if (alreadyTaken) {
            return Result.Error("That company code is already taken. Try another.")
        }

        // Firebase Auth accounts can only be created for the currently-unauthenticated
        // client, and doing so immediately signs the new user in -- which is exactly
        // what we want, since Firestore rules for the writes below require request.auth
        // to already be this uid.
        val authResult = try {
            firebaseAuth.createUserWithEmailAndPassword(ownerEmail.trim(), ownerPassword).await()
        } catch (e: Exception) {
            return Result.Error(e.message ?: "Couldn't create account", e)
        }
        val uid = authResult.user?.uid
        if (uid == null) {
            runCatching { firebaseAuth.currentUser?.delete()?.await() }
            return Result.Error("Account creation failed unexpectedly.")
        }

        return try {
            val companyRef = firestore.collection("companies").document()
            val companyCodeRef = firestore.collection("companyCodes").document(normalizedCode)
            val userRef = firestore.collection("users").document(uid)

            firestore.runTransaction { txn ->
                // Re-check inside the transaction to close the race window between the
                // pre-check above and this write.
                if (txn.get(companyCodeRef).exists()) {
                    throw IllegalStateException("That company code is already taken. Try another.")
                }

                txn.set(
                    companyRef,
                    mapOf(
                        "name" to companyName.trim(),
                        "code" to normalizedCode,
                        "ownerUid" to uid,
                        "active" to true,
                        "createdAt" to com.google.firebase.firestore.FieldValue.serverTimestamp()
                    )
                )
                txn.set(
                    companyCodeRef,
                    mapOf(
                        "companyId" to companyRef.id,
                        "companyName" to companyName.trim(),
                        "active" to true
                    )
                )
                txn.set(
                    userRef,
                    mapOf(
                        "companyId" to companyRef.id,
                        "companyCode" to normalizedCode,
                        "companyName" to companyName.trim(),
                        "role" to UserRole.OWNER.name,
                        "displayName" to ownerName.trim(),
                        "email" to ownerEmail.trim(),
                        "active" to true,
                        "createdAt" to com.google.firebase.firestore.FieldValue.serverTimestamp()
                    )
                )
                companyRef.id
            }.await()

            val session = Session(
                uid = uid,
                email = ownerEmail.trim(),
                displayName = ownerName.trim(),
                role = UserRole.OWNER,
                companyId = companyRef.id,
                companyCode = normalizedCode,
                companyName = companyName.trim()
            )
            runCatching { messaging.subscribeToTopic(AuthRepositoryImpl.companyTopic(session.companyId)).await() }
            Result.Success(session)
        } catch (e: Exception) {
            // Roll back the Auth account so a failed registration doesn't strand a
            // credential nobody can use (email now permanently "taken" otherwise).
            runCatching { firebaseAuth.currentUser?.delete()?.await() }
            runCatching { firebaseAuth.signOut() }
            Result.Error(e.message ?: "Company registration failed", e)
        }
    }

    private fun normalizeCode(raw: String): String =
        raw.trim().uppercase().filter { it.isLetterOrDigit() }
}
