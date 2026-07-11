package com.rspos.sync.data.sync

import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/**
 * Exponential backoff with jitter. Used both by the SyncQueueDao reschedule step
 * and by WorkManager's own BackoffPolicy for the worker-level retry.
 */
object RetryPolicy {
    const val MAX_ATTEMPTS = 8
    private const val BASE_DELAY_MS = 5_000L        // 5s
    private const val MAX_DELAY_MS = 30 * 60_000L    // cap at 30 min

    fun nextDelayMillis(attempt: Int): Long {
        val exp = BASE_DELAY_MS * 2.0.pow(attempt.coerceAtMost(10))
        val capped = min(exp, MAX_DELAY_MS.toDouble())
        // +/- 20% jitter to avoid thundering-herd retries across many devices
        val jitter = capped * (0.8 + Random.nextDouble() * 0.4)
        return jitter.toLong()
    }

    fun shouldGiveUp(attempt: Int): Boolean = attempt >= MAX_ATTEMPTS
}
