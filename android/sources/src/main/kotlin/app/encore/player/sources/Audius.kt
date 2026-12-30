package app.encore.player.sources

import app.encore.player.core.ArtistDetails
import app.encore.player.core.ArtistRef
import app.encore.player.core.StreamQuality
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.trackId
import app.encore.player.core.uniqueBy
import app.encore.player.youtube.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

// Songs from Audius: music its artists put up themselves, which any music player may stream without paying for it (its Open
// Music License, openaudiofoundation.org/open-music-license.pdf, clause 1.2). Reading takes no account and no key, and every
// song is an MP3 at 320 kbps. The desktop app's `sources/audius.ts`.

private const val API = "https://api.audius.co/v1"
/** the API likes to know what kind of app is asking */
private const val APP_NAME = "mobile-music-player"
/** without a key it takes about ten questions a second, so they set out this far apart */
private const val APART_MS = 120L
/** how much of a song is asked for to look it over: enough to read its real bitrate from, and three seconds to start playing with */
private const val HEAD_BYTES = 128 * 1024
/** how long the way to a song's file is used again before asking for a new one; they run out after two hours */
private const val KEEP_MS = 40 * 60_000L
/** a song's file is on several computers: how long one gets to answer before the next is asked too */
private const val NEXT_FILE_MS = 700L
private const val NEXT_COVER_MS = 1200L
/** what's popular changes slowly */
private const val POPULAR_MS = 15 * 60_000L
/** how many songs an answer to a search holds */
const val AUDIUS_PAGE = 20
/** Audius's artists have pages in the app like YouTube Music's, told apart by the start of their id */
const val AUDIUS_ARTIST = "audius:"
/** pictures that a source has to fetch itself, from whichever of its computers answers */
const val COVER_SCHEME = "vyse-cover"

private val ID = Regex("[A-Za-z0-9]{3,16}")
private val PICTURE = Regex("""https://([a-z0-9.-]{4,120})/content/([A-Za-z0-9]{16,100})/(?:150x150|480x480|1000x1000)\.jpg""", RegexOption.IGNORE_CASE)
private val COVER = Regex("""(tracks|users)/([A-Za-z0-9]{3,16})/([A-Za-z0-9]{16,100})/(150x150|480x480|1000x1000)""")
private val HOST = Regex("""[a-z0-9-]+(\.[a-z0-9-]+)+""", RegexOption.IGNORE_CASE)

/** where a song's file is right now, and what it is; [head] is its first bytes, which were read to look it over */
class SongFile(val url: String, val contentLength: Long, val kbps: Int, val sampleRate: Int, val head: ByteArray, internal val at: Long)

open class AudiusException(message: String) : IOException(message)
/** the song isn't there any more */
class GoneException(message: String = "Audius doesn’t have it any more") : AudiusException(message)

private fun isHost(host: String) = HOST.matches(host) && onTheInternet("https://$host") != null

/** the names of the computers in a list of addresses */
private fun hostsOf(list: JsonElement?): List<String> = list.items.mapNotNull { it.text?.removePrefix("https://")?.substringBefore('/') }.filter(::isHost)

/**
 * A picture's address in the app. Audius keeps each on several computers of its network, any of which can be away, so the app
 * fetches it from whichever answers ([Audius.cover]); [what] finds it again once none of those named do.
 */
internal fun coverUrl(what: String, id: String, picture: JsonElement?, size: String = "480x480"): String? {
    val match = PICTURE.matchEntire(picture["480x480"].text ?: picture["1000x1000"].text ?: picture["150x150"].text ?: return null) ?: return null
    val hosts = (listOf(match.groupValues[1]) + hostsOf(picture["mirrors"])).distinct().take(4)
    return "$COVER_SCHEME://audius/$what/$id/${match.groupValues[2]}/$size?h=${hosts.joinToString(",")}"
}

private val SPACES = Regex("""\s+""")

