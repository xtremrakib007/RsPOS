package com.rspos.domain.usecase

import com.rspos.core.util.Result
import com.rspos.domain.repository.AuthRepository
import javax.inject.Inject

class ForgotPasswordUseCase @Inject constructor(
    private val authRepository: AuthRepository
) {
    suspend operator fun invoke(email: String): Result<Unit> {
        if (email.isBlank() || !email.contains("@")) {
            return Result.Error("Enter a valid email address.")
        }
        return authRepository.sendPasswordReset(email)
    }
}
