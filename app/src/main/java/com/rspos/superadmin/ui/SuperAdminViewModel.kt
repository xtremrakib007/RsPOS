package com.rspos.superadmin.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.superadmin.domain.*
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class SuperAdminUiState(
    val isLoading: Boolean = false,
    val companies: List<SuperAdminCompanyView> = emptyList(),
    val analytics: PlatformAnalytics? = null,
    val errorMessage: String? = null
)

@HiltViewModel
class SuperAdminViewModel @Inject constructor(
    private val repository: SuperAdminRepository
) : ViewModel() {

    private val _uiState = MutableStateFlow(SuperAdminUiState())
    val uiState: StateFlow<SuperAdminUiState> = _uiState.asStateFlow()

    init {
        refresh()
    }

    fun refresh(statusFilter: CompanyStatus? = null) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true, errorMessage = null)
            runCatching {
                val companies = repository.listCompanies(statusFilter)
                val analytics = repository.getPlatformAnalytics()
                companies to analytics
            }.onSuccess { (companies, analytics) ->
                _uiState.value = _uiState.value.copy(isLoading = false, companies = companies, analytics = analytics)
            }.onFailure { e ->
                _uiState.value = _uiState.value.copy(isLoading = false, errorMessage = e.message ?: "Failed to load data")
            }
        }
    }

    fun createCompany(name: String, ownerEmail: String, tier: SubscriptionTier, actorId: String) {
        viewModelScope.launch {
            runCatching {
                repository.createCompany(
                    SuperAdminCompanyView(
                        name = name,
                        ownerEmail = ownerEmail,
                        subscriptionTier = tier,
                        limits = CompanyLimits(tier.maxUsers, tier.maxProducts, tier.maxMonthlySales)
                    ),
                    actorId
                )
            }.onSuccess { refresh() }
                .onFailure { e -> _uiState.value = _uiState.value.copy(errorMessage = e.message) }
        }
    }

    fun toggleSuspend(company: SuperAdminCompanyView, actorId: String) {
        viewModelScope.launch {
            val newStatus = if (company.status == CompanyStatus.SUSPENDED) CompanyStatus.ACTIVE else CompanyStatus.SUSPENDED
            runCatching { repository.setCompanyStatus(company.id, newStatus, actorId) }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.value = _uiState.value.copy(errorMessage = e.message) }
        }
    }

    fun changeTier(company: SuperAdminCompanyView, newTier: SubscriptionTier, actorId: String) {
        viewModelScope.launch {
            runCatching { repository.changeSubscriptionTier(company.id, newTier, actorId) }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.value = _uiState.value.copy(errorMessage = e.message) }
        }
    }

    fun setCustomLimits(company: SuperAdminCompanyView, limits: CompanyLimits, actorId: String) {
        viewModelScope.launch {
            runCatching { repository.setCustomLimits(company.id, limits, actorId) }
                .onSuccess { refresh() }
                .onFailure { e -> _uiState.value = _uiState.value.copy(errorMessage = e.message) }
        }
    }
}
