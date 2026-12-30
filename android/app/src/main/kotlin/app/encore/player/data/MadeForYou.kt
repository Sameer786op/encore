package app.encore.player.data

import android.util.Log
import app.encore.player.core.MadePlaylist
import app.encore.player.core.Mood
import app.encore.player.core.MoodGroup
import app.encore.player.core.MoodSong
import app.encore.player.core.SongTaste
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.belongs
import app.encore.player.core.describePlaylist
import app.encore.player.core.forgottenFavourites
import app.encore.player.core.groupByMood
import app.encore.player.core.inTurns
import app.encore.player.core.pickSeeds
import app.encore.player.core.seededRandom
import app.encore.player.core.shuffledBy
import app.encore.player.core.songKeyOf
import app.encore.player.core.tasteOf
import app.encore.player.core.titleOf
import app.encore.player.core.weave
import app.encore.player.playback.Connectivity
import app.encore.player.youtube.Catalog
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.time.LocalDate

private const val TAG = "VyseMade"

/** your songs grouped by their mood, the biggest group first */
data class LibraryMoods(
    val groups: List<Pair<Mood, List<Track>>> = emptyList(),
    /** how many of your songs have been looked at so far, out of all of them */
    val known: Int = 0,
    val total: Int = 0,
    /** it waits for Wi-Fi before looking at the rest */
    val waiting: Boolean = false,
)

/**
 * The playlists made for you, and your songs by mood, as on the desktop (`main/feed` and `main/moods`): once a day your songs
 * are grouped by how they feel, and each mood you play becomes a playlist, half yours and half new songs of the same mood.
 * Works while the app is on the screen. Used from the main thread; the sorting happens in the background.
 */
