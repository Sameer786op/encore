package app.encore.player.youtube

import app.encore.player.core.ArtistRef
import app.encore.player.core.Track
import app.encore.player.core.youtubeTrack
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.UUID

// YouTube Music sign-in and library, after the desktop app's `accounts/google.ts` and
// `accounts/youtube.ts` and the iPhone's Account.swift. You connect through Google's own "sign in on a
// TV" page: its link carries the code, so you only pick your account there. No password passes through
// the app. YouTube takes this sign-in only from its TV app, so the library is read the way a TV reads
// it. Nothing is baked in: the TV app's public client id is read from YouTube's TV page each time, as
// youtubei.js does.

private const val COBALT = "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version"

/** Google no longer takes the sign-in: it was removed from the Google account, or the password changed */
class SignedOutException(message: String) : Exception(message)

/** the TV app's id at Google, read from YouTube's TV page */
@Serializable
data class TvClient(val id: String, val secret: String)

/** what's kept between runs, encrypted: never shown, never logged */
@Serializable
class TvTokens(val accessToken: String, val refreshToken: String, val expiresAt: Long, val client: TvClient)

/** a code to approve at Google's page */
class DeviceCode(val deviceCode: String, val userCode: String, val page: String, val intervalMs: Long, val expiresInMs: Long) {
    /** Google's page fills the code in by itself when the link brings it, so there's nothing to copy or type */
    val link: String get() = page.toHttpUrl().newBuilder().setQueryParameter("user_code", userCode).build().toString()
}

sealed interface DeviceAnswer {
    data object Pending : DeviceAnswer
    /** Google asks to poll less often */
    data object SlowDown : DeviceAnswer
    /** the code ran out before it was approved */
    data object Expired : DeviceAnswer
    /** turned down on Google's page */
    data object Refused : DeviceAnswer
    class SignedIn(val tokens: TvTokens) : DeviceAnswer
}

class TvSignIn(private val http: OkHttpClient, private val clock: () -> Long = System::currentTimeMillis) {
    /** the TV app's public client id and secret, from the script YouTube's TV page loads */
    suspend fun client(): TvClient {
        val page = Request.Builder().url("https://www.youtube.com/tv")
            .header("user-agent", COBALT).header("referer", "https://www.youtube.com/tv").header("accept-language", "en-US").build()
        val script = scriptAddress(text(page)) ?: throw YouTubeException("YouTube's TV page has changed")
        val address = "https://www.youtube.com".toHttpUrl().resolve(script) ?: throw YouTubeException("YouTube's TV page has changed")
        return clientIn(text(Request.Builder().url(address).build())) ?: throw YouTubeException("YouTube's TV script has changed")
    }

    /** asks Google for a code to show */
    suspend fun deviceCode(client: TvClient): DeviceCode {
        val answer = post(
            "https://www.youtube.com/o/oauth2/device/code",
            jsonOf(
                "client_id" to client.id,
                "scope" to "http://gdata.youtube.com https://www.googleapis.com/auth/youtube-paid-content",
                "device_id" to UUID.randomUUID().toString(),
                "device_model" to "ytlr::",
            ),
        ).second
        return DeviceCode(
            deviceCode = answer.at("device_code").str() ?: throw YouTubeException("Google didn't give a code"),
            userCode = answer.at("user_code").str() ?: throw YouTubeException("Google didn't give a code"),
            page = answer.at("verification_url").str() ?: "https://www.google.com/device",
            intervalMs = ((answer.at("interval").num() ?: 5.0).coerceAtLeast(1.0) * 1000).toLong(),
            expiresInMs = ((answer.at("expires_in").num() ?: 1800.0) * 1000).toLong(),
        )
    }

    /** whether the code was approved yet; a dropped connection counts as not yet */
    suspend fun poll(client: TvClient, code: DeviceCode): DeviceAnswer {
        val body = jsonOf("client_id" to client.id, "client_secret" to client.secret, "code" to code.deviceCode, "grant_type" to DEVICE_GRANT)
        val answer = try {
            post(TOKENS, body).second
        } catch (e: IOException) {
            return DeviceAnswer.Pending
        }
        return deviceAnswer(answer, client, clock())
    }

