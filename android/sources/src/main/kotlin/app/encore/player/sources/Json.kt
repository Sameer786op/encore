package app.encore.player.sources

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

// Reading loose JSON: what isn't there, or isn't what it should be, is null.

internal val loose = Json { ignoreUnknownKeys = true; isLenient = true }

internal operator fun JsonElement?.get(key: String): JsonElement? = (this as? JsonObject)?.get(key)
internal val JsonElement?.text: String? get() = (this as? JsonPrimitive)?.takeIf { it.isString }?.content
internal val JsonElement?.number: Double? get() = (this as? JsonPrimitive)?.doubleOrNull
internal val JsonElement?.truth: Boolean? get() = (this as? JsonPrimitive)?.booleanOrNull
internal val JsonElement?.items: List<JsonElement> get() = (this as? JsonArray).orEmpty()
