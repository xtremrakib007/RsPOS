package com.rspos.domain.usecase

import com.rspos.core.util.Result
import com.rspos.domain.model.Session
import com.rspos.domain.repository.AuthRepository
import javax.inject.Inject

class LoginUseCase @Inject constructor(
    private val authRepository: AuthRepository
) {
    suspend operator fun invoke(companyId: String, email: String, password: String): Result<Session> {
        if (email.isBlank() || password.isBlank()) {
            return Result.Error("Email and password are required")
        }
        return authRepository.login(companyId, email.trim(), password)
    }
}
