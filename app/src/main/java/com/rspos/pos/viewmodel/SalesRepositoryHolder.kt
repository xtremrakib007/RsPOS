package com.rspos.pos.viewmodel

import androidx.lifecycle.ViewModel
import com.rspos.pos.repository.SalesRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

/**
 * [ReturnRefundScreen][com.rspos.pos.ui.ReturnRefundScreen] takes [SalesRepository] directly as
 * a parameter rather than wrapping it in its own ViewModel. This holder exists only to pull a
 * Hilt-injected instance into the composable via `hiltViewModel()`.
 */
@HiltViewModel
class SalesRepositoryHolder @Inject constructor(
    val salesRepository: SalesRepository
) : ViewModel()
