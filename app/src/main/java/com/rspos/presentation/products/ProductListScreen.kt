package com.rspos.presentation.products
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*

@Composable fun ProductListScreen(onCartClick:()->Unit,onSettingsClick:()->Unit,viewModel:ProductListViewModel=hiltViewModel()){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 Scaffold(topBar={TopAppBar(title={Text("Products")},actions={IconButton(onClick=onCartClick){Icon(Icons.Filled.ShoppingCart,"Cart")};IconButton(onClick=onSettingsClick){Icon(Icons.Filled.Settings,"Settings")}})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Product catalog","Your products, ready for fast checkout")
   SectionCard(Modifier.fillMaxWidth()){Row(Modifier.fillMaxWidth().padding(20.dp),horizontalArrangement=Arrangement.SpaceBetween){Column{Text("Catalog",style=MaterialTheme.typography.titleMedium);Text("Synced product inventory",style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant)}Text(state.products.size.toString(),style=MaterialTheme.typography.headlineMedium,color=MaterialTheme.colorScheme.primary)}}
   if(state.products.isEmpty()) EmptyState("No products yet","Products will appear here when your catalog is synced.") else SectionCard(Modifier.fillMaxWidth()){Text(state.products.size.toString()+" products available",Modifier.padding(20.dp),style=MaterialTheme.typography.titleMedium)}
  }
 }
}