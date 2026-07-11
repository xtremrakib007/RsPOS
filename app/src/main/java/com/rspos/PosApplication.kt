package com.rspos

import android.app.Application
import androidx.hilt.work.HiltWorkerFactory
import androidx.work.Configuration
import com.rspos.security.CrashHandler
import com.rspos.sync.data.sync.SyncWorker
import dagger.hilt.android.HiltAndroidApp
import timber.log.Timber
import javax.inject.Inject

/**
 * Application entry point. Hilt generates the DI container here.
 */
@HiltAndroidApp
class PosApplication : Application(), Configuration.Provider {

    // Lets WorkManager construct @HiltWorker workers (SyncWorker) with their
    // dependencies injected. Without this + the manifest opt-out of the default
    // WorkManagerInitializer, WorkManager falls back to reflection-based worker
    // construction, which fails at runtime for any @HiltWorker class.
    @Inject
    lateinit var workerFactory: HiltWorkerFactory

    override val workManagerConfiguration: Configuration
        get() = Configuration.Builder()
            .setWorkerFactory(workerFactory)
            .build()

    override fun onCreate() {
        super.onCreate()
        // CrashHandler.install() existed (Step 18) but was never called from anywhere -
        // uncaught exceptions were never reaching Crashlytics.
        if (BuildConfig.DEBUG) {
            Timber.plant(Timber.DebugTree())
        }
        CrashHandler.install(this)

        // SyncWorker.schedulePeriodic() existed (offline sales queue -> Firestore) but
        // was never called - the periodic background sync never actually ran.
        SyncWorker.schedulePeriodic(this)
    }
}
