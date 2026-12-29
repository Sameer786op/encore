package app.encore.player.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.awaitHorizontalTouchSlopOrCancellation
import androidx.compose.foundation.gestures.horizontalDrag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.EQ_MAX_DB
import app.encore.player.core.EqSettings
import app.encore.player.core.KaraokeVoice
import app.encore.player.core.OrbitSpeed
import app.encore.player.core.SPEED_STEP
import app.encore.player.core.SoundSettings
import app.encore.player.core.SpaceMode
import app.encore.player.core.SpaceSettings
import app.encore.player.core.clampDb
import app.encore.player.core.eqFrequencies
import app.encore.player.core.eqPresets
import app.encore.player.core.eqResponse
import app.encore.player.core.formatSpeed
import app.encore.player.core.soundPresets
import app.encore.player.core.speedRange
import app.encore.player.ui.liquid.lava
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.molten
import app.encore.player.ui.theme.stream
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

// The Sound sheet, card for card the iPhone's: Pure sound, which lets songs play exactly as they come;
// Spatial Audio and 8D, which work with everything else; the popular edits (slowed + reverb, sped up,
// nightcore), speed, reverb and the key; the 10-band equalizer with its curve; karaoke; and volume
// levelling. It opens from the player and from Settings.

/** "+2.1 dB" or "−4.0 dB" */
fun signedDb(db: Double): String = (if (db > 0) "+" else if (db < 0) "−" else "") + "%.1f dB".format(abs(db))

@Composable
fun SoundSheet() {
    val ui = LocalAppUi.current
    val queue by ui.playback.queue.collectAsState()
    val status by ui.playback.status.collectAsState()
    val track = queue.current?.track
    // known once the song has started loading
    val quality = track?.let { rememberQuality(it, status) }
    val official = rememberOfficial()
    Column(Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Txt("Sound", Vyse.type.title2)
            Txt(
                if (official) "YouTube’s own player has this song, so this is for the ones after it" else quality?.described ?: if (track == null) "Nothing playing" else "Ready when the song is",
                Vyse.type.caption, Modifier.padding(horizontal = 24.dp), color = Vyse.colors.ink2, align = TextAlign.Center,
            )
        }
        LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(SoundCard.entries, key = { it.name }) { SoundCard(it) }
        }
    }
}

/** the cards of the Sound sheet, which Settings shows on a page of their own */
enum class SoundCard { Pure, Space, Edits, Equalizer, Karaoke, Levelling }

@Composable
fun SoundCard(card: SoundCard) {
    val ui = LocalAppUi.current
    val sound = ui.graph.sound
    val settings by sound.settings.collectAsState()
    val status by ui.playback.status.collectAsState()
    when (card) {
        SoundCard.Pure -> PureCard(settings, sound::change)
        SoundCard.Space -> SpaceCard(settings, status.playing, sound::change)
        SoundCard.Edits -> StepsAside(settings.pure) { EditsCard(settings, sound::change) }
        SoundCard.Equalizer -> StepsAside(settings.pure) { EqualizerCard(settings.eq) { next -> sound.change { it.copy(eq = next(it.eq)) } } }
        SoundCard.Karaoke -> KaraokeCard()
        SoundCard.Levelling -> StepsAside(settings.pure) {
            val queue by ui.playback.queue.collectAsState()
            val track = queue.current?.track
            val known = track?.let { rememberQuality(it, status) } != null && !rememberOfficial()
            val moved = if (settings.levelling && track != null && known) signedDb(sound.levelDb(track)) else null
            TitledCard("Volume levelling", Icons.Volume, moved, end = { Switch(settings.levelling, { on -> sound.change { it.copy(levelling = on) } }, "Volume levelling") }) {
                Note(if (settings.levelling) "Every song plays at about the same loudness. The number is how far this one moves." else "Songs play as loud as they were made.")
            }
        }
    }
}

