package com.rspos.core.session

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.rspos.domain.model.Session
import com.rspos.domain.model.UserRole
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

private val Context.sessionDataStore by preferencesDataStore(name = "session_cache")

/**
 * Presentation-layer cache of the last known-good [Session]. This is NOT the source
 * of truth for auth state (Firestore is, via AuthRepository) -- it exists so Splash
 * can render instantly and so the app can still open to the last company's screens
 * if the device is offline at launch. Every value here gets re-validated against
 * Firestore in the background via AuthRepository.currentSession() whenever possible.
 */
@Singleton
class SessionManager @Inject constructor(@ApplicationContext context: Context) {

    private val dataStore = context.sessionDataStore

    private object Keys {
        val UID = stringPreferencesKey("uid")
        val EMAIL = stringPreferencesKey("email")
        val DISPLAY_NAME = stringPreferencesKey("display_name")
        val ROLE = stringPreferencesKey("role")
        val COMPANY_ID = stringPreferencesKey("company_id")
        val COMPANY_CODE = stringPreferencesKey("company_code")
        val COMPANY_NAME = stringPreferencesKey("company_name")
    }

    val sessionFlow = dataStore.data
        .catch { emit(emptyPreferences()) }
        .map { prefs ->
            val uid = prefs[Keys.UID] ?: return@map null
            val companyId = prefs[Keys.COMPANY_ID] ?: return@map null
            Session(
                uid = uid,
                email = prefs[Keys.EMAIL].orEmpty(),
                displayName = prefs[Keys.DISPLAY_NAME].orEmpty(),
                role = runCatching { UserRole.valueOf(prefs[Keys.ROLE] ?: "CASHIER") }
                    .getOrDefault(UserRole.CASHIER),
                companyId = companyId,
                companyCode = prefs[Keys.COMPANY_CODE].orEmpty(),
                companyName = prefs[Keys.COMPANY_NAME].orEmpty()
            )
        }

    suspend fun currentOrNull(): Session? = sessionFlow.first()

    suspend fun saveSession(session: Session) {
        dataStore.edit { prefs ->
            prefs[Keys.UID] = session.uid
            prefs[Keys.EMAIL] = session.email
            prefs[Keys.DISPLAY_NAME] = session.displayName
            prefs[Keys.ROLE] = session.role.name
            prefs[Keys.COMPANY_ID] = session.companyId
            prefs[Keys.COMPANY_CODE] = session.companyCode
            prefs[Keys.COMPANY_NAME] = session.companyName
        }
    }

    suspend fun clearSession() {
        dataStore.edit { it.clear() }
    }
}
