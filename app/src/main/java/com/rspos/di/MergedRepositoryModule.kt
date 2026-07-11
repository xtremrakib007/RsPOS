package com.rspos.di

import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.storage.FirebaseStorage
import com.rspos.branch.BranchRepository
import com.rspos.branch.ExpenseRepository
import com.rspos.branch.SettingsRepository
import com.rspos.notifications.NotificationRepository
import com.rspos.reports.ReportsRepository
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

/**
 * Hilt bindings for the repositories merged in from pos-steps13-15 (Reports, Branch,
 * Expense, Settings, Notifications). These classes ship with default-parameter
 * constructors (`= FirebaseFirestore.getInstance()`), so they compile and run without
 * this module, but were never actually provided through Hilt the way the rest of the
 * app is - see MERGE_NOTES.md item 2. Wiring them here means:
 *   - they participate in the same Hilt object graph as everything else (easier to
 *     fake/replace in tests, no hidden singletons constructed ad-hoc in ViewModels)
 *   - they reuse the app's already-configured FirebaseFirestore/FirebaseStorage
 *     instances from FirebaseModule instead of calling getInstance() a second time
 */
@Module
@InstallIn(SingletonComponent::class)
object MergedRepositoryModule {

    @Provides
    @Singleton
    fun provideReportsRepository(db: FirebaseFirestore): ReportsRepository =
        ReportsRepository(db)

    @Provides
    @Singleton
    fun provideBranchRepository(db: FirebaseFirestore): BranchRepository =
        BranchRepository(db)

    @Provides
    @Singleton
    fun provideExpenseRepository(db: FirebaseFirestore, storage: FirebaseStorage): ExpenseRepository =
        ExpenseRepository(db, storage)

    @Provides
    @Singleton
    fun provideSettingsRepository(db: FirebaseFirestore, storage: FirebaseStorage): SettingsRepository =
        SettingsRepository(db, storage)

    @Provides
    @Singleton
    fun provideNotificationRepository(db: FirebaseFirestore): NotificationRepository =
        NotificationRepository(db)
}
