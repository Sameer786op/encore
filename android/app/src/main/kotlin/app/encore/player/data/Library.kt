package app.encore.player.data

import android.util.Log
import app.encore.player.core.AlbumSummary
import app.encore.player.core.ArtistSummary
import app.encore.player.core.Collections
import app.encore.player.core.FinishRate
import app.encore.player.core.PlayRecord
import app.encore.player.core.Playlist
import app.encore.player.core.Track
import app.encore.player.core.addToPlaylist
import app.encore.player.core.createPlaylist
import app.encore.player.core.finishRate
import app.encore.player.core.mirrorPlaylist
import app.encore.player.core.deletePlaylist
import app.encore.player.core.detachPlaylist
import app.encore.player.core.removeFromPlaylist
import app.encore.player.core.renamePlaylist
import app.encore.player.core.reorderPlaylist
import app.encore.player.core.setFollowing
import app.encore.player.core.setSaved
import app.encore.player.core.uniqueBy
import app.encore.player.core.withLength
import app.encore.player.sources.scrobbleAfter
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File

private const val TAG = "VyseLibrary"
private const val MOST_RECENT = 60

/**
 * What the phone remembers: liked songs, your playlists, saved albums and followed artists, what you
 * played lately, and every play with how long it was listened to. Small JSON files in the app's own
 * folder; plays are added to the end of theirs, one to a line, so a long history costs nothing to
 * keep. Used from the main thread; reading and writing happen in the background.
 */
class Library(private val folder: File) {
    private val scope = MainScope()
    private val files = LibraryFiles(folder)
    private val loaded = CompletableDeferred<Unit>()

    private val _liked = MutableStateFlow<List<Track>>(emptyList())
    /** newest first */
    val liked: StateFlow<List<Track>> = _liked.asStateFlow()
    private val _likedIds = MutableStateFlow<Set<String>>(emptySet())
    val likedIds: StateFlow<Set<String>> = _likedIds.asStateFlow()

    private val _recent = MutableStateFlow<List<Track>>(emptyList())
    /** the last songs played, newest first, each once */
    val recent: StateFlow<List<Track>> = _recent.asStateFlow()

    private val _plays = MutableStateFlow<List<PlayRecord>>(emptyList())
    /** every play, oldest first, with the one going on now at the end */
    val plays: StateFlow<List<PlayRecord>> = _plays.asStateFlow()

    private val _collections = MutableStateFlow(Collections())
    val collections: StateFlow<Collections> = _collections.asStateFlow()

    private val _ready = MutableStateFlow(false)
    /** what was saved has been read */
    val ready: StateFlow<Boolean> = _ready.asStateFlow()

    /** the play going on now: the last of [plays] */
    private var playing = false
    /** listening not yet added to [plays]: every change to it redraws the screens that sum it up */
    private var unsaved = 0.0

    init {
        scope.launch {
            val saved = files.load()
            _liked.value = saved.liked
            _likedIds.value = saved.liked.mapTo(HashSet()) { it.id }
            _recent.value = saved.recent
            _plays.value = saved.plays
            _collections.value = saved.collections
            _ready.value = true
            loaded.complete(Unit)
        }
    }

    /** changes asked for before the saved library has been read wait for it, so none is lost */
    private fun change(edit: () -> Unit) {
        if (loaded.isCompleted) edit() else scope.launch {
            loaded.await()
            edit()
        }
    }

    // ---- liked ----

    fun isLiked(track: Track): Boolean = track.id in _likedIds.value

    fun setLiked(track: Track, on: Boolean) = change {
        if (isLiked(track) == on) return@change
        _liked.value = if (on) listOf(track) + _liked.value else _liked.value.filter { it.id != track.id }
        _likedIds.value = _liked.value.mapTo(HashSet()) { it.id }
        files.saveLiked(_liked.value)
    }

    /** songs an import found, newest at the top, without the ones already liked */
    fun likeMany(tracks: List<Track>) = change {
        val fresh = tracks.uniqueBy { it.id }.filter { !isLiked(it) }
        if (fresh.isEmpty()) return@change
        _liked.value = fresh + _liked.value
        _likedIds.value = _liked.value.mapTo(HashSet()) { it.id }
        files.saveLiked(_liked.value)
    }

    // ---- a connected account's copies ----

    suspend fun awaitLoaded() = loaded.await()

