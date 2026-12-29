package app.encore.player.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.AlbumSort
import app.encore.player.core.ArtistSort
import app.encore.player.core.PlayContext
import app.encore.player.core.Playlist
import app.encore.player.core.PlaylistItem
import app.encore.player.core.PlaylistSort
import app.encore.player.core.Track
import app.encore.player.core.TrackSort
import app.encore.player.core.findAlbums
import app.encore.player.core.findArtists
import app.encore.player.core.findPlaylists
import app.encore.player.core.findTracks
import app.encore.player.core.groupedByDay
import app.encore.player.core.matchesFind
import app.encore.player.core.plural
import app.encore.player.ui.AlbumCard
import app.encore.player.ui.AppUi
import app.encore.player.ui.ArtistCard
import app.encore.player.ui.BigTitle
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.FindAndSort
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LikedCard
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.MenuItem
import app.encore.player.ui.Message
import app.encore.player.ui.MineCard
import app.encore.player.ui.Mosaic
import app.encore.player.ui.Page
import app.encore.player.ui.PillTabs
import app.encore.player.ui.PoolArt
import app.encore.player.ui.Reorder
import app.encore.player.ui.ReorderGrip
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.SuggestedCard
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.WaterButton
import app.encore.player.ui.formatLength
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.pageWidth
import app.encore.player.ui.pressable
import app.encore.player.ui.reorderable
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.tile
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

// Your library: playlists (Liked Songs first), saved albums and followed artists as covers, each with find and sort, with your
// listening and the way to bring music in over them. What you played lately has a place of its own, Recent.

private enum class LibraryTab(val label: String) { Playlists("Playlists"), Albums("Albums"), Artists("Artists") }

/** a sort that's kept for next time, under the list's name */
@Composable
private inline fun <reified T : Enum<T>> rememberSort(ui: AppUi, list: String): Pair<T, (T) -> Unit> {
    val all = enumValues<T>()
    var sort by remember(list) { mutableStateOf(ui.settings.sort(list)?.let { name -> all.firstOrNull { it.name == name } } ?: all.first()) }
    return sort to {
        sort = it
        ui.settings.setSort(list, it.name)
    }
}

/** how many cards fit across */
@Composable
internal fun columns(): Int = ((pageWidth().value - 26) / 174).toInt().coerceAtLeast(2)

