package app.encore.player.data

import android.os.SystemClock
import app.encore.player.core.Mood
import app.encore.player.core.MoodSigns
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.WordCounts
import app.encore.player.core.moodsOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * What each song's mood is worked out from ([app.encore.player.core.moodsOf]): YouTube Music's tags for it and a count of its
 * telling words. Asked for once and kept, a few at a time. A song costs about 40 KB to ask about, so what asks for many
 * looks at the connection first. Safe from any thread.
 */
class SongMoods(
    private val file: File,
    /** YouTube Music's tags for a song; throws when it couldn't be asked */
    private val tags: suspend (Track) -> List<String>,
    /** how many telling words it has; null when its words aren't known */
    private val words: suspend (Track) -> WordCounts?,
) {
    @Serializable
    private data class Kept(val id: String, val tags: List<String>, val words: WordCounts? = null, val at: Long = 0) {
        val signs get() = MoodSigns(tags, words)
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val writing = Dispatchers.IO.limitedParallelism(1)
    private val json = Json { ignoreUnknownKeys = true }
    private val kept = ConcurrentHashMap<String, Kept>()
    private val asking = HashMap<String, Deferred<MoodSigns?>>()
    private val turns = Semaphore(AT_ONCE)
    private val read = CompletableDeferred<Unit>()
    @Volatile private var failures = 0
    @Volatile private var restUntil = 0L

    init {
        scope.launch(writing) {
            // the newest line about a song is the one that counts; one cut short by the phone dying is left out
            runCatching { if (file.exists()) file.forEachLine { line -> runCatching { json.decodeFromString(Kept.serializer(), line).let { kept[it.id] = it } } } }
            read.complete(Unit)
        }
    }

    suspend fun ready() = read.await()

    /** YouTube Music has stopped answering for now */
    val resting: Boolean get() = SystemClock.elapsedRealtime() < restUntil

    fun knows(track: Track): Boolean = kept.containsKey(track.id)

    /** the moods of a song that's been looked at, strongest first */
    fun moods(track: Track): List<Mood> = kept[track.id]?.let { moodsOf(it.signs) }.orEmpty()

    private fun fresh(k: Kept) = System.currentTimeMillis() - k.at < (if (k.words != null) KEEP_DAYS else WORDS_AGAIN_DAYS) * DAY_MS

    fun isFresh(track: Track): Boolean = kept[track.id]?.let(::fresh) == true

    /** what a song's mood is worked out from; asked for if it isn't known and [ask] allows it, null when it can't be found out */
    suspend fun signs(track: Track, ask: Boolean = true): MoodSigns? {
        ready()
        val known = kept[track.id]
        if (known != null && (fresh(known) || !ask)) return known.signs
        if (!ask) return null
        val job = synchronized(asking) {
            asking.getOrPut(track.id) {
                scope.async {
                    try {
                        turns.withPermit { look(track) } ?: known?.signs
                    } finally {
                        synchronized(asking) { asking.remove(track.id) }
                    }
                }
            }
        }
        return job.await()
    }

    private suspend fun look(track: Track): MoodSigns? {
        if (resting) return null
        return try {
            val found = coroutineScope {
                val words = async { runCatching { words(track) }.onFailure { if (it is CancellationException) throw it }.getOrNull() }
                Kept(track.id, if (track.source == TrackSource.Station) emptyList() else tags(track), words.await(), System.currentTimeMillis())
            }
            failures = 0
            kept[track.id] = found
            scope.launch(writing) {
                runCatching {
                    file.parentFile?.mkdirs()
                    file.appendText(json.encodeToString(Kept.serializer(), found) + "\n")
                }
            }
            found.signs
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            if (++failures >= FAILURES) {
                failures = 0
                restUntil = SystemClock.elapsedRealtime() + REST_MS
            }
            null
        }
    }

    private companion object {
        const val DAY_MS = 86_400_000L
        /** a song's mood doesn't change; the tags do get better now and then */
        const val KEEP_DAYS = 180
        /** its words weren't known: someone may have written them down since */
        const val WORDS_AGAIN_DAYS = 30
        const val AT_ONCE = 3
        /** this many failures in a row and it stops asking for a while */
        const val FAILURES = 4
        const val REST_MS = 10 * 60_000L
    }
}
