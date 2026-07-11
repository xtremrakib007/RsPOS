package com.rspos.presentation.splash

import androidx.lifecycle.ViewModel
import com.rspos.core.session.SessionManager
import com.rspos.core.util.Result
import com.rspos.domain.usecase.AutoLoginUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class SplashViewModel @Inject constructor(
    private val autoLoginUseCase: AutoLoginUseCase,
    private val sessionManager: SessionManager
) : ViewModel() {

    /** Returns true if the app should open straight into the authenticated flow. */
    suspend fun checkSession(): Boolean {
        val cached = sessionManager.currentOrNull()

        return when (val result = autoLoginUseCase()) {
            is Result.Success -> {
                sessionManager.saveSession(result.data)
                true
            }
            is Result.Error -> {
                if (cached != null) {
                    // Most likely offline at launch rather than genuinely logged out --
                    // trust the last verified session so the app still opens; the next
                    // network call re-validates via AuthRepository.currentSession().
                    true
                } else {
                    sessionManager.clearSession()
                    false
                }
            }
            Result.Loading -> false
        }
    }
}
