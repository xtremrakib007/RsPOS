package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import com.rspos.pos.model.Discount
import com.rspos.pos.model.DiscountType

@Composable
fun DiscountDialog(
    currentDiscount: Discount?,
    onDismiss: () -> Unit,
    onApply: (Discount?) -> Unit
) {
    var type by remember { mutableStateOf(currentDiscount?.type ?: DiscountType.PERCENTAGE) }
    var value by remember { mutableStateOf(currentDiscount?.value?.toString() ?: "") }
    var reason by remember { mutableStateOf(currentDiscount?.reason ?: "") }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Apply discount") },
        text = {
            Column {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = type == DiscountType.PERCENTAGE,
                        onClick = { type = DiscountType.PERCENTAGE },
                        label = { Text("Percentage") }
                    )
                    FilterChip(
                        selected = type == DiscountType.FLAT,
                        onClick = { type = DiscountType.FLAT },
                        label = { Text("Flat (RM)") }
                    )
                }
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = value,
                    onValueChange = { value = it.filter { c -> c.isDigit() || c == '.' } },
                    label = { Text(if (type == DiscountType.PERCENTAGE) "Percent off" else "Amount off (RM)") },
                    singleLine = true
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = reason,
                    onValueChange = { reason = it },
                    label = { Text("Reason (optional)") },
                    singleLine = true
                )
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val v = value.toDoubleOrNull()
                if (v == null || v <= 0) {
                    onApply(null)
                } else {
                    onApply(Discount(type, v, reason.ifBlank { null }))
                }
            }) { Text("Apply") }
        },
        dismissButton = {
            Row {
                if (currentDiscount != null) {
                    TextButton(onClick = { onApply(null) }) { Text("Remove") }
                }
                TextButton(onClick = onDismiss) { Text("Cancel") }
            }
        }
    )
}