/** with Pure sound on, a card dims and can't be touched */
@Composable
private fun StepsAside(aside: Boolean, content: @Composable () -> Unit) {
    val shown by animateFloatAsState(if (aside) 0.4f else 1f, Motion.vyse(), label = "aside")
    Box(Modifier.graphicsLayer { alpha = shown }) {
        content()
        if (aside) Box(Modifier.matchParentSize().pointerInput(Unit) { awaitEachGesture { awaitFirstDown().consume() } })
    }
}

@Composable
private fun PureCard(settings: SoundSettings, change: ((SoundSettings) -> SoundSettings) -> Unit) {
    TitledCard("Pure sound", Icons.Waveform, end = { Switch(settings.pure, { on -> change { it.copy(pure = on) } }, "Pure sound") }) {
        Note(
            if (settings.pure) "Songs play exactly as they come. The equalizer, levelling, speed and reverb step aside and keep their settings for later. Spatial Audio and 8D stay on if you’ve picked one."
            else "Turn on to hear songs exactly as they come, with nothing added.",
        )
    }
}

// ---- Spatial Audio and 8D ----

@Composable
private fun SpaceCard(settings: SoundSettings, playing: Boolean, change: ((SoundSettings) -> SoundSettings) -> Unit) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val headphones by LocalAppUi.current.graph.sound.headphones.collectAsState()
    val space = settings.space
    fun set(next: SpaceSettings) {
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        change { it.copy(space = next) }
    }
    TitledCard("Spatial sound", Icons.Headphones, if (space.mode == SpaceMode.Off) null else space.label) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (mode in SpaceMode.entries) {
                val on = space.mode == mode
                val lit by animateFloatAsState(if (on) 1f else 0f, Motion.vyse(), label = "space")
                val ink = lerpColor(colors.ink, colors.onLava, lit)
                Box(
                    Modifier
                        .weight(1f)
                        .pressable({ set(space.copy(mode = mode)) }, pressedScale = 0.94f, label = space.copy(mode = mode).label, role = Role.RadioButton)
                        .semantics { selected = on },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.matchParentSize().water(RoundedCornerShape(16.dp)))
                    Box(Modifier.matchParentSize().lava(16.dp) { lit })
                    Column(Modifier.padding(vertical = 11.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        SpaceGlyph(mode, space.speed, moving = on && playing, ink)
                        Spacer(Modifier.height(7.dp))
                        Txt(mode.title, Vyse.type.caption.copy(fontWeight = FontWeight.Bold), color = ink, maxLines = 1)
                    }
                }
            }
        }
        AnimatedVisibility(space.mode.turns, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Segments(OrbitSpeed.entries, space.speed, { it.title }, "How fast it goes round") { set(space.copy(speed = it)) }
        }
        Note(if (space.mode == SpaceMode.Off) space.note else "${space.note} ${if (headphones) "Best with headphones." else "Put headphones on to hear it."}")
    }
}

/**
 * a ring round you: broken when off, two speakers in front for Spatial Audio, a dot going round for 8D as
 * fast as the sound does, and both for both
 */
@Composable
private fun SpaceGlyph(mode: SpaceMode, speed: OrbitSpeed, moving: Boolean, ink: Color) {
    val still = Vyse.reduceMotion
    val turn = remember { mutableFloatStateOf(0.25f) }
    LaunchedEffect(moving, speed, still) {
        if (!moving || still) turn.floatValue = 0.25f
        while (moving && !still) turn.floatValue = (nextTick() / 1000.0 / speed.seconds % 1).toFloat()
    }
    Box(
        Modifier.size(24.dp).graphicsLayer { }.drawBehind {
            val r = 10.5.dp.toPx()
            val dot = 2.6.dp.toPx()
            drawCircle(ink.copy(alpha = if (mode == SpaceMode.Off) 0.7f else 0.4f), r, style = Stroke(1.6.dp.toPx(), pathEffect = if (mode == SpaceMode.Off) PathEffect.dashPathEffect(floatArrayOf(2.6.dp.toPx(), 3.dp.toPx())) else null))
            drawCircle(ink, dot * 1.1f)
            /** clockwise from straight ahead */
            fun at(turns: Double) = center + Offset((sin(turns * 2 * PI) * r).toFloat(), (-cos(turns * 2 * PI) * r).toFloat())
            if (mode == SpaceMode.Spatial || mode == SpaceMode.Both) for (side in listOf(-1, 1)) drawCircle(ink, dot, at(side / 12.0))
            if (mode.turns) drawCircle(ink, dot * 1.15f, at(turn.floatValue.toDouble()))
        },
    )
}

