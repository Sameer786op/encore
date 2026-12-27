package app.encore.player.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.util.UUID

// An import: songs from a link or an export, each matched to YouTube Music, checked by you, then
// added to a playlist or to Liked Songs. A job is a plain value the app saves, and these are its
// rules, the desktop app's `imports/manager.ts` and the iPhone's ImportJobs.swift.

@Serializable
enum class ImportOrigin(val label: String) {
    @SerialName("spotify") Spotify("Spotify"),
    @SerialName("apple") Apple("Apple Music"),
    @SerialName("youtube") YouTube("YouTube Music"),
    @SerialName("csv") Csv("CSV file"),
}

/** where an import's songs go: a new playlist of this name, or Liked Songs */
@Serializable
data class ImportDestination(/** null for Liked Songs */ val playlist: String? = null) {
    val label get() = playlist?.let { "New playlist “$it”" } ?: "Liked Songs"

    companion object {
        val Liked = ImportDestination()
    }
}

@Serializable
enum class ImportStatus {
    @SerialName("matching") Matching,
    @SerialName("review") Review,
    @SerialName("done") Done,
}

@Serializable
data class ImportItem(
    val source: SourceTrack,
    val status: MatchStatus = MatchStatus.Pending,
    val candidates: List<MatchCandidate> = emptyList(),
    /** the song that will be added, when it was picked by hand */
    val chosen: Track? = null,
) {
    /** the song that will be added, if any */
    val picked: Track? get() = chosen ?: candidates.firstOrNull()?.track
    /** found, or checked and taken */
    val adds get() = status == MatchStatus.Matched || status == MatchStatus.Accepted
}

@Serializable
data class ImportJob(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val origin: ImportOrigin,
    val destination: ImportDestination,
    val status: ImportStatus = ImportStatus.Matching,
    val createdAt: Long,
    val note: String? = null,
    val resultPlaylistId: String? = null,
    val items: List<ImportItem>,
) {
    val total get() = items.size

    fun count(status: MatchStatus): Int = items.count { it.status == status }

    val found get() = items.count { it.adds }

    /** songs still to look up, in order */
    val pending: List<Int> get() = items.indices.filter { items[it].status == MatchStatus.Pending }

    /** what finishing adds, in the order of the source */
    val tracksToAdd: List<Track> get() = items.filter { it.adds }.mapNotNull { it.picked }.uniqueBy { it.id }

    /** a song's search is done: what was found, or null when YouTube Music had no answer for it */
    fun settle(index: Int, candidates: List<MatchCandidate>?): ImportJob {
        val item = items.getOrNull(index)?.takeIf { it.status == MatchStatus.Pending } ?: return this
        var source = item.source
        val best = candidates?.firstOrNull()
        val status = when {
            candidates == null -> MatchStatus.Missing
            source.videoId != null && best != null -> MatchStatus.Matched
            else -> classify(source, best)
        }
        // Takeout playlists only know the video id; show the real name once it's known
        if (source.videoId != null && source.title.isEmpty() && best != null) {
            source = source.copy(title = best.track.title, artists = best.track.artists.map { it.name }, durationMs = best.track.durationMs)
        }
        return with(index, ImportItem(source, status, candidates ?: emptyList())).settled()
    }

    /** another song instead of the best guess, or null to leave it out */
    fun choose(index: Int, track: Track?): ImportJob {
        val item = items.getOrNull(index)
        if (item == null || item.status == MatchStatus.Pending || status == ImportStatus.Done) return this
        return with(index, item.copy(status = if (track == null) MatchStatus.Skipped else MatchStatus.Accepted, chosen = track))
    }

    /** the best guess for everything waiting for a look */
    fun acceptSuggestions(): ImportJob =
        copy(items = items.map { if (it.status == MatchStatus.Review && it.candidates.isNotEmpty()) it.copy(status = MatchStatus.Accepted) else it })

    private fun with(index: Int, item: ImportItem) = copy(items = items.toMutableList().also { it[index] = item })

    internal fun settled(): ImportJob =
        if (status == ImportStatus.Matching && items.none { it.status == MatchStatus.Pending }) copy(status = ImportStatus.Review) else this

    companion object {
        /** songs that come with their YouTube Music track need no matching */
        fun of(name: String, origin: ImportOrigin, destination: ImportDestination, tracks: List<SourceTrack>, note: String? = null, now: Long): ImportJob = ImportJob(
            name = name, origin = origin, destination = destination, note = note, createdAt = now,
            items = tracks.map { source -> source.track?.let { ImportItem(source, MatchStatus.Matched, listOf(MatchCandidate(it, 1.0))) } ?: ImportItem(source) },
        ).settled()
    }
}

/** the tabs of an import's review page */
enum class ImportTab(val label: String) {
    Review("To check"),
    Found("Found"),
    Missing("Not found"),
    Skipped("Left out"),
    All("All");

    fun holds(status: MatchStatus): Boolean = when (this) {
        Review -> status == MatchStatus.Review
        Found -> status == MatchStatus.Matched || status == MatchStatus.Accepted
        Missing -> status == MatchStatus.Missing
        Skipped -> status == MatchStatus.Skipped
        All -> true
    }
}
