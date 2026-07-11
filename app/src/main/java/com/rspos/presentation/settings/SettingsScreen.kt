package com.rspos.presentation.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle

@Composable
fun SettingsScreen(
    onBack: () -> Unit,
    onLoggedOut: () -> Unit,
    onOpenPrinterSettings: () -> Unit = {},
    onOpenSuperAdmin: () -> Unit = {},
    viewModel: SettingsViewModel = hiltViewModel()
) {
    val session by viewModel.session.collectAsStateWithLifecycle()

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Settings") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.Filled.ArrowBack, contentDescription = "Back")
                    }
                }
            )
        }
    ) { padding ->
        Column(modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp)) {
            session?.let { s ->
                Text("Company: ${s.companyName} (${s.companyCode})")
                Text("Signed in as: ${s.displayName.ifBlank { s.email }}")
                Text("Role: ${s.role.name}")
            }

            Button(
                onClick = onOpenPrinterSettings,
                modifier = Modifier.padding(top = 24.dp)
            ) {
                Text("Receipt Printers")
            }

            if (session?.role == com.rspos.domain.model.UserRole.OWNER) {
                Button(
                    onClick = onOpenSuperAdmin,
                    modifier = Modifier.padding(top = 12.dp)
                ) {
                    Text("Super Admin")
                }
            }

            Button(
                onClick = { viewModel.logout(onLoggedOut) },
                modifier = Modifier.padding(top = 24.dp)
            ) {
                Text("Log Out")
            }
        }
    }
}
