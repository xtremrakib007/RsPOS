package com.rspos.pos.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.pos.model.CartItem
import com.rspos.pos.scanner.HidWedgeInputField
import com.rspos.pos.viewmodel.PosViewModel

private val Mint = Color(0xFF0B806D)
private val MintPale = Color(0xFFE4F3EF)
private val Canvas = Color(0xFFF2F7F6)
private val Ink = Color(0xFF163847)
private val Muted = Color(0xFF627B8B)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PosScreen(
    viewModel: PosViewModel,
    onOpenCameraScanner: () -> Unit,
    onOpenBluetoothPicker: () -> Unit,
    onOpenReturns: () -> Unit
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var showPaymentSheet by remember { mutableStateOf(false) }
    var showHoldDialog by remember { mutableStateOf(false) }
    var showResumeDialog by remember { mutableStateOf(false) }
    var showDiscountDialog by remember { mutableStateOf(false) }
    var showClearConfirm by remember { mutableStateOf(false) }

    HidWedgeInputField(onScan = viewModel::onBarcodeScanned)

    Scaffold(
        containerColor = Canvas,
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.PointOfSale, null, tint = Mint)
                        Spacer(Modifier.width(10.dp))
                        Column {
                            Text("RSPOS  /  SALES", fontWeight = FontWeight.Bold, color = Ink)
                            Text("Cashier checkout", style = MaterialTheme.typography.labelSmall, color = Muted)
                        }
                    }
                },
                actions = {
                    IconButton(onClick = { showResumeDialog = true }) {
                        BadgedBox(badge = {
                            if (state.heldSales.isNotEmpty()) Badge { Text(state.heldSales.size.toString()) }
                        }) { Icon(Icons.Default.History, contentDescription = "Resume held sale") }
                    }
                    IconButton(onClick = onOpenReturns) {
                        Icon(Icons.Default.AssignmentReturn, contentDescription = "Returns")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Canvas)
            )
        },
        bottomBar = {
            Surface(color = Mint, shape = RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp), shadowElevation = 8.dp) {
                Row(
                    Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 20.dp, vertical = 15.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("TOTAL AMOUNT", color = Color.White, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                    Text("RM %.2f".format(state.grandTotalPreview), color = Color.White, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.ExtraBold)
                }
            }
        }
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().padding(horizontal = 12.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surface, shadowElevation = 1.dp) {
                Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ProductSearchBar(
                        state.searchQuery, state.searchResults, state.isSearching,
                        viewModel::onSearchQueryChanged, { viewModel.addToCart(it) },
                        onOpenCameraScanner, onOpenBluetoothPicker
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Cash sale", color = Mint, fontWeight = FontWeight.SemiBold)
                        Text("  —  walk-in customer", color = Muted, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            Surface(
                Modifier.fillMaxWidth().weight(1f).defaultMinSize(minHeight = 145.dp),
                shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surface,
                border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFD4E9E5))
            ) {
                Column {
                    Row(
                        Modifier.fillMaxWidth().background(MintPale).padding(horizontal = 12.dp, vertical = 11.dp),
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text("PRODUCT / DESC", color = Mint, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
                        Text("QTY", color = Mint, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                        Spacer(Modifier.width(12.dp))
                        Text("TOTAL", color = Mint, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                    }
                    if (state.cartItems.isEmpty()) {
                        Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.Center) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Default.QrCodeScanner, null, tint = Color(0xFFAAC8C5), modifier = Modifier.size(42.dp))
                                Text("Scan a barcode/QR, or search above to add a product.", color = Muted, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    } else {
                        CartList(state.cartItems, viewModel::updateQuantity, viewModel::removeFromCart) { id, discount ->
                            viewModel.applyLineDiscount(id, discount)
                        }
                    }
                }
            }

            // Actions use existing POS flows; no placeholder buttons are presented as working features.
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ActionTile("Return", Icons.Default.KeyboardReturn, Modifier.weight(1f), onOpenReturns)
                    ActionTile("Scan", Icons.Default.QrCodeScanner, Modifier.weight(1f), onOpenCameraScanner)
                    ActionTile("Price / Discount", Icons.Default.Percent, Modifier.weight(1f), { showDiscountDialog = true })
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    ActionTile("Resume", Icons.Default.History, Modifier.weight(1f), { showResumeDialog = true })
                    ActionTile("Void cart", Icons.Default.RemoveCircle, Modifier.weight(1f), { showClearConfirm = true }, danger = true)
                    ActionTile("Hold", Icons.Default.PauseCircle, Modifier.weight(1f), { showHoldDialog = true })
                }
            }

            Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surface, border = androidx.compose.foundation.BorderStroke(1.dp, Color(0xFFDCEBE8))) {
                Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Column(Modifier.weight(1f)) {
                        SummaryValue("SUB TOTAL", state.grossSubtotal)
                        Spacer(Modifier.height(8.dp))
                        SummaryValue("DISCOUNT", state.lineDiscountsTotal + state.cartDiscountAmount)
                    }
                    Column(Modifier.weight(1f)) {
                        SummaryValue("SALES TAX", state.taxPreviewTotal)
                        Spacer(Modifier.height(8.dp))
                        Text("TOTAL ITEMS", color = Muted, style = MaterialTheme.typography.labelSmall)
                        Text(state.cartItems.sumOf { it.quantity }.let { if (it % 1.0 == 0.0) it.toInt().toString() else "%.2f".format(it) }, color = Ink, fontWeight = FontWeight.Bold)
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Store, null, tint = Mint)
                Text("POS checkout", color = Muted, style = MaterialTheme.typography.bodySmall)
                Spacer(Modifier.weight(1f))
                Text("Receipt no: assigned at checkout", color = Muted, style = MaterialTheme.typography.labelSmall)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = { showClearConfirm = true }, modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("No Sale") }
                Button(
                    onClick = { showPaymentSheet = true },
                    enabled = state.cartItems.isNotEmpty() && !state.checkoutInProgress,
                    modifier = Modifier.weight(2f).heightIn(min = 48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = Mint)
                ) {
                    Icon(Icons.Default.Payment, null)
                    Spacer(Modifier.width(8.dp))
                    Text("Checkout  ·  RM %.2f".format(state.grandTotalPreview))
                }
            }
        }
    }

    if (showPaymentSheet) PaymentSheet(state.grandTotalPreview, state, { showPaymentSheet = false }) { payments, customerId ->
        viewModel.checkout(payments, customerId)
        showPaymentSheet = false
    }
    if (showHoldDialog) HoldSaleDialog({ showHoldDialog = false }) {
        viewModel.holdCurrentSale(it); showHoldDialog = false
    }
    if (showResumeDialog) ResumeSaleDialog(state.heldSales, { showResumeDialog = false }) {
        viewModel.resumeSale(it); showResumeDialog = false
    }
    if (showDiscountDialog) DiscountDialog(state.cartDiscount, { showDiscountDialog = false }) {
        viewModel.applyCartDiscount(it); showDiscountDialog = false
    }
    if (showClearConfirm) AlertDialog(
        onDismissRequest = { showClearConfirm = false },
        title = { Text("Clear current sale?") },
        text = { Text("All items currently in this cart will be removed. This cannot be undone.") },
        confirmButton = {
            TextButton(onClick = { viewModel.clearCart(); showClearConfirm = false }) { Text("Clear cart", color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = { showClearConfirm = false }) { Text("Cancel") } }
    )
    (state.errorMessage ?: state.lastScanError)?.let { msg ->
        AlertDialog(onDismissRequest = viewModel::dismissError, confirmButton = {
            TextButton(onClick = viewModel::dismissError) { Text("OK") }
        }, title = { Text("POS notice") }, text = { Text(msg) })
    }
}

