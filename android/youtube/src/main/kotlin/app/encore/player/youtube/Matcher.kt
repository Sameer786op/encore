package app.encore.player.youtube

import app.encore.player.core.MatchCandidate
import app.encore.player.core.MatchStatus
import app.encore.player.core.SourceTrack
import app.encore.player.core.Track
import app.encore.player.core.classify
import app.encore.player.core.rankCandidates
import app.encore.player.core.searchQueries
import app.encore.player.core.songKey
import app.encore.player.core.videoAsSong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import java.util.concurrent.ConcurrentHashMap

/** what the matcher asks YouTube Music */
interface MatchCatalog {
    suspend fun searchSongs(query: String): List<Track>
    /** music videos and uploads, for songs the song search doesn't carry (some aren't in it in every country) */
    suspend fun searchVideos(query: String): List<Track>
    suspend fun trackById(videoId: String): Track
}

/** what's kept per song: the search results, and whether videos were searched too */
@Serializable
data class MatchCacheEntry(val tracks: List<Track>, val videos: Boolean, val at: Long)

/**
 * Finds the YouTube Music version of a song from another service (the desktop's `matching/matcher.ts`).
 * Search results are cached per song, so re-imports never search twice for the same thing, and [pace] keeps
 * YouTube from being asked too much too fast.
 */
class Matcher(
    private val catalog: MatchCatalog,
    cache: Map<String, MatchCacheEntry> = emptyMap(),
    private val retryDelays: List<Long> = listOf(1000, 4000, 10_000),
    private val pace: SearchPace = SearchPace(),
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val kept = ConcurrentHashMap(cache)
    val cache: Map<String, MatchCacheEntry> get() = HashMap(kept)
    /** bumped on every change, so the app knows when to save */
    @Volatile var changes = 0
        private set

    private fun keyOf(source: SourceTrack) = source.videoId?.let { "yt:$it" } ?: songKey(source.artists.firstOrNull() ?: "", source.title)

    private fun remember(key: String, tracks: List<Track>, videos: Boolean) {
        kept[key] = MatchCacheEntry(tracks.take(KEEP), videos, clock())
        changes++
    }

    /** ranked guesses, best first; empty when there's nothing like it */
    suspend fun candidates(source: SourceTrack): List<MatchCandidate> {
        source.track?.let { return listOf(MatchCandidate(it, 1.0)) }
        val key = keyOf(source)
        kept[key]?.takeIf { clock() - it.at <= CACHE_MS }?.let { entry ->
            if (source.videoId != null) return entry.tracks.take(1).map { MatchCandidate(it, 1.0) }
            val known = rankCandidates(source, entry.tracks)
            // a weak guess from before videos were searched is worth another look
            if (entry.videos || classify(source, known.firstOrNull()) == MatchStatus.Matched) return known
        }
        source.videoId?.let { videoId ->
            // the source already knows the exact song; only its details are needed
            val track = retrying { catalog.trackById(videoId) }
            remember(key, listOf(track), videos = false)
            return listOf(MatchCandidate(track, 1.0))
        }
        fun sure(found: List<Track>) = classify(source, rankCandidates(source, found).firstOrNull()) == MatchStatus.Matched
        val found = ArrayList<Track>()
        val queries = searchQueries(source)
        for (query in queries) {
            found += retrying { catalog.searchSongs(query) }
            if (sure(found)) break
        }
        // YouTube Music's song search doesn't carry every song everywhere, but its official video,
        // official audio or a lyric video usually is, and plays the same
        if (!sure(found)) found += retrying { catalog.searchVideos(queries[0]) }.map { videoAsSong(source, it) }
        val ranked = rankCandidates(source, found, KEEP)
        remember(key, ranked.map { it.track }, videos = true)
        return ranked.take(5)
    }

    private suspend fun <T> retrying(work: suspend () -> T): T {
        for (wait in retryDelays) try {
            return pace.ask(work)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            delay(wait)
        }
        return pace.ask(work)
    }

    private companion object {
        /** cached results stay useful for a while; songs rarely move */
        const val CACHE_MS = 45L * 24 * 60 * 60 * 1000
        const val KEEP = 12
    }
}
