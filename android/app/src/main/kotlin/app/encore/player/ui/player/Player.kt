package app.encore.player.ui.player

import android.os.Build
import android.view.RoundedCorner
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import app.encore.player.core.KaraokeVoice
import app.encore.player.core.PlayContext
import app.encore.player.core.RepeatMode
import app.encore.player.core.Track
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.CoverLook
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.MenuItem
import app.encore.player.ui.RoundButton
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Txt
import app.encore.player.ui.dockBottom
import app.encore.player.ui.footGlow
import app.encore.player.ui.heard
import app.encore.player.ui.lake.LocalLake
import app.encore.player.ui.lerpColor
import app.encore.player.ui.liquid.LocalLiquid
import app.encore.player.ui.liquid.Spot
import app.encore.player.ui.liquid.lava
import app.encore.player.ui.liquid.liquidSpot
import app.encore.player.ui.officialRound
import app.encore.player.ui.officialFilm
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberOfficialShape
import app.encore.player.ui.OFFICIAL_EDGE
import app.encore.player.ui.OFFICIAL_LEAST
import app.encore.player.ui.OfficialDrag
import app.encore.player.ui.OfficialPlace
import app.encore.player.playback.OfficialShape
import androidx.compose.ui.geometry.lerp
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.roundToInt
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.water
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.min

// The player: the song's cover standing over the lava lake, its name under it, and the controls on dark stone lit from below.
// Swipe for the lyrics and what's up next, or press their names; the cover sinks into the lava to make room. It opens as a
// window that grows out of the mini player and is cut out of the pages, so the lake is what shows in it. Pull down to close.

internal const val SONG = 0
internal const val LYRICS = 1
internal const val QUEUE = 2

private class Window(private val rect: RoundRect) : Shape {
    override fun createOutline(size: Size, layoutDirection: LayoutDirection, density: Density): Outline = Outline.Rounded(rect)
}

/** where the player's window is, in pixels: it grows out of the mini player, and goes down under the finger that pulls it */
fun playerWindow(size: Size, mini: Rect?, density: Float, open: Float, pull: Float, corner: Float): RoundRect {
    val p = open.coerceIn(0f, 1f)
    fun mix(a: Float, b: Float) = a + (b - a) * p
    val left = mix((mini?.left ?: 0f) * density, 0f)
    val right = mix(mini?.let { it.right * density } ?: size.width, size.width)
    val top = mix(mini?.let { it.top * density } ?: size.height, 0f)
    val bottom = mix(mini?.let { it.bottom * density } ?: size.height, size.height)
    // settled, it fills the screen to the corners
    val round = if (p > 0.999f && pull < 1f) 0f else corner * min(1f, p * 5f)
    return RoundRect(left, top + pull, right, bottom + pull, CornerRadius(min(round, (bottom - top) / 2)))
}

/** how round this phone's screen is, in pixels */
@Composable
fun screenCorner(): Float {
    val view = LocalView.current
    val least = with(LocalDensity.current) { 26.dp.toPx() }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return least
    return maxOf(least, view.rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 0f)
}

@Composable
fun NowPlaying(look: CoverLook) {
    val ui = LocalAppUi.current
    val sheet = ui.player
    val liquid = LocalLiquid.current
    val colors = Vyse.colors
    val lake = LocalLake.current
    val queue by ui.playback.queue.collectAsState()
    val status by ui.playback.status.collectAsState()
    val track = queue.current?.track
    LaunchedEffect(track == null) { if (track == null && sheet.open) sheet.hide() }
    val visible by remember { derivedStateOf { sheet.expand > 0f || sheet.open } }
    // built once the app has settled and kept, so opening it has nothing left to do but move
    var built by remember { mutableStateOf(false) }
    LaunchedEffect(liquid.opening, track == null) {
        if (!liquid.opening && track != null) {
            delay(700)
            built = true
        }
    }
    if (track == null || !(built || visible)) return

    PredictiveBackHandler(enabled = sheet.open) { events ->
        try {
            events.collect { sheet.back(it.progress) }
            sheet.hide()
        } catch (e: CancellationException) {
            sheet.settleBack()
            throw e
        }
    }

    val density = LocalDensity.current.density
    val corner = screenCorner()
    Box(
        Modifier
            .fillMaxSize()
            // closed, it isn't on the screen at all, so nothing in it draws or catches a touch
            .layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                layout(placeable.width, placeable.height) { if (visible) placeable.place(0, 0) }
            }
            .graphicsLayer {
                shape = Window(playerWindow(size, liquid.miniPlace, density, sheet.expand, sheet.pull, corner))
                clip = true
            }
            // where there's no lake it lies on stone of its own
            .drawBehind { if (lake == null) drawRect(colors.bg, alpha = (sheet.expand * 6f).coerceIn(0f, 1f)) }
            // a finger on the lake sends a ring over it
            .pointerInput(lake) { detectTapGestures { at -> lake?.touch(at.x / density, (at.y - sheet.pull) / density) } },
    ) { Inside(track, status, look, visible) }
}

