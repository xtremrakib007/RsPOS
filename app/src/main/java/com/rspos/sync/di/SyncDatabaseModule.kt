package com.rspos.sync.di

import android.content.Context
import androidx.room.Room
import com.rspos.sync.data.local.SyncCacheDatabase
import com.rspos.sync.data.local.dao.SaleDao
import com.rspos.sync.data.local.dao.SyncQueueDao
import com.rspos.security.EncryptionManager
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import net.sqlcipher.database.SupportFactory
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object DatabaseModule {

    @Provides
    @Singleton
    fun provideAppDatabase(
        @ApplicationContext context: Context,
        encryptionManager: EncryptionManager
    ): SyncCacheDatabase {
        // Passphrase is generated once and stored via Android Keystore-backed
        // EncryptedSharedPreferences; never hardcoded, never logged.
        val passphrase = encryptionManager.getOrCreateDatabasePassphrase()
        val factory = SupportFactory(passphrase)

        return Room.databaseBuilder(context, SyncCacheDatabase::class.java, SyncCacheDatabase.DB_NAME)
            .openHelperFactory(factory)
            .addCallback(SyncCacheDatabase.callback)
            .fallbackToDestructiveMigrationOnDowngrade()
            .build()
    }

    @Provides
    fun provideSaleDao(db: SyncCacheDatabase): SaleDao = db.saleDao()

    @Provides
    fun provideSyncQueueDao(db: SyncCacheDatabase): SyncQueueDao = db.syncQueueDao()
}
