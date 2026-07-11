package com.rspos.presentation.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.core.session.SessionManager
import com.rspos.core.util.Result
import com.rspos.domain.usecase.RegisterCompanyUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class CompanyRegistrationUiState(
    val companyName: String = "",
    val companyCode: String = "",
    val ownerName: String = "",
    val email: String = "",
    val password: String = "",
    val confirmPassword: String = "",
    val isLoading: Boolean = false,
    val error: String? = null
)

@HiltViewModel
class CompanyRegistrationViewModel @Inject constructor(
    private val registerCompanyUseCase: RegisterCompanyUseCase,
    private val sessionManager: SessionManager
) : ViewModel() {

    private val _uiState = MutableStateFlow(CompanyRegistrationUiState())
    val uiState: StateFlow<CompanyRegistrationUiState> = _uiState.asStateFlow()

    fun onCompanyNameChange(v: String) = _uiState.update { it.copy(companyName = v, error = null) }
    fun onCompanyCodeChange(v: String) = _uiState.update { it.copy(companyCode = v.uppercase(), error = null) }
    fun onOwnerNameChange(v: String) = _uiState.update { it.copy(ownerName = v, error = null) }
    fun onEmailChange(v: String) = _uiState.update { it.copy(email = v, error = null) }
    fun onPasswordChange(v: String) = _uiState.update { it.copy(password = v, error = null) }
    fun onConfirmPasswordChange(v: String) = _uiState.update { it.copy(confirmPassword = v, error = null) }

    fun register(onSuccess: () -> Unit) {
        val s = _uiState.value
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            val result = registerCompanyUseCase(
                companyName = s.companyName,
                desiredCode = s.companyCode,
                ownerName = s.ownerName,
                ownerEmail = s.email,
                ownerPassword = s.password,
                confirmPassword = s.confirmPassword
            )
            when (result) {
                is Result.Success -> {
                    sessionManager.saveSession(result.data)
                    _uiState.update { it.copy(isLoading = false) }
                    onSuccess()
                }
                is Result.Error -> _uiState.update { it.copy(isLoading = false, error = result.message) }
                Result.Loading -> Unit
            }
        }
    }
}
