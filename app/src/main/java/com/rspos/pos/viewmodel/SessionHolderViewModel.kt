package com.rspos.pos.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.rspos.core.session.SessionManager
import com.rspos.domain.model.Session
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import javax.inject.Inject

/**
 * Exposes the current [Session] to composables that need it synchronously (e.g. to derive
 * outletId/cashierId for [PosViewModel]'s assisted factory) without each one re-implementing
 * a SessionManager collection.
 */
@HiltViewModel
class SessionHolderViewModel @Inject constructor(
    sessionManager: SessionManager
) : ViewModel() {
    val session: StateFlow<Session?> = sessionManager.sessionFlow
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), null)
}
