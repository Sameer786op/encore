package app.encore.player.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.encore.player.core.MatchStatus
import app.encore.player.core.PlayContext
import app.encore.player.core.Track
import app.encore.player.core.plural
import app.encore.player.ui.screens.OriginMark
import app.encore.player.ui.theme.Vyse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// The sheets of an import: what an export holds, and which song one of its songs is.

/** what an export holds, each list switched on to bring over */
@Composable
fun ExportSheet(spec: SheetSpec.Export) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val export = spec.export
    var picked by remember(export) { mutableStateOf(export.collections.mapTo(HashSet<String>()) { it.key } as Set<String>) }
    Column(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(horizontal = 22.dp).padding(top = 8.dp, bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            OriginMark(export.origin)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Txt("Here’s what’s in it", Vyse.type.title2)
                Txt(export.fileName, Vyse.type.caption, color = colors.ink2, maxLines = 1)
            }
        }
        LazyColumn(Modifier.fillMaxWidth().weight(1f, fill = false)) {
            items(export.collections, key = { it.key }) { list ->
                val on = list.key in picked
                fun toggle() {
                    picked = if (on) picked - list.key else picked + list.key
                }
                Row(
                    Modifier.fillMaxWidth().pressable(::toggle, pressedScale = 0.99f, label = list.name, role = Role.Switch).padding(horizontal = 22.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Txt(list.name, Vyse.type.bodyStrong, maxLines = 1)
                        Txt("${plural(list.tracks.size, "song")}, to ${if (list.destination.playlist == null) "Liked Songs" else "a new playlist"}", Vyse.type.caption, color = colors.ink2, maxLines = 1)
                    }
                    Spacer(Modifier.width(12.dp))
                    Switch(on, { toggle() }, list.name)
                }
            }
            items(export.warnings) { Txt(it, Vyse.type.caption, Modifier.padding(horizontal = 22.dp, vertical = 8.dp), color = colors.ink3) }
        }
        Row(Modifier.padding(horizontal = 20.dp).padding(top = 12.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton("Cancel", { ui.sheets.dismiss() }, Modifier.weight(1f), quiet = true)
            PillButton(if (picked.isEmpty()) "Bring over" else "Bring over ${picked.size}", {
                ui.sheets.dismiss()
                val count = ui.graph.imports.bringOver(export, picked)
                ui.toast("Matching ${plural(count, "list")} with YouTube Music", icon = Icons.Search)
            }, Modifier.weight(1f), enabled = picked.isNotEmpty())
        }
    }
}