/** a song as the app knows songs, or null when it can't just be played: hidden, for sale, or taken down */
internal fun mapSong(raw: JsonElement?): Track? {
    val id = raw["id"].text?.takeIf(ID::matches) ?: return null
    val title = raw["title"].text?.replace(SPACES, " ")?.trim()?.take(300)?.ifEmpty { null } ?: return null
    if (raw["is_delete"].truth == true || raw["is_unlisted"].truth == true || raw["is_stream_gated"].truth == true) return null
    if (raw["is_streamable"].truth == false || raw["is_available"].truth == false || raw["access"]["stream"].truth == false) return null
    val user = raw["user"]
    return Track(
        id = trackId(TrackSource.Audius, id), source = TrackSource.Audius, sourceId = id, title = title,
        artists = listOf(ArtistRef(user["id"].text?.takeIf(ID::matches)?.let { AUDIUS_ARTIST + it }, user["name"].text?.trim()?.ifEmpty { null } ?: "Unknown artist")),
        durationMs = ((raw["duration"].number ?: 0.0).coerceAtLeast(0.0) * 1000).toLong(),
        artwork = coverUrl("tracks", id, raw["artwork"]),
        explicit = raw["parental_warning_type"].text == "Explicit",
        link = raw["permalink"].text?.takeIf { it.startsWith("/") }?.let { "https://audius.co$it" },
    )
}

/** a song's file, and the same one on the other computers that have it */
internal fun addresses(stream: JsonElement?): List<String> {
    val url = stream["url"].text?.takeIf { it.startsWith("https://") }?.let(::onTheInternet) ?: return emptyList()
    return listOf(url.toString()) + hostsOf(stream["mirrors"]).filter { it != url.host }.take(3).map { url.newBuilder().host(it).build().toString() }
}

/** a map that forgets what was used longest ago */
private class Kept<V : Any>(private val most: Int) {
    private val map = object : LinkedHashMap<String, V>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, V>?): Boolean = size > most
    }

    @Synchronized operator fun get(key: String): V? = map[key]
    @Synchronized operator fun set(key: String, value: V) { map[key] = value }
    @Synchronized fun remove(key: String) { map.remove(key) }
}

class Audius(http: OkHttpClient, private val clock: () -> Long = System::currentTimeMillis) {
    private val http = http.newBuilder().connectTimeout(8, TimeUnit.SECONDS).readTimeout(10, TimeUnit.SECONDS).build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private class Popular(val at: Long, val list: Deferred<List<Track>>)
    class Found(val tracks: List<Track>, val more: Boolean)

    // each holds the start of its song, so only the last few
    private val files = Kept<SongFile>(16)
    private val finding = ConcurrentHashMap<String, Deferred<SongFile>>()
    /** the addresses that came with a song in a list: straight to its file, without asking the API for the way */
    private val direct = Kept<List<String>>(600)
    private val problems = Kept<String>(200)
    private val genres = Kept<String>(600)
    private val lengths = Kept<Double>(600)
    private val popular = ConcurrentHashMap<String, Popular>()
    private val turn = Mutex()

    private suspend fun ask(path: String, vararg params: Pair<String, Any?>): JsonElement? = ask(path, params.toList(), again = true)

    private suspend fun ask(path: String, params: List<Pair<String, Any?>>, again: Boolean): JsonElement? {
        // each question waits its turn, and the one after it a little longer
        turn.withLock { delay(APART_MS) }
        val url = (API + path).toHttpUrl().newBuilder().apply {
            for ((key, value) in params) if (value != null) addQueryParameter(key, value.toString())
            addQueryParameter("app_name", APP_NAME)
        }.build()
        val (code, text) = http.newCall(Request.Builder().url(url).build()).await().use { answer ->
            answer.code to if (answer.isSuccessful) withContext(Dispatchers.IO) { answer.body.string() } else ""
        }
        if (code == 429 && again) {
            // too many at once: a breath, then once more
            delay(1100)
            return ask(path, params, again = false)
        }
        if (code == 404) throw GoneException()
        if (text.isEmpty()) throw AudiusException("Audius answered $code")
        return withContext(Dispatchers.Default) { runCatching { loose.parseToJsonElement(text) }.getOrNull() }["data"]
    }

    /** songs from an answer, remembering the way straight to each file */
    private fun songs(list: JsonElement?): List<Track> = list.items.mapNotNull { raw ->
        mapSong(raw)?.also { track ->
            addresses(raw["stream"]).ifEmpty { null }?.let { direct[track.sourceId] = it }
            raw["genre"].text?.ifEmpty { null }?.let { genres[track.sourceId] = it }
            if (track.durationMs > 0) lengths[track.sourceId] = track.durationMs / 1000.0
        }
    }.uniqueBy { it.id }

