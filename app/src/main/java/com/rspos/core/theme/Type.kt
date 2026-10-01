package com.rspos.core.theme
import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
val PosTypography=Typography(
 displaySmall=TextStyle(FontFamily.Default,FontWeight.Bold,36.sp,lineHeight=42.sp),
 headlineMedium=TextStyle(FontFamily.Default,FontWeight.Bold,28.sp,lineHeight=34.sp),
 headlineSmall=TextStyle(FontFamily.Default,FontWeight.Bold,24.sp,lineHeight=30.sp),
 titleLarge=TextStyle(FontFamily.Default,FontWeight.SemiBold,22.sp,lineHeight=28.sp),
 titleMedium=TextStyle(FontFamily.Default,FontWeight.SemiBold,17.sp,lineHeight=23.sp),
 titleSmall=TextStyle(FontFamily.Default,FontWeight.SemiBold,15.sp,lineHeight=20.sp),
 bodyLarge=TextStyle(FontFamily.Default,FontWeight.Normal,16.sp,lineHeight=24.sp),
 bodyMedium=TextStyle(FontFamily.Default,FontWeight.Normal,14.sp,lineHeight=20.sp),
 bodySmall=TextStyle(FontFamily.Default,FontWeight.Normal,12.sp,lineHeight=17.sp),
 labelLarge=TextStyle(FontFamily.Default,FontWeight.SemiBold,14.sp,lineHeight=20.sp),
 labelMedium=TextStyle(FontFamily.Default,FontWeight.Medium,12.sp,lineHeight=16.sp)
)