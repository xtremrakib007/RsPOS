package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.pos.model.PaymentMethod
import com.rspos.pos.model.PaymentSplit
import com.rspos.pos.viewmodel.PosUiState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PaymentSheet(
    grandTotal: Double,
    uiState: PosUiState,
    onDismiss: () -> Unit,
    onConfirm: (payments: List<PaymentSplit>, customerId: String?) -> Unit
) {
    // Each pending split the cashier has added, plus the method/amount currently being entered.
    val splits = remember { mutableStateListOf<PaymentSplit>() }
    var selectedMethod by remember { mutableStateOf(PaymentMethod.CASH) }
    var amountText by remember { mutableStateOf("") }
    var referenceText by remember { mutableStateOf("") }
    var customerId by remember { mutableStateOf<String?>(null) }

    val paidSoFar = splits.sumOf { it.amount }
    val remaining = (grandTotal - paidSoFar).coerceAtLeast(0.0)

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(Modifier.padding(16.dp)) {
            Text("Charge RM %.2f".format(grandTotal), style = MaterialTheme.typography.headlineSmall)
            Spacer(Modifier.height(4.dp))
            Text(
                if (remaining > 0.005) "Remaining: RM %.2f".format(remaining) else "Fully paid",
                color = if (remaining > 0.005) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary
            )

            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PaymentMethod.entries.forEach { method ->
                    FilterChip(
                        selected = selectedMethod == method,
                        onClick = {
                            selectedMethod = method
                            amountText = if (method == PaymentMethod.CASH) "%.2f".format(remaining) else amountText
                        },
                        label = { Text(method.displayName()) }
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = amountText,
                onValueChange = { amountText = it.filter { c -> c.isDigit() || c == '.' } },
                label = { Text("Amount (RM)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            if (selectedMethod == PaymentMethod.CARD || selectedMethod == PaymentMethod.QR) {
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = referenceText,
                    onValueChange = { referenceText = it },
                    label = { Text(if (selectedMethod == PaymentMethod.CARD) "Auth code / terminal ref" else "QR transaction ID") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            if (selectedMethod == PaymentMethod.CREDIT) {
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = customerId ?: "",
                    onValueChange = { customerId = it.ifBlank { null } },
                    label = { Text("Customer ID / account (required for credit)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }

            Spacer(Modifier.height(8.dp))
            Button(
                onClick = {
                    val amt = amountText.toDoubleOrNull() ?: return@Button
                    if (amt <= 0) return@Button
                    splits.add(
                        PaymentSplit(
                            method = selectedMethod,
                            amount = amt,
                            reference = referenceText.ifBlank { null }
                        )
                    )
                    amountText = ""
                    referenceText = ""
                },
                modifier = Modifier.fillMaxWidth()
            ) { Text("Add payment split") }

            if (splits.isNotEmpty()) {
                Spacer(Modifier.height(12.dp))
                Text("Payments", style = MaterialTheme.typography.titleSmall)
                LazyColumn(modifier = Modifier.heightIn(max = 160.dp)) {
                    items(splits.size) { index ->
                        val split = splits[index]
                        Row(
                            Modifier.fillMaxWidth().padding(vertical = 4.dp),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("${split.method.displayName()}${split.reference?.let { " • $it" } ?: ""}")
                            Row {
                                Text("RM %.2f".format(split.amount))
                                IconButton(onClick = { splits.removeAt(index) }, modifier = Modifier.size(24.dp)) {
                                    Icon(androidx.compose.material.icons.Icons.Default.Close, contentDescription = "Remove split")
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(16.dp))
            val hasCredit = splits.any { it.method == PaymentMethod.CREDIT }
            val canConfirm = splits.isNotEmpty() && (hasCredit || remaining <= 0.005) &&
                (!hasCredit || customerId != null)
            Button(
                onClick = { onConfirm(splits.toList(), customerId) },
                enabled = canConfirm,
                modifier = Modifier.fillMaxWidth()
            ) { Text("Complete Sale") }
        }
    }
}

private fun PaymentMethod.displayName(): String = when (this) {
    PaymentMethod.CASH -> "Cash"
    PaymentMethod.CARD -> "Card"
    PaymentMethod.QR -> "QR"
    PaymentMethod.CREDIT -> "Credit"
}
