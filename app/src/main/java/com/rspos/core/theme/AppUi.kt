package com.rspos.core.theme
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
@Composable fun BrandMark(modifier:Modifier=Modifier){Surface(modifier.size(64.dp),shape=MaterialTheme.shapes.large,color=MaterialTheme.colorScheme.primaryContainer){Box(contentAlignment=Alignment.Center){Icon(Icons.Default.Storefront,null,tint=MaterialTheme.colorScheme.primary,modifier=Modifier.size(34.dp))}}}
@Composable fun PageHeader(title:String,subtitle:String?=null,modifier:Modifier=Modifier){Column(modifier,verticalArrangement=Arrangement.spacedBy(4.dp)){Text(title,style=MaterialTheme.typography.headlineSmall);subtitle?.let{Text(it,style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}}
@Composable fun SectionCard(modifier:Modifier=Modifier,content:@Composable ColumnScope.()->Unit){ElevatedCard(modifier=modifier,elevation=CardDefaults.elevatedCardElevation(defaultElevation=1.dp),content=content)}
@Composable fun EmptyState(title:String,message:String){SectionCard(Modifier.fillMaxWidth()){Column(Modifier.fillMaxWidth().padding(28.dp),horizontalAlignment=Alignment.CenterHorizontally,verticalArrangement=Arrangement.spacedBy(10.dp)){Icon(Icons.Default.Storefront,null,Modifier.size(40.dp),tint=MaterialTheme.colorScheme.primary);Text(title,style=MaterialTheme.typography.titleMedium);Text(message,style=MaterialTheme.typography.bodyMedium,color=MaterialTheme.colorScheme.onSurfaceVariant)}}}
@Composable fun StatusMessage(text:String,isError:Boolean=false){Surface(color=if(isError)MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.tertiaryContainer,contentColor=if(isError)MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onTertiaryContainer,shape=MaterialTheme.shapes.medium){Row(Modifier.fillMaxWidth().padding(14.dp),verticalAlignment=Alignment.CenterVertically){Icon(if(isError)Icons.Default.ErrorOutline else Icons.Default.CheckCircle,null,Modifier.size(20.dp));Spacer(Modifier.width(10.dp));Text(text,style=MaterialTheme.typography.bodyMedium)}}}
@Composable fun PageContent(modifier:Modifier=Modifier,content:@Composable ColumnScope.()->Unit){Column(modifier.fillMaxSize().padding(horizontal=16.dp,vertical=16.dp),verticalArrangement=Arrangement.spacedBy(16.dp),content=content)}