@Composable
fun LibraryScreen() {
    val ui = LocalAppUi.current
    val library = ui.library
    val kept by library.collections.collectAsState()
    val liked by library.liked.collectAsState()
    val made by ui.graph.made.playlists.collectAsState()
    var tab by rememberSaveable { mutableStateOf(LibraryTab.Playlists) }
    var find by rememberSaveable(tab) { mutableStateOf("") }
    val (playlistSort, setPlaylistSort) = rememberSort<PlaylistSort>(ui, "playlists")
    val (albumSort, setAlbumSort) = rememberSort<AlbumSort>(ui, "albums")
    val (artistSort, setArtistSort) = rememberSort<ArtistSort>(ui, "artists")
    val playlists = remember(kept.playlists, find, playlistSort) { findPlaylists(kept.playlists, find, playlistSort) }
    val albums = remember(kept.albums, find, albumSort) { findAlbums(kept.albums, find, albumSort) }
    val artists = remember(kept.artists, find, artistSort) { findArtists(kept.artists, find, artistSort) }
    val columns = columns()
    val searching = find.isNotBlank()

    Page(title = "Your library", list = rememberLazyListState(), tab = Tab.Library, titleBottom = rootTitleBottom()) {
        item(key = "top") {
            Column {
                StatusBarSpace()
                BigTitle("Your library") { WaterButton("New playlist", { ui.sheets.show(SheetSpec.Name(open = true)) }, icon = Icons.Plus, height = 40.dp) }
                Row(Modifier.padding(horizontal = 20.dp).padding(top = 6.dp, bottom = 10.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Door(Icons.Smile, "Songs by mood", "Yours, sorted", Modifier.weight(1f)) { ui.open(Route.Moods) }
                    Door(Icons.Chart, "Your listening", "Stats, top songs", Modifier.weight(1f)) { ui.open(Route.Listening) }
                }
                Row(Modifier.padding(horizontal = 20.dp).padding(bottom = 10.dp).height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Door(Icons.File, "Music files", "On this phone", Modifier.weight(1f)) { ui.open(Route.Files) }
                    Door(Icons.Import, "Bring in your music", "Spotify and more", Modifier.weight(1f)) { ui.open(Route.Imports) }
                }
                PillTabs(LibraryTab.entries, tab, { it.label }, { tab = it }, Modifier.padding(horizontal = 0.dp))
            }
        }
        when (tab) {
            LibraryTab.Playlists -> {
                if (kept.playlists.size > 3) item(key = "find") {
                    FindAndSort(find, { find = it }, "Find in playlists", PlaylistSort.entries, playlistSort, { it.label }, setPlaylistSort)
                }
                // null is Liked Songs, which comes first
                val shown: List<Playlist?> = (if (!searching || matchesFind(find, "Liked Songs")) listOf(null) else emptyList<Playlist?>()) + playlists
                if (shown.isEmpty()) noMatches("playlists", find)
                cards(shown, columns, { it?.id ?: "liked" }) { playlist, width -> if (playlist == null) LikedCard(liked.size, width) else MineCard(playlist, width) }
                // today's playlists made for you that you haven't kept
                val offered = if (searching) emptyList() else made.filter { one -> kept.playlists.none { it.name == one.title } }
                if (offered.isNotEmpty()) {
                    item(key = "suggested") {
                        Column(Modifier.padding(top = 18.dp, bottom = 6.dp)) {
                            SectionTitle("Suggested playlists")
                            Txt("Made today from the moods of your songs. They change every day, so keep the ones you like.", Vyse.type.caption, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp).padding(top = 4.dp))
                        }
                    }
                    cards(offered, columns, { "suggested:${it.id}" }) { one, width -> SuggestedCard(one, width) }
                }
            }
            LibraryTab.Albums -> {
                if (kept.albums.isEmpty()) item(key = "none") { Message(Icons.Album, "No saved albums yet", "Open an album and tap + to keep it here.") }
                else {
                    item(key = "find") { FindAndSort(find, { find = it }, "Find in albums", AlbumSort.entries, albumSort, { it.label }, setAlbumSort) }
                    if (albums.isEmpty()) noMatches("albums", find)
                    cards(albums, columns, { it.id }) { album, width -> AlbumCard(album, width = width) }
                }
            }
            LibraryTab.Artists -> {
                if (kept.artists.isEmpty()) item(key = "none") { Message(Icons.Artist, "No artists yet", "Open an artist and tap Follow to keep them here.") }
                else {
                    item(key = "find") { FindAndSort(find, { find = it }, "Find in artists", ArtistSort.entries, artistSort, { it.label }, setArtistSort) }
                    if (artists.isEmpty()) noMatches("artists", find)
                    cards(artists, columns, { it.id }) { artist, width -> ArtistCard(artist, width = width) }
                }
            }
        }
    }
}

/** a way out of the Library to a page beside it */
@Composable
private fun Door(icon: ImageVector, title: String, line: String, modifier: Modifier, onClick: () -> Unit) {
    val colors = Vyse.colors
    Row(modifier.fillMaxHeight().pressable(onClick, label = title).tile(RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = colors.accent, size = 21.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Txt(title, Vyse.type.bodyStrong.copy(fontSize = 14.5.sp, lineHeight = 18.sp), maxLines = 2)
            Spacer(Modifier.height(2.dp))
            Txt(line, Vyse.type.small.copy(fontWeight = FontWeight.Medium), color = colors.ink2, maxLines = 2)
        }
    }
}

private fun LazyListScope.noMatches(what: String, find: String) = item(key = "no-matches") {
    Txt("No $what match “${find.trim()}”.", Vyse.type.callout, color = Vyse.colors.ink3, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 40.dp))
}

