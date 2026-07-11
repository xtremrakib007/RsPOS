package com.rspos.domain.usecase

import com.rspos.domain.repository.AuthRepository
import com.rspos.domain.repository.ProductRepository
import javax.inject.Inject

class LogoutUseCase @Inject constructor(
    private val authRepository: AuthRepository,
    private val productRepository: ProductRepository
) {
    suspend operator fun invoke() {
        authRepository.logout()
        // Shared devices can be handed to a different company's staff -- never leave
        // one tenant's cached catalog readable after the next person signs in.
        productRepository.clearLocalCache()
    }
}
