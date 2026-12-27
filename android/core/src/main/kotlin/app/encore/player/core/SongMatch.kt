package app.encore.player.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

// Finding the YouTube Music version of a song from somewhere else (a Spotify playlist, an Apple
// Music page, a data export): the desktop app's `matching/score.ts`, rule for rule, so a song is
// matched the same way on every device. Matcher.kt (in :youtube) does the searching.

/** above this, with a solid title and artist, a match is taken without asking */
const val MATCH_CONFIDENT = 0.82
/** above this a match is shown for review; below it the song counts as not found */
const val MATCH_PLAUSIBLE = 0.55

/** a song as another service describes it */
@Serializable
data class SourceTrack(
    val title: String,
    val artists: List<String> = emptyList(),
    val album: String? = null,
    val durationMs: Long? = null,
    /** a YouTube video id, when the source already knows it (YouTube links, Takeout) */
    val videoId: String? = null,
    /** the id on the original service, e.g. spotify:track:… */
    val externalId: String? = null,
    /** set when the source already gave a full YouTube Music track */
    val track: Track? = null,
)

/** a YouTube Music song as its own source: nothing to look up */
fun Track.asSource() = SourceTrack(title, artists.map { it.name }, album?.title, durationMs, sourceId, track = this)

@Serializable
data class MatchCandidate(val track: Track, /** 0…1, how sure we are this is the same song */ val score: Double)

@Serializable
enum class MatchStatus {
    @SerialName("pending") Pending,
    @SerialName("matched") Matched,
    @SerialName("review") Review,
    @SerialName("missing") Missing,
    @SerialName("accepted") Accepted,
    @SerialName("skipped") Skipped,
}

/**
 * Tags that make a recording a different version of a song. Only these count when comparing;
 * neutral ones like "remastered" are ignored.
 */
private val VERSION_TAGS = listOf(
    "live" to "\\blive\\b|\\ben vivo\\b|\\bao vivo\\b",
    "remix" to "\\bremix\\b|\\brmx\\b|\\bmix\\b(?! ?tape)|\\bbootleg\\b|\\bflip\\b|\\brework\\b|\\bvip\\b",
    "acoustic" to "\\bacoustic\\b|\\bunplugged\\b",
    "instrumental" to "\\binstrumental\\b|\\bkaraoke\\b|\\boff vocal\\b",
    "cover" to "\\bcover\\b|\\btribute\\b",
    "sped up" to "\\bsped up\\b|\\bspeed up\\b|\\bnightcore\\b",
    "slowed" to "\\bslowed\\b|\\breverb\\b",
    "acapella" to "\\ba ?cap+ella\\b|\\bvocals? only\\b",
    "extended" to "\\bextended\\b|\\bclub mix\\b",
    "edit" to "\\b(?:radio |single |short )?edit\\b",
    "demo" to "\\bdemo\\b",
    "8d" to "\\b8d\\b",
    "lofi" to "\\blo ?fi\\b",
    "orchestral" to "\\borchestral\\b|\\bsymphonic\\b",
    "piano" to "\\bpiano (?:version|cover)\\b",
).map { (tag, pattern) -> tag to Regex(pattern) }

fun versionTags(title: String): Set<String> {
    val folded = fold(title)
    return VERSION_TAGS.filter { it.second.containsMatchIn(folded) }.mapTo(HashSet()) { it.first }
}

private fun namesOf(credits: List<String>): List<String> = credits.flatMap { splitArtists(cleanArtistName(it)) }.map(::fold).filter { it.isNotEmpty() }

/** 1 when the main artist matches, partial credit for close spellings */
fun artistScore(source: List<String>, candidate: List<String>): Double {
    val a = namesOf(source)
    val b = namesOf(candidate)
    if (a.isEmpty()) return 0.6 // nothing to compare: neutral
    if (b.isEmpty()) return 0.3
    fun best(name: String) = b.maxOf { similarity(name, it) }
    // the first credited artist matters most, the rest are a bonus
    val primary = best(a[0])
    val others = if (a.size > 1) a.drop(1).map(::best).average() else primary
    // "Artist - Topic" channels sometimes list only the main artist; never punish missing extras much
    val credited = min(1.0, primary * 0.85 + others * 0.15)
    // services credit differently (a film song's composer first on Spotify, its singer first on YouTube), so any artist in common counts
    return max(credited, a.maxOf(::best) * 0.85)
}

