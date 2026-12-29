package app.encore.player.ui.screens

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.encore.player.core.Mood
import app.encore.player.core.PlayContext
import app.encore.player.core.Track
import app.encore.player.core.plural
import app.encore.player.ui.Icons
import app.encore.player.ui.BigTitle
import app.encore.player.ui.LitCover
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Message
import app.encore.player.ui.MoodSongsCard
import app.encore.player.ui.Page
import app.encore.player.ui.Spinner
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.bestCover
import app.encore.player.ui.coversOf
import app.encore.player.ui.formatLength
import app.encore.player.ui.madeMenu
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.theme.Vyse

// A playlist made for you, and your own songs by mood: everything you like, keep in playlists or play, grouped by how it
// feels. The groups keep themselves up to date; saving one as a playlist keeps it as it is.

@Composable
private fun SongsOf(
    title: String, line: String?, tracks: List<Track>, context: PlayContext, art: @Composable (Dp) -> Unit, foot: String?, onMore: () -> Unit, onKeep: (() -> Unit)?, empty: @Composable () -> Unit,
) {
    val ui = LocalAppUi.current
    // the playlist it was kept as, under its own name
    val collections by ui.library.collections.collectAsState()
    val kept = collections.playlists.firstOrNull { it.name == title && it.synced == null }
    var titleTop by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    var titleBottom by remember { mutableFloatStateOf(Float.MAX_VALUE) }
    Page(title = title, onBack = { ui.nav.pop() }, titleTop = { titleTop }, titleBottom = { titleBottom }) {
        item(key = "header", contentType = "header") {
            CollectionHeader(
                art = art, title = title, loading = false, onTitle = { top, bottom -> titleTop = top; titleBottom = bottom },
                byline = { if (line != null) Txt(line, Vyse.type.callout, color = Vyse.colors.ink2, maxLines = 2, align = TextAlign.Center) },
                meta = if (tracks.isEmpty()) null else plural(tracks.size, "song") + if (tracks.all { it.durationMs > 0 }) ", ${formatLength(tracks.sumOf { it.durationMs })}" else "",
                description = null,
                onPlay = if (tracks.isEmpty()) null else ({ ui.play(tracks, 0, context) }),
                onShuffle = if (tracks.isEmpty()) null else ({ ui.playback.shufflePlay(tracks, context) }),
                saved = kept != null, onSave = if (kept != null) ({ ui.askToDelete(kept) }) else onKeep, onMore = if (tracks.isEmpty()) null else onMore,
            )
        }
        if (tracks.isEmpty()) item(key = "empty") { empty() }
        itemsIndexed(tracks, key = { i, t -> "$i:${t.id}" }, contentType = { _, _ -> "track" }) { i, track -> TrackRow(track, onClick = { ui.play(tracks, i, context) }) }
        if (foot != null && tracks.isNotEmpty()) item(key = "foot") { Txt(foot, Vyse.type.caption, color = Vyse.colors.ink3, modifier = Modifier.padding(horizontal = 20.dp, vertical = 18.dp)) }
    }
}

@Composable
fun MadeScreen(id: String) {
    val ui = LocalAppUi.current
    val all by ui.graph.made.playlists.collectAsState()
    // it's made again each day, and the one that's open stays as it was
    val made = remember(id, all.isEmpty()) { ui.graph.made.playlist(id) }
    if (made == null) {
        Page(title = "", onBack = { ui.nav.pop() }) {
            item { StatusBarSpace(extra = 60.dp) }
            item { Message(Icons.Sparkles, "This playlist has moved on", "Playlists made for you are new every day. Today’s are on Home.", action = "Go home", onAction = { ui.goTo(Tab.Home) }) }
        }
        return
    }
    SongsOf(
        made.title, null, made.tracks, PlayContext("made", made.title, made.id),
        art = { LitCover(made.title, made.mood, bestCover(made.tracks), it, RoundedCornerShape(24.dp)) },
        foot = if (made.mood != null) "About half are your own songs of this mood, and half are new ones that feel the same. It’s made again every day: tap + to keep this one."
        else "Songs you haven’t played, in the moods you play most. It’s made again every day: tap + to keep this one.",
        onMore = { ui.madeMenu(made) }, onKeep = { ui.keep(made) }, empty = {},
    )
}

@Composable
fun MoodsScreen() {
    val ui = LocalAppUi.current
    val moods by ui.graph.made.groups.collectAsState()
    val covers = remember(moods.groups) { coversOf(moods.groups.map { it.second }) }
    val columns = columns()
    Page(title = "Songs by mood", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 48.dp)
                BigTitle("Songs by mood")
                Txt(
                    "Your liked songs, your playlists and what you play, grouped by how each song feels. New songs join by themselves.",
                    Vyse.type.body, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 8.dp),
                )
                if (moods.known < moods.total) Row(Modifier.padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (!moods.waiting) {
                        Spinner(size = 15.dp)
                        Spacer(Modifier.width(9.dp))
                    }
                    Txt(
                        if (moods.waiting) "${"%,d".format(moods.known)} of ${"%,d".format(moods.total)} songs sorted. The rest wait for Wi-Fi." else "Getting to know your songs: ${"%,d".format(moods.known)} of ${"%,d".format(moods.total)} so far",
                        Vyse.type.caption, Modifier.fillMaxWidth(), color = Vyse.colors.ink3,
                    )
                }
            }
        }
        if (moods.total == 0) item(key = "none") { Message(Icons.Smile, "Your songs will sort themselves here", "Like a few songs or play them, and they’re grouped by mood on their own.") }
        cards(moods.groups.zip(covers), columns, { it.first.first.key }) { (group, cover), width -> MoodSongsCard(group.first, group.second, cover, width) }
    }
}

@Composable
fun MoodSongsScreen(key: String) {
    val ui = LocalAppUi.current
    val mood = Mood.of(key) ?: return
    val moods by ui.graph.made.groups.collectAsState()
    val tracks = moods.groups.firstOrNull { it.first == mood }?.second.orEmpty()
    SongsOf(
        mood.title, "Songs by mood", tracks, PlayContext("mood", "Your ${mood.title} songs", mood.key),
        art = { LitCover(mood.title, mood, bestCover(tracks), it, RoundedCornerShape(24.dp)) },
        foot = null, onMore = { ui.songsMenu(mood.title, plural(tracks.size, "song"), tracks, savedAs = mood.title) },
        onKeep = if (tracks.isEmpty()) null else ({ ui.keepSongs(mood.title, tracks) }),
        empty = { Message(Icons.Smile, "No ${mood.title.lowercase()} songs yet", "They show up here as you like and play more music.") },
    )
}
