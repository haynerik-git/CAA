import java.net.URI
import java.util.Properties

plugins {
    id("com.android.application")
}

// Réglages : android/caa.properties (voir caa.properties.example), ou -Pcaa.url=… en ligne de commande.
val props = Properties().apply {
    rootProject.file("caa.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) }
}
fun cfg(key: String, default: String? = null): String? =
    (project.findProperty(key) as String?) ?: props.getProperty(key) ?: default

val url = cfg("caa.url") ?: throw GradleException("Adresse du serveur manquante : caa.url=https://… dans android/caa.properties")
val host: String = URI(url).host ?: throw GradleException("caa.url doit être une adresse complète, ex. https://caa.exemple.fr")
if (!url.startsWith("https://")) throw GradleException("caa.url doit commencer par https:// (obligatoire pour une application Android de ce type)")

android {
    namespace = "fr.caaloui.twa"
    compileSdk = 36

    defaultConfig {
        applicationId = cfg("caa.appId", "fr.caaloui.app")
        minSdk = 24 // Android 7 ou plus (exigé par androidbrowserhelper)
        targetSdk = 35
        versionCode = cfg("caa.versionCode", "1")!!.toInt()
        versionName = cfg("caa.versionName", "1.0")

        resValue("string", "appName", cfg("caa.name", "CAA Loui")!!)
        resValue("string", "launchUrl", url)
        // Lien avec le site : le serveur doit publier /.well-known/assetlinks.json (voir README)
        resValue(
            "string", "assetStatements",
            "[{ \\\"relation\\\": [\\\"delegate_permission/common.handle_all_urls\\\"], " +
                "\\\"target\\\": {\\\"namespace\\\": \\\"web\\\", \\\"site\\\": \\\"https://$host\\\"}}]",
        )
        manifestPlaceholders["hostName"] = host
    }

    val keystore = cfg("caa.keystore")
    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = rootProject.file(keystore)
                storePassword = cfg("caa.storePassword")
                keyAlias = cfg("caa.keyAlias", "caa")
                keyPassword = cfg("caa.keyPassword")
            }
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // Trusted Web Activity : ouvre le site en plein écran avec le moteur de Chrome
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
