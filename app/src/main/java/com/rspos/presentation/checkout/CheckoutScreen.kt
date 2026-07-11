package com.rspos.presentation.checkout

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

@Composable
fun CheckoutScreen(onOrderComplete: () -> Unit) {
    Scaffold(
        topBar = { TopAppBar(title = { Text("Checkout") }) }
    ) { padding ->
        Button(onClick = onOrderComplete, modifier = Modifier.padding(padding)) {
            Text("Complete Order")
        }
    }
}
