package app.encore.player.sources

import app.encore.player.core.ArtistRef
import app.encore.player.core.Station
import app.encore.player.core.StationKind
import app.encore.player.core.StationNow
import app.encore.player.core.StreamQuality
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.trackId
import app.encore.player.youtube.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonElement
import okhttp3.Call
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.io.InterruptedIOException
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.nio.charset.CodingErrorAction
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.min
import kotlin.math.roundToInt

// Radio stations that are on the air. Radio Browser (radio-browser.info), a free directory kept up by volunteers, says where
// each one's stream is and at how many kbps it broadcasts; the sound then comes straight from the station. Many stations also
// say which song is on: the words come mixed in with the sound every so many bytes, and are taken out on the way. The desktop
// app's `sources/stations.ts`.

private val SERVERS = listOf("de1.api.radio-browser.info", "fi1.api.radio-browser.info", "all.api.radio-browser.info")
/** the directory likes to know what kind of app is asking */
private const val APP = "mobile-music-player/1.0"
private const val ANSWER_MS = 9000L
private const val NEXT_SERVER_MS = 2500L
/** a station that sends nothing for this long is gone */
private const val QUIET_MS = 15_000L
/** a station that broke off is tuned in to again after each of these; the player has some seconds in hand */
private val AGAIN_MS = longArrayOf(300, 1000, 2500, 5000)
/** and is steady again once this much has come */
private const val STEADY_BYTES = 400_000L
/** one that sends less than half of what it takes to play it, over this much waiting for it, isn't going to play */
private const val SLOW_AFTER_MS = 10_000L
private const val KEEP_MS = 15 * 60_000L
private const val SHOWN = 60

const val STATION_SLOW = "it’s coming through too slowly right now"
const val STATION_ELSEWHERE = "it doesn’t broadcast to this country"
private const val OFF_AIR = "it isn’t on the air right now"

private val UUID = Regex("[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")

class StationException(message: String) : IOException(message)

/** the English name of a country, by its two letters */
fun countryName(code: String?): String? {
    if (code == null || !Regex("[A-Z]{2}").matches(code)) return null
    return Locale.Builder().setRegion(code).build().getDisplayCountry(Locale.ENGLISH).takeIf { it.isNotEmpty() && it != code && it != "Unknown Region" }
}

private val SPACES = Regex("""\s+""")

/** a station's name as people would write it: "90s-tamil-melodies" is "90s Tamil Melodies" */
internal fun stationName(listed: String?): String {
    var name = listed.orEmpty().replace(Regex("[\\u0000-\\u001f\\u007f]+"), " ").trim()
    if (name.none { it.isWhitespace() } && Regex("[-_].*[-_]").containsMatchIn(name)) name = name.replace(Regex("[-_]+"), " ")
    name = name.replace(SPACES, " ").replace(Regex("""^[\s#_*~|.\-]+|[\s_*~|\-]+$"""), "")
    if (' ' in name && name == name.lowercase()) name = Regex("""(^|\s)(\p{L})""").replace(name) { it.groupValues[1] + it.groupValues[2].uppercase() }
    return name.take(80)
}

/** a listed station as the app knows them, or null for one the player can't play: off the air, or in a form it doesn't know */
internal fun toStation(raw: JsonElement?): Pair<Station, HttpUrl>? {
    val id = raw["stationuuid"].text?.takeIf(UUID::matches) ?: return null
    val name = stationName(raw["name"].text).ifEmpty { return null }
    val codec = when (raw["codec"].text) {
        "MP3" -> "MP3"
        "AAC", "AAC+" -> "AAC"
        else -> return null
    }
    if ((raw["hls"].number ?: 0.0) != 0.0 || raw["lastcheckok"].number == 0.0) return null
    val url = onTheInternet(raw["url_resolved"].text) ?: onTheInternet(raw["url"].text) ?: return null
    val country = countryName(raw["countrycode"].text)
    val logo = raw["favicon"].text?.takeIf { it.length < 400 && onTheInternet(it) != null }
    fun part(text: String) = URLEncoder.encode(text, "UTF-8")
    val track = Track(
        id = trackId(TrackSource.Station, id), source = TrackSource.Station, sourceId = id, title = name,
        artists = listOf(ArtistRef(name = if (country != null) "Live radio, $country" else "Live radio")),
        artwork = "$COVER_SCHEME://station/$id?n=${part(name)}" + if (logo != null) "&i=${part(logo)}" else "",
        link = raw["homepage"].text?.takeIf { onTheInternet(it) != null },
    )
    return Station(track, codec, raw["bitrate"].number?.takeIf { it in 16.0..640.0 }?.roundToInt() ?: 0, country) to url
}

