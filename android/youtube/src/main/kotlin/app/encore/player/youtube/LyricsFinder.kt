package app.encore.player.youtube

import app.encore.player.core.INTERLUDE
import app.encore.player.core.LyricLine
import app.encore.player.core.Lyrics
import app.encore.player.core.SongEdit
import app.encore.player.core.TitleReading
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.WordCounts
import app.encore.player.core.cleanArtistName
import app.encore.player.core.coreTitle
import app.encore.player.core.countWords
import app.encore.player.core.editOf
import app.encore.player.core.editRatio
import app.encore.player.core.fold
import app.encore.player.core.isInstrumental
import app.encore.player.core.originalTitles
import app.encore.player.core.parseLrc
import app.encore.player.core.similarity
import app.encore.player.core.splitArtists
import app.encore.player.core.stretch
import app.encore.player.core.stripFeatures
import app.encore.player.core.videoReadings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.nullable
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max

// Lyrics, best first, as on the desktop and the iPhone:
//  1. YouTube Music's own lyrics with their times. They're for this exact recording (asked for by
//     its video id), so they can't be another song's or be off by a different intro.
//  2. LRCLIB (lrclib.net), a free, open lyrics library: an exact lookup with the song's length, then
//     a search, keeping the closest match by title, artist and length. A music video's title is read
//     the ways it can name its song ("Artist - Song", "Song - Artist | Movie").
//  3. For a slowed or sped-up edit, the original song's timed lines, stretched to the edit's length.
//  4. Words without times: YouTube Music's, then LRCLIB's.
// What's found is kept on disk for 60 days, "nothing" for 3, so a song's lyrics show at once the
// next time and work offline.

