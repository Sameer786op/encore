import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

// The phone app carries the desktop app's version number, so a release names both the same.
val desktopVersion: String = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
    .find(rootProject.file("../package.json").readText())!!.groupValues[1]
val versionNumbers = desktopVersion.split(".").map { part -> part.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }

// The release key lives outside the repo (see the Android plan); without it, builds fall back to the debug key.
val signing = Properties().apply {
    val file = File(System.getProperty("user.home"), ".vyse-android/keystore.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

// The Google client ID for signing in, from an untracked file; without it nothing of the sign-in shows.
val localSettings = Properties().apply {
    val file = rootProject.file("../.env.local")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "app.encore.player"
    compileSdk = 37

    defaultConfig {
        applicationId = "app.encore.player"
        minSdk = 26
        targetSdk = 37
        versionCode = versionNumbers[0] * 10_000 + versionNumbers[1] * 100 + versionNumbers[2]
        versionName = desktopVersion
        buildConfigField("String", "GOOGLE_CLIENT_ID", "\"${localSettings.getProperty("ANDROID_GOOGLE_WEB_CLIENT_ID", "").trim()}\"")
    }

    signingConfigs {
        if (signing.getProperty("storeFile") != null) {
            create("vyse") {
                storeFile = file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("vyse") ?: signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/versions/9/OSGI-INF/MANIFEST.MF", "DebugProbesKt.bin")
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    lint {
        // Media3's "unstable" parts are used on purpose, pinned to one version
        disable += "UnsafeOptInUsageError"
    }
}

/** the privacy policy and the terms go into the app as they are in the project, so there's one text of each */
abstract class PolicyTexts : DefaultTask() {
    @get:InputFiles
    @get:PathSensitive(PathSensitivity.NAME_ONLY)
    abstract val texts: ConfigurableFileCollection

    @get:OutputDirectory
    abstract val folder: DirectoryProperty

    @TaskAction
    fun copy() {
        val out = folder.get().asFile
        for (text in texts) text.copyTo(File(out, text.name), overwrite = true)
    }
}

val policyTexts = tasks.register<PolicyTexts>("policyTexts") { texts.from(rootProject.file("../PRIVACY.md"), rootProject.file("../TERMS.md")) }
androidComponents.onVariants { variant -> variant.sources.assets?.addGeneratedSourceDirectory(policyTexts, PolicyTexts::folder) }

dependencies {
    implementation(project(":youtube"))
    implementation(project(":sources"))
    implementation(libs.coroutines.android)

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.datastore.preferences)
    implementation(libs.androidx.palette)
    implementation(libs.androidx.profileinstaller)

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.ui.graphics)
    implementation(libs.compose.foundation)
    implementation(libs.compose.animation)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    debugImplementation(libs.compose.ui.tooling)

    // YouTube's player script, for Premium sound, runs in the sandbox Android has for that
    implementation(libs.androidx.javascriptengine)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.session)
    implementation(libs.media3.datasource.okhttp)

    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play)
    implementation(libs.google.identity)

    implementation(libs.coil.compose)
    implementation(libs.coil.network.okhttp)

    testImplementation(libs.junit)
    testImplementation(kotlin("test"))
}
