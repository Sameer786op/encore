package app.encore.player.ui.player

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import app.encore.player.core.Track
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Txt
import app.encore.player.ui.formatTime
import app.encore.player.ui.liquid.LocalLiquid
import app.encore.player.ui.liquid.Spot
import app.encore.player.ui.liquid.liquidSpot
import app.encore.player.ui.menu
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberOfficial
import app.encore.player.ui.rememberPosition
import app.encore.player.ui.rememberQuality
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import kotlin.math.PI
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/** half the head of lava at the end of the stream: it runs this far from either end of the bar */
private val HEAD = 12.dp

/**
 * How far the song has got: a stream of lava that runs up to a drop at its head, which can be dragged. While the music plays
 * the stream has waves in it; paused, it lies still.
 */
@Composable
internal fun SeekBar(track: Track, status: PlayerStatus, visible: Boolean, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val liquid = LocalLiquid.current
    val colors = Vyse.colors
    val still = Vyse.reduceMotion
    val density = LocalDensity.current.density
    val haptics = LocalHapticFeedback.current
    var width by remember { mutableFloatStateOf(1f) }
    var drag by remember { mutableStateOf<Float?>(null) }
    val live = track.isLive
    val duration by rememberUpdatedState(status.durationMs)
    val position = rememberPosition(width, active = visible)
    val seconds by remember { derivedStateOf { (drag?.let { it * duration } ?: position.value.toFloat()).toLong() / 1000 } }
    val known = status.durationMs > 0
    val alive = animateFloatAsState(if (status.playing && drag == null && !still) 1f else 0f, tween(700, easing = Motion.EaseApple), label = "waves")
    val clock = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(visible, status.playing, still) {
        var last = 0L
        while (visible && status.playing && !still) withFrameNanos { now ->
            // sixty times a second is as smooth as it needs to be
            if (now - last < 15_000_000L) return@withFrameNanos
            if (last != 0L) clock.floatValue = (clock.floatValue + ((now - last) / 1e9f).coerceAtMost(0.05f)) % 600f
            last = now
        }
    }
    val path = remember { Path() }
    val lava = remember(colors) { Brush.verticalGradient(0f to colors.lava[1], 0.42f to colors.lava[2], 1f to colors.lava[3], startY = 6 * density, endY = 22 * density) }
    Column(modifier) {
        Box(contentAlignment = Alignment.BottomCenter) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(28.dp)
                    .onSizeChanged { width = it.width.toFloat() }
                    .liquidSpot(liquid, Spot.Tube, density)
                    .semantics {
                        contentDescription = if (live) "On the air now" else "Position"
                        if (live) return@semantics
                        stateDescription = "${formatTime(seconds * 1000)} of ${formatTime(duration)}"
                        progressBarRangeInfo = ProgressBarRangeInfo(if (duration > 0) (seconds * 1000f / duration).coerceIn(0f, 1f) else 0f, 0f..1f)
                        setProgress { ui.playback.seekTo((it * duration).toLong()); true }
                    }
                    .pointerInput(Unit) {
                        val side = HEAD.toPx()
                        fun part(x: Float) = ((x - side) / (size.width - side * 2)).coerceIn(0f, 1f)
                        awaitEachGesture {
                            val down = awaitFirstDown()
                            if (duration <= 0) return@awaitEachGesture
                            down.consume()
                            var tick = -1
                            fun follow(x: Float) {
                                val at = part(x)
                                drag = at
                                liquid.seek(at.toDouble())
                                // a tick for every ten seconds of the song
                                val now = (at * duration / 10_000).toInt()
                                if (tick != -1 && now != tick) haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
                                tick = now
                            }
                            follow(down.position.x)
                            while (true) {
                                val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                                change.consume()
                                if (!change.pressed) break
                                follow(change.position.x)
                            }
                            drag?.let { ui.playback.seekTo((it * duration).toLong()) }
                            haptics.performHapticFeedback(HapticFeedbackType.GestureEnd)
                            drag = null
                            liquid.seek(null)
                        }
                    }
                    .graphicsLayer { }
                    .drawBehind {
                        val middle = size.height / 2
                        val line = 5.dp.toPx()
                        val side = HEAD.toPx()
                        // it ends where the drop is
                        val at = liquid.headAt
                        val end = (if (at > 0f) at * this.density else side).coerceIn(side, size.width - side)
                        drawRoundRect(colors.ink.copy(alpha = if (colors.dark) 0.16f else 0.13f), Offset(end, middle - line / 2), Size(size.width - end, line), CornerRadius(line / 2))
                        val wave = 40.dp.toPx()
                        val high = 4.6.dp.toPx() * alive.value
                        val run = clock.floatValue * 26.dp.toPx()
                        path.rewind()
                        var x = line / 2
                        val step = 2.5.dp.toPx()
                        while (true) {
                            // flat where it comes from, and where it runs into the drop
                            val much = min(1f, (x - line / 2) / (wave * 0.55f)) * min(1f, (end - x) / (wave * 0.4f)).coerceAtLeast(0f)
                            val y = middle + high * much * sin((x - run) / wave * 2 * PI.toFloat())
                            if (x == line / 2) path.moveTo(x, y) else path.lineTo(x, y)
                            if (x >= end) break
                            x = min(x + step, end)
                        }
                        drawPath(path, colors.lava[2], alpha = 0.2f, style = Stroke(line * 2.4f, cap = StrokeCap.Round, join = StrokeJoin.Round))
                        drawPath(path, lava, style = Stroke(line, cap = StrokeCap.Round, join = StrokeJoin.Round))
                        path.translate(Offset(0f, -1.3.dp.toPx()))
                        drawPath(path, Color.White, alpha = 0.6f, style = Stroke(1.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
                    },
            )
            TimeBubble(drag, seconds, width)
        }
        Box(Modifier.fillMaxWidth().padding(top = 4.dp).height(18.dp)) {
            Txt(if (live) "On the air" else formatTime(seconds * 1000), Vyse.type.small, Modifier.align(Alignment.CenterStart), color = colors.ink2)
            QualityPill(track, status, Modifier.align(Alignment.Center))
            Txt(if (live) "Live" else if (known) formatTime(status.durationMs) else "", Vyse.type.small, Modifier.align(Alignment.CenterEnd), color = colors.ink2)
        }
    }
}

