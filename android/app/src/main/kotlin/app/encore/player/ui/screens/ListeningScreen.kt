package app.encore.player.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.MonthListening
import app.encore.player.core.PlayContext
import app.encore.player.core.monthListening
import app.encore.player.core.plural
import app.encore.player.ui.BigTitle
import app.encore.player.ui.Icons
import app.encore.player.ui.LitText
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Message
import app.encore.player.ui.Page
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.pressable
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.molten
import app.encore.player.ui.tile
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

// Your listening, from the Library: this month's minutes on this phone, the songs played most, and the hours they were
// played at.

/** this month's listening, worked out away from the screen */
@Composable
private fun rememberMonth(): MonthListening {
    val ui = LocalAppUi.current
    val plays by ui.library.plays.collectAsState()
    val month by produceState(ui.month, plays) {
        value = withContext(Dispatchers.Default) { monthListening(plays, System.currentTimeMillis()) }
        ui.month = value
    }
    return month
}

@Composable
fun ListeningScreen() {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val month = rememberMonth()
    val liked by ui.library.liked.collectAsState()
    val name = remember { LocalDate.now().month.getDisplayName(TextStyle.FULL_STANDALONE, Locale.getDefault()) }
    Page(title = "Your listening", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 52.dp)
                BigTitle("Your listening")
            }
        }
        item(key = "month") {
            var on by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) { on = true }
            val minutes by animateIntAsState(if (on) month.minutes else 0, tween(1100, easing = Motion.EaseOutExpo), label = "minutes")
            Column(Modifier.padding(horizontal = 20.dp).padding(top = 4.dp)) {
                Column(Modifier.fillMaxWidth().tile(RoundedCornerShape(22.dp)).padding(horizontal = 18.dp, vertical = 16.dp)) {
                    Txt("Minutes in $name so far", Vyse.type.callout, color = colors.ink2)
                    LitText("%,d".format(minutes), Vyse.type.number.copy(fontSize = 62.sp, lineHeight = 70.sp), maxLines = 1)
                }
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Stat(month.plays, if (month.plays == 1) "play" else "plays", Modifier.weight(1f)) { ui.goTo(Tab.Recent) }
                    Stat(month.differentSongs, if (month.differentSongs == 1) "song" else "songs", Modifier.weight(1f)) { ui.goTo(Tab.Recent) }
                    Stat(liked.size, "liked", Modifier.weight(1f)) { ui.open(Route.Liked) }
                }
            }
        }
        if (month.top.isEmpty()) item(key = "none") { Message(Icons.Chart, "Your month starts here", "Play a few songs, and the ones you play most show up here with your hours.") }
        if (month.top.isNotEmpty()) {
            item(key = "top-title") { SectionTitle("Top songs", Modifier.padding(top = 28.dp, bottom = 4.dp)) }
            itemsIndexed(month.top, key = { _, it -> "top:${it.track.id}" }) { i, song ->
                TrackRow(song.track, onClick = { ui.play(month.top.map { it.track }, i, PlayContext("home", "Your top songs")) }, note = plural(song.plays, "play"))
            }
        }
        if (month.hours.any { it > 0 }) item(key = "hours") {
            Column(Modifier.padding(top = 28.dp)) {
                SectionTitle("Your hours")
                Spacer(Modifier.height(10.dp))
                HoursChart(month.hours, Modifier.padding(horizontal = 20.dp).fillMaxWidth().tile(RoundedCornerShape(22.dp)).padding(16.dp))
            }
        }
    }
}

@Composable
private fun Stat(value: Int, label: String, modifier: Modifier, onClick: () -> Unit) {
    Column(modifier.pressable(onClick, label = "$value $label").tile(RoundedCornerShape(20.dp)).padding(horizontal = 14.dp, vertical = 12.dp)) {
        Txt("%,d".format(value), Vyse.type.title1, maxLines = 1)
        Txt(label, Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 1)
    }
}

/** minutes in each hour of the day, the busiest hours in lava */
@Composable
private fun HoursChart(hours: List<Double>, modifier: Modifier) {
    val colors = Vyse.colors
    val peak = hours.max().coerceAtLeast(0.01)
    val busiest = hours.indexOf(hours.max())
    val grown = remember { Animatable(0f) }
    LaunchedEffect(Unit) { grown.animateTo(1f, tween(900, easing = Motion.EaseOutExpo)) }
    Column(modifier) {
        val name = when (busiest) {
            0 -> "midnight"
            12 -> "noon"
            in 1..11 -> "$busiest am"
            else -> "${busiest - 12} pm"
        }
        Txt("You listen most around $name", Vyse.type.callout, color = colors.ink2)
        Spacer(Modifier.height(14.dp))
        Box(
            Modifier.fillMaxWidth().height(84.dp).drawBehind {
                val gap = 3.dp.toPx()
                val bar = (size.width - gap * 23) / 24
                for ((i, minutes) in hours.withIndex()) {
                    val part = (minutes / peak).toFloat()
                    // each hour rises a moment after the one before it
                    val up = ((grown.value * 1.5f) - i / 24f * 0.5f).coerceIn(0f, 1f)
                    val h = size.height * maxOf(0.06f, part * up)
                    val at = Offset(i * (bar + gap), size.height - h)
                    if (part >= 0.6f) drawRoundRect(colors.molten(at, Size(bar, h)), at, Size(bar, h), CornerRadius(bar / 2)) else drawRoundRect(colors.ink.copy(alpha = 0.18f), at, Size(bar, h), CornerRadius(bar / 2))
                }
            },
        )
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            for (label in listOf("midnight", "6 am", "noon", "6 pm", "11 pm")) Txt(label, Vyse.type.small, color = colors.ink3)
        }
    }
}
