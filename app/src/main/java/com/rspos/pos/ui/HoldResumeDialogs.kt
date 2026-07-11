package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.rspos.pos.model.SaleTransaction
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun HoldSaleDialog(
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit
) {
    var label by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Hold this sale") },
        text = {
            OutlinedTextField(
                value = label,
                onValueChange = { label = it },
                placeholder = { Text("e.g. Table 4, or customer name") },
                singleLine = true
            )
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(label.ifBlank { "Held sale" }) }
            ) { Text("Hold") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } }
    )
}

@Composable
fun ResumeSaleDialog(
    heldSales: List<SaleTransaction>,
    onDismiss: () -> Unit,
    onResume: (SaleTransaction) -> Unit
) {
    val formatter = remember { SimpleDateFormat("dd MMM, HH:mm", Locale.getDefault()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Held sales") },
        text = {
            if (heldSales.isEmpty()) {
                Text("No held sales.")
            } else {
                LazyColumn(modifier = Modifier.heightIn(max = 320.dp)) {
                    items(heldSales, key = { it.id }) { sale ->
                        ListItem(
                            headlineContent = { Text(sale.heldLabel ?: "Held sale") },
                            supportingContent = {
                                Text(
                                    "${sale.items.size} items • RM %.2f • %s".format(
                                        sale.grandTotal, formatter.format(Date(sale.createdAt))
                                    )
                                )
                            },
                            modifier = Modifier.then(
                                androidx.compose.foundation.clickable { onResume(sale) }
                            )
                        )
                        HorizontalDivider()
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close") } }
    )
}
