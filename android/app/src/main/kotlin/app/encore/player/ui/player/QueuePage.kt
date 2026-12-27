package app.encore.player.ui.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import app.encore.player.core.QueueItem
import app.encore.player.core.plural
import app.encore.player.ui.Artwork
import app.encore.player.ui.Hairline
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.MenuItem
import app.encore.player.ui.PlayingBars
import app.encore.player.ui.Reorder
import app.encore.player.ui.ReorderGrip
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Spinner
import app.encore.player.ui.SwipeToRemove
import app.encore.player.ui.Switch
import app.encore.player.ui.Txt
import app.encore.player.ui.pressable
import app.encore.player.ui.reorderable
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.tile
import java.time.LocalDate
import java.time.format.DateTimeFormatter

// The player's second page: what's playing and what comes next, which can be dragged into another
// order, swiped away or kept as a playlist.

@Composable
internal fun QueuePage(modifier: Modifier, visible: Boolean) {
    val ui = LocalAppUi.current
    val playback = ui.playback
    val colors = Vyse.colors
    val queue by playback.queue.collectAsState()
    val status by playback.status.collectAsState()
    val autoplay by ui.settings.autoplay.collectAsState()
    val current = queue.current
    val list = rememberLazyListState()
    // the order on screen, which runs ahead of the queue's while a row is being dragged
    var upcoming by remember { mutableStateOf(queue.upcoming) }
    val reorder = remember {
        Reorder(
            list,
            movable = { key -> upcoming.any { it.uid == key } },
            onMove = { from, to ->
                val next = upcoming.toMutableList()
                val at = next.indexOfFirst { it.uid == from }
                val target = next.indexOfFirst { it.uid == to }
                if (at >= 0 && target >= 0) {
                    next.add(target, next.removeAt(at))
                    upcoming = next
                }
            },
            onDrop = { playback.reorderUpcoming(upcoming.map { it.uid }) },
        )
    }
    LaunchedEffect(queue.items, queue.index) { if (reorder.key == null) upcoming = queue.upcoming }
    LaunchedEffect(current?.uid) { if (reorder.key == null) list.scrollToItem(0) }

    LazyColumn(modifier.fillMaxSize().fadingEdges(0f), list, contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 40.dp)) {
        if (current != null) {
            item(key = "now") {
                Column {
                    Txt("Now playing", Vyse.type.callout, color = colors.ink2, modifier = Modifier.padding(start = 10.dp, top = 8.dp, bottom = 6.dp))
                    QueueRow(current, now = true, playing = status.playing && visible, onClick = {}, onMore = { ui.songMenu(current.track, queueing = false) })
                }
            }
        }
        item(key = "next") {
            Row(Modifier.fillMaxWidth().padding(start = 10.dp, top = 20.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Txt(if (upcoming.isEmpty()) "Next up" else "Next up, ${plural(upcoming.size, "song")}", Vyse.type.callout, color = colors.ink2)
                    val from = queue.context?.label
                    if (from != null && upcoming.isNotEmpty()) Txt("From $from", Vyse.type.caption, color = colors.ink3, maxLines = 1)
                }
                if (upcoming.isNotEmpty()) {
                    Box(Modifier.pressable({ playback.clearUpcoming() }, label = "Clear what's next").padding(10.dp)) { Txt("Clear", Vyse.type.callout) }
                }
            }
        }
        items(upcoming, key = { it.uid }) { item ->
            Box(Modifier.then(if (reorder.key == item.uid) Modifier else Modifier.animateItem()).reorderable(reorder, item.uid)) {
                SwipeToRemove(onRemove = { playback.remove(item.uid) }) {
                    QueueRow(
                        item, now = false, playing = false,
                        onClick = { playback.jumpTo(item.uid) },
                        onMore = { ui.songMenu(item.track, listOf(MenuItem(Icons.Remove, "Remove from the queue") { playback.remove(item.uid) })) },
                    ) { ReorderGrip(reorder, item.uid, list, "Move ${item.track.title}") }
                }
            }
        }
        if (status.radioLoading) {
            item(key = "looking") {
                Row(Modifier.padding(horizontal = 10.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Spinner(size = 18.dp)
                    Spacer(Modifier.width(12.dp))
                    Txt("Finding similar songs…", Vyse.type.callout, color = colors.ink2)
                }
            }
        } else if (upcoming.isEmpty()) {
            item(key = "none") {
                Txt(if (autoplay) "Similar songs play when this one ends." else "Nothing after this song.", Vyse.type.callout, color = colors.ink3, modifier = Modifier.padding(horizontal = 10.dp, vertical = 10.dp))
            }
        }
        item(key = "end") {
            Column(Modifier.padding(top = 14.dp, bottom = 16.dp).tile(RoundedCornerShape(20.dp))) {
                Row(
                    Modifier.fillMaxWidth().pressable({ ui.settings.setAutoplay(!autoplay) }, pressedScale = 0.99f, label = "Autoplay", role = Role.Switch).padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Txt("Autoplay", Vyse.type.bodyStrong)
                        Txt("Keep playing similar songs when your queue ends", Vyse.type.caption, color = colors.ink2)
                    }
                    Spacer(Modifier.width(12.dp))
                    Switch(autoplay, { ui.settings.setAutoplay(it) }, "Autoplay")
                }
                Hairline(Modifier.fillMaxWidth())
                Row(
                    Modifier
                        .fillMaxWidth()
                        .pressable({
                            val day = LocalDate.now().format(DateTimeFormatter.ofPattern("d MMM"))
                            ui.sheets.show(SheetSpec.Name(queue.items.map { it.track }, start = "My queue, $day"))
                        }, enabled = current != null, pressedScale = 0.99f, label = "Save the queue as a playlist")
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Save, null, size = 19.dp)
                    Spacer(Modifier.width(12.dp))
                    Txt("Save the queue as a playlist", Vyse.type.callout)
                }
            }
        }
    }
}

/** a song in the queue; the one playing is lit from the left */
@Composable
private fun QueueRow(item: QueueItem, now: Boolean, playing: Boolean, onClick: () -> Unit, onMore: () -> Unit, trailing: @Composable () -> Unit = {}) {
    val colors = Vyse.colors
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .drawBehind { if (now) drawRect(Brush.horizontalGradient(listOf(colors.lava[2].copy(alpha = 0.34f), colors.lava[2].copy(alpha = 0.04f)))) }
            .pressable(onClick, onLongClick = onMore, pressedScale = 0.985f, label = if (now) item.track.title else "Play ${item.track.title}")
            .padding(start = 10.dp, top = 7.dp, bottom = 7.dp, end = if (now) 14.dp else 0.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Artwork(item.track.artwork, size = 46.dp, shape = RoundedCornerShape(9.dp))
        Column(Modifier.weight(1f)) {
            Txt(item.track.title, Vyse.type.bodyStrong, maxLines = 1)
            Txt(item.track.artistNames, Vyse.type.caption, color = colors.ink2, maxLines = 1)
        }
        if (now) PlayingBars(playing) else trailing()
    }
}
