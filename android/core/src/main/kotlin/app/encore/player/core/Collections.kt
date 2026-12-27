package app.encore.player.core

import kotlinx.serialization.Serializable
import java.text.Collator
import java.text.Normalizer
import java.util.Locale
import java.util.UUID

// Your playlists, saved albums and followed artists, with the desktop app's rules
// (`main/library/library.ts`) and its find and sort for lists (`components/ListTools.tsx`).
// Plain values with no Android in them, so the rules can be tested; times are epoch milliseconds.

@Serializable
data class PlaylistItem(
    /** the same song can be in a playlist twice, so each entry has its own id */
    val itemId: String = UUID.randomUUID().toString(),
    val track: Track,
    val addedAt: Long,
)

@Serializable
data class Playlist(
    val id: String,
    val name: String,
    val createdAt: Long,
    val updatedAt: Long,
    val items: List<PlaylistItem> = emptyList(),
    /** a copy of a playlist in a connected account, kept in step with it: the account's name, e.g. "YouTube Music" */
    val synced: String? = null,
) {
    val tracks: List<Track> get() = items.map { it.track }
}

@Serializable
data class SavedAlbum(val album: AlbumSummary, val savedAt: Long)

@Serializable
data class FollowedArtist(val artist: ArtistSummary, val followedAt: Long)

/** everything you keep besides liked songs; every change is a new value */
@Serializable
data class Collections(
    val playlists: List<Playlist> = emptyList(),
    val albums: List<SavedAlbum> = emptyList(),
    val artists: List<FollowedArtist> = emptyList(),
) {
    fun playlist(id: String): Playlist? = playlists.firstOrNull { it.id == id }

    fun isSaved(albumId: String): Boolean = albums.any { it.album.id == albumId }

    fun isFollowing(artistId: String): Boolean = artists.any { it.artist.id == artistId }
}

/** a blank name becomes "New playlist"; the new one is first in the list */
fun Collections.createPlaylist(name: String, tracks: List<Track> = emptyList(), now: Long): Collections {
    val made = Playlist(UUID.randomUUID().toString(), name.trim().ifEmpty { "New playlist" }, now, now, tracks.map { PlaylistItem(track = it, addedAt = now) })
    return copy(playlists = listOf(made) + playlists)
}

/** a blank name changes nothing */
fun Collections.renamePlaylist(id: String, name: String, now: Long): Collections {
    val trimmed = name.trim()
    return if (trimmed.isEmpty()) this else change(id, now) { it.copy(name = trimmed) }
}

fun Collections.deletePlaylist(id: String): Collections = copy(playlists = playlists.filter { it.id != id })

/** adds to the end, songs already there included */
fun Collections.addToPlaylist(id: String, tracks: List<Track>, now: Long): Collections =
    if (tracks.isEmpty()) this else change(id, now) { list -> list.copy(items = list.items + tracks.map { PlaylistItem(track = it, addedAt = now) }) }

fun Collections.removeFromPlaylist(id: String, itemId: String, now: Long): Collections =
    if (playlist(id)?.items?.any { it.itemId == itemId } != true) this else change(id, now) { list -> list.copy(items = list.items.filter { it.itemId != itemId }) }

/** [itemIds] is the full new order; unknown ids are ignored, and entries it leaves out keep their place at the end */
fun Collections.reorderPlaylist(id: String, itemIds: List<String>, now: Long): Collections {
    val items = playlist(id)?.items ?: return this
    val byId = items.associateBy { it.itemId }
    val listed = LinkedHashSet(itemIds)
    val ordered = listed.mapNotNull { byId[it] } + items.filter { it.itemId !in listed }
    return if (ordered.map { it.itemId } == items.map { it.itemId }) this else change(id, now) { it.copy(items = ordered) }
}

/** an account's copy that becomes a playlist of your own */
fun Collections.detachPlaylist(id: String): Collections = copy(playlists = playlists.map { if (it.id == id) it.copy(synced = null) else it })