// ---- speed and reverb ----

@Composable
private fun EditsCard(settings: SoundSettings, change: ((SoundSettings) -> SoundSettings) -> Unit) {
    val colors = Vyse.colors
    TitledCard("Speed and reverb", Icons.Gauge, formatSpeed(settings.speed)) {
        ChipRow(soundPresets.map { it.name }, settings.soundPreset?.name) { name ->
            val preset = soundPresets.first { it.name == name }
            // the edits play like a record: slower is lower
            change { it.copy(speed = preset.speed, reverb = preset.reverb, keepPitch = false) }
        }
        SliderRow("Speed", settings.speed, speedRange, SPEED_STEP, "0.5×", "2×", formatSpeed(settings.speed)) { speed -> change { it.copy(speed = speed) } }
        SliderRow("Reverb", settings.reverb, 0.0..1.0, 0.01, "Dry", "Hall", "${(settings.reverb * 100).roundToInt()}%") { reverb -> change { it.copy(reverb = reverb) } }
        Row(Modifier.pressable({ change { it.copy(keepPitch = !it.keepPitch) } }, pressedScale = 0.99f, label = "Keep the key", role = Role.Switch), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Txt("Keep the key", Vyse.type.callout)
                Txt("The pitch stays put when the speed changes", Vyse.type.caption, color = colors.ink2)
            }
            Spacer(Modifier.width(12.dp))
            Switch(settings.keepPitch, { on -> change { it.copy(keepPitch = on) } }, "Keep the key")
        }
    }
}

@Composable
internal fun SliderRow(title: String, value: Double, range: ClosedFloatingPointRange<Double>, step: Double, low: String, high: String, readout: String, /** a setting of its own, with a name like the others */ strong: Boolean = false, onChange: (Double) -> Unit) {
    val colors = Vyse.colors
    Column {
        Row {
            if (strong) Txt(title, Vyse.type.bodyStrong, Modifier.weight(1f)) else Txt(title, Vyse.type.callout, Modifier.weight(1f), color = colors.ink2)
            Txt(readout, Vyse.type.callout, color = colors.ink)
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Txt(low, Vyse.type.small, color = colors.ink3)
            Slide(value, range, step, title, readout, Modifier.weight(1f), onChange)
            Txt(high, Vyse.type.small, color = colors.ink3)
        }
    }
}

