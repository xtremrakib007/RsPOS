package com.rspos.security

import android.content.Context
import com.google.firebase.crashlytics.FirebaseCrashlytics
import timber.log.Timber
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Step 18: Error Handling & Crash Prevention.
 *
 * - Uncaught exceptions are logged to Crashlytics with breadcrumbs before the
 *   default handler kills the process, instead of silently vanishing.
 * - App-wide try/catch boundaries (in ViewModels, workers, repositories) should
 *   funnel through `reportNonFatal` so recoverable errors still show up in
 *   Crashlytics without crashing the app.
 */
class CrashHandler private constructor(
    private val appContext: Context,
    private val defaultHandler: Thread.UncaughtExceptionHandler?
) : Thread.UncaughtExceptionHandler {

    override fun uncaughtException(thread: Thread, throwable: Throwable) {
        runCatching {
            val sw = StringWriter()
            throwable.printStackTrace(PrintWriter(sw))
            Timber.e(throwable, "FATAL uncaught exception on thread ${thread.name}")
            FirebaseCrashlytics.getInstance().apply {
                setCustomKey("thread", thread.name)
                recordException(throwable)
            }
        }
        // Preserve default OS crash behavior (dialog / process death) after reporting.
        defaultHandler?.uncaughtException(thread, throwable)
    }

    companion object {
        fun install(context: Context) {
            val existing = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler(
                CrashHandler(context.applicationContext, existing)
            )
        }

        /** Use for caught-but-noteworthy errors (failed sync, corrupt cache entry, etc). */
        fun reportNonFatal(throwable: Throwable, context: Map<String, String> = emptyMap()) {
            Timber.w(throwable, "Non-fatal error: $context")
            FirebaseCrashlytics.getInstance().apply {
                context.forEach { (k, v) -> setCustomKey(k, v) }
                recordException(throwable)
            }
        }
    }
}