/** the same station is often listed several times over: the most listened to stays */
private fun List<Station>.once(): List<Station> {
    val seen = HashSet<String>()
    return filter { station -> seen.add(station.track.title.lowercase().filter { it.isLetterOrDigit() }.ifEmpty { station.track.id }) }
}

/** the words of a note; older stations write them the Windows way */
internal fun noteText(note: ByteArray): String {
    val text = try {
        Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(note)).toString()
    } catch (e: CharacterCodingException) {
        String(note, runCatching { Charset.forName("windows-1252") }.getOrDefault(Charsets.ISO_8859_1))
    }
    return Regex("""StreamTitle='([\s\S]*?)';(?:\s*\w+=|\s*\x00*$)""").find(text)?.groupValues?.get(1) ?: ""
}

/** takes the notes about the song out of a station's sound: one comes every [gap] bytes, its length first, in sixteens */
internal class WithoutNotes(private val sound: InputStream, private val gap: Int, private val onNote: (ByteArray) -> Unit) {
    private var left = gap

    fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (gap <= 0) return sound.read(buffer, offset, length)
        if (left == 0) {
            val sixteens = sound.read()
            if (sixteens < 0) return -1
            if (sixteens > 0) {
                val note = ByteArray(sixteens * 16)
                var got = 0
                while (got < note.size) {
                    val n = sound.read(note, got, note.size - got)
                    if (n < 0) return -1
                    got += n
                }
                onNote(note)
            }
            left = gap
        }
        val n = sound.read(buffer, offset, min(length, left))
        if (n > 0) left -= n
        return n
    }
}

