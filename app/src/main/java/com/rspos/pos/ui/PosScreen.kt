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
import com.rspos.core.theme.*
import com.rspos.pos.model.CartItem
import com.rspos.pos.scanner.HidWedgeInputField
import com.rspos.pos.viewmodel.PosViewModel

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun PosScreen(viewModel:PosViewModel,onOpenCameraScanner:()->Unit,onOpenBluetoothPicker:()->Unit,onOpenReturns:()->Unit){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 var showPaymentSheet by remember{mutableStateOf(false)}
 var showHoldDialog by remember{mutableStateOf(false)}
 var showResumeDialog by remember{mutableStateOf(false)}
 var showDiscountDialog by remember{mutableStateOf(false)}
 HidWedgeInputField(onScan=viewModel::onBarcodeScanned)
 Scaffold(
  containerColor=MaterialTheme.colorScheme.background,
  topBar={TopAppBar(title={Column{Text("Point of sale",style=MaterialTheme.typography.titleLarge);Text("Fast checkout",style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}},actions={
   IconButton(onClick={showResumeDialog=true}){BadgedBox(badge={if(state.heldSales.isNotEmpty())Badge{Text(state.heldSales.size.toString())}}){Icon(Icons.Default.History,"Resume held sale")}}
   IconButton(onClick=onOpenReturns){Icon(Icons.Default.AssignmentReturn,"Returns and refunds")}
  })},
  bottomBar={PosTotalsBar(state.grossSubtotal,state.lineDiscountsTotal+state.cartDiscountAmount,{showDiscountDialog=true},{showHoldDialog=true},{showPaymentSheet=true},state.cartItems.isNotEmpty()&&!state.checkoutInProgress)}
 ){padding->
  Column(Modifier.padding(padding).fillMaxSize().padding(horizontal=12.dp,vertical=10.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
   Surface(Modifier.fillMaxWidth(),shape=MaterialTheme.shapes.large,color=MaterialTheme.colorScheme.surface,tonalElevation=1.dp){
    Column(Modifier.padding(12.dp)){ProductSearchBar(state.searchQuery,state.searchResults,state.isSearching,viewModel::onSearchQueryChanged,{viewModel.addToCart(it)},onOpenCameraScanner,onOpenBluetoothPicker)}
   }
   Surface(Modifier.fillMaxWidth().weight(1f),shape=MaterialTheme.shapes.large,color=MaterialTheme.colorScheme.surface){
    if(state.cartItems.isEmpty()) EmptyCartHint() else CartList(state.cartItems,viewModel::updateQuantity,viewModel::removeFromCart,{id,d->viewModel.applyLineDiscount(id,d)})
   }
  }
 }
 if(showPaymentSheet)PaymentSheet(state.grandTotalPreview,state,{showPaymentSheet=false}){payments,customerId->viewModel.checkout(payments,customerId);showPaymentSheet=false}
 if(showHoldDialog)HoldSaleDialog({showHoldDialog=false}){viewModel.holdCurrentSale(it);showHoldDialog=false}
 if(showResumeDialog)ResumeSaleDialog(state.heldSales,{showResumeDialog=false}){viewModel.resumeSale(it);showResumeDialog=false}
 if(showDiscountDialog)DiscountDialog(state.cartDiscount,{showDiscountDialog=false}){viewModel.applyCartDiscount(it);showDiscountDialog=false}
 state.errorMessage?.let{msg->AlertDialog(onDismissRequest=viewModel::dismissError,confirmButton={TextButton(onClick=viewModel::dismissError){Text("OK")}},title={Text("Checkout issue")},text={Text(msg)})}
}

@Composable private fun EmptyCartHint(){Box(Modifier.fillMaxSize().padding(28.dp),contentAlignment=Alignment.Center){Column(horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(10.dp)){Surface(Modifier.size(72.dp),shape=MaterialTheme.shapes.extraLarge,color=MaterialTheme.colorScheme.primaryContainer){Box(contentAlignment=Alignment.Center){Icon(Icons.Default.ShoppingCart,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(38.dp))}};Text("Start a new sale",style=MaterialTheme.typography.titleLarge);Text("Scan or search a product to add it to the cart.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}}

@Composable private fun CartList(items:List<CartItem>,onQuantityChange:(String,Double)->Unit,onRemove:(String)->Unit,onLineDiscount:(String,com.rspos.pos.model.Discount?)->Unit){
 LazyColumn(contentPadding=PaddingValues(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){items(items,key={it.id}){item->CartRow(item,{q->onQuantityChange(item.id,q)},{onRemove(item.id)},{d->onLineDiscount(item.id,d)})}}
}
@Composable private fun CartRow(item:CartItem,onQuantityChange:(Double)->Unit,onRemove:()->Unit,onLineDiscount:(com.rspos.pos.model.Discount?)->Unit){
 var showLineDiscount by remember{mutableStateOf(false)}
 ElevatedCard(Modifier.fillMaxWidth(),elevation=CardDefaults.elevatedCardElevation(0.dp)){
  Row(Modifier.fillMaxWidth().padding(12.dp),verticalAlignment=Alignment.CenterVertically){
   Column(Modifier.weight(1f)){Text(item.product.name,style=MaterialTheme.typography.titleSmall);Text("RM %.2f × %.2f".format(item.unitPrice,item.quantity),style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}
   IconButton(onClick={onQuantityChange((item.quantity-1).coerceAtLeast(0.0))}){Icon(Icons.Default.Remove,"Decrease quantity")}
   Text(item.quantity.toString(),style=MaterialTheme.typography.labelLarge)
   IconButton(onClick={onQuantityChange(item.quantity+1)}){Icon(Icons.Default.Add,"Increase quantity")}
   IconButton(onClick={showLineDiscount=true}){Icon(Icons.Default.Sell,"Discount")}
   IconButton(onClick=onRemove){Icon(Icons.Default.DeleteOutline,"Remove")}
  }
 }
 if(showLineDiscount)DiscountDialog(item.lineDiscount,{showLineDiscount=false}){onLineDiscount(it);showLineDiscount=false}
}
@Composable private fun PosTotalsBar(subtotal:Double,discountTotal:Double,onApplyDiscount:()->Unit,onHold:()->Unit,onCheckout:()->Unit,checkoutEnabled:Boolean){
 Surface(color=MaterialTheme.colorScheme.surface,shadowElevation=8.dp){
  Column(Modifier.padding(horizontal=12.dp,vertical=10.dp),verticalArrangement=Arrangement.spacedBy(8.dp)){
   Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Column{Text("Subtotal",style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant);Text("RM %.2f".format(subtotal),style=MaterialTheme.typography.titleMedium)};TextButton(onClick=onApplyDiscount){Text("Discount RM %.2f".format(discountTotal))}}
   Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.spacedBy(8.dp)){OutlinedButton(onClick=onHold,modifier=Modifier.weight(1f).heightIn(min=50.dp)){Text("Hold")};Button(onClick=onCheckout,enabled=checkoutEnabled,modifier=Modifier.weight(2f).heightIn(min=50.dp)){Icon(Icons.Default.Payment,null);Spacer(Modifier.width(8.dp));Text("Charge")}}
  }
 }
}