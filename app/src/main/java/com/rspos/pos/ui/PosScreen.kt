package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.pos.model.CartItem
import com.rspos.pos.scanner.HidWedgeInputField
import com.rspos.pos.viewmodel.PosViewModel
import com.rspos.pos.viewmodel.ScannerMode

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

    // Captures scans from HID keyboard-wedge Bluetooth/USB scanners in the background.
    HidWedgeInputField(onScan = viewModel::onBarcodeScanned)

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Point of Sale") },
                actions = {
                    IconButton(onClick = { showResumeDialog = true }) {
                        BadgedBox(badge = {
                            if (state.heldSales.isNotEmpty()) Badge { Text("${state.heldSales.size}") }
                        }) {
                            Icon(Icons.Default.History, contentDescription = "Resume held sale")
                        }
                    }
                    IconButton(onClick = onOpenReturns) {
                        Icon(Icons.Default.AssignmentReturn, contentDescription = "Returns / Refunds")
                    }
                }
            )
        },
        bottomBar = {
            PosTotalsBar(
                subtotal = state.grossSubtotal,
                discountTotal = state.lineDiscountsTotal + state.cartDiscountAmount,
                onApplyDiscount = { showDiscountDialog = true },
                onHold = { showHoldDialog = true },
                onCheckout = { showPaymentSheet = true },
                checkoutEnabled = state.cartItems.isNotEmpty() && !state.checkoutInProgress
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .padding(padding)
                .fillMaxSize()
                .padding(12.dp)
        ) {
            ProductSearchBar(
                query = state.searchQuery,
                results = state.searchResults,
                isSearching = state.isSearching,
                onQueryChanged = viewModel::onSearchQueryChanged,
                onProductSelected = { viewModel.addToCart(it) },
                onOpenCameraScanner = onOpenCameraScanner,
                onOpenBluetoothPicker = onOpenBluetoothPicker
            )

            Spacer(Modifier.height(12.dp))

            if (state.cartItems.isEmpty()) {
                EmptyCartHint()
            } else {
                CartList(
                    items = state.cartItems,
                    onQuantityChange = viewModel::updateQuantity,
                    onRemove = viewModel::removeFromCart,
                    onLineDiscount = { itemId, discount -> viewModel.applyLineDiscount(itemId, discount) }
                )
            }
        }
    }

    if (showPaymentSheet) {
        PaymentSheet(
            grandTotal = state.grandTotalPreview,
            uiState = state,
            onDismiss = { showPaymentSheet = false },
            onConfirm = { payments, customerId ->
                viewModel.checkout(payments, customerId)
                showPaymentSheet = false
            }
        )
    }

    if (showHoldDialog) {
        HoldSaleDialog(
            onDismiss = { showHoldDialog = false },
            onConfirm = { label ->
                viewModel.holdCurrentSale(label)
                showHoldDialog = false
            }
        )
    }

    if (showResumeDialog) {
        ResumeSaleDialog(
            heldSales = state.heldSales,
            onDismiss = { showResumeDialog = false },
            onResume = {
                viewModel.resumeSale(it)
                showResumeDialog = false
            }
        )
    }

    if (showDiscountDialog) {
        DiscountDialog(
            currentDiscount = state.cartDiscount,
            onDismiss = { showDiscountDialog = false },
            onApply = {
                viewModel.applyCartDiscount(it)
                showDiscountDialog = false
            }
        )
    }

    state.errorMessage?.let { msg ->
        AlertDialog(
            onDismissRequest = viewModel::dismissError,
            confirmButton = { TextButton(onClick = viewModel::dismissError) { Text("OK") } },
            title = { Text("Checkout issue") },
            text = { Text(msg) }
        )
    }
}

@Composable
private fun EmptyCartHint() {
    Box(Modifier.fillMaxWidth().padding(top = 48.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Icon(Icons.Default.ShoppingCart, contentDescription = null, modifier = Modifier.size(48.dp))
            Spacer(Modifier.height(8.dp))
            Text("Scan or search a product to start a sale", style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun CartList(
    items: List<CartItem>,
    onQuantityChange: (String, Double) -> Unit,
    onRemove: (String) -> Unit,
    onLineDiscount: (String, com.rspos.pos.model.Discount?) -> Unit
) {
    LazyColumn(modifier = Modifier.weight(1f, fill = false)) {
        items(items, key = { it.id }) { item ->
            CartRow(
                item = item,
                onQuantityChange = { q -> onQuantityChange(item.id, q) },
                onRemove = { onRemove(item.id) },
                onLineDiscount = { d -> onLineDiscount(item.id, d) }
            )
            HorizontalDivider()
        }
    }
}

@Composable
private fun CartRow(
    item: CartItem,
    onQuantityChange: (Double) -> Unit,
    onRemove: () -> Unit,
    onLineDiscount: (com.rspos.pos.model.Discount?) -> Unit
) {
    var showLineDiscount by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f)) {
            Text(item.product.name, style = MaterialTheme.typography.bodyLarge)
            Text(
                "RM %.2f x %.2f%s".format(
                    item.unitPrice, item.quantity,
                    if (item.lineDiscount != null) "  (discount applied)" else ""
                ),
                style = MaterialTheme.typography.bodySmall
            )
        }
        IconButton(onClick = { onQuantityChange(item.quantity - 1) }) {
            Icon(Icons.Default.Remove, contentDescription = "Decrease quantity")
        }
        Text("${item.quantity}")
        IconButton(onClick = { onQuantityChange(item.quantity + 1) }) {
            Icon(Icons.Default.Add, contentDescription = "Increase quantity")
        }
        IconButton(onClick = { showLineDiscount = true }) {
            Icon(Icons.Default.Sell, contentDescription = "Line discount")
        }
        IconButton(onClick = onRemove) {
            Icon(Icons.Default.Delete, contentDescription = "Remove item")
        }
    }

    if (showLineDiscount) {
        DiscountDialog(
            currentDiscount = item.lineDiscount,
            onDismiss = { showLineDiscount = false },
            onApply = {
                onLineDiscount(it)
                showLineDiscount = false
            }
        )
    }
}

@Composable
private fun PosTotalsBar(
    subtotal: Double,
    discountTotal: Double,
    onApplyDiscount: () -> Unit,
    onHold: () -> Unit,
    onCheckout: () -> Unit,
    checkoutEnabled: Boolean
) {
    Surface(tonalElevation = 3.dp) {
        Column(Modifier.padding(12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Subtotal: RM %.2f".format(subtotal))
                TextButton(onClick = onApplyDiscount) { Text("Discount: RM %.2f".format(discountTotal)) }
            }
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = onHold, modifier = Modifier.weight(1f)) {
                    Text("Hold Sale")
                }
                Button(onClick = onCheckout, enabled = checkoutEnabled, modifier = Modifier.weight(2f)) {
                    Text("Charge")
                }
            }
        }
    }
}
