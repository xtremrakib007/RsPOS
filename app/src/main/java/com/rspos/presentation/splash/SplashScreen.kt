package com.rspos.presentation.splash

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay

@Composable
fun SplashScreen(onAuthenticated:()->Unit,onUnauthenticated:()->Unit,viewModel:SplashViewModel=hiltViewModel()){
 LaunchedEffect(Unit){
  val authenticated=coroutineScope{val minDelay=async{delay(650)};val check=async{viewModel.checkSession()};minDelay.await();check.await()}
  if(authenticated)onAuthenticated() else onUnauthenticated()
 }
 Surface(Modifier.fillMaxSize(),color=MaterialTheme.colorScheme.primary){
  Box(Modifier.fillMaxSize(),contentAlignment=Alignment.Center){
   Column(horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(18.dp)){
    Surface(Modifier.size(88.dp),shape=MaterialTheme.shapes.extraLarge,color=MaterialTheme.colorScheme.primaryContainer){
     Box(contentAlignment=Alignment.Center){Text("R",style=MaterialTheme.typography.displaySmall,color=MaterialTheme.colorScheme.primary)}
    }
    Text("RsPOS",style=MaterialTheme.typography.headlineMedium,color=MaterialTheme.colorScheme.onPrimary)
    Text("Smart retail, simpler selling",style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onPrimary.copy(alpha=.8f))
    CircularProgressIndicator(color=MaterialTheme.colorScheme.onPrimary)
   }
  }
 }
}