    /** a fresh access token (Google gives one for an hour); SignedOutException once Google stops taking the sign-in */
    suspend fun refresh(tokens: TvTokens): TvTokens {
        val (status, answer) = post(
            TOKENS,
            jsonOf("client_id" to tokens.client.id, "client_secret" to tokens.client.secret, "refresh_token" to tokens.refreshToken, "grant_type" to "refresh_token"),
        )
        if (status in 400..499) throw SignedOutException("Google no longer takes the sign-in")
        val access = answer.at("access_token").str() ?: throw YouTubeException("Google answered $status", status)
        return TvTokens(access, tokens.refreshToken, clock() + ((answer.at("expires_in").num() ?: 3600.0) * 1000).toLong(), tokens.client)
    }

    private suspend fun text(request: Request): String = http.newCall(request).await().use { response ->
        if (!response.isSuccessful) throw YouTubeException("YouTube answered ${response.code}", response.code)
        withContext(Dispatchers.IO) { response.body.string() }
    }

    /** the status and the answer, whatever the status: Google puts what went wrong in the answer */
    private suspend fun post(url: String, body: JsonObject): Pair<Int, JsonElement?> {
        val request = Request.Builder().url(url).post(body.toString().toRequestBody("application/json".toMediaType())).build()
        return http.newCall(request).await().use { response ->
            val text = withContext(Dispatchers.IO) { response.body.string() }
            response.code to runCatching { lenientJson.parseToJsonElement(text) }.getOrNull()
        }
    }

    internal companion object {
        const val TOKENS = "https://www.youtube.com/o/oauth2/token"
        const val DEVICE_GRANT = "http://oauth.net/grant_type/device/1.0"
        private val SCRIPT = Regex("<script\\s+id=\"base-js\"\\s+src=\"([^\"]+)\"[^>]*></script>")
        private val CLIENT = Regex("clientId:\"([^\"]+)\",[^\"]*?:\"([^\"]+)\"")

        /** the TV script's address on YouTube's TV page */
        fun scriptAddress(html: String): String? = SCRIPT.find(html)?.groupValues?.get(1)

        /** the client id and secret in the TV script */
        fun clientIn(script: String): TvClient? = CLIENT.find(script)?.let { TvClient(it.groupValues[1], it.groupValues[2]) }

        fun deviceAnswer(answer: JsonElement?, client: TvClient, now: Long): DeviceAnswer {
            if (answer == null) return DeviceAnswer.Pending
            when (answer.at("error").str()) {
                null -> Unit
                "authorization_pending" -> return DeviceAnswer.Pending
                "slow_down" -> return DeviceAnswer.SlowDown
                "expired_token" -> return DeviceAnswer.Expired
                else -> return DeviceAnswer.Refused
            }
            val access = answer.at("access_token").str() ?: return DeviceAnswer.Refused
            val refresh = answer.at("refresh_token").str() ?: return DeviceAnswer.Refused
            return DeviceAnswer.SignedIn(TvTokens(access, refresh, now + ((answer.at("expires_in").num() ?: 3600.0) * 1000).toLong(), client))
        }
    }
}

// ---- the library, read the way YouTube's TV app reads it ----

/** a playlist of the account's */
data class AccountPlaylist(
    val remoteId: String,
    val name: String,
    val liked: Boolean,
    /** changes when the playlist does, as far as the TV pages can tell */
    val version: String,
)

private const val LIKED_MUSIC = "LM"
/** YouTube's own lists that aren't music: liked videos (Liked Music has the songs), Watch later, saved Shorts, Sounds */
private val SKIPPED = setOf("LL", "WL", "YS", "SS")
/** the TV pages say when a playlist changed only roughly ("Updated today"), so each one is read again at least this often */
private const val REREAD_MS = 3 * 60 * 60 * 1000L
private const val MAX_PAGES = 400

/** the text of a TV page's text field */
private fun tvText(value: JsonElement?): String =
    value.str() ?: value.at("simpleText").str() ?: value.list("runs").takeIf { it.isNotEmpty() }?.joinToString("") { it.at("text").str() ?: "" } ?: value.at("content").str() ?: ""

/** every [key] object under [node], not looking inside the ones found */
private fun tvAll(node: JsonElement?, key: String): List<JsonElement> {
    val out = ArrayList<JsonElement>()
    fun walk(at: JsonElement) {
        when (at) {
            is JsonObject -> for ((k, value) in at) if (k == key) out += value else walk(value)
            is JsonArray -> at.forEach(::walk)
            else -> Unit
        }
    }
    node?.let(::walk)
    return out
}

