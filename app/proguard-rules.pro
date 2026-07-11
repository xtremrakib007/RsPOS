# Add project specific ProGuard rules here.
-keepattributes *Annotation*
-keep class com.rspos.data.local.entity.** { *; }
-keep class com.rspos.domain.model.** { *; }

# Firebase
-keepattributes Signature
-keepattributes *Annotation*
-keep class com.google.firebase.** { *; }

# Hilt
-keep class dagger.hilt.** { *; }
-keep class javax.inject.** { *; }
