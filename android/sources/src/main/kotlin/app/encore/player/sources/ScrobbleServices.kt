package app.encore.player.sources

import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.cleanArtistName
import app.encore.player.core.splitArtists
import app.encore.player.youtube.await
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import okhttp3.FormBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.security.MessageDigest

// The two services that keep a record of what you play, ListenBrainz and Last.fm: the desktop's `main/scrobble/clients.ts`.

/** one play, as the services want it */
@Serializable
data class Scrobble(
    /** the first artist, on its own */
    val artist: String,
    /** every credited artist, for services that keep them all */
    val artists: String,
    val track: String,
    val album: String? = null,
    val durationMs: Long = 0,
    /** seconds since 1970 when the song started */
    val timestamp: Long,
    val url: String? = null,
)

fun scrobbleOf(track: Track, startedAt: Long): Scrobble {
    val artists = track.artists.map { cleanArtistName(it.name) }.filter { it.isNotEmpty() }
    return Scrobble(
        artist = artists.firstOrNull()?.let(::splitArtists)?.firstOrNull() ?: "Unknown artist",
        artists = artists.joinToString(", ").ifEmpty { "Unknown artist" },
        track = track.title,
        album = track.album?.title,
        durationMs = track.durationMs.coerceAtLeast(0),
        timestamp = startedAt / 1000,
        url = when (track.source) {
            TrackSource.YouTube -> "https://music.youtube.com/watch?v=${track.sourceId}"
            TrackSource.Audius -> track.link
            else -> null
        },
    )
}

/** the service said no for good (a bad key or token): trying again won't help. [code] is Last.fm's own number for why */
class ScrobbleRefused(message: String, val code: Int? = null) : Exception(message)

/** worth trying again later; so is an [IOException] */
class ScrobbleBusy(message: String) : Exception(message)

private const val PLAYER = "Vyse Music"

class ListenBrainz(private val http: OkHttpClient, private val version: String, private val base: String = "https://api.listenbrainz.org") {
    /** whose token this is */
    suspend fun whoseToken(token: String): String {
        val request = Request.Builder().url("$base/1/validate-token").header("Authorization", "Token $token").build()
        return http.newCall(request).await().use { response ->
            val body = read(response.body.string())
            if (response.code >= 500) throw ScrobbleBusy("ListenBrainz answered ${response.code}")
            body["user_name"].text?.takeIf { response.isSuccessful && body["valid"].truth == true && it.isNotEmpty() } ?: throw ScrobbleRefused(body["message"].text ?: "That token wasn’t accepted")
        }
    }

    suspend fun submit(token: String, kind: String, plays: List<Scrobble>) {
        val body = buildJsonObject {
            put("listen_type", kind)
            put("payload", buildJsonArray { for (play in plays) add(payload(play, withTime = kind != NOW)) })
        }
        val request = Request.Builder().url("$base/1/submit-listens").header("Authorization", "Token $token").post(body.toString().toRequestBody("application/json".toMediaType())).build()
        http.newCall(request).await().use { response ->
            if (response.isSuccessful) return
            val message = read(response.body.string())["error"].text ?: "ListenBrainz answered ${response.code}"
            throw when {
                response.code == 401 -> ScrobbleRefused(message)
                response.code == 429 || response.code >= 500 -> ScrobbleBusy(message)
                // anything else is something about these plays
                else -> IllegalStateException(message)
            }
        }
    }

    private fun payload(play: Scrobble, withTime: Boolean): JsonObject = buildJsonObject {
        if (withTime) put("listened_at", play.timestamp)
        putJsonObject("track_metadata") {
            put("artist_name", play.artists)
            put("track_name", play.track)
            play.album?.let { put("release_name", it) }
            putJsonObject("additional_info") {
                if (play.durationMs > 0) put("duration_ms", play.durationMs)
                play.url?.let {
                    put("origin_url", it)
                    if ("music.youtube.com" in it) put("music_service", "music.youtube.com")
                }
                put("media_player", PLAYER)
                put("submission_client", PLAYER)
                put("submission_client_version", version)
            }
        }
    }

