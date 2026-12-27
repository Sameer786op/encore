package app.encore.player.ui.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.FinishRate
import app.encore.player.core.Track
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.SheetTitle
import app.encore.player.ui.Txt
import app.encore.player.ui.nextTick
import app.encore.player.ui.rememberQuality
import app.encore.player.ui.signedDb
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.molten
import app.encore.player.ui.tile
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// "Song details", from the player's More menu: how often you finish the song, the bass as it plays, how loud it was mastered,
// and its stream.

@Composable
fun DetailsSheet() {
    val ui = LocalAppUi.current
    val queue by ui.playback.queue.collectAsState()
    val status by ui.playback.status.collectAsState()
    val track = queue.current?.track ?: return
    Column(Modifier.fillMaxWidth().padding(bottom = 20.dp)) {
        SheetTitle(track.title, track.artistNames.ifBlank { null })
        Column(Modifier.padding(horizontal = 18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(Modifier.fillMaxWidth().height(136.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!track.isLive) FinishTile(track, status.durationMs, Modifier.weight(1f).fillMaxSize())
                BassTile(track, status.playing, Modifier.weight(1f).fillMaxSize())
            }
            Row(Modifier.fillMaxWidth().height(106.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LoudnessTile(track, status, Modifier.weight(1f).fillMaxSize())
                StreamTile(track, status, Modifier.weight(1f).fillMaxSize())
            }
        }
    }
}

private val TILE = RoundedCornerShape(20.dp)

/** one reading: a big value, and what it is */
@Composable
private fun Reading(icon: ImageVector, title: String, note: String, modifier: Modifier) {
    Column(modifier.tile(TILE).padding(horizontal = 14.dp, vertical = 13.dp).semantics(mergeDescendants = true) { }) {
        Icon(icon, null, tint = Vyse.colors.ink2, size = 18.dp)
        Spacer(Modifier.weight(1f))
        BasicText(
            title, style = Vyse.type.title2.copy(color = Vyse.colors.ink), maxLines = 1, overflow = TextOverflow.Ellipsis,
            autoSize = TextAutoSize.StepBased(minFontSize = 12.sp, maxFontSize = 20.sp, stepSize = 0.5.sp),
        )
        Txt(note, Vyse.type.small, color = Vyse.colors.ink2, maxLines = 1)
    }
}

/** how often you've heard this song to the end, as a ring of lava */
@Composable
private fun FinishTile(track: Track, durationMs: Long, modifier: Modifier) {
    val library = LocalAppUi.current.library
    val colors = Vyse.colors
    val plays by library.plays.collectAsState()
    // worked out again when a play is added, not for every few seconds of this one
    val rate = remember(track.id, plays.size, durationMs > 0) { library.finishRate(track, track.durationMs.takeIf { it > 0 } ?: durationMs) }
    val filled = remember { Animatable(0f) }
    LaunchedEffect(track.id, rate) { filled.animateTo(rate?.rate?.toFloat()?.coerceAtLeast(0.02f) ?: 0f, tween(1400, delayMillis = 250, easing = Motion.EaseOutExpo)) }
    Row(modifier.tile(TILE).padding(14.dp).clearAndSetSemantics { contentDescription = said(rate) }, verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier.weight(1f, fill = false).aspectRatio(1f, matchHeightConstraintsFirst = true).drawBehind {
                val line = 8.dp.toPx()
                val r = size.minDimension / 2 - line / 2
                val box = Size(r * 2, r * 2)
                val corner = Offset(center.x - r, center.y - r)
                drawCircle(colors.ink.copy(alpha = 0.12f), r, style = Stroke(line))
                if (filled.value > 0f) drawArc(colors.molten(corner, box), -90f, 360f * filled.value, false, corner, box, style = Stroke(line, cap = StrokeCap.Round))
            },
            contentAlignment = Alignment.Center,
        ) { Txt(rate?.let { "${(it.rate * 100).roundToInt()}%" } ?: "New", Vyse.type.title3.copy(fontSize = 16.sp), maxLines = 1) }
        Spacer(Modifier.width(10.dp))
        Txt(if (rate == null) "to you" else "heard to the end", Vyse.type.small, color = colors.ink2, maxLines = 3)
    }
}

private fun said(rate: FinishRate?): String = when {
    rate == null -> "You haven’t played this song before"
    rate.plays == 1 -> "${if (rate.finished == 1) "Heard" else "Not heard"} to the end the one time you played it"
    else -> "Heard to the end ${rate.finished} of the ${rate.plays} times you played it"
}

/** the live bass, as seven bars of lava */
@Composable
private fun BassTile(track: Track, playing: Boolean, modifier: Modifier) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val still = Vyse.reduceMotion
    val bass = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(track.id, playing, still) {
        while (playing) {
            nextTick()
            val now = ui.graph.heardBass().toFloat()
            // up at once, down a little slower, as the eye likes it
            bass.floatValue = if (now > bass.floatValue) now else bass.floatValue + (now - bass.floatValue) * 0.45f
        }
        while (bass.floatValue > 0.01f) {
            nextTick()
            bass.floatValue *= 0.75f
        }
        bass.floatValue = 0f
    }
    Column(modifier.tile(TILE).padding(14.dp).clearAndSetSemantics { contentDescription = "The bass, live as it plays" }) {
        Box(
            Modifier.weight(1f).fillMaxWidth().graphicsLayer { }.drawBehind {
                val gap = 5.dp.toPx()
                val bar = (size.width - gap * 6) / 7
                for (i in 0..6) {
                    // the middle bars reach highest
                    val share = 1f - abs(i - 3) * 0.2f
                    val h = max(bar, size.height * (bass.floatValue * 1.25f * share).coerceIn(0.12f, 1f))
                    val at = Offset(i * (bar + gap), size.height - h)
                    drawRoundRect(colors.molten(at, Size(bar, h)), at, Size(bar, h), CornerRadius(bar / 2))
                }
            },
        )
        Spacer(Modifier.height(8.dp))
        Txt("Bass, as it plays", Vyse.type.small, color = colors.ink2, maxLines = 1)
    }
}

@Composable
private fun LoudnessTile(track: Track, status: PlayerStatus, modifier: Modifier) {
    val sound = LocalAppUi.current.graph.sound
    val settings by sound.settings.collectAsState()
    val db = remember(track.id, status.playing, status.durationMs) { sound.loudnessOf(track) }
    Reading(
        Icons.Volume,
        db?.let(::signedDb) ?: "Not measured",
        if (db == null) "loudness" else if (settings.levelling && !settings.pure) "loudness, levelled" else "loudness, as made",
        modifier,
    )
}

@Composable
private fun StreamTile(track: Track, status: PlayerStatus, modifier: Modifier) {
    val quality = rememberQuality(track, status)
    Reading(Icons.Radio, quality?.takeIf { it.kbps > 0 }?.let { "${it.kbps} kbps" } ?: "Checking…", quality?.let { listOfNotNull(it.codecName, it.kiloHertz).joinToString(", ") } ?: "stream", modifier)
}
