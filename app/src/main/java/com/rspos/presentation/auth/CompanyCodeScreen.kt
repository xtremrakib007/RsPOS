package com.rspos.presentation.auth

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.domain.model.Company

@Composable
fun CompanyCodeScreen(
    onVerified: (Company) -> Unit,
    onRegisterNewCompany: () -> Unit,
    viewModel: CompanyCodeViewModel = hiltViewModel()
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()

    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(text = "RsPos", fontWeight = FontWeight.Bold)
        Text(text = "Enter your company code to continue", modifier = Modifier.padding(top = 4.dp))

        OutlinedTextField(
            value = state.code,
            onValueChange = viewModel::onCodeChange,
            label = { Text("Company Code") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
            isError = state.error != null,
            modifier = Modifier.padding(top = 24.dp)
        )

        state.error?.let {
            Text(text = it, modifier = Modifier.padding(top = 8.dp))
        }

        Button(
            onClick = { viewModel.verify(onVerified) },
            enabled = !state.isLoading,
            modifier = Modifier.padding(top = 16.dp)
        ) {
            if (state.isLoading) {
                CircularProgressIndicator(modifier = Modifier.padding(end = 8.dp))
            }
            Text("Continue")
        }

        TextButton(onClick = onRegisterNewCompany, modifier = Modifier.padding(top = 8.dp)) {
            Text("New company? Register here")
        }
    }
}
