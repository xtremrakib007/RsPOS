package com.rspos.superadmin.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.superadmin.domain.SuperAdminCompanyView
import com.rspos.superadmin.domain.CompanyStatus
import com.rspos.superadmin.domain.SubscriptionTier

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SuperAdminDashboardScreen(
    currentActorId: String,
    onOpenAnalytics: () -> Unit,
    viewModel: SuperAdminViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var showCreateDialog by remember { mutableStateOf(false) }
    var filter by remember { mutableStateOf<CompanyStatus?>(null) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Super Admin") },
                actions = {
                    TextButton(onClick = onOpenAnalytics) { Text("Analytics") }
                }
            )
        },
        floatingActionButton = {
            FloatingActionButton(onClick = { showCreateDialog = true }) {
                Icon(Icons.Filled.Add, contentDescription = "Create company")
            }
        }
    ) { padding ->
        Column(modifier = Modifier.padding(padding).fillMaxSize()) {

            state.analytics?.let { analytics ->
                AnalyticsSummaryCard(
                    totalCompanies = analytics.totalCompanies,
                    activeCompanies = analytics.activeCompanies,
                    mrrCents = analytics.monthlyRecurringRevenueCents
                )
            }

            ScrollableFilterRow(
                selected = filter,
                onSelect = { filter = it; viewModel.refresh(it) }
            )

            if (state.isLoading) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(state.companies, key = { it.id }) { company ->
                        CompanyRow(
                            company = company,
                            onToggleSuspend = { viewModel.toggleSuspend(company, currentActorId) },
                            onChangeTier = { tier -> viewModel.changeTier(company, tier, currentActorId) }
                        )
                    }
                }
            }
        }
    }

    if (showCreateDialog) {
        CreateCompanyDialog(
            onDismiss = { showCreateDialog = false },
            onCreate = { name, email, tier ->
                viewModel.createCompany(name, email, tier, currentActorId)
                showCreateDialog = false
            }
        )
    }

    state.errorMessage?.let { msg ->
        Snackbar(modifier = Modifier.padding(16.dp)) { Text(msg) }
    }
}

@Composable
private fun AnalyticsSummaryCard(totalCompanies: Int, activeCompanies: Int, mrrCents: Long) {
    Card(modifier = Modifier.fillMaxWidth().padding(16.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(16.dp),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            StatColumn("Companies", "$totalCompanies")
            StatColumn("Active", "$activeCompanies")
            StatColumn("MRR", "$${"%.2f".format(mrrCents / 100.0)}")
        }
    }
}

@Composable
private fun StatColumn(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Text(label, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun ScrollableFilterRow(selected: CompanyStatus?, onSelect: (CompanyStatus?) -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        FilterChip(selected = selected == null, onClick = { onSelect(null) }, label = { Text("All") })
        CompanyStatus.entries.forEach { status ->
            FilterChip(
                selected = selected == status,
                onClick = { onSelect(status) },
                label = { Text(status.name.lowercase().replaceFirstChar { it.uppercase() }) }
            )
        }
    }
}

@Composable
private fun CompanyRow(company: SuperAdminCompanyView, onToggleSuspend: () -> Unit, onChangeTier: (SubscriptionTier) -> Unit) {
    var showTierMenu by remember { mutableStateOf(false) }

    ElevatedCard(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Column {
                    Text(company.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(company.ownerEmail, style = MaterialTheme.typography.bodySmall)
                }
                StatusBadge(company.status)
            }

            Spacer(Modifier.height(8.dp))

            Row(verticalAlignment = Alignment.CenterVertically) {
                AssistChip(
                    onClick = { showTierMenu = true },
                    label = { Text(company.subscriptionTier.displayName) }
                )
                DropdownMenu(expanded = showTierMenu, onDismissRequest = { showTierMenu = false }) {
                    SubscriptionTier.entries.forEach { tier ->
                        DropdownMenuItem(
                            text = { Text(tier.displayName) },
                            onClick = { onChangeTier(tier); showTierMenu = false }
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                Text(
                    "${company.currentUserCount}/${company.limits.maxUsers} users",
                    style = MaterialTheme.typography.bodySmall
                )
            }

            Spacer(Modifier.height(8.dp))

            OutlinedButton(onClick = onToggleSuspend) {
                Icon(
                    if (company.status == CompanyStatus.SUSPENDED) Icons.Filled.CheckCircle else Icons.Filled.Block,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp)
                )
                Spacer(Modifier.width(4.dp))
                Text(if (company.status == CompanyStatus.SUSPENDED) "Activate" else "Suspend")
            }
        }
    }
}

@Composable
private fun StatusBadge(status: CompanyStatus) {
    val (bg, label) = when (status) {
        CompanyStatus.ACTIVE -> MaterialTheme.colorScheme.primaryContainer to "Active"
        CompanyStatus.SUSPENDED -> MaterialTheme.colorScheme.errorContainer to "Suspended"
        CompanyStatus.PENDING_SETUP -> MaterialTheme.colorScheme.surfaceVariant to "Pending"
    }
    Surface(color = bg, shape = MaterialTheme.shapes.small) {
        Text(label, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp), style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
private fun CreateCompanyDialog(
    onDismiss: () -> Unit,
    onCreate: (name: String, email: String, tier: SubscriptionTier) -> Unit
) {
    var name by remember { mutableStateOf("") }
    var email by remember { mutableStateOf("") }
    var tier by remember { mutableStateOf(SubscriptionTier.STARTER) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Create SuperAdminCompanyView") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("SuperAdminCompanyView name") })
                OutlinedTextField(value = email, onValueChange = { email = it }, label = { Text("Owner email") })
                Text("Plan", style = MaterialTheme.typography.labelMedium)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SubscriptionTier.entries.forEach {
                        FilterChip(selected = tier == it, onClick = { tier = it }, label = { Text(it.displayName) })
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onCreate(name, email, tier) },
                enabled = name.isNotBlank() && email.isNotBlank()
            ) { Text("Create") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

