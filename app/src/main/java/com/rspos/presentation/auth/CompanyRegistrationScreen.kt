package com.rspos.presentation.auth
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.*
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*

@Composable fun CompanyRegistrationScreen(onBack:()->Unit,onRegistered:()->Unit,viewModel:CompanyRegistrationViewModel=hiltViewModel()){
 val state by viewModel.uiState.collectAsStateWithLifecycle()
 Scaffold(topBar={TopAppBar(title={Text("Register company")},navigationIcon={IconButton(onClick=onBack){Icon(Icons.Default.ArrowBack,"Back")}})}){
  Column(Modifier.fillMaxSize().padding(it).verticalScroll(rememberScrollState()).padding(20.dp),verticalArrangement=Arrangement.spacedBy(12.dp)){
   PageHeader("Create your workspace","Set up the company account used by your POS team")
   SectionCard(Modifier.fillMaxWidth()){Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(10.dp)){
    OutlinedTextField(value=state.companyName,onValueChange=viewModel::onCompanyNameChange,label={Text("Company name")},singleLine=true,modifier=Modifier.fillMaxWidth())
    OutlinedTextField(value=state.companyCode,onValueChange=viewModel::onCompanyCodeChange,label={Text("Company code")},supportingText={Text("Minimum 4 characters")},singleLine=true,modifier=Modifier.fillMaxWidth())
    OutlinedTextField(value=state.ownerName,onValueChange=viewModel::onOwnerNameChange,label={Text("Owner name")},singleLine=true,modifier=Modifier.fillMaxWidth())
    OutlinedTextField(value=state.email,onValueChange=viewModel::onEmailChange,label={Text("Email")},singleLine=true,keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Email),modifier=Modifier.fillMaxWidth())
    OutlinedTextField(value=state.password,onValueChange=viewModel::onPasswordChange,label={Text("Password")},singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth())
    OutlinedTextField(value=state.confirmPassword,onValueChange=viewModel::onConfirmPasswordChange,label={Text("Confirm password")},singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth())
    state.error?.let{Text(it,color=MaterialTheme.colorScheme.error)}
    Button(onClick={viewModel.register(onRegistered)},enabled=!state.isLoading,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){if(state.isLoading)CircularProgressIndicator(Modifier.size(20.dp),strokeWidth=2.dp);else Text("Create company")}
   }}
  }
 }
}