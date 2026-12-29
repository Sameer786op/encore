package app.encore.player.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull
import java.net.URI
import java.net.URLDecoder

// Public playlist and album links, read without signing in to anything: the desktop app's
// `imports/links.ts`. Fetching the pages is the app's job; reading them is here, so it's tested.

enum class SpotifyKind { Playlist, Album, Track }
enum class AppleKind { Playlist, Album, Song }

enum class YouTubeKind {
    Playlist, Album, Video,
    /** made by YouTube as you listen, or someone's liked songs: neither can be read from a link */
    Mix, Liked,
}

sealed interface ParsedLink {
    data class Spotify(val kind: SpotifyKind, val id: String) : ParsedLink
    data class Apple(val kind: AppleKind, val url: String, val songId: String?) : ParsedLink
    data class YouTube(val kind: YouTubeKind, val id: String) : ParsedLink
}

data class LinkContents(
    val name: String,
    val tracks: List<SourceTrack>,
    /** shown on the import, e.g. when a service only shared part of a playlist */
    val note: String? = null,
)

/** something to tell the person, worded for them */
class LinkException(message: String) : Exception(message)

private val SPOTIFY_URI = Regex("\\bspotify:(playlist|album|track):([A-Za-z0-9]{22})\\b")
private val WEB_ADDRESS = Regex("https?://\\S+", RegexOption.IGNORE_CASE)
private val TRAILING = Regex("[)\\].,!?'\"»]+$")
private val SPOTIFY_ID = Regex("[A-Za-z0-9]{22}")
internal val VIDEO_ID = Regex("[\\w-]{11}")

/** the link in what was pasted, which is sometimes a whole message: "Check out this playlist on Spotify! https://…" */
fun findLink(raw: String): String {
    val text = raw.trim()
    SPOTIFY_URI.find(text)?.let { return it.value }
    WEB_ADDRESS.find(text)?.let { return it.value.replace(TRAILING, "") }
    return text
}

private inline fun <reified T : Enum<T>> kindOf(word: String): T? = enumValues<T>().firstOrNull { it.name.equals(word, ignoreCase = true) }

fun parseLink(raw: String): ParsedLink? {
    val text = findLink(raw)
    SPOTIFY_URI.matchEntire(text)?.let { return ParsedLink.Spotify(kindOf<SpotifyKind>(it.groupValues[1])!!, it.groupValues[2]) }
    val address = if (text.startsWith("http://", true) || text.startsWith("https://", true)) text else "https://$text"
    val uri = runCatching { URI(address) }.getOrNull() ?: return null
    val host = uri.host?.lowercase()?.removePrefix("www.")?.ifEmpty { null } ?: return null
    val path = (uri.path ?: "").split('/').filter { it.isNotEmpty() }
    val query = (uri.rawQuery ?: "").split('&').filter { '=' in it }.associate { it.substringBefore('=') to runCatching { URLDecoder.decode(it.substringAfter('='), "UTF-8") }.getOrDefault("") }

    when (host) {
        "open.spotify.com", "play.spotify.com" -> {
            // /intl-de/playlist/<id> and /embed/playlist/<id> both happen
            val at = path.indexOfFirst { word -> SpotifyKind.entries.any { it.name.lowercase() == word } }
            val id = path.getOrNull(at + 1)
            return if (at < 0 || id == null || !SPOTIFY_ID.matches(id)) null else ParsedLink.Spotify(kindOf<SpotifyKind>(path[at])!!, id)
        }
        "music.apple.com", "itunes.apple.com" -> {
            val kind = path.firstNotNullOfOrNull { word -> AppleKind.entries.firstOrNull { it.name.lowercase() == word } } ?: return null
            return ParsedLink.Apple(kind, address.replace(Regex("^http://", RegexOption.IGNORE_CASE), "https://"), if (kind == AppleKind.Album) query["i"] else null)
        }
        "music.youtube.com", "youtube.com", "m.youtube.com", "youtu.be" -> {
            val list = query["list"]?.ifEmpty { null }
            // Liked Music (LM) and liked videos (LL) only show to their owner
            if (list == "LM" || list == "LL") return ParsedLink.YouTube(YouTubeKind.Liked, list)
            // personal mixes (RD…) are made on the fly, not saved playlists, except YouTube Music's curated RDCLAK lists
            if (list != null && (!list.startsWith("RD") || list.startsWith("RDCLAK"))) return ParsedLink.YouTube(YouTubeKind.Playlist, list)
            if (path.firstOrNull() == "browse" && path.size > 1) {
                if (path[1].startsWith("MPREb_")) return ParsedLink.YouTube(YouTubeKind.Album, path[1])
                if (path[1].startsWith("VL")) return ParsedLink.YouTube(YouTubeKind.Playlist, path[1].drop(2))
            }
            val video = if (host == "youtu.be") path.firstOrNull() else query["v"]
            if (video != null && VIDEO_ID.matches(video)) return ParsedLink.YouTube(YouTubeKind.Video, video)
            return list?.let { ParsedLink.YouTube(YouTubeKind.Mix, it) }
        }
        else -> return null
    }
}

