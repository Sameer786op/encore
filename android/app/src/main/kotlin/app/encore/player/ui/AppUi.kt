package app.encore.player.ui

import java.time.format.DateTimeFormatter
import java.time.LocalDate
import app.encore.player.core.MadePlaylist
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import app.encore.player.AppGraph
import app.encore.player.core.AlbumSummary
import app.encore.player.core.ArtistSummary
import app.encore.player.core.ParsedExport
import app.encore.player.core.MonthListening
import app.encore.player.core.CONTACT_EMAIL
import app.encore.player.core.FeedbackKind
import app.encore.player.core.PlayContext
import app.encore.player.core.Playlist
import app.encore.player.core.Station
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.plural
import app.encore.player.core.searchFor
import app.encore.player.data.PageStore
import app.encore.player.data.SearchModel
import app.encore.player.playback.Notice
import app.encore.player.ui.liquid.Liquid
import app.encore.player.ui.nav.Navigator
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.SettingsPart
import app.encore.player.ui.nav.Tab
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.merge
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.launch

// What every screen can reach: the player, the pages, the open sheet and the full player.

/**
 * The full-screen player. It grows out of the mini player, following a finger that pulls it up, and
 * goes back the same way; inside it, a pull down brings the whole player with it.
 */
@Stable
class PlayerSheet(private val scope: CoroutineScope, private val liquid: Liquid, density: Float) {
    /** 0 the mini player, 1 open; read it while drawing where you can */
    var expand by mutableFloatStateOf(0f)
        private set
    /** where it's heading, for the back button */
    var open by mutableStateOf(false)
        private set
    /** how far it's pulled down, in pixels */
    var pull by mutableFloatStateOf(0f)
        private set
    /** the height it travels, set by its layout */
    var travel = 1f
    /** it was opened for the lyrics, and turns to them once they're there */
    var wantsLyrics by mutableStateOf(false)
    private var pulled = 0f
    private var job: Job? = null

    init {
        liquid.openness = { expand }
        liquid.pull = { pull / density }
    }

    fun show() = settleTo(true, 0f)

    fun showLyrics() {
        wantsLyrics = true
        show()
    }

    fun hide() = settleTo(false, 0f)

    /** following a finger from the mini player: positive is downwards */
    fun dragBy(dy: Float) {
        job?.cancel()
        expand = (expand - dy / travel).coerceIn(0f, 1f)
        liquid.wake()
    }

    /** let go: [velocity] in pixels a second, positive downwards */
    fun release(velocity: Float) {
        val opening = when {
            velocity < -900f -> true
            velocity > 900f -> false
            else -> expand > 0.2f
        }
        settleTo(opening, -velocity / travel)
    }

    /** following a finger inside the open player: it gives way slowly at first, then follows */
    fun pullBy(dy: Float) {
        if (!open) return
        job?.cancel()
        expand = 1f
        pullTo((pulled + dy).coerceAtLeast(0f))
    }

    private fun pullTo(distance: Float) {
        pulled = distance
        pull = distance * (0.35f + 0.4f * (distance / (travel * 0.3f)).coerceAtMost(1f))
        liquid.wake()
    }

    /** the back gesture, 0 to 1 */
    fun back(progress: Float) = pullTo(progress * travel * 0.2f)

    fun releasePull(velocity: Float) {
        if (!open) return
        if (pulled > travel * 0.14f && velocity > -300f || velocity > 1400f) hide() else settleBack()
    }

    fun settleBack() {
        job?.cancel()
        val from = pull
        pulled = 0f
        job = scope.launch {
            animate(from, 0f, 0f, spring(dampingRatio = 0.68f, stiffness = 273f)) { value, _ ->
                pull = value
                liquid.wake()
            }
        }
    }

    private fun settleTo(opening: Boolean, velocity: Float) {
        job?.cancel()
        open = opening
        val from = expand
        val down = pull
        pulled = 0f
        job = scope.launch {
            // the pull lets go along the way
            if (down > 0f) launch { animate(down, 0f, 0f, spring(dampingRatio = 1f, stiffness = 224f)) { value, _ -> pull = value } }
            animate(from, if (opening) 1f else 0f, velocity, spring(dampingRatio = if (opening) 0.9f else 1f, stiffness = if (opening) 190f else 224f)) { value, _ ->
                expand = value
                liquid.wake()
            }
        }
    }
}

