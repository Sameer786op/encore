import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions { jvmTarget.set(JvmTarget.JVM_17) }
}

dependencies {
    api(project(":core"))
    // for its way of waiting for an answer
    implementation(project(":youtube"))
    api(libs.okhttp)
    api(libs.coroutines.core)
    testImplementation(libs.junit)
    testImplementation(kotlin("test"))
    testImplementation(libs.coroutines.test)
}

tasks.test {
    // the live checks ask the real Audius, directory and stations; they run only when asked: -Plive
    systemProperty("vyse.live", project.hasProperty("live").toString())
    testLogging { events("failed"); showStandardStreams = project.hasProperty("live") }
}
