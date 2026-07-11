package com.rspos.sync.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle

/**
 * Small badge shown in the top bar: green check when fully synced, an amber
 * spinning icon with a pending count while syncing/offline, red cloud-off on error.
 */
@Composable
fun SyncStatusIndicator(
    modifier: Modifier = Modifier,
    viewModel: SyncStatusViewModel = hiltViewModel()
) {
    val state by viewModel.indicatorState.collectAsStateWithLifecycle()
    val pending by viewModel.pendingCount.collectAsStateWithLifecycle()

    val icon = when (state) {
        SyncIndicatorState.SYNCED -> Icons.Filled.Check
        SyncIndicatorState.SYNCING, SyncIndicatorState.PENDING -> Icons.Filled.Sync
        SyncIndicatorState.ERROR -> Icons.Filled.CloudOff
    }
    val tint = when (state) {
        SyncIndicatorState.SYNCED -> MaterialTheme.colorScheme.primary
        SyncIndicatorState.SYNCING, SyncIndicatorState.PENDING -> MaterialTheme.colorScheme.tertiary
        SyncIndicatorState.ERROR -> MaterialTheme.colorScheme.error
    }
    val label = when (state) {
        SyncIndicatorState.SYNCED -> "All synced"
        SyncIndicatorState.SYNCING -> "Syncing…"
        SyncIndicatorState.PENDING -> "$pending pending"
        SyncIndicatorState.ERROR -> "Sync error"
    }
    val isSpinning = state == SyncIndicatorState.PENDING || state == SyncIndicatorState.SYNCING

    val infiniteTransition = rememberInfiniteTransition(label = "sync-rotation")
    val rotation by infiniteTransition.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(1200, easing = LinearEasing)),
        label = "rotation"
    )

    Row(
        modifier = modifier.padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = tint,
            modifier = Modifier
                .size(18.dp)
                .rotate(if (isSpinning) rotation else 0f)
        )
        Text(text = label, style = MaterialTheme.typography.labelSmall, color = tint)
    }
}