@Composable
private fun ActionTile(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, modifier: Modifier, onClick: () -> Unit, danger: Boolean = false) {
    OutlinedButton(
        onClick = onClick, modifier = modifier.heightIn(min = 58.dp),
        shape = RoundedCornerShape(13.dp),
        colors = ButtonDefaults.outlinedButtonColors(
            contentColor = if (danger) MaterialTheme.colorScheme.error else Mint,
            containerColor = if (danger) Color(0xFFFFF0EF) else MaterialTheme.colorScheme.surface
        ),
        contentPadding = PaddingValues(horizontal = 4.dp, vertical = 8.dp)
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Icon(icon, null, modifier = Modifier.size(20.dp))
            Text(label, style = MaterialTheme.typography.labelSmall, maxLines = 1)
        }
    }
}

@Composable
private fun SummaryValue(label: String, value: Double) {
    Text(label, color = Muted, style = MaterialTheme.typography.labelSmall)
    Text("RM %.2f".format(value), color = Ink, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
}

@Composable
private fun CartList(items: List<CartItem>, onQuantityChange: (String, Double) -> Unit, onRemove: (String) -> Unit, onLineDiscount: (String, com.rspos.pos.model.Discount?) -> Unit) {
    LazyColumn(contentPadding = PaddingValues(10.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        items(items, key = { it.id }) { item ->
            CartRow(item, { q -> onQuantityChange(item.id, q) }, { onRemove(item.id) }, { d -> onLineDiscount(item.id, d) })
        }
    }
}

@Composable
private fun CartRow(item: CartItem, onQuantityChange: (Double) -> Unit, onRemove: () -> Unit, onLineDiscount: (com.rspos.pos.model.Discount?) -> Unit) {
    var showLineDiscount by remember { mutableStateOf(false) }
    ElevatedCard(Modifier.fillMaxWidth(), elevation = CardDefaults.elevatedCardElevation(0.dp), colors = CardDefaults.elevatedCardColors(containerColor = MaterialTheme.colorScheme.surface)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(item.product.name, style = MaterialTheme.typography.titleSmall, color = Ink, maxLines = 2)
                Text("RM %.2f × %.2f".format(item.unitPrice, item.quantity), style = MaterialTheme.typography.bodySmall, color = Muted)
            }
            IconButton(onClick = { onQuantityChange(item.quantity - 1) }) { Icon(Icons.Default.Remove, "Decrease quantity") }
            Text(item.quantity.toString(), style = MaterialTheme.typography.labelLarge)
            IconButton(onClick = { onQuantityChange(item.quantity + 1) }) { Icon(Icons.Default.Add, "Increase quantity") }
            Text("RM %.2f".format(item.netSubtotal), fontWeight = FontWeight.Bold, color = Ink)
            IconButton(onClick = { showLineDiscount = true }) { Icon(Icons.Default.Sell, "Discount") }
            IconButton(onClick = onRemove) { Icon(Icons.Default.DeleteOutline, "Remove") }
        }
    }
    if (showLineDiscount) DiscountDialog(item.lineDiscount, { showLineDiscount = false }) {
        onLineDiscount(it); showLineDiscount = false
    }
}