/** pulling the player down, from anywhere that doesn't scroll itself */
@Composable
private fun Modifier.pullsDown(): Modifier {
    val sheet = LocalAppUi.current.player
    return draggable(rememberDraggableState { sheet.pullBy(it) }, Orientation.Vertical, onDragStopped = { sheet.releasePull(it) })
}

/** where everything in the player goes, in dp */
private class Places(width: Dp, height: Dp, status: Dp, bottom: Dp) {
    val wide = width > height
    /** the round buttons along the top */
    val top = status + 6.dp
    /** a small phone has less air between the controls */
    private val air = ((height.value - 620) / 240).coerceIn(0f, 1f)
    val pills = 14.dp + bottom
    val gap = (14 + 12 * air).dp
    /** from the seek bar's top to the bottom of the screen */
    val controls = 50.dp + gap + 76.dp + gap + 44.dp + pills
    /** where the controls begin, down the screen */
    val seek = height - controls
    /** two lines of the song's name and its artist's */
    val name = 118.dp
    val side = 24.dp
    val half = width / 2
    /** the buttons draw in a little, so there's air between them */
    val narrow = (if (wide) half - 20.dp else width) < 385.dp
    val low = height < 400.dp
    val cover: Rect

    init {
        val from = top + 52.dp
        if (wide) {
            val room = height - from - 56.dp - bottom
            val size = min(room.value, half.value - 72)
            cover = box((half.value - size) / 2 + 12, from.value + (room.value - size) / 2, size)
        } else {
            val room = (seek - name - from).value
            val size = minOf(width.value - 104, room * 0.76f, 460f).coerceAtLeast(120f)
            cover = box((width.value - size) / 2, from.value + minOf(14f, (room - size) * 0.2f).coerceAtLeast(0f), size)
        }
    }

    private fun box(x: Float, y: Float, size: Float) = Rect(x, y, x + size, y + size)
}

