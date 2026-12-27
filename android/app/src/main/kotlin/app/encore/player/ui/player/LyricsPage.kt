package app.encore.player.ui.player

import android.os.Build
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DoubleState
import androidx.compose.runtime.IntState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.BlurEffect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TileMode
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.ResolvedTextDirection
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.encore.player.LyricsSize
import app.encore.player.core.KaraokeVoice
import app.encore.player.core.LyricsTimeline
import app.encore.player.core.Track
import app.encore.player.core.isInstrumental
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.PillButton
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Spinner
import app.encore.player.ui.Txt
import app.encore.player.ui.nextTick
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberKaraokeHint
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Sora
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.molten
import app.encore.player.ui.water
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.filter
import androidx.compose.runtime.snapshotFlow
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

// The lyrics, as on the iPhone: the line being sung fills in word by word with a warm head where the
// singing is, the lines round it wait dimmed and softly blurred, breaks count down with three dots, and
// the page keeps the sung line a third of the way down until you scroll it yourself (it comes back after
// a few seconds). A tap on a line plays from there, and the timing can be nudged for a song whose lyrics
// run early or late.

/** a line lights up this much before it's due, so the page has moved by the time it's sung */
private const val LEAD = 0.15
/** after you scroll, the page is yours for this long */
private const val HANDS_OFF_MS = 3500L
/** where the sung line sits, down the page */
private const val ANCHOR = 0.27f
/** the last word's glow goes out over this long */
private const val COOLING = 0.45

/** the words, and the head of the singing: lava, bright and then glowing, or a shade deeper on a light page */
private class SingingColors(val ink: Color, val warm: Color, val hot: Color)

private fun VyseColors.singing() = if (dark) SingingColors(ink, lava[3], lava[2]) else SingingColors(ink, lava[2], lava[1])

/** the lines waiting their turn are softly blurred, on phones that can */
private val canBlur = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

private fun LyricsSize.style(ink: Color, share: Float = 1f, weight: FontWeight = FontWeight.Bold) =
    TextStyle(fontFamily = Sora, fontWeight = weight, fontSize = (points * share).sp, lineHeight = (points * share * 1.26f).sp, letterSpacing = (-0.02).em, color = ink, textDirection = TextDirection.Content)

/** the lines fade out at the top and the bottom of the page */
internal fun Modifier.fadingEdges(top: Float = 0.07f, bottom: Float = if (top > 0f) 0.14f else 0.08f): Modifier = this
    .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
    .drawWithContent {
        drawContent()
        if (top > 0f) drawRect(Brush.verticalGradient(0f to Color.Transparent, 1f to Color.Black, endY = size.height * top), size = Size(size.width, size.height * top), blendMode = BlendMode.DstIn)
        val from = size.height * (1f - bottom)
        drawRect(Brush.verticalGradient(0f to Color.Black, 1f to Color.Transparent, startY = from, endY = size.height), Offset(0f, from), Size(size.width, size.height - from), blendMode = BlendMode.DstIn)
    }

/** [live] while this is the page on screen: only then is the singing drawn */
@Composable
fun LyricsPage(track: Track, status: PlayerStatus, live: Boolean, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val store = ui.graph.lyrics
    val now by store.now.collectAsState()
    val size by ui.settings.lyricsSize.collectAsState()
    val lyrics = now.lyrics.takeIf { now.trackId == track.id }
    val synced = lyrics?.synced
    Box(modifier.fillMaxSize()) {
        when {
            track.isLive -> LyricsMessage(Icons.Tower, "Live radio", "A station’s songs come without their words.")
            synced != null && isInstrumental(synced) -> LyricsMessage(Icons.Music, "Instrumental", "No words in this one. Enjoy the music.")
            !synced.isNullOrEmpty() -> Column(Modifier.fillMaxSize()) {
                Header("Synced lyrics", synced = true, now.offset)
                val timeline = remember(synced, status.durationMs) { LyricsTimeline(synced, status.durationMs / 1000.0) }
                key(track.id) { SyncedLyrics(timeline, lyrics.credit, now.offset, size, status.playing, live) }
            }
            lyrics?.plain != null -> Column(Modifier.fillMaxSize()) {
                Header("Lyrics, without times", synced = false, 0.0)
                Column(Modifier.fillMaxSize().fadingEdges().verticalScroll(rememberScrollState()).padding(horizontal = 26.dp, vertical = 30.dp)) {
                    BasicText(lyrics.plain!!, style = size.style(Vyse.colors.ink, 0.8f, FontWeight.SemiBold).copy(lineHeight = (size.points * 0.8f * 1.5f).sp))
                    Credit(lyrics.credit)
                    Spacer(Modifier.height(90.dp))
                }
            }
            now.loading || now.trackId != track.id -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Spinner(size = 30.dp) }
            now.unreachable -> LyricsMessage(Icons.WifiOff, "Couldn’t reach the lyrics", "Check your connection and try again.") { store.show(track, again = true) }
            else -> LyricsMessage(Icons.Lyrics, "No lyrics for this song", "YouTube Music and LRCLIB don’t have them yet.")
        }
    }
}

