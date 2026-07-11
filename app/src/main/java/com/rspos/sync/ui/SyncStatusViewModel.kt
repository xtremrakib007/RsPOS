package com.rspos.sync.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.sync.data.sync.SyncRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

enum class SyncIndicatorState { SYNCED, PENDING, SYNCING, ERROR }

@HiltViewModel
class SyncStatusViewModel @Inject constructor(
    syncRepository: SyncRepository
) : ViewModel() {

    val indicatorState = syncRepository.observeUnsyncedCount()
        .map { count -> if (count == 0) SyncIndicatorState.SYNCED else SyncIndicatorState.PENDING }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), SyncIndicatorState.SYNCED)

    val pendingCount = syncRepository.observeUnsyncedCount()
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), 0)
}