    suspend fun search(query: String, offset: Int = 0): Found {
        val data = ask("/tracks/search", "query" to query, "limit" to AUDIUS_PAGE, "offset" to offset)
        return Found(songs(data), data.items.size == AUDIUS_PAGE)
    }

    /** what's played most this week, all of it or one genre; songs rather than hour-long sets */
    suspend fun trending(genre: String? = null): List<Track> {
        val key = genre.orEmpty()
        popular[key]?.let { if (clock() - it.at < POPULAR_MS) return it.list.await() }
        val list = scope.async {
            val songs = songs(ask("/tracks/trending", "limit" to 60, "time" to "week", "genre" to genre))
            val short = songs.filter { it.durationMs < LONG_MS }
            (if (short.size >= 8) short else songs).take(48)
        }
        popular[key] = Popular(clock(), list)
        try {
            return list.await()
        } catch (e: Exception) {
            if (list.isCompleted && popular[key]?.list === list) popular.remove(key)
            throw e
        }
    }

    /** songs like this one: what Audius relates to it, its own genre first. Fails only when Audius couldn't be asked at all */
    suspend fun similar(track: Track): List<Track> = coroutineScope {
        val id = track.sourceId
        val trouble = AtomicReference<IOException?>()
        suspend fun orNone(get: suspend () -> List<Track>): List<Track> = try {
            get()
        } catch (e: CancellationException) {
            throw e
        } catch (e: GoneException) {
            emptyList()
        } catch (e: IOException) {
            trouble.set(e)
            emptyList()
        } catch (e: Exception) {
            emptyList()
        }
        val genre = genres[id] ?: runCatching { ask("/tracks/$id")["genre"].text }.getOrNull()
        val related = async { orNone { songs(ask("/tracks/$id/related", "limit" to 30)) } }
        val more = async { if (genre == null) emptyList() else orNone { songs(ask("/tracks/recommended", "limit" to 20, "genre" to genre)) } }
        val same = related.await().filter { genres[it.sourceId] == genre }
        (same + more.await() + related.await()).uniqueBy { it.id }.filter { it.id != track.id && it.durationMs < LONG_MS }.take(30)
            .ifEmpty { trouble.get()?.let { throw it } ?: emptyList() }
    }

    /** an artist's page: who they are and their songs, most played first; [id] with or without `audius:` */
    suspend fun artist(id: String): ArtistDetails = coroutineScope {
        val own = id.removePrefix(AUDIUS_ARTIST)
        val asked = async { ask("/users/$own") }
        val songs = async { ask("/users/$own/tracks", "sort" to "plays", "limit" to 60) }
        val user = asked.await()
        val name = user["name"].text ?: throw GoneException("Audius doesn’t have this artist any more")
        ArtistDetails(
            id = AUDIUS_ARTIST + own, name = name.trim().ifEmpty { "Unknown artist" }, audience = "On Audius, at 320 kbps",
            artwork = coverUrl("users", own, user["profile_picture"], "1000x1000"),
            description = user["bio"].text?.trim()?.ifEmpty { null }?.take(2000),
            topTracks = songs(songs.await()), albums = emptyList(), singles = emptyList(), related = emptyList(),
        )
    }

    /** opens one address: the file's length and real bitrate from its start, or an error when it won't do */
    private suspend fun open(url: String): SongFile {
        suspend fun range(at: String, from: Long, to: Long) = http.newCall(Request.Builder().url(at).header("range", "bytes=$from-$to").build()).await()
        val (file, total, head) = range(url, 0, HEAD_BYTES - 1L).use { answer ->
            val total = answer.header("content-range")?.substringAfter('/')?.toLongOrNull() ?: 0
            if (answer.code != 206 || total <= 0) {
                if (answer.code == 404) throw GoneException()
                // a computer that sends whole files only can't be sought in
                throw AudiusException(if (answer.isSuccessful) "Audius sent the whole file at once" else "Audius answered ${answer.code}")
            }
            // the last address, once the API has pointed to it
            Triple(answer.request.url.toString(), total, withContext(Dispatchers.IO) { answer.body.bytes() })
        }
        val tag = tagLength(head)
        var frame = firstFrame(head, tag.coerceAtMost(head.size))
        if (tag > head.size - 4096 && tag < total) {
            // a big cover in front of the sound: look behind it
            range(file, tag.toLong(), minOf(total - 1, tag + 8191L)).use { if (it.code == 206) frame = firstFrame(withContext(Dispatchers.IO) { it.body.bytes() }) }
        }
        return SongFile(file, total, frame?.kbps ?: 320, frame?.sampleRate ?: 0, head, clock())
    }

