package com.rspos.presentation.cart
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.core.theme.*

@Composable fun CartScreen(onCheckoutClick:()->Unit,onBack:()->Unit){
 Scaffold(topBar={TopAppBar(title={Text("Cart")},navigationIcon={IconButton(onClick=onBack){Icon(Icons.Filled.ArrowBack,"Back")}})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Your cart","Review items before checkout")
   SectionCard(Modifier.fillMaxWidth()){Column(Modifier.fillMaxWidth().padding(24.dp)){Icon(Icons.Filled.ShoppingCart,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(40.dp));Spacer(Modifier.height(10.dp));Text("Cart is ready",style=MaterialTheme.typography.titleLarge);Text("Add products from the POS screen, then return here to complete the sale.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}
   Button(onClick=onCheckoutClick,modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)){Text("Proceed to checkout")}
  }
 }
}