class LyricsFinder(
    http: OkHttpClient,
    /** YouTube Music's lyrics for a video */
    private val youtube: suspend (videoId: String) -> Lyrics?,
    /** songs on YouTube Music for a search, to find the original of an edit */
    private val songs: suspend (query: String) -> List<Track>,
    private val folder: File?,
    private val library: String = "https://lrclib.net/api",
    private val clock: () -> Long = System::currentTimeMillis,
) {
    data class Lookup(val lyrics: Lyrics?, /** false when the lyrics services couldn't be reached (rather than having nothing) */ val reachable: Boolean)

    @Serializable
    internal data class Record(
        val trackName: String? = null,
        val artistName: String? = null,
        val albumName: String? = null,
        val duration: Double? = null,
        val instrumental: Boolean? = null,
        val plainLyrics: String? = null,
        val syncedLyrics: String? = null,
    )

    @Serializable
    private data class Saved(val version: Int, val savedAt: Long, val lyrics: Lyrics? = null)

    /** null inside: looked for and not there */
    private class Known(val lyrics: Lyrics?)

    private val http = http.newBuilder().callTimeout(10, TimeUnit.SECONDS).build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val memory = ConcurrentHashMap<String, Known>()
    private val inFlight = HashMap<String, Deferred<Lookup>>()

    /** what's in memory already, for a screen to open with; null when it has to be looked up */
    fun known(track: Track): Lookup? = memory[track.id]?.let { Lookup(it.lyrics, reachable = true) }

    /** two askers for the same song share one lookup, which goes on if either of them leaves */
    suspend fun lookup(track: Track): Lookup {
        known(track)?.let { return it }
        val job = synchronized(inFlight) {
            inFlight.getOrPut(track.id) {
                scope.async {
                    try {
                        read(track.id)?.let { return@async Lookup(it.lyrics, reachable = true).also { found -> memory[track.id] = Known(found.lyrics) } }
                        find(track).also {
                            // "nothing" is only remembered when every source answered
                            if (it.lyrics != null || it.reachable) {
                                memory[track.id] = Known(it.lyrics)
                                write(track.id, it.lyrics)
                            }
                        }
                    } finally {
                        synchronized(inFlight) { inFlight.remove(track.id) }
                    }
                }
            }
        }
        return job.await()
    }

    /**
     * How many telling words a song has, for its mood. Uses the lyrics if they're here already; otherwise LRCLIB is asked
     * once, and only the counts are kept. Null when nobody has written its words down; throws when it couldn't be asked.
     */
    suspend fun wordCounts(track: Track): WordCounts? {
        val here = memory[track.id] ?: withContext(Dispatchers.IO) { read(track.id) }
        here?.lyrics?.let { lyrics ->
            val words = lyrics.plain ?: lyrics.synced?.map { it.text }?.filter { it != INTERLUDE }?.joinToString("\n")
            return words?.takeIf { it.isNotBlank() }?.let(::countWords)
        }
        val artists = track.artists.map { cleanArtistName(it.name) }.filter { it.isNotEmpty() }
        if (artists.isEmpty()) return null
        val title = stripFeatures(track.title).replace(ASIDE, "").ifEmpty { track.title }
        val records = search("track_name" to title, "artist_name" to artists[0]) ?: emptyList()
        // any recording of it will do: the words are the same
        val best = pickBest(title, artists, 0, records)?.takeIf { it.instrumental != true } ?: return null
        val words = best.plainLyrics ?: best.syncedLyrics?.replace(TIMES, " ")
        return words?.takeIf { it.isNotBlank() }?.let(::countWords)
    }

    /** forgets what's known about the song, to look again */
    suspend fun forget(track: Track) {
        memory.remove(track.id)
        withContext(Dispatchers.IO) { file(track.id)?.delete() }
    }

    /** runs one source, counting it when it couldn't be asked */
    private class Asking {
        var asked = 0
        var failed = 0

        suspend fun <T> ask(what: suspend () -> T?): T? {
            asked++
            return try {
                what()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                failed++
                null
            }
        }
    }

    private suspend fun find(track: Track): Lookup {
        val asking = Asking()
        val own = if (track.source == TrackSource.YouTube) asking.ask { youtube(track.sourceId) } else null
        if (own?.synced?.let { fits(it, track) } == true) return Lookup(own, reachable = true)
        val library = Asking()
        val fromLibrary = fromLibrary(track, library)
        if (fromLibrary?.synced != null) return Lookup(fromLibrary, reachable = true)
        fromOriginal(track)?.let { return Lookup(it, reachable = true) }
        val found = own?.plain?.let { Lyrics("youtube", null, it, own.provider) }
            ?: fromLibrary
            ?: if (INSTRUMENTAL_TITLE.containsMatchIn(track.title)) Lyrics("youtube", listOf(LyricLine(0.0, INTERLUDE))) else null
        val unanswered = asking.failed > 0 || (library.asked > 0 && library.failed == library.asked)
        return Lookup(found, reachable = found != null || !unanswered)
    }

    /** the closest lyrics on LRCLIB */
    private suspend fun fromLibrary(track: Track, asking: Asking): Lyrics? {
        val artists = track.artists.map { cleanArtistName(it.name) }.filter { it.isNotEmpty() }
        val seconds = track.durationMs / 1000.0
        // a title like "Artist - Song | Movie" is a video's: its readings go before the title as it is
        val asTitled = listOf(TitleReading(stripFeatures(track.title), artists))
        val asVideo = videoReadings(track.title, artists)
        val readings = (if (READS_LIKE_A_VIDEO.containsMatchIn(track.title)) asVideo + asTitled else asTitled + asVideo)
            .filter { it.title.isNotEmpty() && !it.artists.firstOrNull().isNullOrEmpty() }
            .distinctBy { fold(it.title) + "|" + fold(it.artists[0]) }
            .take(3)
        var best: Lyrics? = null
        /** every search result, for words without times when no recording is the same length */
        val pool = ArrayList<Record>()
        fun keep(record: Record?) {
            val found = record?.let(::lyricsOf) ?: return
            if (best == null || (best?.synced == null && found.synced != null)) best = found
        }
        readings.forEachIndexed { i, reading ->
            val artist = reading.artists[0]
            if (seconds > 0) {
                keep(asking.ask {
                    get("get", Record.serializer(), "track_name" to reading.title, "artist_name" to artist, "duration" to Math.round(seconds).toString(), "album_name" to track.album?.title.takeIf { i == 0 })
                })
                if (best?.synced != null) return best
            }
            val records = asking.ask { search("track_name" to reading.title, "artist_name" to artist) } ?: emptyList()
            pool += records
            keep(pickBest(reading.title, reading.artists, track.durationMs, records))
            if (best?.synced != null) return best
        }
        // the words of the title and the artist anywhere in a record, for names written differently
        artists.firstOrNull()?.let { artist ->
            val title = readings.firstOrNull()?.title ?: stripFeatures(track.title)
            val records = asking.ask { search("q" to "$title $artist") } ?: emptyList()
            pool += records
            keep(pickBest(title, artists, track.durationMs, records, strictArtist = false))
        }
        // the song at another length (a music video's intro, a radio edit): its words, but not its times
        return best ?: readings.firstNotNullOfOrNull { reading ->
            val found = pickBest(reading.title, reading.artists, 0, pool)?.let(::lyricsOf) ?: return@firstNotNullOfOrNull null
            val words = found.plain ?: found.synced?.map { it.text }?.filter { it != INTERLUDE }?.joinToString("\n")
            if (words.isNullOrBlank()) null else Lyrics("lrclib", null, words)
        }
    }

    /** a slowed or sped-up edit: the original song's timed lines, stretched to the edit */
    private suspend fun fromOriginal(track: Track): Lyrics? {
        val edit = editOf(track.title) ?: return null
        val seconds = track.durationMs / 1000.0
        if (seconds <= 0) return null
        val artist = cleanArtistName(track.artists.firstOrNull()?.name ?: "")
        val names = originalTitles(track.title)
        val asking = Asking()
        // LRCLIB's records say how long the original is
        for (name in names) {
            val (record, ratio) = pickOriginal(name, artist, edit, seconds, asking.ask { search("q" to name) } ?: emptyList()) ?: continue
            val lines = parseLrc(record.syncedLyrics!!)
            if (lines.isEmpty() || isInstrumental(lines)) continue
            return Lyrics("lrclib", stretch(lines, ratio), record.plainLyrics, original = record.trackName ?: name)
        }
        // then the original recording on YouTube Music, with its own timed lyrics
        val name = names.firstOrNull() ?: return null
        val original = asking.ask { songs("$name $artist") }.orEmpty().firstOrNull {
            it.id != track.id && editOf(it.title) == null && similarity(fold(name), coreTitle(it.title)) >= 0.85 && editRatio(edit, seconds, it.durationMs / 1000.0) != null
        } ?: return null
        val found = asking.ask { youtube(original.sourceId) } ?: return null
        val lines = found.synced?.takeUnless(::isInstrumental) ?: return null
        return found.copy(synced = stretch(lines, editRatio(edit, seconds, original.durationMs / 1000.0)!!), original = original.title)
    }

    // ---- LRCLIB's address ----

    private suspend fun search(vararg query: Pair<String, String?>): List<Record>? = get("search", ListSerializer(Record.serializer()), *query)

    private suspend fun <T : Any> get(path: String, shape: KSerializer<T>, vararg query: Pair<String, String?>): T? {
        val url = "$library/$path".toHttpUrl().newBuilder().apply { for ((key, value) in query) if (!value.isNullOrEmpty()) addQueryParameter(key, value) }.build()
        val request = Request.Builder().url(url).header("user-agent", USER_AGENT).build()
        val text = http.newCall(request).await().use { response ->
            if (response.code == 404) return null
            if (!response.isSuccessful) throw YouTubeException("LRCLIB answered ${response.code}", response.code)
            withContext(Dispatchers.IO) { response.body.string() }
        }
        return lenientJson.decodeFromString(shape.nullable, text)
    }

    // ---- what's kept on disk ----

    private fun file(id: String): File? = folder?.let { File(it, id.map { c -> if (c.isLetterOrDigit() || c == '-' || c == '_') c else '_' }.joinToString("") + ".json") }

    private fun read(id: String): Known? {
        val saved = runCatching { lenientJson.decodeFromString(Saved.serializer(), file(id)!!.readText()) }.getOrNull() ?: return null
        val days = (clock() - saved.savedAt) / 86_400_000.0
        return if (saved.version != VERSION || days > (if (saved.lyrics == null) NOT_FOUND_DAYS else FOUND_DAYS)) null else Known(saved.lyrics)
    }

    private fun write(id: String, lyrics: Lyrics?) {
        runCatching {
            val file = file(id) ?: return
            file.parentFile?.mkdirs()
            val part = File(file.path + ".part")
            part.writeText(lenientJson.encodeToString(Saved.serializer(), Saved(VERSION, clock(), lyrics)))
            if (!part.renameTo(file)) part.delete()
        }
    }

    internal companion object {
        const val VERSION = 1
        const val FOUND_DAYS = 60.0
        const val NOT_FOUND_DAYS = 3.0
        const val USER_AGENT = "VyseMusic (free Android music player)"
        private val INSTRUMENTAL_TITLE = Regex("\\binstrumental\\b|\\btype beat\\b|\\bbeat only\\b", RegexOption.IGNORE_CASE)
        private val ASIDE = Regex("\\s*[(\\[].*$")
        private val TIMES = Regex("\\[[^\\]]*\\]")
        private val READS_LIKE_A_VIDEO = Regex("\\s[-–—|｜]\\s")

        /** timed lyrics that can belong to this recording: some words, none after the song is over */
        fun fits(lines: List<LyricLine>, track: Track): Boolean {
            val last = lines.lastOrNull { it.text != INTERLUDE } ?: return false
            return track.durationMs <= 0 || last.time <= track.durationMs / 1000.0 + 3
        }

        fun lyricsOf(record: Record): Lyrics? {
            if (record.instrumental == true) return Lyrics("lrclib", listOf(LyricLine(0.0, INTERLUDE)))
            val lines = record.syncedLyrics?.let(::parseLrc).orEmpty()
            if (lines.isNotEmpty() && !isInstrumental(lines)) return Lyrics("lrclib", lines, record.plainLyrics)
            return record.plainLyrics?.trim()?.ifEmpty { null }?.let { Lyrics("lrclib", null, it) }
        }

        /** the closest search result: same song, same artist, about the same length, timed preferred */
        fun pickBest(title: String, artists: List<String>, durationMs: Long, records: List<Record>, strictArtist: Boolean = true): Record? {
            val core = coreTitle(title)
            val wanted = artists.map { fold(cleanArtistName(it)) }.filter { it.isNotEmpty() }
            val seconds = durationMs / 1000.0
            var best: Record? = null
            var top = 0.0
            for (record in records) {
                val titleScore = similarity(core, coreTitle(record.trackName ?: ""))
                val theirs = listOf(fold(record.artistName ?: "")) + splitArtists(record.artistName ?: "").map(::fold)
                val artistScore = if (wanted.isEmpty()) 0.6 else wanted.maxOf { w -> theirs.maxOf { similarity(w, it) } }
                val length = record.duration ?: 0.0
                val gap = if (seconds > 0 && length > 0) abs(length - seconds) else 0.0
                if (titleScore < 0.75 || gap > 8) continue
                // a label's channel isn't the artist; a free search may keep a sure title at the same length
                if (artistScore < 0.5 && (strictArtist || titleScore < 0.9 || gap > 3)) continue
                val score = titleScore + artistScore - gap / 10 + (if (record.syncedLyrics.isNullOrEmpty()) 0.0 else 0.5)
                if (best == null || score > top) {
                    best = record
                    top = score
                }
            }
            return best
        }

        /** the record most likely to be the original of an edit: timed, not an edit itself, of a fitting length */
        fun pickOriginal(name: String, artist: String, edit: SongEdit, editSeconds: Double, records: List<Record>): Pair<Record, Double>? {
            val wanted = fold(name)
            val who = fold(cleanArtistName(artist))
            return records.mapNotNull { record ->
                val theirs = record.trackName ?: ""
                if (record.syncedLyrics.isNullOrEmpty() || editOf(theirs) != null) return@mapNotNull null
                val titleScore = max(similarity(wanted, coreTitle(theirs)), similarity(wanted, fold(theirs)))
                val ratio = editRatio(edit, editSeconds, record.duration ?: 0.0)
                if (titleScore < 0.85 || ratio == null) return@mapNotNull null
                // an edit is often posted by someone else, so the artist only helps
                Triple(record, ratio, titleScore + 0.5 * (if (who.isEmpty()) 0.0 else similarity(who, fold(record.artistName ?: ""))))
            }.maxByOrNull { it.third }?.let { it.first to it.second }
        }
    }
}