/** a tile's lines of small print under its title */
private fun tileLines(tile: JsonElement): List<String> =
    tile.list("metadata", "tileMetadataRenderer", "lines").map { line -> line.list("lineRenderer", "items").joinToString("") { tvText(it.at("lineItemRenderer", "text")) } }

private fun tileTitle(tile: JsonElement): String = tvText(tile.at("metadata", "tileMetadataRenderer", "title")).trim()

/** the label on a tile's picture: a song's length, or a playlist's number of videos */
private fun tileBadge(tile: JsonElement): String = tvAll(tile.at("header"), "thumbnailOverlayTimeStatusRenderer").firstOrNull()?.let { tvText(it.at("text")) } ?: ""

private val LENGTH = Regex("\\d+(?::\\d{1,2}){1,2}")

/** "3:05" or "1:02:03" in milliseconds */
internal fun badgeMs(badge: String): Long = badge.trim().takeIf { LENGTH.matches(it) }?.split(':')?.fold(0L) { sum, part -> sum * 60 + part.toLong() }?.times(1000) ?: 0

private val BETWEEN_NAMES = Regex("\\s*,\\s*&\\s*|\\s*,\\s*|\\s+&\\s+")

/** "A, B, & C" or "A & B" as names */
internal fun tvArtists(line: String): List<String> = line.split(BETWEEN_NAMES).map { it.trim() }.filter { it.isNotEmpty() }

private val TV_TOPIC = Regex("\\s+-\\s+Topic$")
private val SONG_LINE = Regex("^Song\\b")
private val UPLOAD_TITLE = Regex("(.+?)\\s+[-–]\\s+(.+)")
private val VIDEO = Regex("[\\w-]{11}")

/** YouTube's TV app has begun to put how often and how long ago a video was watched on the artist's own line: "TXM  846K  1mo ago" */
private val WATCHED = Regex("[\\s•·|\\u2000-\\u206f]+[\\d.,]+\\s?[KMB]?(?:\\s?views?(?:[\\s•·|\\u2000-\\u206f]+\\d+\\s?[a-z]+ ago)?|[\\s•·|\\u2000-\\u206f]+\\d+\\s?[a-z]+ ago)$", RegexOption.IGNORE_CASE)

/** what a tile's line says of who made the video */
internal fun madeBy(line: String): String = line.replace(WATCHED, "").replace(TV_TOPIC, "")

/** a video tile as a song, ready to play; [music] when YouTube already counts it as music (everything in Liked Music) */
internal fun songFromTile(tile: JsonElement, music: Boolean = false): Track? {
    if (tile.at("contentType").str() != "TILE_CONTENT_TYPE_VIDEO") return null
    val videoId = (tile.at("onSelectCommand", "watchEndpoint", "videoId").str() ?: tile.at("contentId").str())?.takeIf { VIDEO.matches(it) } ?: return null
    var title = tileTitle(tile).ifEmpty { return null }
    val lines = tileLines(tile)
    var artists = tvArtists(madeBy(lines.firstOrNull() ?: ""))
    // music uploaded by someone other than the artist is usually called "Artist - Title"; songs YouTube knows as
    // music already name the artist, and outside music a dash means anything ("Lecture 1 - …")
    if (music && !SONG_LINE.containsMatchIn(lines.getOrNull(1) ?: "")) UPLOAD_TITLE.matchEntire(title)?.let {
        artists = tvArtists(it.groupValues[1])
        title = it.groupValues[2].trim()
    }
    val artwork = tvAll(tile.at("header"), "thumbnails").firstOrNull().list().lastOrNull().at("url").str()
    return youtubeTrack(videoId, title, artists.map { ArtistRef(name = it) }, durationMs = badgeMs(tileBadge(tile)), artwork = artwork)
}