    /** makes playlist [id] (or a new one) an exact copy of an account's playlist; its id. Only once loaded */
    fun mirrorPlaylist(id: String?, name: String, songs: List<Track>, synced: String, at: Long = System.currentTimeMillis()): String {
        val (after, made) = _collections.value.mirrorPlaylist(id, name, songs, synced, at)
        edit { _, _ -> after }
        return made
    }

    /** copies that become playlists of your own */
    fun detachPlaylists(ids: List<String>) = edit { c, _ -> ids.fold(c) { all, id -> all.detachPlaylist(id) } }
    fun deletePlaylists(ids: List<String>) = edit { c, _ -> ids.fold(c) { all, id -> all.deletePlaylist(id) } }

    // ---- playlists, albums, artists ----

    private fun edit(next: (Collections, Long) -> Collections) = change {
        val before = _collections.value
        val after = next(before, System.currentTimeMillis())
        if (after != before) {
            _collections.value = after
            files.saveCollections(after)
        }
    }

    /** [then] gets the new playlist */
    fun createPlaylist(name: String, tracks: List<Track> = emptyList(), then: (Playlist) -> Unit = {}) = change {
        edit { c, now -> c.createPlaylist(name, tracks, now) }
        then(_collections.value.playlists.first())
    }

    fun renamePlaylist(id: String, name: String) = edit { c, now -> c.renamePlaylist(id, name, now) }
    fun deletePlaylist(id: String) = edit { c, _ -> c.deletePlaylist(id) }
    fun addToPlaylist(id: String, tracks: List<Track>) = edit { c, now -> c.addToPlaylist(id, tracks, now) }
    fun removeFromPlaylist(id: String, itemId: String) = edit { c, now -> c.removeFromPlaylist(id, itemId, now) }
    fun reorderPlaylist(id: String, itemIds: List<String>) = edit { c, now -> c.reorderPlaylist(id, itemIds, now) }
    fun setSaved(album: AlbumSummary, on: Boolean) = edit { c, now -> c.setSaved(album, on, now) }
    fun setFollowing(artist: ArtistSummary, on: Boolean) = edit { c, now -> c.setFollowing(artist, on, now) }

    /** the player has found out how long a song is, which YouTube Music's home doesn't say */
    fun learned(id: String, durationMs: Long) = change {
        fun known(list: List<Track>) = list.map { it.withLength(id, durationMs) }
        known(_liked.value).let {
            if (it != _liked.value) {
                _liked.value = it
                files.saveLiked(it)
            }
        }
        known(_recent.value).let {
            if (it != _recent.value) {
                _recent.value = it
                files.saveRecent(it)
            }
        }
        if (playing) _plays.value = _plays.value.let { list -> list.dropLast(1) + list.last().let { it.copy(track = it.track.withLength(id, durationMs)) } }
        edit { c, _ -> c.withLength(id, durationMs) }
    }

    /** how often a song was heard to the end; null when it hasn't been played before */
    fun finishRate(track: Track, durationMs: Long): FinishRate? {
        val before = if (playing) _plays.value.dropLast(1) else _plays.value
        return finishRate(before.filter { it.track.id == track.id && it.counts }.map { it.seconds }, durationMs / 1000.0)
    }

    // ---- listening, told by the player ----

    /** told about a song that starts, and about one that has been heard long enough to count as a play elsewhere, with when it started */
    var onStarted: (Track) -> Unit = {}
    var onHeard: (Track, Long) -> Unit = { _, _ -> }
    private var told = false

    /** a song has started to sound */
    fun started(track: Track) = change {
        finish()
        told = false
        onStarted(track)
        _recent.value = (listOf(track) + _recent.value.filter { it.id != track.id }).take(MOST_RECENT)
        files.saveRecent(_recent.value)
        _plays.value += PlayRecord(track, System.currentTimeMillis(), 0.0)
        playing = true
    }

    /** more of the song has been heard */
    fun listened(seconds: Double) {
        if (!playing || seconds <= 0) return
        unsaved += seconds
        if (!told) _plays.value.last().let { play ->
            val enough = scrobbleAfter(play.track.durationMs)
            if (enough != null && (play.seconds + unsaved) * 1000 >= enough) {
                told = true
                onHeard(play.track, play.at)
            }
        }
        if (unsaved >= SAVE_EVERY) flush()
    }

    /** adds the listening counted so far to the play, and keeps it: the player paused, or enough went by */
    fun flush() {
        if (!playing || unsaved <= 0) return
        val list = _plays.value
        val now = list.last().let { it.copy(seconds = it.seconds + unsaved) }
        unsaved = 0.0
        _plays.value = list.subList(0, list.size - 1) + now
        files.savePlaying(now)
    }