class MenuItem(val icon: ImageVector, val label: String, val strong: Boolean = false, val onClick: () -> Unit)

sealed interface SheetSpec {
    /** [extra] goes at the end, such as "Remove from this playlist" */
    data class Song(val track: Track, val extra: List<MenuItem> = emptyList(), val queueing: Boolean = true) : SheetSpec
    /** songs for one of your playlists, or a new one; [what] names them */
    data class AddTo(val tracks: List<Track>, val what: String) : SheetSpec
    /** a name for a new playlist, or a new name for playlist [rename] */
    data class Name(val tracks: List<Track> = emptyList(), val rename: String? = null, val start: String = "", val open: Boolean = false) : SheetSpec
    /** one of a few */
    data class Choose(val title: String, val options: List<String>, val selected: Int, val onPick: (Int) -> Unit) : SheetSpec
    data class Menu(val title: String, val line: String?, val rows: List<MenuItem>) : SheetSpec
    /** the equalizer, Spatial Audio, speed and the rest */
    data object Sound : SheetSpec
    /** what the playing song really plays at, and why */
    data object Quality : SheetSpec
    /** how often you finish the playing song, its bass, its loudness and its stream */
    data object Details : SheetSpec
    /** what a data export holds, to pick what comes over */
    data class Export(val export: ParsedExport) : SheetSpec
    /** which song an imported one is */
    data class PickSong(val jobId: String, val index: Int) : SheetSpec
    data class Confirm(val title: String, val body: String, val action: String, val onYes: () -> Unit) : SheetSpec
}

/** one sheet at a time, sliding up from the bottom */
@Stable
class Sheets(private val scope: CoroutineScope) {
    /** what's asked to show; null while hiding */
    var current by mutableStateOf<SheetSpec?>(null)
        private set
    /** what's on screen, which outlives [current] while it slides away */
    var shown by mutableStateOf<SheetSpec?>(null)
        private set
    /** 0 fully up, 1 out of sight below; read it while drawing */
    var offset by mutableFloatStateOf(1f)
        private set
    /** the height the sheet travels, set by its layout */
    var travel by mutableFloatStateOf(1f)
    private var job: Job? = null

    fun show(spec: SheetSpec) {
        job?.cancel()
        current = spec
        shown = spec
        val from = offset
        job = scope.launch {
            animate(from, 0f, 0f, spring(dampingRatio = 0.92f, stiffness = 520f)) { value, _ -> offset = value }
        }
    }

    fun dismiss(velocity: Float = 0f) {
        if (current == null) return
        job?.cancel()
        current = null
        val from = offset
        job = scope.launch {
            animate(from, 1f, velocity / travel, spring(dampingRatio = 1f, stiffness = 600f)) { value, _ -> offset = value }
            shown = null
        }
    }

    fun dragBy(dy: Float) {
        job?.cancel()
        offset = (offset + dy / travel).coerceIn(0f, 1f)
    }

    fun release(velocity: Float) {
        if (velocity > 1100f || offset > 0.35f) dismiss(velocity)
        else {
            val from = offset
            job = scope.launch {
                animate(from, 0f, -velocity / travel, spring(dampingRatio = 0.92f, stiffness = 520f)) { value, _ -> offset = value }
            }
        }
    }
}

/** how high the dock stands, and the room that takes at the end of every list, with YouTube's screen over it when that's there */
@Immutable
data class Chrome(val dock: Dp = 0.dp, val bottom: Dp = dock)

val LocalChrome = staticCompositionLocalOf { Chrome() }

/** the playing song's id, for rows to mark it */
val LocalNowPlaying = staticCompositionLocalOf<State<String?>> { mutableStateOf(null) }

/** sound is coming out, for the bars on the playing row */
val LocalIsPlaying = staticCompositionLocalOf<State<Boolean>> { mutableStateOf(false) }