@Composable
private fun Inside(track: Track, status: PlayerStatus, look: CoverLook, visible: Boolean) {
    val ui = LocalAppUi.current
    val sheet = ui.player
    val lake = LocalLake.current
    val colors = Vyse.colors
    val density = LocalDensity.current
    val pager = rememberPagerState { 3 }
    val queue by ui.playback.queue.collectAsState()
    val reading by remember { derivedStateOf { pager.targetPage == LYRICS || pager.currentPage == LYRICS } }
    /** 0 on the song, 1 on the lyrics or the queue */
    val away = remember(pager) { { abs(pager.currentPage + pager.currentPageOffsetFraction).coerceIn(0f, 1f) } }
    // looked up as the player opens, so they're there when the page is
    LaunchedEffect(visible, track.id) { if (visible && !track.isLive) ui.graph.lyrics.show(track) }
    val next = queue.items.getOrNull(queue.index + 1)?.track
    LaunchedEffect(visible && reading, next?.id) {
        if (visible && reading && next != null && !next.isLive) {
            delay(5000)
            ui.graph.lyrics.prepare(next)
        }
    }
    LaunchedEffect(sheet.wantsLyrics) {
        if (sheet.wantsLyrics) {
            pager.scrollToPage(LYRICS)
            sheet.wantsLyrics = false
        }
    }
    // put away, it goes back to the song
    LaunchedEffect(visible) { if (!visible && pager.currentPage != SONG) pager.scrollToPage(SONG) }
    val bottom = dockBottom()
    val insets = WindowInsets.statusBars.union(WindowInsets.displayCutout)
    val bar = with(density) { insets.getTop(density).toDp() }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val at = remember(maxWidth, maxHeight, bar, bottom) { Places(maxWidth, maxHeight, bar, bottom) }
        val solid = if (at.wide) maxHeight else at.seek
        // YouTube's own screen stands where the cover would
        val official = rememberOfficialShape()
        val film = remember(at, maxWidth) { officialRound(at.cover.center, officialFilm(maxWidth, maxHeight)) }
        val scope = rememberCoroutineScope()
        SideEffect {
            ui.officialInPlayer = { wide ->
                // it moves up to make room for the lyrics and the queue: a cover between the buttons, a film under them
                val gone = away()
                val high = at.top.value + 58
                val least = Size(OFFICIAL_LEAST, OFFICIAL_LEAST)
                val square = lerp(at.cover.deflate(OFFICIAL_EDGE), officialRound(Offset(at.cover.center.x, at.top.value + 4 + least.height / 2), least), gone)
                OfficialPlace(lerp(square, film.translate(0f, (high - film.top) * gone), wide), maxOf(wide, gone))
            }
            lake?.inPlayer = if (official == OfficialShape.Film) null else at.cover
            lake?.depth = if (at.wide) 0f else solid.value
        }
        DisposableEffect(pager) {
            ui.officialDragInPlayer = OfficialDrag(
                by = {
                    if (it.x != 0f) pager.dispatchRawDelta(-it.x)
                    if (it.y != 0f) sheet.pullBy(it.y)
                },
                end = { speed ->
                    if (speed.y != 0f || sheet.pull > 0f) sheet.releasePull(speed.y)
                    if (pager.currentPageOffsetFraction != 0f) {
                        val page = pager.currentPage + pager.currentPageOffsetFraction
                        val to = if (abs(speed.x) > 900) if (speed.x < 0) ceil(page).toInt() else floor(page).toInt() else page.roundToInt()
                        scope.launch { pager.animateScrollToPage(to.coerceIn(0, pager.pageCount - 1)) }
                    }
                },
            )
            onDispose { ui.officialDragInPlayer = null }
        }
        DisposableEffect(lake, away) {
            lake?.away = away
            onDispose { lake?.away = { 0f } }
        }
        val taken = when (official) {
            null -> 0.dp
            OfficialShape.Cover -> (OFFICIAL_LEAST - 34).dp
            OfficialShape.Film -> (film.height + 14).dp
        }
        val shade = remember(colors, at) {
            with(density) {
                val from = at.cover.bottom.dp.toPx() + 22.dp.toPx()
                val to = solid.toPx()
                if (at.wide) Brush.horizontalGradient(0.3f to colors.bg.copy(alpha = 0f), 0.56f to colors.bg.copy(alpha = 0.84f), 1f to colors.bg.copy(alpha = 0.9f))
                else Brush.verticalGradient(0f to colors.bg.copy(alpha = 0f), 0.46f to colors.bg.copy(alpha = 0.78f), 1f to colors.bg, startY = from, endY = to)
            }
        }
        val foot = remember(colors) { colors.footGlow() }
        // the ground: the lake goes dark towards the controls, and all of it does behind the lyrics
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                translationY = sheet.pull
                alpha = (sheet.expand * 3f).coerceIn(0f, 1f)
            }.drawBehind {
                drawRect(shade)
                val dim = away()
                if (dim > 0f) drawRect(colors.bg, alpha = dim * if (colors.dark) 0.72f else 0.66f)
                drawRect(foot)
            },
        )
        Box(
            Modifier.fillMaxSize().graphicsLayer {
                translationY = sheet.pull
                alpha = (sheet.expand * 2.4f - 0.7f).coerceIn(0f, 1f)
            },
        ) {
            if (at.wide) {
                Row(Modifier.fillMaxSize()) {
                    Box(Modifier.weight(1f).fillMaxHeight()) {
                        Turning(pager, track, status, look, at, taken, visible, reading, Modifier.padding(bottom = bottom))
                    }
                    Column(Modifier.weight(1f).fillMaxHeight().padding(start = 8.dp, end = 28.dp), verticalArrangement = Arrangement.Bottom) {
                        // a small phone on its side has room for one line under the top bar
                        SongName(track, Modifier.pullsDown().weight(1f, fill = false), lines = if (at.low) 1 else 2)
                        Controls(track, status, pager, visible, at)
                    }
                }
            } else {
                Box(Modifier.fillMaxWidth().height(at.seek)) { Turning(pager, track, status, look, at, taken, visible, reading, Modifier) }
                Controls(track, status, pager, visible, at, Modifier.align(Alignment.BottomCenter))
            }
            TopBar(track, queue.context, pager, official == OfficialShape.Cover, Modifier.pullsDown().padding(top = at.top))
        }
        val edge by ui.settings.edgeLight.flow.collectAsState()
        val voice by ui.graph.sound.karaoke.collectAsState()
        val lit = edge.on && visible && (reading || voice != KaraokeVoice.Full)
        AnimatedVisibility(lit, Modifier.fillMaxSize().graphicsLayer {
            translationY = sheet.pull
            alpha = (sheet.expand * 2.4f - 1.4f).coerceIn(0f, 1f)
        }, enter = fadeIn(tween(450)), exit = fadeOut(tween(450))) {
            EdgeLight(edge, remember(look) { look.colours() }, { ui.graph.heardBass() }, status.playing, screenCorner(), Modifier.fillMaxSize())
        }
    }
}