/**
 * Makes playlist [id] (or a new one, when it's gone) hold exactly [songs], in order, for an account's copy
 * of one of its playlists. Songs already there keep their entry and the day they were added.
 * Answers with the playlist's id.
 */
fun Collections.mirrorPlaylist(id: String?, name: String, songs: List<Track>, synced: String, now: Long): Pair<Collections, String> {
    val old = id?.let(::playlist)
    if (old == null) {
        val made = Playlist(UUID.randomUUID().toString(), name, now, now, songs.map { PlaylistItem(track = it, addedAt = now) }, synced)
        return copy(playlists = listOf(made) + playlists) to made.id
    }
    val spare = old.items.groupByTo(HashMap()) { it.track.id }.mapValues { ArrayDeque(it.value) }
    val items = songs.map { song ->
        // the song's details may have changed (a better cover, a new title)
        spare[song.id]?.removeFirstOrNull()?.let { it.copy(track = song.withLength(song.id, it.track.durationMs)) } ?: PlaylistItem(track = song, addedAt = now)
    }
    if (old.items == items && old.name == name && old.synced == synced) return this to old.id
    return copy(playlists = playlists.map { if (it.id == old.id) it.copy(name = name, items = items, synced = synced, updatedAt = now) else it }) to old.id
}

private fun Collections.change(id: String, now: Long, edit: (Playlist) -> Playlist): Collections =
    copy(playlists = playlists.map { if (it.id == id) edit(it).copy(updatedAt = now) else it })

/** saving again refreshes the details but keeps when it was first saved */
fun Collections.setSaved(album: AlbumSummary, saved: Boolean, now: Long): Collections = when {
    !saved -> copy(albums = albums.filter { it.album.id != album.id })
    isSaved(album.id) -> copy(albums = albums.map { if (it.album.id == album.id) it.copy(album = album) else it })
    else -> copy(albums = listOf(SavedAlbum(album, now)) + albums)
}

fun Collections.setFollowing(artist: ArtistSummary, on: Boolean, now: Long): Collections = when {
    !on -> copy(artists = artists.filter { it.artist.id != artist.id })
    isFollowing(artist.id) -> copy(artists = artists.map { if (it.artist.id == artist.id) it.copy(artist = artist) else it })
    else -> copy(artists = listOf(FollowedArtist(artist, now)) + artists)
}

/** a song's length, for lists that came without one: YouTube Music's home gives none */
fun Track.withLength(id: String, durationMs: Long): Track = if (this.id == id && this.durationMs <= 0) copy(durationMs = durationMs) else this

fun Collections.withLength(id: String, durationMs: Long): Collections {
    if (playlists.none { list -> list.items.any { it.track.id == id && it.track.durationMs <= 0 } }) return this
    return copy(playlists = playlists.map { list -> list.copy(items = list.items.map { it.copy(track = it.track.withLength(id, durationMs)) }) })
}

// ---- find and sort ----

private val MARKS = Regex("\\p{Mn}+")

/** lower case with accents taken off */
fun foldText(text: String): String = MARKS.replace(Normalizer.normalize(text, Normalizer.Form.NFD), "").lowercase(Locale.ROOT)

/** every word typed appears somewhere in the fields, ignoring case and accents */
fun matchesFind(query: String, vararg fields: String?): Boolean {
    val words = foldText(query).split(' ', '\t', '\n').filter { it.isNotEmpty() }
    if (words.isEmpty()) return true
    val text = foldText(fields.filterNotNull().joinToString(" "))
    return words.all { it in text }
}

private val collator: Collator by lazy { Collator.getInstance().apply { strength = Collator.PRIMARY } }
private val CHUNKS = Regex("\\d+|\\D+")

/** for sorting by name: case and accents ignored, and "Track 2" before "Track 10" */
fun compareText(a: String, b: String): Int {
    val x = CHUNKS.findAll(a).map { it.value }.toList()
    val y = CHUNKS.findAll(b).map { it.value }.toList()
    for (i in 0 until minOf(x.size, y.size)) {
        val order = if (x[i][0].isDigit() && y[i][0].isDigit()) {
            val m = x[i].trimStart('0')
            val n = y[i].trimStart('0')
            if (m.length != n.length) m.length.compareTo(n.length) else m.compareTo(n)
        } else collator.compare(x[i], y[i])
        if (order != 0) return order
    }
    return x.size.compareTo(y.size)
}