@Stable
class AppUi(
    val graph: AppGraph,
    val pages: PageStore,
    val search: SearchModel,
    val nav: Navigator,
    val player: PlayerSheet,
    val sheets: Sheets,
    private val context: Context,
) {
    val playback get() = graph.playback
    val settings get() = graph.settings
    val library get() = graph.library

    /** this month's listening as last counted */
    var month = MonthListening()

    /** where YouTube's screen stands on Home, while its place there is clear of the rows; and in the player. In dp */
    var officialAtHome by mutableStateOf<() -> OfficialPlace?>({ null })
    /** in the player, between 0 for a song's cover and 1 for a film */
    var officialInPlayer by mutableStateOf<(Float) -> OfficialPlace?>({ null })
    var officialDragAtHome by mutableStateOf<OfficialDrag?>(null)
    var officialDragInPlayer by mutableStateOf<OfficialDrag?>(null)

    /** feedback being written, kept while they look round the rest of the app */
    var feedbackKind by mutableStateOf(FeedbackKind.Problem)
    var feedback by mutableStateOf("")

    /** Android's own question about notifications has been put to them since the app opened */
    var askedToNotify = false

    /** opens a part of Settings; going back from it comes to the list of parts */
    fun openSettings(part: SettingsPart) {
        goTo(Tab.Settings)
        open(Route.Part(part))
    }

    /** opens the person's own email app on a new email to whoever makes the app; they send it themselves. Answers whether there was one */
    fun writeEmail(from: Context, subject: String, body: String = ""): Boolean {
        val address = "mailto:$CONTACT_EMAIL?subject=${Uri.encode(subject)}" + if (body.isEmpty()) "" else "&body=${Uri.encode(body)}"
        return try {
            from.startActivity(Intent(Intent.ACTION_SENDTO, address.toUri()))
            true
        } catch (e: ActivityNotFoundException) {
            toast("There’s no email app on this phone. Copy it, and write to $CONTACT_EMAIL", error = true)
            false
        }
    }

    fun copy(text: String, what: String) {
        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Vyse Music", text))
        // from Android 13 on the phone says so itself
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) toast("Copied $what", icon = Icons.Check)
    }

    private val localNotices = MutableSharedFlow<Notice>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val notices: Flow<Notice> = merge(graph.playback.notices, localNotices.asSharedFlow())

    private val icons = HashMap<Notice, ImageVector>()

    /** the sign a note shows, when it has one of its own */
    fun iconOf(notice: Notice): ImageVector? = icons.remove(notice)

    fun toast(text: String, error: Boolean = false, icon: ImageVector? = null) {
        val notice = Notice(text, error)
        if (icon != null) icons[notice] = icon
        localNotices.tryEmit(notice)
    }

    fun open(route: Route) {
        sheets.dismiss()
        if (player.open) player.hide()
        nav.push(route)
    }

    fun openAlbum(id: String) = open(Route.Album(id))
    fun openArtist(id: String) = open(Route.Artist(id))
    fun openPlaylist(id: String) = open(Route.Playlist(id))

    fun goTo(tab: Tab) {
        sheets.dismiss()
        if (player.open) player.hide()
        nav.select(tab)
    }

    fun songMenu(track: Track, extra: List<MenuItem> = emptyList(), queueing: Boolean = true) = sheets.show(SheetSpec.Song(track, extra, queueing))

    fun addToPlaylist(tracks: List<Track>, what: String) = sheets.show(SheetSpec.AddTo(tracks, what))

    fun openMine(id: String) = open(Route.Mine(id))

    /** opens what the playing song is from, when that has a page */
    fun wayTo(context: PlayContext): (() -> Unit)? {
        val id = context.id ?: return null
        return when (context.kind) {
            "album" -> { { openAlbum(id) } }
            "playlist" -> { { openPlaylist(id) } }
            "artist" -> { { openArtist(id) } }
            "mine" -> { { openMine(id) } }
            else -> null
        }
    }

    fun play(tracks: List<Track>, index: Int = 0, context: PlayContext? = null) = playback.play(tracks, index, context)

    fun playNext(tracks: List<Track>, what: String) {
        val playing = playback.queue.value.current != null
        playback.playNext(tracks)
        if (playing) toast("$what will play next")
    }

    fun addToQueue(tracks: List<Track>, what: String) {
        val playing = playback.queue.value.current != null
        playback.addToQueue(tracks)
        if (playing) toast("Added $what to the queue")
    }

    /** stations seen in a list, to keep one with its bitrate and country */
    private val seen = HashMap<String, Station>()
    fun note(stations: List<Station>) = stations.forEach { seen[it.track.id] = it }

    /** whether its heart is full: for a song that it's liked, for a station that it's kept */
    fun hearted(track: Track): Flow<Boolean> =
        if (track.isLive) graph.savedStations.list.map { kept -> kept.any { it.track.id == track.id } } else library.likedIds.map { track.id in it }

    fun setHearted(track: Track, on: Boolean) {
        if (!track.isLive) return library.setLiked(track, on)
        graph.savedStations.set(seen[track.id] ?: Station(track, kbps = graph.stations.quality(track.sourceId)?.kbps ?: 0), on)
        toast(if (on) "Kept “${track.title}”. It comes first in Live radio." else "Removed “${track.title}” from your stations", icon = if (on) FilledIcons.Heart else Icons.Heart)
    }

    /** what the heart does, by name */
    fun heartLabel(track: Track, on: Boolean): String =
        if (track.isLive) (if (on) "Remove from your stations" else "Keep this station") else if (on) "Remove from Liked Songs" else "Add to Liked Songs"

    /** looks up the song a station is playing, so it can be played whole, liked and kept */
    fun findSong(song: String) {
        goTo(Tab.Search)
        search.submit(searchFor(song))
    }

    fun toggleSaved(album: AlbumSummary) {
        val saved = library.collections.value.isSaved(album.id)
        library.setSaved(album, !saved)
        toast(if (saved) "Removed “${album.title}” from your library" else "Saved “${album.title}” to your library")
    }

    fun toggleFollowing(artist: ArtistSummary) {
        val following = library.collections.value.isFollowing(artist.id)
        library.setFollowing(artist, !following)
        toast(if (following) "Unfollowed ${artist.name}" else "Following ${artist.name}")
    }

    fun put(tracks: List<Track>, playlist: Playlist) {
        library.addToPlaylist(playlist.id, tracks)
        toast(if (tracks.size == 1) "Added to “${playlist.name}”" else "Added ${plural(tracks.size, "song")} to “${playlist.name}”")
    }

    fun makePlaylist(name: String, tracks: List<Track>, open: Boolean = false) = library.createPlaylist(name, tracks) { made ->
        if (open) openMine(made.id) else toast(if (tracks.isEmpty()) "Created “${made.name}”" else "Created “${made.name}” with ${plural(tracks.size, "song")}")
    }

    /** a web page over the app, as a browser tab that closes back into it */
    fun openWeb(from: Context, address: String) {
        val open = Intent(Intent.ACTION_VIEW, address.toUri()).putExtras(Bundle().apply { putBinder("android.support.customtabs.extra.SESSION", null) })
        try {
            from.startActivity(open)
        } catch (e: ActivityNotFoundException) {
            toast("There’s no browser to open that page with", error = true)
        }
    }

    fun askToDisconnect() = sheets.show(
        SheetSpec.Menu(
            "Disconnect YouTube Music?", "This phone forgets the sign-in. The playlists that came over can stay as your own, or go.",
            listOf(
                MenuItem(Icons.Check, "Disconnect, keep the playlists") {
                    graph.youtube.disconnect(keepPlaylists = true)
                    toast("Disconnected YouTube Music")
                },
                MenuItem(Icons.Trash, "Disconnect, remove the playlists", strong = true) {
                    graph.youtube.disconnect(keepPlaylists = false)
                    toast("Disconnected YouTube Music")
                },
            ),
        ),
    )

    /** a copy of a YouTube Music playlist goes from here only; it's switched off, so it doesn't come back */
    private fun askToRemoveCopy(playlist: Playlist, then: () -> Unit) = sheets.show(
        SheetSpec.Confirm("Remove “${playlist.name}”?", "It goes from your library and stays on ${playlist.synced}. You can switch it back on under Settings, YouTube Music.", "Remove") {
            val remote = graph.youtube.remoteIdOf(playlist.id)
            if (remote != null) graph.youtube.setPlaylist(remote, on = false) else library.deletePlaylist(playlist.id)
            toast("Removed “${playlist.name}”", icon = Icons.Trash)
            then()
        },
    )

    /** what can be done with a playlist of your own */
    fun playlistMenu(playlist: Playlist, then: () -> Unit = {}) {
        val tracks = playlist.tracks
        val what = "“${playlist.name}”"
        val context = PlayContext("mine", playlist.name, playlist.id)
        val songs = if (tracks.isEmpty()) emptyList() else listOf(
            MenuItem(Icons.Play, "Play") { play(tracks, 0, context) },
            MenuItem(Icons.Shuffle, "Shuffle") { playback.shufflePlay(tracks, context) },
            MenuItem(Icons.PlayNext, "Play next") { playNext(tracks, what) },
            MenuItem(Icons.AddToQueue, "Add to queue") { addToQueue(tracks, what) },
            MenuItem(Icons.Plus, "Add to another playlist") { addToPlaylist(tracks, plural(tracks.size, "song")) },
        )
        sheets.show(
            SheetSpec.Menu(
                playlist.name, listOfNotNull(plural(tracks.size, "song"), playlist.synced?.let { "from $it" }).joinToString(", "),
                songs + if (playlist.synced != null) listOf(
                    MenuItem(Icons.Save, "Save a copy of your own") { makePlaylist(playlist.name, tracks) },
                    MenuItem(Icons.Trash, "Remove from your library", strong = true) { askToRemoveCopy(playlist, then) },
                ) else listOf(
                    MenuItem(Icons.Pencil, "Rename") { sheets.show(SheetSpec.Name(rename = playlist.id, start = playlist.name)) },
                    MenuItem(Icons.Trash, "Delete playlist", strong = true) { askToDelete(playlist, then) },
                ),
            ),
        )
    }

    /** what can be done with any other list of songs; [savedAs] offers a copy as a playlist of your own */
    fun songsMenu(title: String, line: String?, tracks: List<Track>, savedAs: String? = null) {
        if (tracks.isEmpty()) return
        val what = "“$title”"
        sheets.show(
            SheetSpec.Menu(
                title, line,
                listOfNotNull(
                    MenuItem(Icons.PlayNext, "Play next") { playNext(tracks, what) },
                    MenuItem(Icons.AddToQueue, "Add to queue") { addToQueue(tracks, what) },
                    MenuItem(Icons.Plus, "Add to a playlist") { addToPlaylist(tracks, plural(tracks.size, "song")) },
                    savedAs?.let { name -> MenuItem(Icons.Save, "Save as a playlist") { makePlaylist(name, tracks) } },
                ),
            ),
        )
    }

    /** saves a playlist made for you among your own; with the day in its name when there's one called that already */
    fun keepSongs(name: String, tracks: List<Track>) {
        val taken = library.collections.value.playlists.any { it.name == name }
        makePlaylist(if (taken) "$name (${LocalDate.now().format(DateTimeFormatter.ofPattern("d MMM"))})" else name, tracks)
    }

    fun keep(made: MadePlaylist) = keepSongs(made.title, made.tracks)

    fun askToDelete(playlist: Playlist, then: () -> Unit = {}) = sheets.show(
        SheetSpec.Confirm("Delete “${playlist.name}”?", "It goes from your library for good. The songs stay on YouTube Music.", "Delete playlist") {
            library.deletePlaylist(playlist.id)
            toast("Deleted “${playlist.name}”", icon = Icons.Trash)
            then()
        },
    )

    fun share(track: Track) {
        val link = (if (track.source == TrackSource.YouTube) "https://music.youtube.com/watch?v=${track.sourceId}" else track.link) ?: return toast("There’s no link to this one", error = true)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, track.title)
            putExtra(Intent.EXTRA_TEXT, (if (track.isLive) track.title else "${track.title} by ${track.artistNames}") + "\n$link")
        }
        try {
            context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (e: ActivityNotFoundException) {
            toast("No app to share with", error = true)
        }
    }
}

val LocalAppUi = staticCompositionLocalOf<AppUi> { error("the app's UI state isn't provided") }