/** the three pages to swipe between: the song, its lyrics, and what's up next */
@Composable
private fun Turning(pager: PagerState, track: Track, status: PlayerStatus, look: CoverLook, at: Places, /** at the top, for YouTube's screen */ taken: Dp, visible: Boolean, reading: Boolean, modifier: Modifier) {
    HorizontalPager(pager, modifier.fillMaxSize(), beyondViewportPageCount = 1) { page ->
        when (page) {
            SONG -> SongPage(track, look, at.cover, named = !at.wide, at.side, Modifier.pullsDown())
            LYRICS -> LyricsPage(track, status, live = visible && reading, Modifier.padding(top = at.top + 48.dp + taken))
            else -> QueuePage(Modifier.padding(top = at.top + 50.dp + taken), visible)
        }
    }
}

@Composable
private fun TopBar(track: Track, context: PlayContext?, pager: PagerState, /** YouTube's screen comes between the buttons, where the song's name would be */ taken: Boolean, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val away by remember { derivedStateOf { pager.targetPage != SONG } }
    /** there's as much of these buttons as there is of the player */
    val there = { (ui.player.expand * 2.4f - 0.7f).coerceIn(0f, 1f) }
    Row(modifier.fillMaxWidth().padding(horizontal = 13.dp), verticalAlignment = Alignment.CenterVertically) {
        RoundButton(Icons.ChevronDown, "Close", { ui.player.hide() }, onLake = true, size = 42.dp, there = there, inPlayer = true)
        AnimatedContent(away, Modifier.weight(1f).padding(horizontal = 6.dp), transitionSpec = { fadeIn(tween(240)) togetherWith fadeOut(tween(140)) }, contentAlignment = Alignment.Center, label = "title") { named ->
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (named && taken) Unit
                else if (named) {
                    val shown = heard(track)
                    Txt(shown.title, Vyse.type.callout, maxLines = 1)
                    Txt(shown.artistNames, Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 1)
                } else {
                    val open = context?.let { ui.wayTo(it) }
                    Txt(
                        if (context == null) "Playing now" else "Playing from ${context.label}", Vyse.type.caption.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.Bold), color = Vyse.colors.ink2, maxLines = 1,
                        modifier = if (open != null) Modifier.pressable(open, pressedScale = 0.97f, label = "Open ${context.label}").padding(vertical = 8.dp) else Modifier,
                    )
                }
            }
        }
        RoundButton(Icons.More, "More", {
            ui.songMenu(track, listOf(MenuItem(Icons.Gauge, "Song details") { ui.sheets.show(SheetSpec.Details) }), queueing = false)
        }, onLake = true, size = 42.dp, there = there, inPlayer = true)
    }
}

// ---- the controls under all three ----