/** Spotify's share sheet sometimes gives a spotify.link short link; the page it leads to holds the full link */
fun isShortLink(link: String): Boolean = runCatching { URI(link).host?.lowercase() }.getOrNull() in setOf("spotify.link", "spotify.app.link", "spoti.fi")

private val FULL_SPOTIFY = Regex("https://open\\.spotify\\.com/(?:[\\w-]+/)?(?:playlist|album|track)/[A-Za-z0-9]{22}")

/** the full Spotify link inside a short link's page */
fun fullLinkIn(shortLinkPage: String): String = FULL_SPOTIFY.find(shortLinkPage)?.value
    ?: throw LinkException("Couldn’t follow that Spotify short link. In Spotify, use Share, then Copy link, and paste that instead.")

/** a desktop browser, as the pages expect */
const val BROWSER_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36"

/** the page fetched for a link that isn't a YouTube one */
fun pageAddress(link: ParsedLink): String? = when (link) {
    is ParsedLink.Spotify -> "https://open.spotify.com/embed/${link.kind.name.lowercase()}/${link.id}"
    is ParsedLink.Apple -> link.url
    is ParsedLink.YouTube -> null
}

fun readPage(html: String, link: ParsedLink): LinkContents = when (link) {
    is ParsedLink.Spotify -> spotifyFromEmbed(html, link.kind)
    is ParsedLink.Apple -> appleFromPage(html, link.kind, link.songId)
    is ParsedLink.YouTube -> throw LinkException("YouTube links are read from YouTube Music.")
}

// ---- loose reading of other services' JSON ----

internal val loose = Json { ignoreUnknownKeys = true; isLenient = true }

/** a value found by its path, or null when it isn't there */
internal fun JsonElement?.dig(vararg path: Any): JsonElement? {
    var at = this
    for (step in path) at = when (step) {
        is String -> (at as? JsonObject)?.get(step)
        is Int -> (at as? JsonArray)?.getOrNull(step)
        else -> null
    }
    return at
}