@Composable
private fun LyricsMessage(icon: ImageVector, title: String, body: String, onRetry: (() -> Unit)? = null) {
    Column(Modifier.fillMaxSize().padding(horizontal = 32.dp), Arrangement.Center, Alignment.CenterHorizontally) {
        Icon(icon, null, size = 34.dp)
        Spacer(Modifier.height(14.dp))
        Txt(title, Vyse.type.title3)
        Spacer(Modifier.height(4.dp))
        Txt(body, Vyse.type.callout, color = Vyse.colors.ink2, align = androidx.compose.ui.text.style.TextAlign.Center)
        if (onRetry != null) {
            Spacer(Modifier.height(16.dp))
            PillButton("Try again", onRetry, quiet = true)
        }
    }
}

@Composable
private fun Credit(text: String) {
    Txt("Lyrics from $text", Vyse.type.caption, Modifier.padding(top = 26.dp), color = Vyse.colors.ink3)
}

// ---- over the lyrics ----

@Composable
private fun Header(title: String, synced: Boolean, offset: Double) {
    val ui = LocalAppUi.current
    val voice by ui.graph.sound.karaoke.collectAsState()
    Column(Modifier.fillMaxWidth().padding(start = 26.dp, end = 16.dp)) {
        Row(Modifier.height(44.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Txt(title, Vyse.type.callout, Modifier.weight(1f), color = Vyse.colors.ink2, maxLines = 1)
            KaraokeButton(voice)
            if (synced) OffsetControl(offset)
        }
        AnimatedVisibility(voice != KaraokeVoice.Full, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Txt(rememberKaraokeHint(), Vyse.type.caption, Modifier.padding(end = 10.dp, bottom = 6.dp), color = Vyse.colors.ink2)
        }
    }
}

/** takes the voice out, leaves a faint guide, or keeps it all */
@Composable
private fun KaraokeButton(voice: KaraokeVoice) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val on = voice != KaraokeVoice.Full
    val lit by animateFloatAsState(if (on) 1f else 0f, Motion.vyse(), label = "karaoke")
    Box(
        Modifier
            .size(width = 44.dp, height = 36.dp)
            .pressable({
                ui.sheets.show(SheetSpec.Choose("Karaoke", KaraokeVoice.entries.map { it.title }, voice.ordinal) { ui.graph.sound.setKaraoke(KaraokeVoice.entries[it]) })
            }, pressedScale = 0.9f, label = "Karaoke: ${voice.title}")
            .water(CircleShape)
            .drawBehind { drawRect(colors.molten(), alpha = lit.coerceIn(0f, 1f)) },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Mic, "Karaoke: ${voice.title}", tint = lerp(colors.ink, colors.onLava, lit.coerceIn(0f, 1f)), size = 17.dp) }
}

/** − In sync + : moves the lyrics earlier or later for this song */
@Composable
private fun OffsetControl(offset: Double) {
    val store = LocalAppUi.current.graph.lyrics
    val haptics = LocalHapticFeedback.current
    fun set(to: Double) {
        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        store.setOffset(to)
    }
    val text = if (offset == 0.0) "In sync" else "%+.1f s".format(offset)
    Row(Modifier.height(36.dp).water(CircleShape), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(width = 38.dp, height = 36.dp).pressable({ set(offset - 0.2) }, pressedScale = 0.85f, label = "Show lyrics earlier"), contentAlignment = Alignment.Center) {
            Icon(Icons.Minus, "Show lyrics earlier", size = 15.dp)
        }
        Box(Modifier.widthIn(min = 52.dp).height(36.dp).pressable({ set(0.0) }, pressedScale = 0.95f, label = "Put the timing back"), contentAlignment = Alignment.Center) {
            AnimatedContent(text, transitionSpec = { fadeIn(tween(140)) togetherWith fadeOut(tween(90)) }, label = "offset") { Txt(it, Vyse.type.small, maxLines = 1) }
        }
        Box(Modifier.size(width = 38.dp, height = 36.dp).pressable({ set(offset + 0.2) }, pressedScale = 0.85f, label = "Show lyrics later"), contentAlignment = Alignment.Center) {
            Icon(Icons.Plus, "Show lyrics later", size = 15.dp)
        }
    }
}