private val byText = Comparator<String> { a, b -> compareText(a, b) }

enum class PlaylistSort(val label: String) { Recent("Recently updated"), Added("Recently added"), Name("Name") }

enum class AlbumSort(val label: String) { Recent("Recently saved"), Title("Title"), Artist("Artist"), Year("Release year") }

enum class ArtistSort(val label: String) { Recent("Recently followed"), Name("Name") }

enum class TrackSort(val label: String) { Custom("Custom order"), Title("Title"), Artist("Artist"), Album("Album"), Duration("Duration") }

fun findPlaylists(playlists: List<Playlist>, query: String, sort: PlaylistSort): List<Playlist> {
    val found = playlists.filter { matchesFind(query, it.name) }
    return when (sort) {
        PlaylistSort.Recent -> found.sortedByDescending { it.updatedAt }
        PlaylistSort.Added -> found.sortedByDescending { it.createdAt }
        PlaylistSort.Name -> found.sortedWith(compareBy(byText) { it.name })
    }
}

fun findAlbums(albums: List<SavedAlbum>, query: String, sort: AlbumSort): List<AlbumSummary> {
    fun artists(it: SavedAlbum) = it.album.artists.joinToString(", ") { a -> a.name }
    val found = albums.filter { matchesFind(query, it.album.title, artists(it), it.album.year) }
    val sorted = when (sort) {
        AlbumSort.Recent -> found.sortedByDescending { it.savedAt }
        AlbumSort.Title -> found.sortedWith(compareBy(byText) { it.album.title })
        AlbumSort.Artist -> found.sortedWith(compareBy<SavedAlbum, String>(byText) { artists(it) }.thenBy(byText) { it.album.title })
        // newest first; albums with no year go last
        AlbumSort.Year -> found.sortedWith(compareByDescending<SavedAlbum> { it.album.year?.toIntOrNull() ?: 0 }.thenBy(byText) { it.album.title })
    }
    return sorted.map { it.album }
}

fun findArtists(artists: List<FollowedArtist>, query: String, sort: ArtistSort): List<ArtistSummary> {
    val found = artists.filter { matchesFind(query, it.artist.name) }
    return when (sort) {
        ArtistSort.Recent -> found.sortedByDescending { it.followedAt }
        ArtistSort.Name -> found.sortedWith(compareBy(byText) { it.artist.name })
    }.map { it.artist }
}

/** the songs to show, each with where it sits in the full list (so playlist rows keep their own ids) */
fun findTracks(tracks: List<Track>, query: String, sort: TrackSort): List<IndexedValue<Track>> {
    val found = tracks.withIndex().filter { (_, t) -> matchesFind(query, t.title, t.artistNames, t.album?.title) }
    return when (sort) {
        TrackSort.Custom -> found
        TrackSort.Title -> found.sortedWith(compareBy(byText) { it.value.title })
        TrackSort.Artist -> found.sortedWith(
            compareBy<IndexedValue<Track>, String>(byText) { it.value.artistNames }.thenBy(byText) { it.value.album?.title.orEmpty() }.thenBy(byText) { it.value.title },
        )
        TrackSort.Album -> found.sortedWith(compareBy<IndexedValue<Track>, String>(byText) { it.value.album?.title.orEmpty() }.thenBy(byText) { it.value.title })
        TrackSort.Duration -> found.sortedBy { it.value.durationMs }
    }
}

/** the covers a playlist shows: four different ones make a grid, otherwise the first alone */
fun mosaicArtwork(tracks: List<Track>): List<String> {
    val covers = tracks.asSequence().mapNotNull { it.artwork }.distinct().take(4).toList()
    return if (covers.size == 4) covers else covers.take(1)
}
