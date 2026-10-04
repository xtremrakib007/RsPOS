package com.rspos.presentation.auth
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material.icons.filled.MarkEmailRead
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*

@Composable fun ForgotPasswordScreen(onBack:()->Unit,viewModel:ForgotPasswordViewModel=hiltViewModel()){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 Scaffold(topBar={TopAppBar(title={Text("Reset password")},navigationIcon={IconButton(onClick=onBack){Icon(Icons.Default.ArrowBack,"Back")}})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Reset your password","We’ll send a secure reset link to your account email")
   if(state.sent) SectionCard(Modifier.fillMaxWidth()){Column(Modifier.padding(24.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){Icon(Icons.Default.MarkEmailRead,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(42.dp));Text("Check your inbox",style=MaterialTheme.typography.titleLarge);Text("A password reset link has been sent to your email.",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant);Button(onClick=onBack){Text("Back to sign in")}}}
   else SectionCard(Modifier.fillMaxWidth()){Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){OutlinedTextField(value=state.email,onValueChange=viewModel::onEmailChange,label={Text("Email")},singleLine=true,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email),modifier=Modifier.fillMaxWidth());state.error?.let{Text(it,color=MaterialTheme.colorScheme.error)};Button(onClick=viewModel::sendResetEmail,enabled=!state.isLoading,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){if(state.isLoading)CircularProgressIndicator(Modifier.size(20.dp),strokeWidth=2.dp);else Text("Send reset link")}}}
  }
 }
}