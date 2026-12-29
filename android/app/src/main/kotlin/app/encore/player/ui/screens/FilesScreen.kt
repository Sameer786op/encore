package app.encore.player.ui.screens

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.encore.player.core.PlayContext
import app.encore.player.core.TrackSort
import app.encore.player.core.findTracks
import app.encore.player.core.plural
import app.encore.player.ui.BigTitle
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.FindAndSort
import app.encore.player.ui.Icons
import app.encore.player.ui.LavaButton
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Message
import app.encore.player.ui.Page
import app.encore.player.ui.RowPlaceholders
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.WaterButton
import app.encore.player.ui.theme.Vyse

// The music files on this phone, played as they are: MP3 and AAC, and with nothing left out FLAC, WAV, AIFF and Apple
// Lossless, hi-res ones too. Android asks once whether the app may see them.

@Composable
fun FilesScreen() {
    val ui = LocalAppUi.current
    val files = ui.graph.files
    val found by files.files.collectAsState()
    val activity = LocalActivity.current
    var allowed by remember { mutableStateOf(files.allowed) }
    /** Android won't ask any more: it's the phone's settings now */
    var turnedDown by rememberSaveable { mutableStateOf(false) }
    val asking = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { yes ->
        allowed = yes
        turnedDown = !yes && activity?.let { ActivityCompat.shouldShowRequestPermissionRationale(it, files.permission) } == false
    }
    // it can be allowed in the phone's settings too
    LifecycleResumeEffect(Unit) {
        allowed = files.allowed
        onPauseOrDispose { }
    }
    LaunchedEffect(allowed) { if (allowed) files.look() }

    var find by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableStateOf(TrackSort.entries.firstOrNull { it.name == ui.settings.sort("files") } ?: TrackSort.entries.first()) }
    val all = remember(found) { found.orEmpty().map { it.track } }
    val shown = remember(all, find, sort) { findTracks(all, find, sort).map { all[it.index] } }
    val context = PlayContext("files", "Music files")

    Page(title = "Music files", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 48.dp)
                BigTitle("Music files")
                val finest = found.orEmpty().count { it.lossless }
                Txt(
                    if (all.isEmpty()) "The music on this phone, played as it is." else listOfNotNull(plural(all.size, "song"), if (finest > 0) "$finest lossless" else null).joinToString(", "),
                    Vyse.type.body, color = Vyse.colors.ink2, modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 12.dp),
                )
                if (allowed && all.isNotEmpty()) Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    LavaButton("Play", { ui.play(shown, 0, context) }, Modifier.weight(1f), icon = FilledIcons.Play, height = 48.dp)
                    WaterButton("Shuffle", { ui.playback.shufflePlay(shown, context) }, Modifier.weight(1f), icon = Icons.Shuffle, height = 48.dp)
                }
            }
        }
        if (!allowed) {
            item(key = "ask") {
                Message(
                    Icons.File, if (turnedDown) "Vyse Music can’t see your music yet" else "Play the music on this phone",
                    if (turnedDown) "Turn on “Music and audio” for Vyse Music in your phone’s settings, under Permissions."
                    else "MP3, AAC and OGG, and FLAC, WAV, AIFF and Apple Lossless with nothing left out. Android asks whether Vyse Music may see them. They stay on this phone.",
                    action = if (turnedDown) "Open settings" else "Show my music",
                    onAction = { if (turnedDown) activity?.openAppSettings() else asking.launch(files.permission) },
                )
            }
            return@Page
        }
        if (found == null) {
            item(key = "looking") { RowPlaceholders(8) }
            return@Page
        }
        if (all.isEmpty()) {
            item(key = "none") { Message(Icons.File, "No music files on this phone", "Copy some to the Music folder, from a computer or a download, and they show up here by themselves.") }
            return@Page
        }
        if (all.size > 1) item(key = "find") {
            FindAndSort(find, { find = it }, "Find in your files", TrackSort.entries, sort, { if (it == TrackSort.Custom) "Newest first" else it.label }, {
                sort = it
                ui.settings.setSort("files", it.name)
            })
        }
        if (shown.isEmpty()) item(key = "nothing") { Message(Icons.Search, "Nothing called “${find.trim()}”", "Try another word.") }
        itemsIndexed(shown, key = { _, track -> track.id }, contentType = { _, _ -> "track" }) { i, track -> TrackRow(track, onClick = { ui.play(shown, i, context) }) }
    }
}

private fun Activity.openAppSettings() = startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