/** a groove with a drop of lava to slide along it */
@Composable
private fun Slide(value: Double, range: ClosedFloatingPointRange<Double>, step: Double, label: String, readout: String, modifier: Modifier, onChange: (Double) -> Unit) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val change by rememberUpdatedState(onChange)
    val now by rememberUpdatedState(value)
    val length = range.endInclusive - range.start
    var held by remember { mutableStateOf(false) }
    val part = ((value - range.start) / length).toFloat()
    val shown by animateFloatAsState(part, if (held) spring(stiffness = 3000f) else Motion.vyse(), label = "slide")
    val grip by animateFloatAsState(if (held) 1f else 0f, Motion.bouncy(), label = "grip")
    fun snapped(raw: Double) = ((raw / step).roundToInt() * step).let { Math.round(it * 1000) / 1000.0 }.coerceIn(range)
    Box(
        modifier
            .height(40.dp)
            .semantics {
                contentDescription = label
                stateDescription = readout
                progressBarRangeInfo = ProgressBarRangeInfo(value.toFloat(), range.start.toFloat()..range.endInclusive.toFloat())
                setProgress { change(snapped(it.toDouble())); true }
            }
            .pointerInput(range, step) {
                val side = KNOB.toPx() / 2
                fun follow(x: Float) {
                    val next = snapped(range.start + ((x - side) / (size.width - side * 2)).coerceIn(0f, 1f) * length)
                    if (next != now) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
                        change(next)
                    }
                }
                awaitEachGesture {
                    val down = awaitFirstDown()
                    // sideways it slides; up or down the page scrolls
                    val drag = awaitHorizontalTouchSlopOrCancellation(down.id) { event, _ -> event.consume() }
                    if (drag == null) {
                        // a tap goes straight there
                        if (currentEvent.changes.none { it.pressed || it.isConsumed }) follow(down.position.x)
                        return@awaitEachGesture
                    }
                    held = true
                    follow(drag.position.x)
                    horizontalDrag(drag.id) {
                        it.consume()
                        follow(it.position.x)
                    }
                    held = false
                }
            }
            .drawBehind {
                val r = KNOB.toPx() / 2
                val y = size.height / 2
                val line = 5.dp.toPx()
                val x = r + (size.width - r * 2) * shown
                drawRoundRect(colors.ink.copy(alpha = 0.14f), Offset(0f, y - line / 2), Size(size.width, line), CornerRadius(line / 2))
                drawRoundRect(colors.stream(0f, x), Offset(0f, y - line / 2), Size(x, line), CornerRadius(line / 2))
                knob(colors, Offset(x, y), r * (1f + 0.16f * grip))
            },
    )
}

private val KNOB = 24.dp

private fun DrawScope.knob(colors: VyseColors, at: Offset, r: Float) {
    drawCircle(Brush.radialGradient(listOf(colors.lava[2].copy(alpha = 0.4f), Color.Transparent), at, r * 1.7f), r * 1.7f, at)
    drawCircle(colors.molten(Offset(at.x - r, at.y - r), Size(r * 2, r * 2)), r, at)
}

/** a few choices side by side in one groove, a drop of lava sliding to the one picked */
@Composable
fun <T> Segments(options: List<T>, selected: T, label: (T) -> String, what: String, modifier: Modifier = Modifier, onPick: (T) -> Unit) {
    val colors = Vyse.colors
    val at by animateFloatAsState(options.indexOf(selected).toFloat(), Motion.vyse(), label = "segment")
    Row(
        modifier
            .fillMaxWidth()
            .height(42.dp)
            .water(CircleShape)
            .drawBehind {
                val inset = 3.dp.toPx()
                val width = size.width / options.size
                val box = Size(width - inset * 2, size.height - inset * 2)
                val corner = Offset(width * at + inset, inset)
                drawRoundRect(colors.molten(corner, box), corner, box, CornerRadius(box.height / 2))
            }
            .semantics { contentDescription = what },
    ) {
        options.forEachIndexed { i, option ->
            Box(
                Modifier.weight(1f).fillMaxHeight().pressable({ onPick(option) }, pressedScale = 0.95f, label = label(option), role = Role.RadioButton).semantics { this.selected = option == selected },
                contentAlignment = Alignment.Center,
            ) { Txt(label(option), Vyse.type.callout, color = lerpColor(colors.ink, colors.onLava, 1f - abs(at - i)), maxLines = 1) }
        }
    }
}

// ---- the equalizer ----

private val BAND_LABELS = listOf("32", "64", "125", "250", "500", "1k", "2k", "4k", "8k", "16k")
private val PREAMP_WIDTH = 42.dp
/** half an octave under 32 Hz, so each band lands in the middle of its column */
private const val CURVE_POINTS = 72
private val CURVE_FREQUENCIES = List(CURVE_POINTS) { 32 / sqrt(2.0) * 2.0.pow(10.0 * it / (CURVE_POINTS - 1)) }

