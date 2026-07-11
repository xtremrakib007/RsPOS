package com.rspos.domain.usecase

import com.rspos.core.util.Result
import com.rspos.domain.model.Session
import com.rspos.domain.repository.CompanyRepository
import javax.inject.Inject

class RegisterCompanyUseCase @Inject constructor(
    private val companyRepository: CompanyRepository
) {
    suspend operator fun invoke(
        companyName: String,
        desiredCode: String,
        ownerName: String,
        ownerEmail: String,
        ownerPassword: String,
        confirmPassword: String
    ): Result<Session> {
        if (companyName.isBlank() || desiredCode.isBlank() || ownerName.isBlank() || ownerEmail.isBlank()) {
            return Result.Error("All fields are required.")
        }
        if (ownerPassword.length < 8) {
            return Result.Error("Password must be at least 8 characters.")
        }
        if (ownerPassword != confirmPassword) {
            return Result.Error("Passwords don't match.")
        }
        return companyRepository.registerCompany(
            companyName = companyName,
            desiredCode = desiredCode,
            ownerName = ownerName,
            ownerEmail = ownerEmail,
            ownerPassword = ownerPassword
        )
    }
}
