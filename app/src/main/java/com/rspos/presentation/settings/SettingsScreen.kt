package com.rspos.presentation.settings
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.rspos.core.theme.*

@Composable fun SettingsScreen(onBack:()->Unit,onLoggedOut:()->Unit,onOpenPrinterSettings:()->Unit={},onOpenSuperAdmin:()->Unit={},viewModel:SettingsViewModel=hiltViewModel()){
 val session by viewModel.session.collectAsStateWithLifecycle()
 Scaffold(topBar={TopAppBar(title={Text("Settings")},navigationIcon={IconButton(onClick=onBack){Icon(Icons.Default.ArrowBack,"Back")}})}){
  PageContent(Modifier.padding(it)){
   PageHeader("Settings","Manage your workspace, receipts and account")
   session?.let{s->SectionCard(Modifier.fillMaxWidth()){Column(Modifier.padding(20.dp),verticalArrangement=Arrangement.spacedBy(5.dp)){Text(s.companyName,style=MaterialTheme.typography.titleLarge);Text("Company code: "+s.companyCode,style=MaterialTheme.typography.bodyMedium);Text("Signed in as: "+s.displayName.ifBlank{s.email},style=MaterialTheme.typography.bodySmall,color=MaterialTheme.colorScheme.onSurfaceVariant);Text("Role: "+s.role.name,style=MaterialTheme.typography.labelMedium,color=MaterialTheme.colorScheme.primary)}}}
   OutlinedButton(onClick=onOpenPrinterSettings,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){Icon(Icons.Default.Print,null);Spacer(Modifier.width(8.dp));Text("Receipt printers")}
   if(session?.role==com.rspos.domain.model.UserRole.OWNER) OutlinedButton(onClick=onOpenSuperAdmin,modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){Icon(Icons.Default.AdminPanelSettings,null);Spacer(Modifier.width(8.dp));Text("Super admin")}
   Spacer(Modifier.height(4.dp))
   Button(onClick={viewModel.logout(onLoggedOut)},colors=ButtonDefaults.buttonColors(containerColor=MaterialTheme.colorScheme.error),modifier=Modifier.fillMaxWidth().heightIn(min=50.dp)){Icon(Icons.Default.Logout,null);Spacer(Modifier.width(8.dp));Text("Log out")}
  }
 }
}