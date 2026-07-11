package com.rspos.pos.di

import com.rspos.pos.repository.FirestoreProductRepository
import com.rspos.pos.repository.FirestoreSalesRepository
import com.rspos.pos.repository.ProductRepository
import com.rspos.pos.repository.SalesRepository
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

/**
 * Binds the POS feature's own [ProductRepository]/[SalesRepository] (com.rspos.pos.repository)
 * -- distinct from the catalogue module's com.rspos.domain.repository.ProductRepository, see
 * MERGE_NOTES.md for why there are two.
 */
@Module
@InstallIn(SingletonComponent::class)
abstract class PosModule {

    @Binds
    @Singleton
    abstract fun bindPosProductRepository(impl: FirestoreProductRepository): ProductRepository

    @Binds
    @Singleton
    abstract fun bindPosSalesRepository(impl: FirestoreSalesRepository): SalesRepository
}