@Composable
private fun Controls(track: Track, status: PlayerStatus, pager: PagerState, visible: Boolean, at: Places, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val playback = ui.playback
    val liquid = LocalLiquid.current
    val queue by playback.queue.collectAsState()
    val density = LocalDensity.current.density
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    Column(modifier.fillMaxWidth().padding(bottom = at.pills)) {
        SeekBar(track, status, visible, Modifier.padding(horizontal = if (at.wide) 8.dp else at.side))
        Spacer(Modifier.height(at.gap))
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            // neither means anything to a station
            if (track.isLive) Spacer(Modifier.size(52.dp)) else Mark(Icons.Shuffle, if (queue.shuffle) "Shuffle on" else "Shuffle off", queue.shuffle) { playback.toggleShuffle() }
            Key(FilledIcons.SkipBack, "Previous", at.narrow) { playback.previous() }
            // its lava and its sign are drawn over it
            Box(
                Modifier.size(width = if (at.narrow) 84.dp else 92.dp, height = 76.dp).liquidSpot(liquid, Spot.Play, density).pressable({
                    haptics.performHapticFeedback(HapticFeedbackType.ContextClick)
                    playback.togglePlay()
                }, pressedScale = 1f, label = if (status.wantsToPlay) "Pause" else "Play", onPress = liquid::press),
            )
            Key(FilledIcons.SkipForward, "Next", at.narrow) { playback.next() }
            if (track.isLive) Spacer(Modifier.size(52.dp)) else Mark(
                if (queue.repeat == RepeatMode.One) Icons.RepeatOne else Icons.Repeat,
                when (queue.repeat) {
                    RepeatMode.Off -> "Repeat off"
                    RepeatMode.All -> "Repeat all"
                    RepeatMode.One -> "Repeat this song"
                },
                queue.repeat != RepeatMode.Off,
            ) { playback.cycleRepeat() }
        }
        Spacer(Modifier.height(at.gap))
        Row(Modifier.fillMaxWidth().padding(horizontal = if (at.wide) 4.dp else 18.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val page by remember { derivedStateOf { pager.targetPage } }
            fun toggle(to: Int) = scope.launch { pager.animateScrollToPage(if (page == to) SONG else to, animationSpec = Motion.vyse()) }
            val sound by ui.graph.sound.settings.collectAsState()
            // a station has no lyrics, but the song it's playing can be looked up
            val song = heard(track).title
            if (track.isLive) Named(Icons.Search, "Find song", false, Modifier.weight(1.12f), enabled = song != track.title) { ui.findSong(song) }
            else Named(Icons.Artist, "Lyrics", page == LYRICS, Modifier.weight(1f)) { toggle(LYRICS) }
            Named(Icons.Queue, "Queue", page == QUEUE, Modifier.weight(1f)) { toggle(QUEUE) }
            Named(Icons.Sound, "Sound", false, Modifier.weight(1f), dot = sound.isShaped) { ui.sheets.show(SheetSpec.Sound) }
        }
    }
}

/** previous and next, in water */
@Composable
private fun Key(icon: ImageVector, label: String, narrow: Boolean, onClick: () -> Unit) {
    val haptics = LocalHapticFeedback.current
    Box(
        Modifier.size(width = if (narrow) 58.dp else 64.dp, height = if (narrow) 55.dp else 58.dp).pressable({
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            onClick()
        }, pressedScale = 0.92f, label = label).water(RoundedCornerShape(22.dp)),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, size = 23.dp) }
}

/** shuffle and repeat: lit, with a drop under it, while it's on */
@Composable
private fun Mark(icon: ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val lit by animateFloatAsState(if (on) 1f else 0f, Motion.bouncy(), label = "mark")
    Box(
        Modifier.size(52.dp).pressable({
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            onClick()
        }, pressedScale = 0.86f, label = label).drawBehind {
            if (lit > 0.01f) drawCircle(colors.fill, 2.6.dp.toPx() * lit, Offset(center.x, size.height - 6.dp.toPx()))
        },
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = lerpColor(colors.ink2, colors.accent, lit), size = 22.dp) }
}

/** one of the three along the bottom, by its name; in lava while it's open */
@Composable
private fun Named(icon: ImageVector, label: String, on: Boolean, modifier: Modifier, dot: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val lit by animateFloatAsState(if (on) 1f else 0f, Motion.vyse(), label = "named")
    val ink = lerpColor(colors.ink, colors.onLava, lit)
    Box(
        modifier.height(44.dp).pressable({
            haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
            onClick()
        }, enabled = enabled, pressedScale = 0.95f, label = label).semantics { selected = on },
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.matchParentSize().water(CircleShape))
        Box(Modifier.matchParentSize().lava(22.dp) { lit })
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = ink, size = 17.dp)
            Spacer(Modifier.width(7.dp))
            Txt(label, Vyse.type.button.copy(fontSize = 14.sp), color = ink, maxLines = 1)
            if (dot) Box(Modifier.padding(start = 6.dp).size(6.dp).drawBehind { drawCircle(colors.fill) })
        }
    }
}

private val Int.sp get() = androidx.compose.ui.unit.TextUnit(toFloat(), androidx.compose.ui.unit.TextUnitType.Sp)
