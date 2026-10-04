package com.rspos.presentation.auth

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*

@Composable
fun LoginScreen(onLoginSuccess:()->Unit,onForgotPassword:()->Unit,viewModel:LoginViewModel=hiltViewModel()){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.background){
  Box(Modifier.fillMaxSize().padding(20.dp),contentAlignment=Alignment.Center){
   Column(Modifier.fillMaxWidth().widthIn(max=480.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(12.dp)){
    BrandMark()
    Text(state.companyName.ifBlank{"RsPOS"},style=MaterialTheme.typography.headlineMedium)
    Text("Sign in to your point-of-sale workspace",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)
    SectionCard(Modifier.fillMaxWidth()){
     Column(Modifier.fillMaxWidth().padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
      Text("Welcome back",style=MaterialTheme.typography.titleLarge)
      OutlinedTextField(value=state.email,onValueChange=viewModel::onEmailChange,label={Text("Email")},singleLine=true,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email),modifier=Modifier.fillMaxWidth())
      OutlinedTextField(value=state.password,onValueChange=viewModel::onPasswordChange,label={Text("Password")},singleLine=true,visualTransformation=PasswordVisualTransformation(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password),modifier=Modifier.fillMaxWidth())
      state.error?.let{Text(it,color=MaterialTheme.colorScheme.error,style=MaterialTheme.typography.bodySmall)}
      Button(onClick={viewModel.login(onLoginSuccess)},enabled=!state.isLoading,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){if(state.isLoading)CircularProgressIndicator(Modifier.size(20.dp),strokeWidth=2.dp);else Text("Sign in")}
      TextButton(onClick=onForgotPassword,modifier=Modifier.align(Alignment.CenterHorizontally)){Text("Forgot password?")}
     }
    }
   }
  }
 }
}