package com.rspos.di

import com.rspos.data.repository.AuthRepositoryImpl
import com.rspos.data.repository.CompanyRepositoryImpl
import com.rspos.data.repository.ProductRepositoryImpl
import com.rspos.domain.repository.AuthRepository
import com.rspos.domain.repository.CompanyRepository
import com.rspos.domain.repository.ProductRepository
import com.rspos.receipt.repository.PrinterRepository
import com.rspos.receipt.repository.PrinterRepositoryImpl
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
abstract class RepositoryModule {

    @Binds
    @Singleton
    abstract fun bindAuthRepository(impl: AuthRepositoryImpl): AuthRepository

    @Binds
    @Singleton
    abstract fun bindProductRepository(impl: ProductRepositoryImpl): ProductRepository

    @Binds
    @Singleton
    abstract fun bindCompanyRepository(impl: CompanyRepositoryImpl): CompanyRepository

    // Was missing entirely - see PrinterRepositoryImpl's doc comment. Without this
    // binding, ReceiptViewModel (which depends on PrinterRepository) can't be
    // constructed by Hilt.
    @Binds
    @Singleton
    abstract fun bindPrinterRepository(impl: PrinterRepositoryImpl): PrinterRepository
}
