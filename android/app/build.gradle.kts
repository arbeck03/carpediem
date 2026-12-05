plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

val previewServer = providers.gradleProperty("cdmmPreviewServer").orNull

android {
    namespace = "app.cdmm.client"
    compileSdk = 37
    defaultConfig {
        applicationId = "app.cdmm.client"
        if (previewServer != null) applicationIdSuffix = ".preview"
        manifestPlaceholders["cdmmLabel"] = if (previewServer == null) "CDMM" else "CDMM Debug"
        manifestPlaceholders["cdmmPreviewEnabled"] = (previewServer != null).toString()
        resValue("string", "cdmm_preview_server", previewServer.orEmpty())
        minSdk = 26
        targetSdk = 36
        versionCode = (project.findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = (project.findProperty("versionName") as String?) ?: "0.1"
    }
    signingConfigs {
        // CI passes the release key in env; local builds fall back to debug signing.
        System.getenv("CDMM_KEYSTORE")?.let { path ->
            create("release") {
                storeFile = file(path)
                storePassword = System.getenv("CDMM_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("CDMM_KEY_ALIAS") ?: "cdmm"
                keyPassword = System.getenv("CDMM_KEY_PASSWORD") ?: System.getenv("CDMM_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    buildFeatures {
        compose = true
        resValues = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(project(":core"))
    implementation(libs.activity)
    implementation(libs.glance.appwidget)
    implementation(libs.glance.material3)
}
