package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.pos.model.*
import com.rspos.pos.repository.SalesRepository
import kotlinx.coroutines.launch

/**
 * Looks up an original sale by invoice/id, lets the cashier select which
 * lines to return (with a reason), optionally add exchange items, and
 * submits the net result. Positive net = refund customer; negative = the
 * customer owes the difference (collect via a normal payment flow first).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReturnRefundScreen(
    salesRepository: SalesRepository,
    staffId: String,
    onSubmit: (
        originalSaleId: String,
        lines: List<ReturnLine>,
        exchangeItems: List<CartItem>,
        refundMethod: PaymentMethod?
    ) -> Unit,
    onClose: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var invoiceQuery by remember { mutableStateOf("") }
    var originalSale by remember { mutableStateOf<SaleTransaction?>(null) }
    var lookupError by remember { mutableStateOf<String?>(null) }

    val selectedReturns = remember { mutableStateMapOf<String, Pair<Double, ReturnReason>>() }
    var refundMethod by remember { mutableStateOf<PaymentMethod?>(PaymentMethod.CASH) }

    Scaffold(topBar = { TopAppBar(title = { Text("Returns / Refunds / Exchange") }) }) { padding ->
        Column(Modifier.padding(padding).padding(16.dp)) {
            Row {
                OutlinedTextField(
                    value = invoiceQuery,
                    onValueChange = { invoiceQuery = it },
                    label = { Text("Sale ID or invoice #") },
                    modifier = Modifier.weight(1f),
                    singleLine = true
                )
                Spacer(Modifier.width(8.dp))
                Button(onClick = {
                    scope.launch {
                        val sale = salesRepository.getSaleById(invoiceQuery.trim())
                        if (sale == null) {
                            lookupError = "No sale found for \"$invoiceQuery\""
                            originalSale = null
                        } else {
                            lookupError = null
                            originalSale = sale
                            selectedReturns.clear()
                        }
                    }
                }) { Text("Find") }
            }

            lookupError?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, color = MaterialTheme.colorScheme.error)
            }

            originalSale?.let { sale ->
                Spacer(Modifier.height(16.dp))
                Text("Original sale: RM %.2f • ${sale.items.size} items".format(sale.grandTotal))
                Spacer(Modifier.height(8.dp))

                LazyColumn(modifier = Modifier.weight(1f)) {
                    items(sale.items, key = { it.id }) { item ->
                        ReturnLineRow(
                            item = item,
                            selection = selectedReturns[item.id],
                            onSelectionChange = { qty, reason ->
                                if (qty <= 0) {
                                    selectedReturns.remove(item.id)
                                } else {
                                    selectedReturns[item.id] = qty to reason
                                }
                            }
                        )
                        HorizontalDivider()
                    }
                }

                Spacer(Modifier.height(12.dp))
                Text("Refund method (if any cash/card refund is due)")
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    listOf(PaymentMethod.CASH, PaymentMethod.CARD, PaymentMethod.QR).forEach { method ->
                        FilterChip(
                            selected = refundMethod == method,
                            onClick = { refundMethod = method },
                            label = { Text(method.name) }
                        )
                    }
                }

                Spacer(Modifier.height(16.dp))
                val refundTotal = selectedReturns.entries.sumOf { (itemId, sel) ->
                    val item = sale.items.first { it.id == itemId }
                    sel.first * item.unitPrice
                }
                Text("Refund total: RM %.2f".format(refundTotal), style = MaterialTheme.typography.titleMedium)

                Spacer(Modifier.height(12.dp))
                Button(
                    onClick = {
                        val lines = selectedReturns.map { (itemId, sel) ->
                            val item = sale.items.first { it.id == itemId }
                            ReturnLine(
                                originalCartItemId = itemId,
                                product = item.product,
                                quantity = sel.first,
                                unitPrice = item.unitPrice,
                                reason = sel.second
                            )
                        }
                        onSubmit(sale.id, lines, emptyList(), refundMethod)
                    },
                    enabled = selectedReturns.isNotEmpty(),
                    modifier = Modifier.fillMaxWidth()
                ) { Text("Process return") }
            }

            Spacer(Modifier.height(12.dp))
            OutlinedButton(onClick = onClose, modifier = Modifier.fillMaxWidth()) { Text("Close") }
        }
    }
}

@Composable
private fun ReturnLineRow(
    item: CartItem,
    selection: Pair<Double, ReturnReason>?,
    onSelectionChange: (Double, ReturnReason) -> Unit
) {
    var qtyText by remember(item.id) { mutableStateOf(selection?.first?.toString() ?: "0") }
    var reason by remember(item.id) { mutableStateOf(selection?.second ?: ReturnReason.CUSTOMER_CHANGED_MIND) }

    Column(Modifier.padding(vertical = 8.dp)) {
        Text("${item.product.name}  (bought ${item.quantity})", style = MaterialTheme.typography.bodyLarge)
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            OutlinedTextField(
                value = qtyText,
                onValueChange = {
                    qtyText = it.filter { c -> c.isDigit() || c == '.' }
                    val q = qtyText.toDoubleOrNull() ?: 0.0
                    onSelectionChange(q.coerceAtMost(item.quantity), reason)
                },
                label = { Text("Return qty") },
                modifier = Modifier.width(120.dp),
                singleLine = true
            )
            Spacer(Modifier.width(12.dp))
            var expanded by remember { mutableStateOf(false) }
            Box {
                OutlinedButton(onClick = { expanded = true }) { Text(reason.name) }
                DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                    ReturnReason.entries.forEach { r ->
                        DropdownMenuItem(text = { Text(r.name) }, onClick = {
                            reason = r
                            expanded = false
                            val q = qtyText.toDoubleOrNull() ?: 0.0
                            onSelectionChange(q.coerceAtMost(item.quantity), reason)
                        })
                    }
                }
            }
        }
    }
}
