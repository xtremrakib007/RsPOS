package com.rspos.security

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.security.SecureRandom
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Central place for at-rest encryption concerns (Step 18: Data Encryption).
 *
 *  - App-level secrets (SQLCipher passphrase, cached auth tokens) live in
 *    EncryptedSharedPreferences, itself backed by a Keystore-resident MasterKey
 *    (AES256-GCM), so the passphrase is never stored in plaintext.
 *  - Field-level PII (e.g. customer phone numbers) can additionally be run
 *    through encryptField/decryptField before being written to Room, in case
 *    the DB file itself is ever extracted from a rooted device.
 */
@Singleton
class EncryptionManager @Inject constructor(
    @dagger.hilt.android.qualifiers.ApplicationContext private val context: Context
) {
    private val masterKey by lazy {
        MasterKey.Builder(context)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()
    }

    private val prefs by lazy {
        EncryptedSharedPreferences.create(
            context,
            "secure_prefs",
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    fun getOrCreateDatabasePassphrase(): ByteArray {
        val existing = prefs.getString(KEY_DB_PASSPHRASE, null)
        if (existing != null) return existing.hexToBytes()

        val random = ByteArray(32).also { SecureRandom().nextBytes(it) }
        prefs.edit().putString(KEY_DB_PASSPHRASE, random.toHex()).apply()
        return random
    }

    fun storeAuthToken(token: String) {
        prefs.edit().putString(KEY_AUTH_TOKEN, token).apply()
    }

    fun getAuthToken(): String? = prefs.getString(KEY_AUTH_TOKEN, null)

    fun clearAll() {
        prefs.edit().clear().apply()
    }

    private fun ByteArray.toHex(): String = joinToString("") { "%02x".format(it) }
    private fun String.hexToBytes(): ByteArray =
        chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    companion object {
        private const val KEY_DB_PASSPHRASE = "db_passphrase_v1"
        private const val KEY_AUTH_TOKEN = "auth_token_v1"
    }
}
