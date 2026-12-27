import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.noven.novex"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.noven.novex"
        minSdk = 26
        targetSdk = 35
        versionCode = 350
        versionName = "0.3.50"
    }

    for (variant in listOf("debug", "release")) {
        sourceSets.getByName(variant).assets.srcDir(layout.buildDirectory.dir("generated/notices/$variant"))
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.activity:activity:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}

apply(from = "native-notices.gradle.kts")