class Stations(
    http: OkHttpClient,
    /** the two letters of the country the phone is in */
    private val country: () -> String,
    private val clock: () -> Long = System::currentTimeMillis,
    private val slowAfterMs: Long = SLOW_AFTER_MS,
) {
    private val http = http.newBuilder().connectTimeout(6, TimeUnit.SECONDS).readTimeout(ANSWER_MS, TimeUnit.MILLISECONDS).build()
    private val radio = http.newBuilder().connectTimeout(ANSWER_MS, TimeUnit.MILLISECONDS).readTimeout(QUIET_MS, TimeUnit.MILLISECONDS).build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private class Known(val name: String, val url: HttpUrl, val codec: String, val kbps: Int)
    private class Listed(val at: Long, val list: Deferred<List<Station>>)

    private val known = ConcurrentHashMap<String, Known>()
    private val lists = ConcurrentHashMap<String, Listed>()
    private val problems = ConcurrentHashMap<String, String>()

    private val _now = MutableStateFlow<StationNow?>(null)
    /** the song the station that's on says it's playing, and what it really broadcasts at */
    val now: StateFlow<StationNow?> = _now.asStateFlow()
    @Volatile private var on: Broadcast? = null

    /** the country stations are near in, by name */
    val near: String? get() = countryName(country())

    private suspend fun ask(path: String): JsonElement? = firstToWork(SERVERS, NEXT_SERVER_MS) { name ->
        val text = http.newCall(Request.Builder().url("https://$name/json/$path").header("user-agent", APP).build()).await().use { answer ->
            if (!answer.isSuccessful) throw StationException("The station directory answered ${answer.code}")
            withContext(Dispatchers.IO) { answer.body.string() }
        }
        withContext(Dispatchers.Default) { runCatching { loose.parseToJsonElement(text) }.getOrElse { throw StationException("The station directory’s answer made no sense") } }
    }

    private fun take(raw: JsonElement?): List<Station> = raw.items.mapNotNull { toStation(it) }.map { (station, url) ->
        if (known.size > 4000) known.clear()
        known[station.track.sourceId] = Known(station.track.title, url, station.codec, station.kbps)
        station
    }.once()

    /** a list, kept a quarter of an hour; one that failed is asked for again next time */
    private suspend fun list(vararg query: Pair<String, String>): List<Station> {
        val words = listOf("order" to "clickcount", "reverse" to "true", "hidebroken" to "true", "limit" to "110") + query
        val path = "stations/search?" + words.joinToString("&") { (key, value) -> "$key=${URLEncoder.encode(value, "UTF-8")}" }
        lists[path]?.let { if (clock() - it.at < KEEP_MS) return it.list.await() }
        val list = scope.async { take(ask(path)).take(SHOWN) }
        if (lists.size > 60) lists.clear()
        lists[path] = Listed(clock(), list)
        try {
            return list.await()
        } catch (e: Exception) {
            if (list.isCompleted && lists[path]?.list === list) lists.remove(path)
            throw e
        }
    }

    suspend fun browse(kind: StationKind): List<Station> {
        kind.tag?.let { tag -> return if (kind == StationKind.Hits) list("tag" to tag, "tagExact" to "true") else list("tag" to tag) }
        if (kind == StationKind.Finest) return list("bitrateMin" to "320", "bitrateMax" to "320")
        val here = country().uppercase(Locale.ROOT)
        val near = if (here.length == 2) list("countrycode" to here) else emptyList()
        // a country the directory hardly knows: the world's most listened to instead
        return if (near.size >= 6) near else near + list().filter { s -> near.none { it.track.id == s.track.id } }
    }

    /** stations with these words in their name, then ones of that kind ("jazz") */
    suspend fun search(query: String): List<Station> = coroutineScope {
        val words = query.trim().replace(SPACES, " ").take(80)
        if (words.length < 2) return@coroutineScope emptyList()
        val tagged = async {
            try {
                if (words.length > 2) list("tag" to words.lowercase()) else emptyList()
            } catch (e: IOException) {
                emptyList()
            }
        }
        (list("name" to words) + tagged.await()).once().take(SHOWN)
    }

    /** for tests: a station at an address the directory would never give */
    internal fun know(id: String, name: String, address: String) {
        known[id] = Known(name, address.toHttpUrl(), "MP3", 0)
    }

    private suspend fun find(id: String): Known {
        known[id]?.let { return it }
        // one kept earlier, or left playing when the app closed
        take(ask("stations/byuuid/$id"))
        return known[id] ?: throw StationException("the directory doesn’t have it any more")
    }

    /** one connection to a station, with what it has said so far */
    internal inner class Tuned(val id: String, val call: Call, val answer: Response, val mimeType: String, name: String, kbps: Int) : Closeable {
        @Volatile var song: String? = null
        @Volatile var quality = StreamQuality(if (mimeType == "audio/aac") "mp4a.40.2" else "mp3", kbps)
        private val sound = WithoutNotes(answer.body.byteStream(), answer.header("icy-metaint")?.trim()?.toIntOrNull() ?: 0) { note ->
            song = songOf(noteText(note), name)
            tell(this)
        }
        /** the first of an MP3 station's sound, to read its real bitrate off as it goes by */
        private var start: ByteArray? = if (mimeType == "audio/mpeg") ByteArray(6000) else null
        private var got = 0

        fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            val n = sound.read(buffer, offset, length)
            val start = start
            if (start != null && n > 0) {
                val more = min(n, start.size - got)
                buffer.copyInto(start, got, offset, offset + more)
                got += more
                if (got == start.size) {
                    this.start = null
                    // one whose bitrate goes up and down says its usual one itself
                    firstFrame(start)?.let { quality = StreamQuality("mp3", if (quality.kbps > 0) quality.kbps else it.kbps, it.sampleRate) }
                    tell(this)
                }
            }
            return n
        }

        override fun close() {
            call.cancel()
            answer.close()
        }
    }

    private fun tell(tuned: Tuned) {
        if (on?.tuned === tuned) _now.value = StationNow(tuned.id, tuned.song, tuned.quality)
    }

    private suspend fun connect(id: String): Tuned {
        val station = find(id)
        val call = radio.newCall(Request.Builder().url(station.url).header("icy-metadata", "1").header("user-agent", APP).build())
        val answer = try {
            withTimeout(ANSWER_MS) { call.await() }
        } catch (e: TimeoutCancellationException) {
            throw IOException("${station.name} took too long to answer")
        }
        val said = answer.header("content-type").orEmpty().lowercase()
        val wrong = when {
            answer.code == 451 || answer.code == 403 -> STATION_ELSEWHERE
            !answer.isSuccessful || said.startsWith("text") || Regex("^application/(?:json|vnd\\.apple|x-mpegurl)").containsMatchIn(said) -> OFF_AIR
            else -> null
        }
        if (wrong != null) {
            answer.close()
            throw StationException(wrong)
        }
        val mimeType = if ("mpeg" in said || "mp3" in said) "audio/mpeg" else if (station.codec == "AAC" || "aac" in said) "audio/aac" else "audio/mpeg"
        val kbps = answer.header("icy-br")?.substringBefore(',')?.trim()?.toDoubleOrNull()?.takeIf { it in 16.0..640.0 }?.roundToInt() ?: station.kbps
        return Tuned(id, call, answer, mimeType, station.name, kbps)
    }

    /** tunes in: a station's sound for as long as it's listened to. It waits for the station to answer */
    fun open(id: String): Broadcast {
        on?.close()
        val tuned = try {
            runBlocking { connect(id) }
        } catch (e: InterruptedException) {
            throw InterruptedIOException("Stopped tuning in")
        } catch (e: CancellationException) {
            throw InterruptedIOException("Stopped tuning in")
        } catch (e: IOException) {
            // a station's own words, or nothing answered at all: then it may be the connection
            if (e is StationException) problems[id] = e.message!! else problems.remove(id)
            throw e
        }
        problems.remove(id)
        // the directory puts stations people really listen to first
        scope.launch { runCatching { ask("url/$id") } }
        return Broadcast(id, tuned).also {
            on = it
            tell(tuned)
        }
    }

    /**
     * A station's sound, tuned in to again when it breaks off. The player has some seconds in hand by then, so a short break
     * isn't heard at all; it only learns of one that lasts.
     */
    inner class Broadcast internal constructor(private val id: String, first: Tuned) : Closeable {
        @Volatile internal var tuned = first
            private set
        val mimeType: String get() = tuned.mimeType
        private val lock = Object()
        @Volatile private var closed = false
        @Volatile private var resting = false
        private var breaks = 0
        private var since = 0L
        private var ever = false
        /** what came lately, and how long it was waited for */
        private var came = 0L
        private var waited = 0L

        /** lets go of the station while the player is paused: whoever reads waits until the reading is called off */
        fun rest() {
            resting = true
            tuned.call.cancel()
        }

        private fun giveUp(): Nothing {
            problems[id] = STATION_SLOW
            throw StationException(STATION_SLOW)
        }

        private fun pause(ms: Long) {
            try {
                synchronized(lock) { if (!closed) lock.wait(ms) }
            } catch (e: InterruptedException) {
                throw InterruptedIOException("Stopped listening")
            }
            if (closed) throw InterruptedIOException("Stopped listening")
        }

        fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            while (true) {
                while (resting) pause(0)
                val asked = clock()
                val n = try {
                    tuned.read(buffer, offset, length)
                } catch (e: InterruptedIOException) {
                    if (Thread.interrupted()) throw e
                    -1
                } catch (e: IOException) {
                    -1
                }
                if (closed) throw InterruptedIOException("Stopped listening")
                if (resting) continue
                if (n > 0) {
                    ever = true
                    since += n
                    if (since > STEADY_BYTES) breaks = 0
                    came += n
                    waited += min(clock() - asked, QUIET_MS)
                    if (waited > slowAfterMs) {
                        // as many bits a millisecond as it has kbps
                        val kbps = if (tuned.quality.kbps > 0) tuned.quality.kbps else 48
                        if (came * 8 * 2 < kbps * waited) giveUp()
                        came /= 2
                        waited /= 2
                    }
                    return n
                }
                // one that answered but never sent a thing won't the next time either
                if (!ever) giveUp()
                if (breaks >= AGAIN_MS.size) throw StationException("it broke off, and didn’t come back").also { problems[id] = it.message!! }
                pause(AGAIN_MS[breaks++])
                since = 0
                came = 0
                waited = 0
                tuned.close()
                val again = try {
                    runBlocking { connect(id) }
                } catch (e: InterruptedException) {
                    throw InterruptedIOException("Stopped tuning in")
                } catch (e: IOException) {
                    continue
                }
                tuned = again
                tell(again)
            }
        }

        override fun close() {
            closed = true
            synchronized(lock) { lock.notifyAll() }
            tuned.close()
            if (on === this) on = null
        }
    }

    /** the player is paused: the station that's on is let go of */
    fun rest() {
        on?.rest()
    }

    /** why a station couldn't play, in plain words */
    fun problemWith(id: String): String? = problems[id]

    /** what a station broadcasts at: what it says itself while it's on, and what the directory says before */
    fun quality(id: String): StreamQuality? {
        _now.value?.takeIf { it.id == id }?.quality?.let { return it }
        val station = known[id] ?: return null
        return if (station.kbps > 0) StreamQuality(if (station.codec == "AAC") "mp4a.40.2" else "mp3", station.kbps) else null
    }
}
