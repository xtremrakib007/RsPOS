package com.rspos.domain.usecase

import com.rspos.core.util.Result
import com.rspos.domain.model.Company
import com.rspos.domain.repository.CompanyRepository
import javax.inject.Inject

class VerifyCompanyCodeUseCase @Inject constructor(
    private val companyRepository: CompanyRepository
) {
    suspend operator fun invoke(code: String): Result<Company> {
        if (code.isBlank()) return Result.Error("Enter your company code.")
        return companyRepository.lookupByCode(code)
    }
}
