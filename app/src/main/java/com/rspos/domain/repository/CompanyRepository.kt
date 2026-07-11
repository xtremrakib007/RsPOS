package com.rspos.domain.repository

import com.rspos.core.util.Result
import com.rspos.domain.model.Company
import com.rspos.domain.model.Session

interface CompanyRepository {

    /** Looks up a company by its public join code. Does not require sign-in. */
    suspend fun lookupByCode(code: String): Result<Company>

    /**
     * Creates a brand-new company plus its OWNER account in one atomic operation and
     * returns a ready-to-use [Session]. Returns [Result.Error] if the code is already
     * taken; any partially-created Firebase Auth account is rolled back on failure.
     */
    suspend fun registerCompany(
        companyName: String,
        desiredCode: String,
        ownerName: String,
        ownerEmail: String,
        ownerPassword: String
    ): Result<Session>
}
