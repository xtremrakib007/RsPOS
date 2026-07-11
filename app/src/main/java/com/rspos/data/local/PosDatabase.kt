package com.rspos.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import com.rspos.data.local.dao.ProductDao
import com.rspos.data.local.entity.ProductEntity

@Database(
    // v2: ProductEntity gained a companyId column (composite PK with id) for
    // multi-tenant cache isolation. No user-facing data worth migrating yet at this
    // stage, so we destructively rebuild rather than hand-write a migration.
    entities = [ProductEntity::class],
    version = 2,
    exportSchema = true
)
abstract class PosDatabase : RoomDatabase() {
    abstract fun productDao(): ProductDao

    companion object {
        const val DATABASE_NAME = "rspos.db"
    }
}