/** the other versions found, a search for more, and leaving the song out */
@Composable
fun PickSongSheet(spec: SheetSpec.PickSong) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val imports = ui.graph.imports
    val jobs by imports.jobs.collectAsState()
    val item = jobs.firstOrNull { it.id == spec.jobId }?.items?.getOrNull(spec.index) ?: return
    val source = item.source
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    var query by remember(spec) { mutableStateOf(listOf(source.title, source.artists.firstOrNull() ?: "").filter { it.isNotEmpty() }.joinToString(" ")) }
    var results by remember(spec) { mutableStateOf<List<Track>?>(null) }
    var searching by remember(spec) { mutableStateOf(false) }
    fun search() {
        if (query.isBlank() || searching) return
        focus.clearFocus()
        searching = true
        scope.launch {
            results = try {
                ui.graph.catalog.searchSongs(query.trim())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                emptyList()
            }
            searching = false
        }
    }
    fun choose(track: Track?) {
        imports.choose(spec.jobId, spec.index, track)
        ui.sheets.dismiss()
    }
    val chosen = item.picked?.id.takeIf { item.status != MatchStatus.Skipped && item.status != MatchStatus.Missing }
    LazyColumn(Modifier.fillMaxWidth().heightIn(min = 300.dp)) {
        item(key = "source") {
            Column(Modifier.padding(horizontal = 22.dp).padding(top = 6.dp, bottom = 10.dp)) {
                Txt(source.title.ifEmpty { "Untitled" }, Vyse.type.title2, maxLines = 2)
                Txt(
                    listOfNotNull(source.artists.joinToString(", ").ifEmpty { null }, source.album, source.durationMs?.takeIf { it > 0 }?.let(::formatTime)).joinToString(", "),
                    Vyse.type.caption, color = colors.ink2, maxLines = 2,
                )
            }
        }
        if (item.candidates.isNotEmpty()) {
            item(key = "found") { Txt("Found on YouTube Music", Vyse.type.callout, Modifier.padding(horizontal = 22.dp).padding(top = 6.dp, bottom = 2.dp), color = colors.ink2) }
            items(item.candidates, key = { "found:${it.track.id}" }) { SongChoice(it.track, "${(it.score * 100).roundToInt()}%", it.track.id == chosen) { choose(it.track) } }
        }
        item(key = "search") {
            Row(
                Modifier.padding(horizontal = 20.dp).padding(top = 14.dp, bottom = 6.dp).fillMaxWidth().height(48.dp).water(CircleShape).padding(start = 16.dp, end = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                BasicTextField(
                    query, { query = it }, Modifier.weight(1f),
                    textStyle = Vyse.type.body.copy(color = colors.ink), singleLine = true, cursorBrush = SolidColor(colors.accent),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = { search() }),
                    decorationBox = { field ->
                        Box(contentAlignment = Alignment.CenterStart) {
                            if (query.isEmpty()) Txt("Song and artist", Vyse.type.body, color = colors.ink3, maxLines = 1)
                            field()
                        }
                    },
                )
                if (searching) Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) { Spinner(size = 18.dp) }
                else IconButton(Icons.Search, "Search for another song", ::search, size = 18.dp)
            }
        }
        results?.let { found ->
            if (found.isEmpty()) item(key = "nothing") { Txt("Nothing found for that.", Vyse.type.callout, Modifier.fillMaxWidth().padding(vertical = 18.dp), color = colors.ink3, align = TextAlign.Center) }
            items(found.take(15), key = { "search:${it.id}" }) { SongChoice(it, null, it.id == chosen) { choose(it) } }
        }
        item(key = "out") {
            Row(Modifier.padding(horizontal = 20.dp).padding(top = 14.dp, bottom = 16.dp)) {
                PillButton("Leave this song out", { choose(null) }, Modifier.fillMaxWidth(), icon = Icons.Remove, quiet = true)
            }
        }
    }
}

/** a song to pick; its cover plays it, to hear whether it's the right one */
@Composable
private fun SongChoice(track: Track, sure: String?, picked: Boolean, onPick: () -> Unit) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val playing = LocalNowPlaying.current.value == track.id && LocalIsPlaying.current.value
    Row(Modifier.fillMaxWidth().pressable(onPick, pressedScale = 0.985f, label = "Pick ${track.title}").padding(horizontal = 20.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.pressable({ if (playing) ui.playback.pause() else ui.play(listOf(track), 0, PlayContext("import", "Your import")) }, pressedScale = 0.92f, label = if (playing) "Pause" else "Play ${track.title}"),
            contentAlignment = Alignment.Center,
        ) {
            Artwork(track.artwork, size = 46.dp, shape = RoundedCornerShape(10.dp))
            Box(Modifier.size(26.dp).clip(CircleShape).background(androidx.compose.ui.graphics.Color.Black.copy(alpha = 0.55f)), contentAlignment = Alignment.Center) {
                Icon(if (playing) FilledIcons.Pause else FilledIcons.Play, null, tint = androidx.compose.ui.graphics.Color.White, size = 12.dp)
            }
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(track.title, Vyse.type.bodyStrong, maxLines = 1)
            Txt(listOfNotNull(track.artistNames, track.durationMs.takeIf { it > 0 }?.let(::formatTime)).joinToString(", "), Vyse.type.caption, color = colors.ink2, maxLines = 1)
        }
        if (sure != null) Txt(sure, Vyse.type.caption, Modifier.padding(start = 10.dp), color = colors.ink3)
        if (picked) Icon(Icons.Check, "Picked", Modifier.padding(start = 10.dp), size = 18.dp)
    }
}
