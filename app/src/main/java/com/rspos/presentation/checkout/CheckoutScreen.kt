package com.rspos.presentation.checkout
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.core.theme.*

@Composable fun CheckoutScreen(onOrderComplete:()->Unit){
 Scaffold(topBar={TopAppBar(title={Text("Checkout")})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Complete sale","Confirm the transaction and finish checkout")
   SectionCard(Modifier.fillMaxWidth()){Column(Modifier.fillMaxWidth().padding(24.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){Icon(Icons.Default.CheckCircle,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(40.dp));Text("Ready to complete",style=MaterialTheme.typography.titleLarge);Text("Review payment and order details before completing the sale.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}
   Button(onClick=onOrderComplete,modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)){Text("Complete order")}
  }
 }
}