class MadeForYou(
    private val file: File,
    private val library: Library,
    private val moods: SongMoods,
    private val catalog: Catalog,
    private val connectivity: Connectivity,
) {
    @Serializable
    private data class Saved(val day: String, val playlists: List<MadePlaylist>, val rediscover: List<Track> = emptyList(), /** made with the few questions a paid connection allows */ val brief: Boolean = false)

    private val scope = MainScope()
    private val json = Json { ignoreUnknownKeys = true }

    private val _playlists = MutableStateFlow<List<MadePlaylist>>(emptyList())
    val playlists: StateFlow<List<MadePlaylist>> = _playlists.asStateFlow()
    private val _rediscover = MutableStateFlow<List<Track>>(emptyList())
    /** old favourites you haven't played for months */
    val rediscover: StateFlow<List<Track>> = _rediscover.asStateFlow()
    private val _making = MutableStateFlow(false)
    val making: StateFlow<Boolean> = _making.asStateFlow()
    private val _groups = MutableStateFlow(LibraryMoods())
    val groups: StateFlow<LibraryMoods> = _groups.asStateFlow()

    private var saved: Saved? = null
    private var job: Job? = null
    private var learning: Job? = null
    private val loaded = scope.async {
        withContext(Dispatchers.IO) { runCatching { json.decodeFromString(Saved.serializer(), file.readText()) }.getOrNull() }?.let { show(it) }
        library.awaitLoaded()
        moods.ready()
        regroup()
    }

    /** the app is on the screen */
    private var visible = false

    init {
        // new songs in the library are looked at a little later, all together
        scope.launch {
            combine(library.liked, library.collections) { liked, kept -> liked.size to kept.playlists.sumOf { it.items.size } }.distinctUntilChanged().drop(1).collect {
                loaded.await()
                regroup()
                learn()
            }
        }
        scope.launch { connectivity.unmetered.filter { it }.collect { if (visible) onVisible() } }
    }

    fun onVisible() {
        visible = true
        scope.launch {
            loaded.await()
            val today = LocalDate.now().toString()
            val now = saved
            // a new day, or one that was made with little on a paid connection and can be made properly now
            if (now?.day != today || (now.brief && connectivity.unmetered.value)) make() else learn()
        }
    }

    fun onHidden() {
        visible = false
        learning?.cancel()
    }

    /** makes today's again, with other songs */
    fun again() = make(fresh = true)

    fun playlist(id: String): MadePlaylist? = _playlists.value.firstOrNull { it.id == id }

    private fun show(value: Saved) {
        saved = value
        _playlists.value = value.playlists
        _rediscover.value = value.rediscover
    }

    private fun save(value: Saved) {
        show(value)
        scope.launch(Dispatchers.IO) {
            runCatching {
                file.parentFile?.mkdirs()
                val part = File(file.path + ".part")
                part.writeText(json.encodeToString(Saved.serializer(), value))
                if (!part.renameTo(file)) part.delete()
            }.onFailure { Log.w(TAG, "couldn't save", it) }
        }
    }

    // ---- making them ----

    private var turn = 0

    private fun make(fresh: Boolean = false) {
        if (job?.isActive == true) return
        learning?.cancel()
        job = scope.launch {
            loaded.await()
            if (!connectivity.isOnline) return@launch
            _making.value = true
            try {
                if (fresh) turn++
                build(if (turn == 0) "" else ":$turn")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "couldn't make the playlists: ${e.message}")
            } finally {
                _making.value = false
            }
            learn()
        }
    }

    /** how many more songs may be asked about */
    private class Budget(var left: Int)

    private suspend fun build(turn: String) {
        val now = System.currentTimeMillis()
        val day = LocalDate.now().toString()
        val brief = !connectivity.unmetered.value
        val budget = Budget(if (brief) QUESTIONS_BRIEF else QUESTIONS)
        val plays = library.plays.value
        val liked = library.liked.value
        val taste = withContext(Dispatchers.Default) { tasteOf(plays, liked, now) }
        val old = forgottenFavourites(taste, now)
        if (taste.isEmpty()) return save(Saved(day, emptyList()))
        // the first time there's nothing to show meanwhile, so each playlist comes up as it's made
        val first = _playlists.value.isEmpty()

        val songs = look(taste.take(MOOD_SONGS), budget, share = 0.6)
        val groups = withContext(Dispatchers.Default) { groupByMood(songs).take(PLAYLISTS) }
        // by name and by id: a radio opens with the song it was asked for, sometimes under a longer name
        val heard = taste.mapTo(HashSet()) { it.key }.apply { songs.mapTo(this) { it.track.id } }
        val used = HashSet<String>()
        val spare = mutableListOf<Track>()
        val made = mutableListOf<MadePlaylist>()
        for ((i, group) in groups.withIndex()) {
            val random = seededRandom("$day:${group.id}$turn")
            // songs already in another playlist only when there are few others
            val left = group.songs.filter { it.track.id !in used }
            val yours = if (left.size >= 6) left else group.songs
            val seeds = pickSeeds(yours.filter { it.track.source == TrackSource.YouTube }, random)
            val share = Budget(budget.left / (groups.size - i))
            budget.left -= share.left
            val fresh = newSongs(group, seeds, heard, share)
            budget.left += share.left.coerceAtLeast(0)
            for (track in fresh) heard += songKeyOf(track)
            spare += fresh.drop(NEW_SONGS)
            val tracks = weave(yours.take(24).map { it.track }, fresh.take(NEW_SONGS), random, PLAYLIST_LENGTH)
            for (track in tracks) used += track.id
            if (tracks.size < 6) continue
            made += MadePlaylist("made-${group.id}", titleOf(group.mood, group.flavour), describePlaylist(tracks), tracks, group.mood)
            if (first) _playlists.value = made.toList()
        }
        if (spare.size >= 10) {
            val random = seededRandom("$day:new$turn")
            val tracks = weave(emptyList(), spare.shuffledBy(random), random, PLAYLIST_LENGTH)
            made.add(minOf(2, made.size), MadePlaylist("made-new", "New to you", describePlaylist(tracks), tracks))
        }
        save(Saved(day, made, old, brief))
        regroup()
    }

    /** your songs with what their mood is worked out from, asking about at most [share] of what the budget allows */
    private suspend fun look(songs: List<SongTaste>, budget: Budget, share: Double): List<MoodSong> = coroutineScope {
        var ask = (budget.left * share).toInt()
        songs.map { song ->
            val known = moods.isFresh(song.track)
            val may = known || ask-- > 0
            if (!known && may) budget.left--
            async { MoodSong(song.track, moods.signs(song.track, ask = may), song.score) }
        }.awaitAll()
    }

    /**
     * Songs you haven't played from radios tuned to the mood, each looked at to see that it really has it: a tuned radio
     * strays, above all from sad Hindi songs into love songs.
     */
    private suspend fun newSongs(group: MoodGroup, seeds: List<Track>, heard: Set<String>, budget: Budget): List<Track> = coroutineScope {
        val radios = seeds.map { seed ->
            async { runCatching { catalog.moodRadio(seed.sourceId, group.mood.code) }.onFailure { if (it is CancellationException) throw it }.getOrDefault(emptyList()) }
        }.awaitAll()
        val out = mutableListOf<Track>()
        val want = NEW_SONGS + SPARE_SONGS
        for (some in inTurns(radios, heard).take(LOOK_AT).chunked(6)) {
            if (out.size >= want) break
            out += some.map { track ->
                val may = moods.isFresh(track) || budget.left-- > 0
                async { track to moods.signs(track, ask = may) }
                // one that can't be looked at now is taken on the radio's word
            }.awaitAll().filter { (_, signs) -> signs == null || belongs(signs, group.mood, group.flavour) }.map { it.first }
        }
        out.take(want)
    }

    // ---- your songs by mood ----

    /** yours, newest first, each song once: liked, in your playlists, or played more than once */
    private fun yours(): List<Track> {
        val seen = HashSet<String>()
        val played = library.plays.value.filter { it.counts }.groupBy { it.track.id }.values.filter { it.size > 1 }.sortedByDescending { it.last().at }.map { it.last().track }
        return (library.liked.value + library.collections.value.playlists.flatMap { it.tracks } + played).filter { !it.isLive && seen.add(it.id) && seen.add(songKeyOf(it)) }
    }

    private suspend fun regroup() {
        val songs = yours()
        _groups.value = withContext(Dispatchers.Default) {
            val groups = LinkedHashMap<Mood, MutableList<Track>>()
            var known = 0
            for (track in songs) {
                if (!moods.knows(track)) continue
                known++
                for (mood in moods.moods(track)) groups.getOrPut(mood) { mutableListOf() } += track
            }
            LibraryMoods(groups.entries.sortedByDescending { it.value.size }.map { it.key to it.value.toList() }, known, songs.size, waiting = known < songs.size && !connectivity.unmetered.value)
        }
    }

    /** finds out about the rest of your songs, one after another, on Wi-Fi and while the app is on the screen */
    private fun learn() {
        if (learning?.isActive == true || job?.isActive == true) return
        learning = scope.launch {
            var found = 0
            for (track in yours()) {
                if (moods.isFresh(track)) continue
                if (!visible || moods.resting || !connectivity.unmetered.value) break
                if (moods.signs(track) != null && ++found % 5 == 0) regroup()
                delay(LEARN_GAP_MS)
            }
            regroup()
        }
    }

    private companion object {
        /** your most played songs looked at for their mood */
        const val MOOD_SONGS = 80
        const val PLAYLISTS = 8
        const val PLAYLIST_LENGTH = 30
        /** in each playlist: songs you haven't played, out of this many whose mood is looked at */
        const val NEW_SONGS = 16
        const val LOOK_AT = 42
        /** and a few more for the playlist of new songs only */
        const val SPARE_SONGS = 5
        /** songs asked about in a day's playlists, at about 40 KB each; on a paid connection far fewer */
        const val QUESTIONS = 320
        const val QUESTIONS_BRIEF = 45
        const val LEARN_GAP_MS = 700L
    }
}
