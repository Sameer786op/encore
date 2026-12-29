package app.encore.player.core

import kotlinx.serialization.Serializable

// Spotting new releases, by the desktop's rules (`main/feed/releases.ts`): every release seen is remembered, per artist.
// The first time an artist is looked at, everything already out is the baseline; what turns up after that is new.

@Serializable
data class SeenRelease(val album: AlbumSummary, val artist: ArtistSummary, val firstSeenAt: Long, val baseline: Boolean)

fun diffReleases(artist: ArtistSummary, releases: List<AlbumSummary>, seen: Set<String>, firstLook: Boolean, now: Long): List<SeenRelease> =
    releases.filter { it.id !in seen }.uniqueBy { it.id }.map { SeenRelease(it, artist, now, firstLook) }

private const val NEW_FOR = 45L * 24 * 60 * 60 * 1000

data class ReleaseItem(val album: AlbumSummary, val artist: ArtistSummary, val isNew: Boolean)

/** what's shown: genuinely new releases first, then this year's from your artists, best-loved artists first. In January and February last year's still count */
fun releasesToShow(all: List<SeenRelease>, rank: Map<String, Int>, now: Long, year: Int, month: Int, limit: Int = 30): List<ReleaseItem> {
    val since = year - if (month <= 2) 1 else 0
    fun place(r: SeenRelease) = rank[r.artist.id] ?: 999
    fun yearOf(r: SeenRelease) = r.album.year?.toIntOrNull() ?: 0
    val fresh = all.filter { !it.baseline && it.firstSeenAt >= now - NEW_FOR }.sortedWith(compareByDescending<SeenRelease> { it.firstSeenAt }.thenBy(::place))
    val thisYear = all.filter { it.baseline && yearOf(it) >= since }.sortedWith(compareByDescending(::yearOf).thenBy(::place))
    return (fresh + thisYear).uniqueBy { it.album.id }.take(limit).map { ReleaseItem(it.album, it.artist, isNew = !it.baseline) }
}

/** what the notification says: one release names its artist and title, several count them and name up to three artists */
fun releaseNotice(items: List<SeenRelease>): Pair<String, String>? {
    val first = items.firstOrNull() ?: return null
    if (items.size == 1) return "New from ${first.artist.name}" to first.album.title + first.album.kind?.let { " ($it)" }.orEmpty()
    val artists = items.map { it.artist.name }.distinct()
    return "${items.size} new releases" to "From ${artists.take(3).joinToString(", ")}" + if (artists.size > 3) " and more" else ""
}

/** the artists you play most, by how long you've listened to each lately, the most first */
fun mostPlayedArtists(plays: List<PlayRecord>, now: Long, limit: Int): List<ArtistSummary> {
    val from = now - 180L * 24 * 60 * 60 * 1000
    val time = LinkedHashMap<String, Pair<ArtistSummary, Double>>()
    for (play in plays) {
        if (play.at < from || !play.counts) continue
        // the first artist named is whose song it is
        val artist = play.track.artists.firstOrNull() ?: continue
        val id = artist.id?.takeIf { it.startsWith("UC") } ?: continue
        time[id] = ArtistSummary(id, artist.name) to (time[id]?.second ?: 0.0) + play.seconds
    }
    return time.values.sortedByDescending { it.second }.take(limit).map { it.first }
}
