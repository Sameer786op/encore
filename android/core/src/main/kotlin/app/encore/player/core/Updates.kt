package app.encore.player.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

// New versions of the Android app, as GitHub lists them. A release can be for Windows only, so the newest one with an
// Android file in it is what counts.

/** [file] is the app itself, to download; [page] is what changed */
data class AppRelease(val version: String, val file: String, val page: String)

private fun numbers(version: String) = version.removePrefix("v").substringBefore('-').split('.').map { it.toIntOrNull() ?: 0 }

fun isNewer(version: String, than: String): Boolean {
    val a = numbers(version)
    val b = numbers(than)
    for (i in 0 until maxOf(a.size, b.size)) {
        val difference = a.getOrElse(i) { 0 } - b.getOrElse(i) { 0 }
        if (difference != 0) return difference > 0
    }
    return false
}

/** the newest release with an Android app in it, from GitHub's list of releases */
fun newestRelease(json: String): AppRelease? = (Json.parseToJsonElement(json) as? JsonArray).orEmpty().filterIsInstance<JsonObject>().mapNotNull { release ->
    fun text(of: JsonObject, key: String) = (of[key]?.jsonPrimitive)?.contentOrNull
    fun yes(key: String) = release[key]?.jsonPrimitive?.booleanOrNull == true
    if (yes("draft") || yes("prerelease")) return@mapNotNull null
    val tag = text(release, "tag_name") ?: return@mapNotNull null
    val file = (release["assets"] as? JsonArray).orEmpty().filterIsInstance<JsonObject>().firstOrNull { text(it, "name")?.endsWith(".apk") == true } ?: return@mapNotNull null
    val address = text(file, "browser_download_url")?.takeIf { it.startsWith("https://github.com/") } ?: return@mapNotNull null
    AppRelease(tag.removePrefix("v"), address, text(release, "html_url") ?: RELEASES)
}.reduceOrNull { best, next -> if (isNewer(next.version, best.version)) next else best }