    /** straight from the computer named in the list the song was in, or else the way the API gives or another that has it */
    private suspend fun find(id: String): SongFile {
        val known = direct[id].orEmpty()
        val ways = known.take(1) + "$API/tracks/$id/stream?app_name=$APP_NAME" + known.drop(1)
        try {
            return firstToWork(ways, NEXT_FILE_MS) { open(it) }
        } catch (e: NoneWorked) {
            direct.remove(id)
            // nothing answered at all: the internet is gone, not the song
            val own = e.reasons.filterIsInstance<AudiusException>()
            if (own.isNotEmpty()) problems[id] = if (own.any { it is GoneException }) "it isn’t on Audius any more" else "Audius didn’t send it"
            throw own.firstOrNull { it is GoneException } ?: own.firstOrNull() ?: e.reasons.lastOrNull() ?: e
        }
    }

    suspend fun file(id: String, fresh: Boolean = false): SongFile {
        if (fresh) files.remove(id)
        files[id]?.let { if (clock() - it.at < KEEP_MS) return it }
        val under = finding.computeIfAbsent(id) {
            scope.async(start = CoroutineStart.LAZY) {
                find(id).also { file ->
                    files[id] = file
                    problems.remove(id)
                    // a few long sets were cut off as they were put up: that's why, should someone go past where theirs ends
                    val seconds = file.contentLength * 8 / (file.kbps * 1000.0)
                    val minutes = (seconds / 60).toInt()
                    if (seconds < (lengths[id] ?: 0.0) * 0.9) problems[id] = "only its first ${if (minutes > 1) "$minutes minutes" else "minute"} made it to Audius"
                }
            }.also { deferred -> deferred.invokeOnCompletion { finding.remove(id, deferred) } }
        }
        under.start()
        return under.await()
    }

    /** the way to a song's file stopped working: another one is found next time */
    fun forget(id: String) {
        files.remove(id)
        direct[id]?.let { ways -> if (ways.size > 1) direct[id] = ways.drop(1) else direct.remove(id) }
    }

    /** what a song plays at, once its file has been found */
    fun quality(id: String): StreamQuality? = files[id]?.let { StreamQuality("mp3", it.kbps, it.sampleRate) }

    /** why a song couldn't play, in plain words */
    fun problemWith(id: String): String? = problems[id]

    /** a picture by its [path] in the app, from the first of its computers that answers; when none does, the API says where it is now */
    suspend fun cover(path: String, hosts: List<String>): ByteArray? {
        val (what, id, picture, size) = COVER.matchEntire(path)?.destructured ?: return null
        suspend fun from(list: List<String>, content: String): ByteArray? = try {
            firstToWork(list.filter(::isHost).take(4), NEXT_COVER_MS) { host ->
                http.newCall(Request.Builder().url("https://$host/content/$content/$size.jpg").build()).await().use { answer ->
                    if (!answer.isSuccessful || answer.header("content-type")?.startsWith("image/") != true) throw AudiusException("No picture there (${answer.code})")
                    withContext(Dispatchers.IO) { answer.body.bytes() }
                }
            }
        } catch (e: NoneWorked) {
            null
        }
        from(hosts, picture)?.let { return it }
        val data = try {
            ask("/$what/$id")
        } catch (e: IOException) {
            return null
        }
        val now = coverUrl(what, id, if (what == "tracks") data["artwork"] else data["profile_picture"]) ?: return null
        return from(now.substringAfter("?h=").split(','), now.substringBefore('?').split('/')[5])
    }

    private companion object {
        /** a set rather than a song */
        const val LONG_MS = 15 * 60_000L
    }
}
