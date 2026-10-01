package com.rspos.presentation.history
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.ReceiptLong
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.rspos.core.theme.*

@Composable fun OrderHistoryScreen(onBack:()->Unit){
 Scaffold(topBar={TopAppBar(title={Text("Order history")},navigationIcon={IconButton(onClick=onBack){Icon(Icons.Filled.ArrowBack,"Back")}})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Sales history","Track completed transactions and receipts")
   SectionCard(Modifier.fillMaxWidth()){Column(Modifier.fillMaxWidth().padding(28.dp),horizontalAlignment=androidx.compose.ui.Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(10.dp)){Icon(Icons.Default.ReceiptLong,null,Modifier.size(42.dp),tint=MaterialTheme.colorScheme.primary);Text("No orders yet",style=MaterialTheme.typography.titleMedium);Text("Completed sales will appear here.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}
  }
 }
}