package app.encore.player.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.encore.player.core.AUDIUS_GENRES
import app.encore.player.core.PlayContext
import app.encore.player.core.StationKind
import app.encore.player.data.FIND
import app.encore.player.data.Load
import app.encore.player.data.valueOrNull
import app.encore.player.ui.BigTitle
import app.encore.player.ui.CarouselPlaceholder
import app.encore.player.ui.ChipRow
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.FindBar
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Page
import app.encore.player.ui.PillButton
import app.encore.player.ui.RowPlaceholders
import app.encore.player.ui.StationCard
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.label
import app.encore.player.ui.loadState
import app.encore.player.ui.named
import app.encore.player.ui.theme.Vyse
import kotlinx.coroutines.delay

// The free sources beside YouTube Music: live radio, by kind, with the stations you keep first, and Audius, by genre.

/** what was typed, once it has stood still for a moment */
@Composable
private fun rememberSettled(text: String): String {
    var settled by remember { mutableStateOf(text) }
    LaunchedEffect(text) {
        delay(350)
        settled = text
    }
    return settled
}

private const val YOURS = "Your stations"

@Composable
fun RadioScreen() {
    val ui = LocalAppUi.current
    val saved by ui.graph.savedStations.list.collectAsState()
    val near = remember { ui.graph.stations.near }
    var kind by rememberSaveable { mutableStateOf(if (saved.isNotEmpty()) YOURS else StationKind.Near.name) }
    var find by rememberSaveable { mutableStateOf("") }
    val words = rememberSettled(find.trim())
    val searching = words.length >= 2
    val yours = !searching && kind == YOURS
    val picked = StationKind.entries.firstOrNull { it.name == kind }
    val key = if (searching) FIND + words.lowercase() else (picked ?: StationKind.Near).name
    val state by remember(key) { ui.pages.stations.get(key) }.collectAsState()
    val label = if (searching) "radio, “$words”" else if (yours) "your stations" else (picked ?: StationKind.Near).label(near)
    val columns = columns()
    Page(title = "Live radio", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 52.dp)
                BigTitle("Live radio")
                Txt("Real stations from around the world, free to listen to. The number on each one is what it broadcasts at.", Vyse.type.callout, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp))
                FindBar(find, { find = it }, "Find a station", Modifier.padding(horizontal = 20.dp).padding(top = 14.dp, bottom = 10.dp).fillMaxWidth())
                val names = (if (saved.isNotEmpty() || kind == YOURS) listOf(YOURS) else emptyList()) + StationKind.entries.map { it.named(near) }
                Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 8.dp)) {
                    ChipRow(names, if (searching) null else if (yours) YOURS else picked?.named(near), edge = 20.dp) { name ->
                        find = ""
                        kind = if (name == YOURS) YOURS else StationKind.entries.first { it.named(near) == name }.name
                    }
                }
            }
        }
        val list = if (yours) saved else state.valueOrNull
        if (!yours) loadState(state, onRetry = { ui.pages.stations.retry(key) }) {
            Column {
                CarouselPlaceholder(Modifier.padding(top = 10.dp))
                CarouselPlaceholder(Modifier.padding(top = 26.dp))
            }
        }
        if (list != null && list.isEmpty()) item(key = "none") {
            Quiet(if (yours) "Press the heart on a station to keep it here." else if (searching) "No station called “$words” is on the air." else "No stations of this kind are on the air.")
        }
        if (!list.isNullOrEmpty()) cards(list.indices.toList(), columns, { list[it].track.id }) { i, width -> StationCard(list, i, label, width) }
    }
}

private const val ALL = "All"

@Composable
fun AudiusScreen() {
    val ui = LocalAppUi.current
    var genre by rememberSaveable { mutableStateOf(ALL) }
    var find by rememberSaveable { mutableStateOf("") }
    val words = rememberSettled(find.trim())
    val searching = words.length >= 2
    val key = if (searching) FIND + words else if (genre == ALL) "" else genre
    val state by remember(key) { ui.pages.audius.get(key) }.collectAsState()
    val label = if (searching) "Audius: “$words”" else if (genre == ALL) "Popular on Audius" else "$genre on Audius"
    val context = PlayContext("home", label)
    Page(title = "Audius", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 52.dp)
                BigTitle("Audius")
                Txt("Songs their artists share for free: electronic, hip-hop, phonk, remixes and more. Every one plays at 320 kbps.", Vyse.type.callout, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp))
                FindBar(find, { find = it }, "Find on Audius", Modifier.padding(horizontal = 20.dp).padding(top = 14.dp, bottom = 10.dp).fillMaxWidth())
                Column(Modifier.padding(horizontal = 20.dp).padding(bottom = 8.dp)) {
                    ChipRow(listOf(ALL) + AUDIUS_GENRES, if (searching) null else genre, edge = 20.dp) { name ->
                        find = ""
                        genre = name
                    }
                }
            }
        }
        loadState(state, onRetry = { ui.pages.audius.retry(key) }) { RowPlaceholders(8) }
        val tracks = (state as? Load.Ready)?.value ?: return@Page
        if (tracks.isEmpty()) {
            item(key = "none") { Quiet(if (searching) "Nothing on Audius for “$words”." else "Nothing here this week.") }
            return@Page
        }
        item(key = "play") {
            Row(Modifier.padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 10.dp).widthIn(max = 420.dp).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton("Play", { ui.play(tracks, 0, context) }, Modifier.weight(1f), icon = FilledIcons.Play)
                PillButton("Shuffle", { ui.playback.shufflePlay(tracks, context) }, Modifier.weight(1f), icon = Icons.Shuffle, quiet = true)
            }
        }
        itemsIndexed(tracks, key = { i, t -> "$i:${t.id}" }, contentType = { _, _ -> "track" }) { i, track ->
            TrackRow(track, onClick = { ui.play(tracks, i, context) }, showAlbum = false, showDuration = true)
        }
    }
}

/** a quiet line in place of a list */
@Composable
internal fun Quiet(text: String) = Txt(text, Vyse.type.callout, color = Vyse.colors.ink3, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 32.dp, vertical = 44.dp))