    companion object {
        const val NOW = "playing_now"
    }
}

/** the person's own API key for Last.fm: it gives every app one of its own */
@Serializable
data class LastfmKeys(val apiKey: String, val secret: String)

/** requests are signed with the MD5 of their sorted parameters and the secret */
fun lastfmSignature(parameters: Map<String, String>, secret: String): String {
    val text = parameters.filterKeys { it != "format" && it != "callback" }.toSortedMap().entries.joinToString("") { it.key + it.value } + secret
    return MessageDigest.getInstance("MD5").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
}

class Lastfm(private val http: OkHttpClient, private val base: String = "https://ws.audioscrobbler.com/2.0/", private val approve: String = "https://www.last.fm/api/auth/") {
    private suspend fun call(method: String, parameters: Map<String, String>, keys: LastfmKeys, post: Boolean = false): JsonElement? {
        val all = parameters + mapOf("method" to method, "api_key" to keys.apiKey)
        val signed = all + mapOf("api_sig" to lastfmSignature(all, keys.secret), "format" to "json")
        val request = Request.Builder()
        if (post) request.url(base).post(FormBody.Builder().apply { for ((key, value) in signed) add(key, value) }.build())
        else request.url(base.toHttpUrl().newBuilder().apply { for ((key, value) in signed) addQueryParameter(key, value) }.build())
        return http.newCall(request.build()).await().use { response ->
            val body = read(response.body.string())
            val code = body["error"].number?.toInt()
            if (code != null) {
                val message = body["message"].text ?: "Last.fm said no"
                throw if (code in REFUSED) ScrobbleRefused(message, code) else if (code in BUSY) ScrobbleBusy(message) else IllegalStateException(message)
            }
            if (!response.isSuccessful) throw ScrobbleBusy("Last.fm answered ${response.code}")
            body
        }
    }

    suspend fun token(keys: LastfmKeys): String = call("auth.getToken", emptyMap(), keys)["token"].text ?: throw ScrobbleBusy("Last.fm didn’t answer as it should")

    /** the page where the person lets the app in */
    fun approvalPage(keys: LastfmKeys, token: String): String = approve.toHttpUrl().newBuilder().addQueryParameter("api_key", keys.apiKey).addQueryParameter("token", token).build().toString()

    /** who let the app in, and the key for sending their plays; refused with [NOT_YET] until they have */
    suspend fun session(keys: LastfmKeys, token: String): Pair<String, String> {
        val session = call("auth.getSession", mapOf("token" to token), keys)["session"]
        return (session["name"].text ?: throw ScrobbleBusy("Last.fm didn’t answer as it should")) to (session["key"].text ?: throw ScrobbleBusy("Last.fm didn’t answer as it should"))
    }

    suspend fun nowPlaying(keys: LastfmKeys, session: String, play: Scrobble) {
        call("track.updateNowPlaying", buildMap {
            put("artist", play.artist)
            put("track", play.track)
            play.album?.let { put("album", it) }
            if (play.durationMs > 0) put("duration", "${play.durationMs / 1000}")
            put("sk", session)
        }, keys, post = true)
    }

    suspend fun scrobble(keys: LastfmKeys, session: String, plays: List<Scrobble>) {
        call("track.scrobble", buildMap {
            put("sk", session)
            plays.forEachIndexed { i, play ->
                put("artist[$i]", play.artist)
                put("track[$i]", play.track)
                put("timestamp[$i]", "${play.timestamp}")
                play.album?.let { put("album[$i]", it) }
                if (play.durationMs > 0) put("duration[$i]", "${play.durationMs / 1000}")
            }
        }, keys, post = true)
    }

    companion object {
        /** "this token has not been authorized", yet */
        const val NOT_YET = 14
        /** the key or the session is no good */
        private val REFUSED = setOf(4, 9, 10, 14, 15, 26)
        private val BUSY = setOf(8, 11, 16, 29)
    }
}

private fun read(text: String): JsonElement? = runCatching { loose.parseToJsonElement(text) }.getOrNull()