fun titleScore(source: String, candidate: String): Double = max(
    similarity(fold(stripFeatures(source)), fold(stripFeatures(candidate))),
    similarity(coreTitle(source), coreTitle(candidate)) * 0.97,
)

fun durationScore(sourceMs: Long?, candidateMs: Long): Double {
    if (sourceMs == null || sourceMs <= 0 || candidateMs <= 0) return 0.7 // unknown: neutral-ish
    val apart = abs(sourceMs - candidateMs) / 1000.0
    return when {
        apart <= 3 -> 1.0
        apart <= 8 -> 0.85
        apart <= 15 -> 0.55
        apart <= 30 -> 0.25
        else -> 0.0
    }
}

/** different versions (live vs studio, remix, sped up…) are different songs */
fun versionPenalty(source: String, candidate: String): Double {
    val a = versionTags(source)
    val b = versionTags(candidate)
    return min(0.6, (b - a).size * 0.25 + (a - b).size * 0.2)
}

data class ScoreParts(val title: Double, val artist: Double, val duration: Double, val versionPenalty: Double, val total: Double)

fun scoreCandidate(source: SourceTrack, candidate: Track): ScoreParts {
    val title = titleScore(source.title, candidate.title)
    // a "(feat. X)" in either title is a credit too
    val artist = artistScore(source.artists + featuredIn(source.title), candidate.artists.map { it.name } + featuredIn(candidate.title))
    val duration = durationScore(source.durationMs, candidate.durationMs)
    val penalty = versionPenalty(source.title, candidate.title)
    var total = (title * 0.5 + artist * 0.32 + duration * 0.18 - penalty).coerceIn(0.0, 1.0)
    // minutes apart is a different recording, however alike the names are
    if (duration == 0.0) total = min(total, MATCH_CONFIDENT - 0.05)
    return ScoreParts(title, artist, duration, penalty, total)
}

/** the best guesses for a song, most likely first; equal scores keep the search's order */
fun rankCandidates(source: SourceTrack, tracks: List<Track>, limit: Int = 5): List<MatchCandidate> =
    tracks.uniqueBy { it.id }.map { it to scoreCandidate(source, it).total }.sortedByDescending { it.second }.take(limit)
        .map { (track, total) -> MatchCandidate(track, Math.round(total * 1000) / 1000.0) }

/** a music video or upload as the song it holds, read from its title the way that fits the song best */
fun videoAsSong(source: SourceTrack, video: Track): Track = videoReadings(video.title, video.artists.map { it.name })
    .map { reading ->
        // the channel's id only belongs to the artist it is
        video.copy(title = reading.title, artists = reading.artists.map { name -> ArtistRef(video.artists.firstOrNull { fold(it.name) == fold(name) }?.id, name) })
    }
    .maxByOrNull { scoreCandidate(source, it).total }!!

fun classify(source: SourceTrack, best: MatchCandidate?): MatchStatus {
    if (best == null) return MatchStatus.Missing
    val parts = scoreCandidate(source, best.track)
    return when {
        parts.total >= MATCH_CONFIDENT && parts.title >= 0.8 && parts.artist >= 0.7 -> MatchStatus.Matched
        parts.total >= MATCH_PLAUSIBLE -> MatchStatus.Review
        else -> MatchStatus.Missing
    }
}

/** what to type into YouTube Music's search for a song; the second is looser, for songs with unusual credits */
fun searchQueries(source: SourceTrack): List<String> {
    val title = stripFeatures(source.title).trim()
    val artist = cleanArtistName(source.artists.firstOrNull() ?: "")
    return if (artist.isEmpty()) listOf(title) else listOf("$title $artist", title)
}

/** the same key for the same song from different services */
fun songKey(artist: String, title: String): String =
    "${fold(splitArtists(cleanArtistName(artist)).firstOrNull() ?: artist)}|${fold(stripFeatures(title))}"
