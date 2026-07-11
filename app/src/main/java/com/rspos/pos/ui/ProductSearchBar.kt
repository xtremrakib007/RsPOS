package com.rspos.pos.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bluetooth
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.pos.model.Product

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProductSearchBar(
    query: String,
    results: List<Product>,
    isSearching: Boolean,
    onQueryChanged: (String) -> Unit,
    onProductSelected: (Product) -> Unit,
    onOpenCameraScanner: () -> Unit,
    onOpenBluetoothPicker: () -> Unit
) {
    Column {
        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
            OutlinedTextField(
                value = query,
                onValueChange = onQueryChanged,
                modifier = Modifier.weight(1f),
                placeholder = { Text("Search by name or SKU") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                trailingIcon = {
                    if (isSearching) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    }
                }
            )
            IconButton(onClick = onOpenCameraScanner) {
                Icon(Icons.Default.CameraAlt, contentDescription = "Scan with camera")
            }
            IconButton(onClick = onOpenBluetoothPicker) {
                Icon(Icons.Default.Bluetooth, contentDescription = "Connect Bluetooth scanner")
            }
        }

        if (results.isNotEmpty()) {
            Card(modifier = Modifier.fillMaxWidth().heightIn(max = 240.dp)) {
                LazyColumn {
                    items(results, key = { it.id }) { product ->
                        ListItem(
                            headlineContent = { Text(product.name) },
                            supportingContent = { Text("RM %.2f  •  ${product.stockQty.toInt()} in stock".format(product.unitPrice)) },
                            modifier = Modifier.clickableRow { onProductSelected(product) }
                        )
                    }
                }
            }
        }
    }
}

// Small helper so ListItem rows are clickable without importing the whole
// combined-clickable modifier chain at every call site.
@Composable
private fun Modifier.clickableRow(onClick: () -> Unit): Modifier =
    this.then(androidx.compose.foundation.clickable(onClick = onClick))
