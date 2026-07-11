package com.rspos.sync.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import androidx.sqlite.db.SupportSQLiteDatabase
import net.sqlcipher.database.SupportFactory
import com.rspos.sync.data.local.dao.SaleDao
import com.rspos.sync.data.local.dao.SyncQueueDao
import com.rspos.sync.data.local.entities.SaleEntity
import com.rspos.sync.data.local.entities.SyncQueueEntity

/**
 * Step 18 note: the database is opened with SQLCipher (see DatabaseModule) so the
 * on-disk file is encrypted at rest. The passphrase itself is generated once and
 * stored in the Android Keystore-backed EncryptedSharedPreferences — see
 * security/EncryptionManager.kt.
 */
@Database(
    entities = [SaleEntity::class, SyncQueueEntity::class],
    version = 1,
    exportSchema = true
)
abstract class SyncCacheDatabase : RoomDatabase() {
    abstract fun saleDao(): SaleDao
    abstract fun syncQueueDao(): SyncQueueDao

    companion object {
        const val DB_NAME = "rspos_sync_cache.db"

        /** Optional callback to seed/verify DB on first open. */
        val callback = object : RoomDatabase.Callback() {
            override fun onOpen(db: SupportSQLiteDatabase) {
                super.onOpen(db)
                db.execSQL("PRAGMA foreign_keys=ON")
            }
        }
    }
}