/** what the song really plays at; a press says why */
@Composable
internal fun QualityPill(track: Track, status: PlayerStatus, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val official = rememberOfficial()
    val quality = rememberQuality(track, status)
    val kbps = quality?.kbps ?: 0
    if (kbps <= 0 && !official) return
    Box(
        modifier
            // it takes a finger more room than it shows
            .layout { measurable, _ ->
                val placeable = measurable.measure(Constraints())
                layout(placeable.width, 18.dp.roundToPx()) { placeable.place(0, (18.dp.roundToPx() - placeable.height) / 2) }
            }
            .pressable({ ui.sheets.show(SheetSpec.Quality) }, pressedScale = 0.92f, label = if (official) "Playing in YouTube’s own player" else "Sound quality: $kbps kbps")
            .padding(vertical = 10.dp)
            .drawBehind { drawRoundRect(colors.ink.copy(alpha = 0.1f), cornerRadius = CornerRadius(size.height / 2)) }
            .padding(horizontal = 11.dp, vertical = 3.5.dp),
    ) { Txt(if (official) "YouTube" else "$kbps kbps", Vyse.type.small, color = colors.ink2, maxLines = 1) }
}

/** the time over the finger while the song is dragged */
@Composable
private fun TimeBubble(drag: Float?, seconds: Long, width: Float) {
    val shown by animateFloatAsState(if (drag != null) 1f else 0f, Motion.bouncy(), label = "bubble")
    var last by remember { mutableFloatStateOf(0f) }
    if (drag != null) last = drag
    if (shown <= 0.01f) return
    Box(
        Modifier
            .layout { measurable, _ ->
                val placeable = measurable.measure(Constraints())
                // it takes no room, and stays over the drop without leaving the screen
                layout(0, 0) {
                    val side = HEAD.toPx()
                    val x = side + (width - side * 2) * last - width / 2
                    val limit = (width - placeable.width) / 2
                    placeable.place((x.coerceIn(-limit, limit) - placeable.width / 2).roundToInt(), -placeable.height - 40.dp.roundToPx())
                }
            }
            .graphicsLayer {
                alpha = shown.coerceIn(0f, 1f)
                scaleX = 0.7f + 0.3f * shown
                scaleY = scaleX
                transformOrigin = TransformOrigin(0.5f, 1f)
            }
            .menu(CircleShape, shadow = false)
            .padding(horizontal = 16.dp, vertical = 7.dp),
    ) { Txt(formatTime(seconds * 1000), Vyse.type.title2, maxLines = 1) }
}
