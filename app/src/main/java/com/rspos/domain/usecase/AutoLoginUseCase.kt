package com.rspos.domain.usecase

import com.rspos.core.util.Result
import com.rspos.domain.model.Session
import com.rspos.domain.repository.AuthRepository
import javax.inject.Inject

class AutoLoginUseCase @Inject constructor(
    private val authRepository: AuthRepository
) {
    suspend operator fun invoke(): Result<Session> {
        if (!authRepository.isSignedIn()) return Result.Error("Not signed in")
        return authRepository.currentSession()
    }
}