/** cards in rows of [columns] */
fun <T> LazyListScope.cards(all: List<T>, columns: Int, key: (T) -> String, card: @Composable (T, Dp) -> Unit) {
    items(all.chunked(columns), key = { row -> "row:" + key(row.first()) }) { row ->
        val width = (pageWidth() - 40.dp - 14.dp * (columns - 1)) / columns
        Row(Modifier.padding(horizontal = 20.dp).padding(top = 10.dp, bottom = 12.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            for (one in row) card(one, width)
        }
    }
}

// ---- Liked Songs, and playlists of your own ----

/** a song's row: where it sits in the whole list, and its own id */
private class SongRow(val key: String, val track: Track)

@Composable
fun LikedScreen() {
    val ui = LocalAppUi.current
    val liked by ui.library.liked.collectAsState()
    SongsPage(
        name = "liked", title = "Liked Songs", usualOrder = "Recently liked",
        songs = remember(liked) { liked.map { SongRow(it.id, it) } },
        context = PlayContext("liked", "Liked Songs"),
        art = { PoolArt(FilledIcons.Heart, it, RoundedCornerShape(24.dp)) },
        onMore = { ui.songsMenu("Liked Songs", plural(liked.size, "song"), liked) },
        empty = { Message(Icons.Heart, "No liked songs yet", "Tap the heart on any song and it’s kept here.", action = "Find music", onAction = { ui.goTo(Tab.Search) }) },
    )
}

@Composable
fun MineScreen(id: String) {
    val ui = LocalAppUi.current
    val kept by ui.library.collections.collectAsState()
    val ready by ui.library.ready.collectAsState()
    val playlist = kept.playlist(id)
    if (playlist == null) {
        Page(title = "", onBack = { ui.nav.pop() }) {
            item { StatusBarSpace(extra = 60.dp) }
            if (ready) item { Message(Icons.Playlist, "This playlist is gone", "It was deleted from your library.") }
        }
        return
    }
    // the order on screen, which runs ahead of the library's while a row is being dragged
    var items by remember { mutableStateOf(playlist.items) }
    var arranging by remember { mutableStateOf(false) }
    // a copy of a YouTube Music playlist follows the one there, so it isn't changed here
    val own = playlist.synced == null
    SongsPage(
        name = "mine.$id", title = playlist.name, usualOrder = if (own) "Custom order" else "YouTube Music’s order",
        songs = remember(items) { items.map { SongRow(it.itemId, it.track) } },
        context = PlayContext("mine", playlist.name, playlist.id),
        art = { Mosaic(playlist.tracks, it, RoundedCornerShape(24.dp)) },
        onMore = { ui.playlistMenu(playlist, then = { ui.nav.pop() }) },
        onRename = if (own) ({ ui.sheets.show(SheetSpec.Name(rename = id, start = playlist.name)) }) else null,
        menu = { row -> if (!own) emptyList() else listOf(MenuItem(Icons.Remove, "Remove from this playlist") { ui.library.removeFromPlaylist(id, row.key) }) },
        arrange = if (!own) null else Arrange(arranging, { arranging = it }, onMove = { from, to -> items = items.moved(from, to) }, onDrop = { ui.library.reorderPlaylist(id, items.map { it.itemId }) }),
        inLibrary = playlist,
        onChanged = { items = it },
        empty = { Message(Icons.Playlist, "Nothing here yet", "Find a song, open its menu and choose Add to a playlist.", action = "Find music", onAction = { ui.goTo(Tab.Search) }) },
    )
}

private fun List<PlaylistItem>.moved(from: Any, to: Any): List<PlaylistItem> {
    val at = indexOfFirst { it.itemId == from }
    val target = indexOfFirst { it.itemId == to }
    if (at < 0 || target < 0) return this
    return toMutableList().apply { add(target, removeAt(at)) }
}

private class Arrange(val on: Boolean, val set: (Boolean) -> Unit, val onMove: (Any, Any) -> Unit, val onDrop: () -> Unit)

/** Liked Songs or a playlist of yours: the cover, Play and Shuffle, and the songs, which you can find in and sort */
@Composable
private fun SongsPage(
    name: String,
    title: String,
    usualOrder: String,
    songs: List<SongRow>,
    context: PlayContext,
    art: @Composable (Dp) -> Unit,
    onMore: () -> Unit,
    onRename: (() -> Unit)? = null,
    menu: (SongRow) -> List<MenuItem> = { emptyList() },
    arrange: Arrange? = null,
    inLibrary: Playlist? = null,
    onChanged: (List<PlaylistItem>) -> Unit = {},
    empty: @Composable () -> Unit,
) {
    val ui = LocalAppUi.current
    val list = rememberLazyListState()
    var find by rememberSaveable { mutableStateOf("") }
    val (sort, setSort) = rememberSort<TrackSort>(ui, name)
    var titleTop by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    var titleBottom by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    val rows = remember(songs, find, sort) { findTracks(songs.map { it.track }, find, sort).map { songs[it.index] } }
    val tracks = remember(songs) { songs.map { it.track } }
    val shown = remember(rows) { rows.map { it.track } }
    // dragging only makes sense in the playlist's own order, with nothing hidden
    val canArrange = arrange != null && sort == TrackSort.Custom && find.isBlank() && songs.size > 1
    val arranging = canArrange && arrange!!.on
    val drop by rememberUpdatedState(arrange?.onDrop ?: {})
    val move by rememberUpdatedState(arrange?.onMove ?: { _, _ -> })
    val reorder = remember(name) {
        Reorder(list, movable = { key -> (key as? String)?.startsWith("song:") == true }, onMove = { a, b -> move((a as String).removePrefix("song:"), (b as String).removePrefix("song:")) }, onDrop = { drop() })
    }
    LaunchedEffect(inLibrary?.items) { if (inLibrary != null && reorder.key == null) onChanged(inLibrary.items) }

    Page(
        title = title, list = list, onBack = { ui.nav.pop() }, titleTop = { titleTop }, titleBottom = { titleBottom },
        actions = {
            if (canArrange) Box(Modifier.pressable({ arrange!!.set(!arrange.on) }, label = if (arranging) "Done" else "Arrange").padding(horizontal = 10.dp, vertical = 12.dp)) {
                Txt(if (arranging) "Done" else "Arrange", if (arranging) Vyse.type.bodyStrong else Vyse.type.callout)
            }
        },
    ) {
        item(key = "header") {
            CollectionHeader(
                art = art, title = title, loading = false, onTitle = { top, bottom -> titleTop = top; titleBottom = bottom },
                byline = {}, onRename = onRename,
                // a total only when every song's length is known
                meta = if (tracks.isEmpty()) null else plural(tracks.size, "song") + if (tracks.all { it.durationMs > 0 }) ", ${formatLength(tracks.sumOf { it.durationMs })}" else "",
                description = null,
                onPlay = if (tracks.isEmpty()) null else ({ ui.play(tracks, 0, context) }),
                onShuffle = if (tracks.isEmpty()) null else ({ ui.playback.shufflePlay(tracks, context) }),
                onMore = onMore,
            )
        }
        if (songs.isEmpty()) {
            item(key = "empty") { empty() }
            return@Page
        }
        if (songs.size > 1) item(key = "find") {
            FindAndSort(find, { find = it }, "Find in these songs", TrackSort.entries, sort, { if (it == TrackSort.Custom) usualOrder else it.label }, setSort)
        }
        if (rows.isEmpty()) noMatches("songs here", find)
        itemsIndexed(rows, key = { _, row -> "song:${row.key}" }, contentType = { _, _ -> "track" }) { i, row ->
            val key = "song:${row.key}"
            TrackRow(
                row.track,
                onClick = { ui.play(shown, i, context) },
                (if (reorder.key == key) Modifier else Modifier.animateItem()).then(if (arranging) Modifier.reorderable(reorder, key) else Modifier),
                menu = menu(row),
                trailing = if (arranging) ({ ReorderGrip(reorder, key, list, "Move ${row.track.title}") }) else null,
            )
        }
    }
}

// ---- Recently played ----

/** every play that counted, newest first, grouped by day */
@Composable
fun RecentScreen() {
    val ui = LocalAppUi.current
    val plays by ui.library.plays.collectAsState()
    var most by remember { mutableStateOf(150) }
    val counted = remember(plays) { plays.filter { it.counts }.asReversed() }
    val groups = remember(counted, most) { groupedByDay(counted.take(most), System.currentTimeMillis()) }
    val time = remember { DateTimeFormatter.ofLocalizedTime(FormatStyle.SHORT) }
    Page(
        title = "Recently played", list = rememberLazyListState(), tab = Tab.Recent, titleBottom = rootTitleBottom(),
    ) {
        item(key = "top") {
            Column {
                StatusBarSpace()
                BigTitle("Recently played") {
                    if (counted.isNotEmpty()) WaterButton("Clear", {
                        ui.sheets.show(
                            SheetSpec.Confirm("Clear your listening history?", "Every play on this phone is erased and your listening starts over. Liked songs and playlists stay.", "Clear history") {
                                ui.library.clearHistory()
                                ui.toast("Cleared your listening history", icon = Icons.History)
                            },
                        )
                    }, height = 40.dp)
                }
                if (counted.isNotEmpty()) Txt(plural(counted.size, "play"), Vyse.type.callout, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp))
            }
        }
        if (counted.isEmpty()) item(key = "none") { Message(Icons.History, "Nothing here yet", "Songs you listen to for more than 30 seconds appear here.", action = "Find music", onAction = { ui.goTo(Tab.Search) }) }
        for ((day, list) in groups) {
            item(key = "day:$day") { SectionTitle(day, Modifier.padding(top = 22.dp, bottom = 2.dp)) }
            itemsIndexed(list, key = { i, play -> "$day:$i:${play.at}" }) { i, play ->
                TrackRow(
                    play.track,
                    onClick = { ui.play(list.map { it.track }, i, PlayContext("history", "Recently played")) },
                    note = Instant.ofEpochMilli(play.at).atZone(ZoneId.systemDefault()).format(time),
                )
            }
        }
        if (counted.size > most) item(key = "more") {
            LaunchedEffect(most) { most += 150 }
            Spacer(Modifier.height(40.dp))
        }
    }
}