// ---- lyrics in time ----

@Composable
private fun SyncedLyrics(timeline: LyricsTimeline, credit: String, offset: Double, size: LyricsSize, playing: Boolean, live: Boolean) {
    val ui = LocalAppUi.current
    val playback = ui.playback
    val list = rememberLazyListState()
    /** where the singing is: read while drawing */
    val time = remember { mutableDoubleStateOf(0.0) }
    val active = remember { mutableIntStateOf(-1) }
    var placed by remember { mutableStateOf(false) }
    var handsOff by remember { mutableStateOf(false) }

    LaunchedEffect(timeline, offset, playing, live) {
        while (live) {
            val now = playback.positionMs() / 1000.0 - offset
            time.doubleValue = now
            val index = timeline.index(now + LEAD)
            active.intValue = index
            val entry = timeline.entries.getOrNull(index)
            when {
                // paused it still catches a jump made from the seek bar or the notification
                !playing -> delay(120)
                // the words fill in as smoothly as the screen can
                entry != null && !entry.isBreak && now < entry.end + COOLING -> withFrameNanos { }
                else -> nextTick()
            }
        }
        placed = false
    }

    // your own scrolling holds the page still, and a few seconds later it's back with the singing
    val dragged by list.interactionSource.collectIsDraggedAsState()
    LaunchedEffect(dragged) {
        if (dragged) {
            handsOff = true
        } else if (handsOff) {
            snapshotFlow { list.isScrollInProgress }.filter { !it }.first()
            delay(HANDS_OFF_MS)
            handsOff = false
        }
    }

    LaunchedEffect(timeline, live, handsOff, size) {
        if (!live || handsOff) return@LaunchedEffect
        snapshotFlow { active.intValue }.collect { index ->
            val target = max(0, index)
            if (placed) list.glideTo(target) else list.scrollToItem(target)
            placed = true
        }
    }

    BoxWithConstraints(Modifier.fillMaxSize().fadingEdges()) {
        LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(top = maxHeight * ANCHOR, bottom = maxHeight * 0.62f)) {
            items(timeline.entries, key = { it.id }) { entry ->
                LyricRow(entry, active, time, size, handsOff, playing) {
                    handsOff = false
                    playback.seekTo(((entry.start + offset).coerceAtLeast(0.0) * 1000).toLong() + 10)
                }
            }
            item(key = "credit") { Box(Modifier.padding(horizontal = 26.dp)) { Credit(credit) } }
        }
    }
}

private val Settling = CubicBezierEasing(0.25f, 0.8f, 0.25f, 1f)

/** brings a line to its place in one long, soft movement */
private suspend fun LazyListState.glideTo(index: Int) {
    val item = layoutInfo.visibleItemsInfo.firstOrNull { it.index == index }
    if (item != null) animateScrollBy(item.offset.toFloat(), tween(750, easing = Settling)) else animateScrollToItem(index)
}

@Composable
private fun LyricRow(entry: LyricsTimeline.Entry, active: IntState, time: DoubleState, size: LyricsSize, handsOff: Boolean, playing: Boolean, onClick: () -> Unit) {
    // how far from the line being sung; four or more away all look alike, so only the lines near it change with it
    val away by remember(entry.id) { derivedStateOf { (entry.id - active.intValue).coerceIn(-4, 4) } }
    val on = away == 0
    val alpha by animateFloatAsState(if (on) 1f else if (away < 0) 0.32f else if (away == 1) 0.55f else 0.42f, Motion.vyse(), label = "alpha")
    val lit by animateFloatAsState(if (on) 1f else 0f, Motion.vyse(), label = "lit")
    val blur by animateFloatAsState(if (on || handsOff || !canBlur) 0f else min(2f, abs(away) * 0.45f), tween(350), label = "blur")
    val gap = (size.points * 0.4f).dp
    val colors = Vyse.colors
    val singing = remember(colors) { colors.singing() }
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    Box(
        Modifier
            .fillMaxWidth()
            .graphicsLayer {
                this.alpha = alpha.coerceIn(0f, 1f)
                scaleX = 0.94f + 0.06f * lit
                scaleY = scaleX
                // smaller or bigger, a line keeps its first letter in place
                transformOrigin = TransformOrigin(if (layout?.getParagraphDirection(0) == ResolvedTextDirection.Rtl) 0.94f else 0.06f, 0.5f)
                renderEffect = if (blur > 0.05f) BlurEffect(blur.dp.toPx(), blur.dp.toPx(), TileMode.Decal) else null
            }
            .clickable(interactionSource = null, indication = null, onClickLabel = "Play from this line", onClick = onClick)
            .padding(horizontal = 26.dp, vertical = gap),
    ) {
        if (entry.isBreak) {
            BreakDots(entry, on, time, playing, singing)
        } else {
            BasicText(
                entry.text,
                Modifier.fillMaxWidth().drawWithContent {
                    val text = layout
                    if (!on || text == null) drawContent() else {
                        drawText(text, singing.ink, alpha = 1f - 0.64f * lit.coerceIn(0f, 1f))
                        drawSung(text, entry, time.doubleValue, singing)
                    }
                },
                style = remember(size, colors) { size.style(colors.ink) },
                onTextLayout = { layout = it },
            )
        }
    }
}

