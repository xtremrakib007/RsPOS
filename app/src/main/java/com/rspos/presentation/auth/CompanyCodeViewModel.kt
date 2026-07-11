package com.rspos.presentation.auth

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.core.util.Result
import com.rspos.domain.model.Company
import com.rspos.domain.usecase.VerifyCompanyCodeUseCase
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import javax.inject.Inject

data class CompanyCodeUiState(
    val code: String = "",
    val isLoading: Boolean = false,
    val error: String? = null
)

@HiltViewModel
class CompanyCodeViewModel @Inject constructor(
    private val verifyCompanyCodeUseCase: VerifyCompanyCodeUseCase
) : ViewModel() {

    private val _uiState = MutableStateFlow(CompanyCodeUiState())
    val uiState: StateFlow<CompanyCodeUiState> = _uiState.asStateFlow()

    fun onCodeChange(value: String) = _uiState.update { it.copy(code = value, error = null) }

    fun verify(onVerified: (Company) -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            when (val result = verifyCompanyCodeUseCase(_uiState.value.code)) {
                is Result.Success -> {
                    _uiState.update { it.copy(isLoading = false) }
                    onVerified(result.data)
                }
                is Result.Error -> _uiState.update { it.copy(isLoading = false, error = result.message) }
                Result.Loading -> Unit
            }
        }
    }
}
