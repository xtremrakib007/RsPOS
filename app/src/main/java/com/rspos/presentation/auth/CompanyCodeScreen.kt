package com.rspos.presentation.auth

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*
import com.rspos.domain.model.Company

@Composable
fun CompanyCodeScreen(onVerified:(Company)->Unit,onRegisterNewCompany:()->Unit,viewModel:CompanyCodeViewModel=hiltViewModel()){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
  Box(Modifier.fillMaxSize().padding(20.dp),contentAlignment=Alignment.Center){
   Column(Modifier.fillMaxWidth().widthIn(max=480.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(12.dp)){
    BrandMark()
    Text("Welcome to RsPOS",style=MaterialTheme.typography.headlineMedium)
    Text("Connect to your company workspace",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
    SectionCard(Modifier.fillMaxWidth()){
     Column(Modifier.fillMaxWidth().padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
      Text("Company access",style=MaterialTheme.typography.titleLarge)
      OutlinedTextField(value=state.code,onValueChange=viewModel::onCodeChange,label={Text("Company code")},singleLine=true,isError=state.error!=null,keyboardOptions=KeyboardOptions(capitalization=KeyboardCapitalization.Characters),modifier=Modifier.fillMaxWidth())
      state.error?.let{Text(it,color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
      Button(onClick={viewModel.verify(onVerified)},enabled=!state.isLoading,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){if(state.isLoading)CircularProgressIndicator(Modifier.size(20.dp),strokeWidth=2.dp);else Text("Continue")}
      TextButton(onClick=onRegisterNewCompany,modifier=Modifier.align(Alignment.CenterHorizontally)){Text("Register a new company")}
     }
    }
   }
  }
 }
}