/** the account's playlists: Liked Music first, then the ones on the TV's playlists page */
internal fun accountPlaylists(liked: JsonElement, tiles: List<JsonElement>, round: Long): List<AccountPlaylist> {
    // Liked Music isn't among the playlists; its newest songs come first, so they tell when it changed
    val newest = tvAll(liked.at("contents"), "tileRenderer").take(15).mapNotNull { it.at("contentId").str() }.joinToString(",")
    val out = LinkedHashMap<String, AccountPlaylist>()
    out[LIKED_MUSIC] = AccountPlaylist(LIKED_MUSIC, "Liked Music", true, "$newest|$round")
    for (tile in tiles) {
        val id = tile.at("contentId").str() ?: continue
        if (tile.at("contentType").str() != "TILE_CONTENT_TYPE_PLAYLIST" || id in SKIPPED || id.startsWith("RD") || id in out) continue
        val name = tileTitle(tile)
        if (name.isNotEmpty()) out[id] = AccountPlaylist(id, name, false, (listOf(tileBadge(tile)) + tileLines(tile) + "$round").joinToString("|"))
    }
    return out.values.toList()
}

/**
 * Reads a YouTube library with the account's TV sign-in. Its songs are YouTube videos already, so
 * nothing needs matching. [token] gives a fresh access token, or throws [SignedOutException].
 */
class AccountLibrary(private val api: InnerTube, private val clock: () -> Long = System::currentTimeMillis, private val token: suspend () -> String) {
    /** Liked Music's first page, already read to tell whether it changed */
    private var likedFirstPage: JsonElement? = null

    private suspend fun call(endpoint: String, body: JsonObject): JsonElement = try {
        api.call(endpoint, body, ClientProfile.Tv, token())
    } catch (e: YouTubeException) {
        if (e.status == 401 || e.status == 403) throw SignedOutException("YouTube no longer takes the sign-in") else throw e
    }

    /** every tile of a page, across its "more" pages */
    private suspend fun tiles(browseId: String, first: JsonElement? = null): List<JsonElement> {
        var page = first ?: call("browse", jsonOf("browseId" to browseId))
        val tiles = LinkedHashMap<String, JsonElement>()
        fun take(from: JsonElement?): Int {
            val before = tiles.size
            for (tile in tvAll(from, "tileRenderer")) tiles.putIfAbsent(tile.at("contentId").str() ?: continue, tile)
            return tiles.size - before
        }
        // a playlist can hold a song twice; a copy keeps it once, as the TV's own list of tiles can't tell them apart
        take(page.at("contents"))
        repeat(MAX_PAGES - 1) {
            val next = tvAll(page, "nextContinuationData").firstOrNull().at("continuation").str() ?: return tiles.values.toList()
            page = call("browse", jsonOf("continuation" to next))
            // some pages hand back the same tiles again instead of ending
            if (take(page.at("continuationContents") ?: page.at("onResponseReceivedActions") ?: page) == 0) return tiles.values.toList()
        }
        return tiles.values.toList()
    }

    /** the account's name, for show; null when it can't be read */
    suspend fun whoAmI(): String? = try {
        val accounts = tvAll(call("account/accounts_list", jsonOf()), "accountItem")
        tvText((accounts.firstOrNull { it.at("isSelected").bool() == true } ?: accounts.firstOrNull()).at("accountName")).trim().ifEmpty { null }
    } catch (e: YouTubeException) {
        // reading the library tells whether the sign-in still works
        null
    }

    suspend fun playlists(): List<AccountPlaylist> {
        val liked = call("browse", jsonOf("browseId" to "VL$LIKED_MUSIC"))
        likedFirstPage = liked
        return accountPlaylists(liked, tiles("FEplaylist_aggregation"), clock() / REREAD_MS)
    }

    suspend fun songs(list: AccountPlaylist): List<Track> {
        // only music goes in Liked Music, YouTube decides; other playlists can hold anything
        val music = list.remoteId == LIKED_MUSIC
        val first = likedFirstPage.takeIf { music }
        if (music) likedFirstPage = null
        return tiles("VL${list.remoteId}", first).mapNotNull { songFromTile(it, music) }
    }

    /** the channels the account subscribes to, by name */
    suspend fun channels(): List<String> = try {
        tiles("FEchannels").filter { it.at("contentType").str() == "TILE_CONTENT_TYPE_CHANNEL" }.map { tileTitle(it).replace(TV_TOPIC, "").trim() }.filter { it.isNotEmpty() }
    } catch (e: CancellationException) {
        throw e
    } catch (e: YouTubeException) {
        emptyList()
    }
}