@Composable
private fun EqualizerCard(eq: EqSettings, change: ((EqSettings) -> EqSettings) -> Unit) {
    val names = (if (eq.preset == "Custom") listOf("Custom") else emptyList()) + eqPresets.map { it.name }
    val dim by animateFloatAsState(if (eq.enabled) 1f else 0.5f, Motion.vyse(), label = "eq")
    TitledCard("Equalizer", Icons.Sound, end = { Switch(eq.enabled, { on -> change { it.copy(enabled = on) } }, "Equalizer") }) {
        Note(if (eq.enabled) "Shaping every song" else "Off: songs play with their own balance")
        ChipRow(names, eq.preset) { name -> eqPresets.firstOrNull { it.name == name }?.let { preset -> change { EqSettings.of(preset) } } }
        EqCurve(eq, Modifier.fillMaxWidth().height(84.dp).padding(start = PREAMP_WIDTH).graphicsLayer { alpha = dim })
        Row(Modifier.fillMaxWidth().height(190.dp).graphicsLayer { alpha = 0.35f + 0.65f * dim }) {
            BandSlider(eq.preamp, "Pre", "Preamp", Modifier.width(PREAMP_WIDTH)) { db -> change { it.copy(preamp = db, enabled = true) } }
            for (i in eqFrequencies.indices) key(i) {
                BandSlider(eq.bands[i], BAND_LABELS[i], "${BAND_LABELS[i]} hertz", Modifier.weight(1f)) { db -> change { it.setting(i, db).copy(enabled = true) } }
            }
        }
        Note("Lower the preamp to make room for boosts. Picking a preset sets it for you.")
    }
}