internal fun JsonElement?.list(): List<JsonElement> = this as? JsonArray ?: emptyList()
/** a string with something in it, trimmed */
internal fun JsonElement?.words(): String? = (this as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.ifEmpty { null }
internal fun JsonElement?.millis(): Long? = (this as? JsonPrimitive)?.doubleOrNull?.toLong()

private fun commaNames(text: String?): List<String> = text?.split(',')?.map { it.trim() }?.filter { it.isNotEmpty() } ?: emptyList()

// ---- Spotify: the embed player page carries up to 100 tracks as JSON ----

private val NEXT_DATA = Regex("<script id=\"__NEXT_DATA__\"[^>]*>([\\s\\S]*?)</script>")
const val SPOTIFY_EMBED_LIMIT = 100
/** the ids of the playlists Spotify makes itself */
private const val SPOTIFYS_OWN = "playlist:37i9dQZ"
private const val COPY_INSTEAD = "Its songs, copied in Spotify’s computer app (Ctrl+A, then Ctrl+C), can be pasted here too."

fun spotifyFromEmbed(html: String, kind: SpotifyKind): LinkContents {
    val page = NEXT_DATA.find(html)?.let { runCatching { loose.parseToJsonElement(it.groupValues[1]) }.getOrNull() }.dig("props", "pageProps")
    val entity = page.dig("state", "data", "entity") as? JsonObject ?: throw LinkException(
        when {
            page.dig("status").millis() != 404L -> "Spotify didn’t answer as it should. Try again in a minute."
            // it says "Page not found" for a private playlist and for one that's gone alike
            kind == SpotifyKind.Playlist -> "Spotify only shows this playlist to its owner: it’s private, or it was deleted. In Spotify, open it, tap the three dots and choose Make public, then paste the link again. $COPY_INSTEAD"
            else -> "Spotify doesn’t have that one anymore. Check that the link is copied whole."
        },
    )
    val name = entity["name"].words() ?: entity["title"].words() ?: "Spotify playlist"
    if (kind == SpotifyKind.Playlist && entity["trackList"].list().isEmpty()) throw LinkException(
        // Your Top Songs, Discover Weekly, a Daily Mix: made for one person, and empty for everyone else
        if (SPOTIFYS_OWN in entity["uri"].words().orEmpty()) "Spotify makes “$name” for one listener, and its link shows no songs to anyone else. In Spotify, add its songs to a new playlist and paste that one’s link. $COPY_INSTEAD"
        else "“$name” has no songs in it yet.",
    )
    if (kind == SpotifyKind.Track) {
        // a song's page names its artists on their own instead of in the subtitle
        val artists = entity["artists"].list().mapNotNull { it.dig("name").words() }.ifEmpty { splitArtists(entity["subtitle"].words() ?: "") }
        return LinkContents(name, listOf(SourceTrack(name, artists, durationMs = entity["duration"].millis(), externalId = entity["uri"].words())))
    }
    val tracks = entity["trackList"].list().mapNotNull { item ->
        val title = item.dig("title").words() ?: return@mapNotNull null
        SourceTrack(title, commaNames(item.dig("subtitle").words()), name.takeIf { kind == SpotifyKind.Album }, item.dig("duration").millis(), externalId = item.dig("uri").words())
    }
    val note = if (kind == SpotifyKind.Playlist && tracks.size >= SPOTIFY_EMBED_LIMIT) {
        "Spotify only shares the first 100 songs of a playlist this way. For the whole thing, open your Spotify data export or an Exportify CSV, or paste its songs copied in Spotify’s computer app (Ctrl+A, then Ctrl+C)."
    } else null
    return LinkContents(name, tracks, note)
}

// ---- songs copied out of Spotify: its computer app gives a link for each ----

private val SPOTIFY_SONG = Regex("(?:open\\.spotify\\.com/(?:[\\w-]+/)?track/|spotify:track:)([A-Za-z0-9]{22})")
/** more than this at once would keep Spotify's pages busy for minutes */
const val MOST_COPIED = 1000

/**
 * The songs in a paste that holds a link for each, in order and each once. That's how a playlist nobody else may see, one that
 * Spotify made, or one of more than a hundred songs comes over whole, for anyone. A single link isn't a list.
 */
fun copiedSongs(raw: String): List<String> = SPOTIFY_SONG.findAll(raw).map { it.groupValues[1] }.toList().let { if (it.size > 1) it.distinct() else emptyList() }

/** what came of [asked] copied songs: [found] holds each one's page as read, or null for one that couldn't be */
fun songsFromCopies(found: List<SourceTrack?>, asked: Int): LinkContents {
    val missed = found.count { it == null }
    val note = listOfNotNull(
        if (missed > 0) "$missed of the ${found.size} songs couldn’t be read." else null,
        if (asked > found.size) "Only the first ${found.size} songs were taken. Paste the rest separately." else null,
    ).joinToString(" ")
    return LinkContents("Songs from Spotify", found.filterNotNull(), note.ifEmpty { null })
}

// ---- Apple Music: the web page carries the tracklist as JSON ----

private val APPLE_DATA = Regex("<script type=\"application/json\" id=\"serialized-server-data\">([\\s\\S]*?)</script>")
private val LEADING_NUMBER = Regex("^([\\d,.]+)\\s")

fun appleFromPage(html: String, kind: AppleKind, songId: String? = null): LinkContents {
    val page = APPLE_DATA.find(html)?.let { runCatching { loose.parseToJsonElement(it.groupValues[1]) }.getOrNull() }
        ?: throw LinkException("Apple Music didn’t share this one. Make sure the playlist is public.")
    val sections = (page.dig("data", 0, "data", "sections") ?: page.dig(0, "data", "sections")).list()
    fun of(lockup: String) = sections.filter { it.dig("itemKind").words() == lockup }.flatMap { it.dig("items").list() }
    val name = of("containerDetailHeaderLockup").firstOrNull().dig("title").words() ?: "Apple Music playlist"
    fun idOf(item: JsonElement) = item.dig("contentDescriptor", "identifiers", "storeAdamID").let { it.words() ?: (it as? JsonPrimitive)?.content }
    val tracks = of("trackLockup").filter { songId == null || idOf(it) == songId }.mapNotNull { item ->
        val title = item.dig("title").words() ?: return@mapNotNull null
        SourceTrack(
            title = title,
            artists = item.dig("artistName").words()?.let(::splitArtists) ?: item.dig("subtitleLinks").list().mapNotNull { it.dig("title").words() },
            album = if (kind == AppleKind.Playlist) item.dig("tertiaryLinks", 0, "title").words() else name,
            durationMs = item.dig("duration").millis(),
            externalId = idOf(item),
        )
    }
    // the footer says e.g. "250 songs, 14 hours"
    val footer = of("containerDetailTracklistFooterLockup").firstOrNull().dig("description").words() ?: ""
    val total = LEADING_NUMBER.find(footer)?.groupValues?.get(1)?.replace(Regex("[,.]"), "")?.toIntOrNull() ?: 0
    val note = if (songId == null && total > tracks.size) "Apple Music’s page showed ${tracks.size} of $total songs. For the whole playlist, open your Apple data export." else null
    return LinkContents(if (songId != null) tracks.firstOrNull()?.title ?: name else name, tracks, note)
}