/**
 * the part of a line that has been sung: plain, going to lava towards where the singing is.
 * The heat trails behind it, round the end of a row and on to the next one.
 */
private fun DrawScope.drawSung(text: TextLayoutResult, entry: LyricsTimeline.Entry, time: Double, colors: SingingColors) {
    val sung = entry.sung(time)
    if (sung <= 0) return
    val em = text.layoutInput.style.fontSize.toPx()
    val soft = em * 0.12f
    val rows = text.lineCount
    // the row the singing is on, and where on it
    var row = 0
    while (row < rows - 1 && sung >= text.getLineStart(row + 1)) row++
    val word = entry.words.lastOrNull { it.from <= sung } ?: return
    val fill = entry.fill(word, sung).toFloat()
    fun rtl(on: Int) = text.getParagraphDirection(text.getLineStart(on)) == ResolvedTextDirection.Rtl
    fun rowEnd(on: Int) = if (rtl(on)) text.getLineLeft(on) else text.getLineRight(on)
    fun rowStart(on: Int) = if (rtl(on)) text.getLineRight(on) else text.getLineLeft(on)
    val from = text.getHorizontalPosition(word.from.coerceAtMost(text.layoutInput.text.length), true)
    val to = if (word.to >= text.getLineEnd(row, visibleEnd = true)) rowEnd(row) else text.getHorizontalPosition(word.to, true)
    val head = from + (to - from) * fill
    val warm = max(abs(to - from), em * 1.8f)
    val over = ((time - entry.end) / COOLING).coerceIn(0.0, 1.0).toFloat()
    /** how far the singing has gone since the end of the row being drawn */
    var past = if (over > 0f) over * (warm + soft) else 0f
    if (over < 1f) {
        // a little light on what's round it
        val at = Offset(head, (text.getLineTop(row) + text.getLineBottom(row)) / 2)
        drawCircle(Brush.radialGradient(listOf(colors.hot.copy(alpha = 0.22f * (1f - over)), colors.hot.copy(alpha = 0.08f * (1f - over)), Color.Transparent), at, em * 2.2f), em * 2.2f, at)
    }
    for (r in row downTo 0) {
        val back = rtl(r)
        val sign = if (back) -1f else 1f
        val at = if (r == row) head + sign * past else rowEnd(r) + sign * past
        // once the heat has left a row, it and every row above it are plain
        val cool = past >= warm + soft
        val top = if (cool) 0f else text.getLineTop(r)
        clipRect(-em, top, size.width + em, text.getLineBottom(r)) {
            if (cool) {
                drawText(text, colors.ink)
            } else {
                drawText(
                    text,
                    Brush.horizontalGradient(
                        0f to colors.ink, 0.42f to colors.ink, 0.76f to colors.warm, 0.97f to colors.hot, 1f to colors.hot.copy(alpha = 0f),
                        startX = at - sign * warm, endX = at + sign * soft,
                    ),
                )
            }
        }
        if (cool) break
        past += if (r == row) abs(head - rowStart(r)) else abs(rowEnd(r) - rowStart(r))
    }
}

/** three dots that light up one by one through a break */
@Composable
private fun BreakDots(entry: LyricsTimeline.Entry, on: Boolean, time: DoubleState, playing: Boolean, colors: SingingColors) {
    val dot: Dp = 13.dp
    val still = Vyse.reduceMotion
    Box(
        Modifier.padding(vertical = 8.dp).size(width = dot * 3 + 24.dp, height = dot).semantics { contentDescription = "Instrumental break" }.drawBehind {
            val r = dot.toPx() / 2
            val part = if (on) entry.progress(time.doubleValue).toFloat() else 0f
            for (i in 0..2) {
                val beat = if (on && playing && !still) 1f + 0.14f * sin(time.doubleValue * 3.2 + i * 0.7).toFloat() else 1f
                val lit = (part * 3 - i).coerceIn(0f, 1f)
                drawCircle(lerp(colors.ink.copy(alpha = 0.25f), colors.hot, lit), r * beat, Offset(r + i * (r * 2 + 12.dp.toPx()), r))
            }
        },
    )
}
