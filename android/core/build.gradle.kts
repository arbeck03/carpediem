plugins {
    alias(libs.plugins.android.library)
}

val cdmmServerUrl = providers.gradleProperty("cdmmServerUrl").orElse("https://cdmm.example.org")

android {
    buildFeatures {
        buildConfig = true
    }
    namespace = "app.cdmm.client.core"
    compileSdk = 37
    defaultConfig {
        minSdk = 26
        val serverUrl = cdmmServerUrl.get().trimEnd('/')
        require(serverUrl.matches(Regex("https://[a-zA-Z0-9.-]+(:[0-9]+)?"))) {
            "Set cdmmServerUrl to an HTTPS origin."
        }
        buildConfigField("String", "CDMM_SERVER_URL", "\"$serverUrl\"")
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    api(libs.androidx.core.ktx)
    api(libs.work.runtime)
}
