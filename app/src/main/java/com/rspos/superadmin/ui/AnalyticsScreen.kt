package com.rspos.superadmin.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.superadmin.domain.CompanyLimitWarning

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AnalyticsScreen(
    onBack: () -> Unit,
    viewModel: SuperAdminViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val analytics = state.analytics

    Scaffold(topBar = { TopAppBar(title = { Text("Platform Analytics") }) }) { padding ->
        if (analytics == null) {
            Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.Center) {
                CircularProgressIndicator()
            }
            return@Scaffold
        }

        LazyColumn(modifier = Modifier.padding(padding).fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
            item {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    MetricCard("Total Companies", "${analytics.totalCompanies}")
                    MetricCard("Active", "${analytics.activeCompanies}")
                    MetricCard("Suspended", "${analytics.suspendedCompanies}")
                }
                Spacer(Modifier.height(16.dp))
                MetricCard("Monthly Recurring Revenue", "$${"%.2f".format(analytics.monthlyRecurringRevenueCents / 100.0)}", fullWidth = true)
                Spacer(Modifier.height(8.dp))
                MetricCard("Total Sales This Month (platform-wide)", "${analytics.totalSalesThisMonth}", fullWidth = true)
                Spacer(Modifier.height(16.dp))
                Text("Companies by plan", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
            }
            items(analytics.companiesByTier.entries.toList()) { (tier, count) ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 4.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(tier.displayName)
                    Text("$count companies")
                }
            }
            item {
                Spacer(Modifier.height(16.dp))
                Text("Companies nearing plan limits", style = MaterialTheme.typography.titleMedium)
                Spacer(Modifier.height(8.dp))
            }
            items(analytics.companiesNearingLimits) { warning ->
                LimitWarningRow(warning)
            }
        }
    }
}

@Composable
private fun MetricCard(label: String, value: String, fullWidth: Boolean = false) {
    ElevatedCard(modifier = if (fullWidth) Modifier.fillMaxWidth() else Modifier) {
        Column(Modifier.padding(12.dp)) {
            Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            Text(label, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
private fun LimitWarningRow(warning: CompanyLimitWarning) {
    Card(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Column(Modifier.padding(12.dp)) {
            Text("${warning.companyName} — ${warning.limitType}", fontWeight = FontWeight.Medium)
            LinearProgressIndicator(
                progress = { (warning.percentUsed / 100f).coerceIn(0f, 1f) },
                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)
            )
            Text("${warning.currentValue} / ${warning.maxValue} (${warning.percentUsed}%)", style = MaterialTheme.typography.bodySmall)
        }
    }
}
