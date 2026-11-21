// The Android app is only a full-screen window onto the web POS: every screen,
// the data and the ERP stock link are the website's. Updates go live when the
// website is deployed; rebuild this only to change the name, icon or version.
plugins {
    id("com.android.application")
}

val host: String = (findProperty("rsposHost") as String?)?.trim().takeUnless { it.isNullOrEmpty() } ?: "rs-pos-sls.web.app"
require(Regex("^[a-z0-9.-]+\\.[a-z]{2,}$").matches(host)) { "rsposHost must be a host name like pos.yourshop.my" }

android {
    namespace = "com.rspos.pos"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.rspos.pos"
        minSdk = 24
        targetSdk = 34
        versionCode = (findProperty("versionCode") as String?)?.toIntOrNull() ?: 1
        versionName = (findProperty("versionName") as String?) ?: "1.0.0"
        manifestPlaceholders["hostName"] = host
        manifestPlaceholders["launchUrl"] = "https://$host/"
        // Digital Asset Links: the site's /.well-known/assetlinks.json names this app.
        resValue("string", "asset_statements",
            "[{\\\"relation\\\": [\\\"delegate_permission/common.handle_all_urls\\\"], \\\"target\\\": {\\\"namespace\\\": \\\"web\\\", \\\"site\\\": \\\"https://$host\\\"}}]")
    }

    // Release signing from the environment (GitHub secrets in CI); without it
    // only the debug build is made.
    val ks = System.getenv("RSPOS_KEYSTORE_FILE")
    signingConfigs {
        if (!ks.isNullOrEmpty()) create("release") {
            storeFile = file(ks)
            storePassword = System.getenv("RSPOS_KEYSTORE_PASSWORD")
            keyAlias = System.getenv("RSPOS_KEY_ALIAS")
            keyPassword = System.getenv("RSPOS_KEY_PASSWORD")
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (!ks.isNullOrEmpty()) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.5.0")
}