/** what the equalizer does to each frequency, low to high, ±12 dB top to bottom; the bands sit over their sliders */
@Composable
private fun EqCurve(eq: EqSettings, modifier: Modifier) {
    val colors = Vyse.colors
    val shown = (eq.bands + eq.preamp).mapIndexed { i, db -> key(i) { animateFloatAsState(db.toFloat(), spring(dampingRatio = 0.9f, stiffness = 420f), label = "band") } }
    val line = remember(colors) { colors.molten() }
    val path = remember { Path() }
    Box(
        modifier.drawBehind {
            val middle = size.height / 2
            for (y in listOf(0f, size.height)) drawRect(colors.line, Offset(0f, y), Size(size.width, 0.5.dp.toPx()))
            drawRect(colors.ink3.copy(alpha = 0.5f), Offset(0f, middle), Size(size.width, 1f))
            val response = eqResponse(shown.dropLast(1).map { it.value.toDouble() }, shown.last().value.toDouble(), CURVE_FREQUENCIES)
            path.rewind()
            response.forEachIndexed { i, db ->
                val x = size.width * i / (CURVE_POINTS - 1)
                val y = middle - (db.coerceIn(-EQ_MAX_DB, EQ_MAX_DB) / EQ_MAX_DB * (middle - 2.dp.toPx())).toFloat()
                if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(path, line, style = Stroke(2.5.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
            path.lineTo(size.width, middle)
            path.lineTo(0f, middle)
            path.close()
            drawPath(path, colors.ink.copy(alpha = 0.1f))
        },
    )
}

/** a band or the preamp: an upright slider in half-dB steps */
@Composable
private fun BandSlider(value: Double, label: String, name: String, modifier: Modifier, onChange: (Double) -> Unit) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val change by rememberUpdatedState(onChange)
    val now by rememberUpdatedState(value)
    var held by remember { mutableStateOf(false) }
    val shown by animateFloatAsState(value.toFloat(), if (held) spring(stiffness = 4000f) else spring(dampingRatio = 0.9f, stiffness = 420f), label = "band")
    val grip by animateFloatAsState(if (held) 1f else 0f, Motion.bouncy(), label = "grip")
    val number = if (value == 0.0) "0" else (if (value > 0) "+" else "−") + "%.1f".format(abs(value)).removeSuffix(".0").removeSuffix(",0")
    val tiny = Vyse.type.small.copy(fontSize = 10.sp, lineHeight = 13.sp)
    Column(modifier.fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
        Txt(number, tiny, color = if (held) colors.ink else colors.ink3, maxLines = 1, align = TextAlign.Center)
        Box(
            Modifier
                .weight(1f)
                .fillMaxWidth()
                .semantics {
                    contentDescription = name
                    stateDescription = "%+.1f decibels".format(value)
                    progressBarRangeInfo = ProgressBarRangeInfo(value.toFloat(), -EQ_MAX_DB.toFloat()..EQ_MAX_DB.toFloat(), 47)
                    setProgress { change(clampDb(it.toDouble())); true }
                }
                .pointerInput(Unit) {
                    val r = 9.dp.toPx()
                    awaitEachGesture {
                        // the whole column is the slider, so the page stays put under a finger here
                        val down = awaitFirstDown()
                        down.consume()
                        held = true
                        fun follow(y: Float) {
                            val middle = size.height / 2f
                            val next = clampDb((middle - y) / (middle - r) * EQ_MAX_DB)
                            if (next != now) {
                                if (next.roundToInt() != now.roundToInt()) haptics.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
                                change(next)
                            }
                        }
                        follow(down.position.y)
                        while (true) {
                            val event = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                            event.consume()
                            if (!event.pressed) break
                            follow(event.position.y)
                        }
                        held = false
                    }
                }
                .drawBehind {
                    val r = 9.dp.toPx()
                    val middle = size.height / 2
                    val width = 4.dp.toPx()
                    val y = middle - shown / EQ_MAX_DB.toFloat() * (middle - r)
                    val round = CornerRadius(width / 2)
                    drawRoundRect(colors.ink.copy(alpha = 0.14f), Offset(center.x - width / 2, 0f), Size(width, size.height), round)
                    drawRoundRect(colors.fill, Offset(center.x - width / 2, min(y, middle)), Size(width, abs(y - middle)), round)
                    knob(colors, Offset(center.x, y), r * (1f + 0.25f * grip))
                },
        )
        Txt(label, tiny, color = colors.ink3, maxLines = 1, align = TextAlign.Center)
    }
}

// ---- karaoke ----

@Composable
private fun KaraokeCard() {
    val sound = LocalAppUi.current.graph.sound
    val voice by sound.karaoke.collectAsState()
    TitledCard("Karaoke", Icons.Mic) {
        Segments(KaraokeVoice.entries, voice, { it.title }, "Voice") { sound.setKaraoke(it) }
        Note(rememberKaraokeHint())
    }
}

/** what karaoke is doing: a word when the recording is mono, since its voice can't be taken out */
@Composable
fun rememberKaraokeHint(): String {
    val ui = LocalAppUi.current
    val sound = ui.graph.sound
    val voice by sound.karaoke.collectAsState()
    val queue by ui.playback.queue.collectAsState()
    val removing = voice != KaraokeVoice.Full
    var mono by remember { mutableStateOf(false) }
    LaunchedEffect(queue.current?.uid, removing) {
        mono = false
        // a few seconds of the song show whether it has any sides at all
        val widths = ArrayDeque<Double>()
        while (removing) {
            delay(500)
            val width = sound.controls.karaokeWidth
            if (width.isNaN()) continue
            widths.addLast(width)
            if (widths.size > 8) widths.removeFirst()
            mono = widths.size >= 6 && widths.all { it < 0.04 }
        }
    }
    return when {
        mono && removing -> "This recording is mono, so its voice can’t be taken out."
        removing -> "Takes the voice out of the middle of the mix. Works best on studio recordings."
        else -> "The voice is in. Pick No voice to sing it yourself."
    }
}