    private fun finish() {
        if (!playing) return
        flush()
        playing = false
        val play = _plays.value.last()
        // a song skipped before a second went by was never really played
        if (play.seconds < 1) _plays.value = _plays.value.dropLast(1) else files.addPlay(play)
    }

    /** forgets every play, and what was played lately; liked songs and playlists stay */
    fun clearHistory() = change {
        playing = false
        unsaved = 0.0
        _plays.value = emptyList()
        _recent.value = emptyList()
        files.clearPlays()
        files.saveRecent(emptyList())
    }

    private companion object {
        /** seconds of listening between saves */
        const val SAVE_EVERY = 15.0
    }
}

/** the library's files; writes happen one at a time and in the order they were asked for */
private class LibraryFiles(private val folder: File) {
    class Saved(val liked: List<Track>, val recent: List<Track>, val plays: List<PlayRecord>, val collections: Collections)

    private val json = Json { ignoreUnknownKeys = true }
    private val writing = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    /** the newest value waiting to be written to each file */
    private val waiting = HashMap<String, () -> String>()

    private val tracks = ListSerializer(Track.serializer())
    private val plays = File(folder, "plays.jsonl")
    private val playing = File(folder, "playing.json")

    suspend fun load(): Saved = withContext(Dispatchers.IO) {
        writing.withLock {
            folder.mkdirs()
            Saved(
                read(File(folder, "liked.json"), tracks) ?: emptyList(),
                read(File(folder, "recent.json"), tracks) ?: emptyList(),
                loadPlays(),
                read(File(folder, "collections.json"), Collections.serializer()) ?: Collections(),
            )
        }
    }

    private fun loadPlays(): List<PlayRecord> {
        val list = ArrayList<PlayRecord>()
        if (plays.exists()) plays.forEachLine { line ->
            // a line cut short by the phone dying is left out; the rest still count
            if (line.isNotBlank()) runCatching { list += json.decodeFromString(PlayRecord.serializer(), line) }
        }
        // the play that was going on when the app was closed
        read(playing, PlayRecord.serializer())?.let { last ->
            if (list.lastOrNull()?.at != last.at) {
                list += last
                append(last)
            }
        }
        playing.delete()
        return list
    }

    private fun <T> read(file: File, serializer: KSerializer<T>): T? {
        if (!file.exists()) return null
        return try {
            json.decodeFromString(serializer, file.readText())
        } catch (e: Exception) {
            // set aside rather than written over, so nothing is lost for good
            Log.e(TAG, "couldn't read ${file.name}", e)
            file.renameTo(File(folder, "${file.name}.damaged"))
            null
        }
    }

    fun saveLiked(value: List<Track>) = write("liked.json") { json.encodeToString(tracks, value) }
    fun saveRecent(value: List<Track>) = write("recent.json") { json.encodeToString(tracks, value) }
    fun saveCollections(value: Collections) = write("collections.json") { json.encodeToString(Collections.serializer(), value) }
    fun savePlaying(value: PlayRecord) = write("playing.json", wait = 0) { json.encodeToString(PlayRecord.serializer(), value) }

    fun addPlay(play: PlayRecord) {
        synchronized(waiting) { waiting.remove(playing.name) }
        run {
            append(play)
            playing.delete()
        }
    }

    fun clearPlays() {
        synchronized(waiting) { waiting.remove(playing.name) }
        run {
            plays.delete()
            playing.delete()
        }
    }

    private fun append(play: PlayRecord) = plays.appendText(json.encodeToString(PlayRecord.serializer(), play) + "\n")

    private fun run(task: () -> Unit) {
        scope.launch {
            writing.withLock { runCatching(task).onFailure { Log.e(TAG, "couldn't save", it) } }
        }
    }

    /** saves to one file close together become one write of the newest value */
    private fun write(name: String, wait: Long = 200, encode: () -> String) {
        val first = synchronized(waiting) { waiting.put(name, encode) == null }
        if (!first) return
        scope.launch {
            delay(wait)
            writing.withLock {
                val newest = synchronized(waiting) { waiting.remove(name) } ?: return@withLock
                runCatching {
                    val temp = File(folder, "$name.tmp")
                    temp.writeText(newest())
                    val file = File(folder, name)
                    if (!temp.renameTo(file)) {
                        file.delete()
                        temp.renameTo(file)
                    }
                }.onFailure { Log.e(TAG, "couldn't save $name", it) }
            }
        }
    }
}
