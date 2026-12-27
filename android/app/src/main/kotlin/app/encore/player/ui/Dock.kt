package app.encore.player.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.Track
import app.encore.player.playback.Notice
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.liquid.LocalLiquid
import app.encore.player.ui.liquid.Spot
import app.encore.player.ui.liquid.liquidSpot
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.stream
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.sign

// The dock along the bottom, across the whole screen: the mini player with the five places under it, each by its name. It's
// drawn in two layers with the lava between them: stone underneath, icons and words on top. The lava is the drop under the
// place you're in and the play button; it pours into the player when that opens.

object DockSize {
    val mini = 66.dp
    val tabs = 56.dp
    /** what's on it keeps together on a wide screen */
    val widest = 640.dp
    val cover = 44.dp
    val coverCorner = 11.dp
}

/** the room between the dock's tabs and the bottom of the screen: the phone's own bar */
@Composable
fun dockBottom(): Dp {
    val density = LocalDensity.current
    return with(density) { WindowInsets.navigationBars.getBottom(density).toDp() }.coerceAtLeast(8.dp)
}

/** a phone on its side has no height to spare: the mini player and the tabs go side by side */
@Composable
private fun sideBySide(): Boolean = LocalConfiguration.current.let { it.screenHeightDp < 480 && it.screenWidthDp > it.screenHeightDp }

/** how high the dock stands. The mini player comes up with the first song */
@Composable
fun animateDockHeight(hasSong: Boolean): State<Dp> {
    val side = sideBySide()
    val bars = if (side) DockSize.mini else DockSize.tabs + if (hasSong) DockSize.mini else 0.dp
    // a phone that's turned has its new dock at once
    return key(side) { animateDpAsState(dockBottom() + bars, Motion.vyse(), label = "dock") }
}

private fun Tab.icon() = when (this) {
    Tab.Home -> Icons.Home
    Tab.Search -> Icons.Search
    Tab.Library -> Icons.Library
    Tab.Recent -> Icons.History
    Tab.Settings -> Icons.Settings
}

/** the stone it's made of; it sinks away as the player opens */
@Composable
fun DockGround() {
    val player = LocalAppUi.current.player
    val liquid = LocalLiquid.current
    val density = LocalDensity.current.density
    val shown = animateFloatAsState(if (liquid.revealed) 1f else 0f, tween(500), label = "stone")
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        Box(Modifier.fillMaxWidth().height(LocalChrome.current.dock).liquidSpot(liquid, Spot.Dock, density)) {
            Box(
                Modifier
                    .fillMaxSize()
                    .graphicsLayer {
                        val open = player.expand
                        translationY = open * 1.4f * size.height
                        alpha = shown.value * (1f - open * 3.2f).coerceIn(0f, 1f)
                    }
                    .dockGround(),
            )
        }
    }
}

/** what lies on the stone and on the lava */
@Composable
fun DockFace(current: Track?, status: PlayerStatus) {
    val ui = LocalAppUi.current
    val liquid = LocalLiquid.current
    val shown = animateFloatAsState(if (liquid.docked) 1f else 0f, tween(if (liquid.docked) 400 else 120), label = "dock")
    // nothing to touch while the logo or the player is over it; still pouring, the bars take taps already,
    // or they'd go to the page underneath
    if (ui.player.open || !liquid.revealed) return
    val side = sideBySide()
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
        Box(
            Modifier
                .graphicsLayer { alpha = shown.value * (1f - ui.player.expand * 5f).coerceIn(0f, 1f) }
                .fillMaxWidth()
                .height(LocalChrome.current.dock)
                // a touch on the stone goes no further
                .pointerInput(Unit) { awaitEachGesture { awaitFirstDown().consume() } },
            contentAlignment = Alignment.TopCenter,
        ) {
            if (current != null && !current.isLive) Progress(status.durationMs)
            val inner = Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal)).widthIn(max = if (side) 960.dp else DockSize.widest).fillMaxWidth()
            if (side) Row(inner.height(DockSize.mini), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { if (current != null) MiniPlayer(current, status) }
                Tabs(Modifier.weight(1f))
            } else {
                if (current != null) Box(inner.height(DockSize.mini)) { MiniPlayer(current, status) }
                Tabs(inner.align(Alignment.BottomCenter).padding(bottom = dockBottom()))
            }
        }
    }
}

@Composable
private fun Tabs(modifier: Modifier) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val liquid = LocalLiquid.current
    val density = LocalDensity.current.density
    val haptics = LocalHapticFeedback.current
    Row(modifier.height(DockSize.tabs).padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        for (tab in Tab.entries) {
            val on = tab == ui.nav.tab
            // the name turns dark as the lava arrives under it
            val tint by animateColorAsState(if (on) colors.onLava else colors.ink2, tween(160, delayMillis = if (on) 190 else 0), label = "tab")
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxHeight()
                    .pressable(
                        {
                            if (!on) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            ui.goTo(tab)
                        },
                        pressedScale = 0.92f, label = tab.label, role = Role.Tab,
                    )
                    .semantics { selected = on },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(66.dp, 48.dp).liquidSpot(liquid, Spot.Tab(tab.ordinal), density))
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Icon(tab.icon(), null, tint = tint, size = 21.dp)
                    val style = Vyse.type.small.copy(fontSize = 11.sp, lineHeight = 13.sp)
                    // inside the lava, with big letters too
                    Txt(tab.label, style, Modifier.widthIn(max = 58.dp), color = tint, maxLines = 1, autoSize = wholeWord(style, 7.sp))
                }
            }
        }
    }
}

/**
 * The playing position, refreshed just often enough for a bar [widthPx] wide to move a pixel at
 * a time: every frame for a long bar and a short song, a few times a second otherwise.
 */
@Composable
fun rememberPosition(widthPx: Float, active: Boolean): State<Long> {
    val ui = LocalAppUi.current
    val status by ui.playback.status.collectAsState()
    val position = remember { mutableLongStateOf(ui.playback.positionMs()) }
    LaunchedEffect(active, status.playing, status.durationMs, widthPx) {
        position.longValue = ui.playback.positionMs()
        if (!active) return@LaunchedEffect
        while (true) {
            // while paused it still catches a seek made from the notification or headphones
            delay(if (status.playing) (status.durationMs / widthPx.coerceAtLeast(1f)).toLong().coerceIn(33, 500) else 400)
            // there are no frames while the app is out of sight
            withFrameNanos { }
            position.longValue = ui.playback.positionMs()
        }
    }
    return position
}

/** how far the song has got: lava running along the dock's rim */
@Composable
private fun Progress(durationMs: Long) {
    val colors = Vyse.colors
    var width by remember { mutableFloatStateOf(1f) }
    val position = rememberPosition(width, active = true)
    Box(
        Modifier.fillMaxWidth().height(2.5.dp).onSizeChanged { width = it.width.toFloat() }.graphicsLayer { }.drawBehind {
            val part = if (durationMs > 0) (position.value.toFloat() / durationMs).coerceIn(0f, 1f) else 0f
            val end = size.width * part
            if (end > 1f) drawRect(colors.stream(0f, end), Offset.Zero, Size(end, size.height))
        },
    )
}

/** what's playing, with play and next. Tap it or pull it up to open the player; swipe it sideways to skip. */
@Composable
private fun MiniPlayer(current: Track, status: PlayerStatus) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val liquid = LocalLiquid.current
    val density = LocalDensity.current.density
    val sheet = ui.player
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    var width by remember { mutableFloatStateOf(1f) }
    val swipe = remember { mutableFloatStateOf(0f) }
    // the song on show: the next one waits until its drop lands
    var shown by remember { mutableStateOf(current) }
    LaunchedEffect(current, liquid.flying) {
        // whether a drop is on its way is decided by the same change
        withFrameNanos { }
        if (!liquid.flying) shown = current
    }
    // a landing drop knocks the cover
    val knock = remember { androidx.compose.animation.core.Animatable(1f) }
    LaunchedEffect(liquid.landings) {
        if (liquid.landings == 0) return@LaunchedEffect
        knock.animateTo(0.86f, tween(80))
        knock.animateTo(1f, spring(dampingRatio = 0.36f, stiffness = 520f))
    }
    val track = heard(shown)

    Box(
        Modifier
            .fillMaxSize()
            .liquidSpot(liquid, Spot.Mini, density)
            .onSizeChanged { width = it.width.toFloat() }
            .pointerInput(Unit) {
                awaitEachGesture {
                    val down = awaitFirstDown(requireUnconsumed = false)
                    val tracker = VelocityTracker()
                    tracker.addPosition(down.uptimeMillis, down.position)
                    var axis: Orientation? = null
                    var total = Offset.Zero
                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull { it.id == down.id } ?: break
                        if (!change.pressed) break
                        val delta = change.positionChange()
                        total += delta
                        tracker.addPosition(change.uptimeMillis, change.position)
                        if (axis == null && total.getDistance() > viewConfiguration.touchSlop) {
                            axis = if (abs(total.x) > abs(total.y)) Orientation.Horizontal else Orientation.Vertical
                        }
                        when (axis) {
                            Orientation.Horizontal -> {
                                change.consume()
                                swipe.floatValue += delta.x
                            }
                            Orientation.Vertical -> {
                                change.consume()
                                sheet.dragBy(delta.y)
                            }
                            null -> Unit
                        }
                    }
                    val velocity = tracker.calculateVelocity()
                    when (axis) {
                        Orientation.Horizontal -> {
                            val dx = swipe.floatValue
                            val skip = abs(dx) > width * 0.28f || (abs(velocity.x) > 1400f && abs(dx) > width * 0.06f)
                            scope.launch {
                                if (skip) {
                                    haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                    val direction = sign(dx)
                                    animate(dx, direction * width, velocity.x, spring(stiffness = 900f)) { v, _ -> swipe.floatValue = v }
                                    if (direction < 0) ui.playback.next() else ui.playback.previous()
                                    animate(-direction * width * 0.4f, 0f, 0f, spring(dampingRatio = 0.8f, stiffness = 500f)) { v, _ -> swipe.floatValue = v }
                                } else {
                                    animate(dx, 0f, velocity.x, spring(dampingRatio = 0.7f, stiffness = 600f)) { v, _ -> swipe.floatValue = v }
                                }
                            }
                        }
                        Orientation.Vertical -> sheet.release(velocity.y)
                        null -> Unit
                    }
                }
            }
            .pressable({ sheet.show() }, pressedScale = 1f, label = "Open the player"),
    ) {
        Row(Modifier.fillMaxSize().padding(start = 14.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier.weight(1f).graphicsLayer {
                    translationX = swipe.floatValue
                    alpha = 1f - (abs(swipe.floatValue) / width).coerceIn(0f, 1f) * 0.8f
                },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(DockSize.cover).liquidSpot(liquid, Spot.MiniCover, density).graphicsLayer {
                    scaleX = 2f - knock.value
                    scaleY = knock.value
                }) { Artwork(shown.artwork, size = DockSize.cover, shape = RoundedCornerShape(DockSize.coverCorner)) }
                Spacer(Modifier.width(12.dp))
                AnimatedContent(
                    track,
                    Modifier.weight(1f),
                    transitionSpec = { (fadeIn(tween(260)) + slideInVertically(Motion.vyse()) { it / 3 }) togetherWith (fadeOut(tween(140)) + slideOutVertically(tween(180)) { -it / 3 }) },
                    contentKey = { it.id + it.title },
                    label = "song",
                ) { song ->
                    Column {
                        Txt(song.title, Vyse.type.bodyStrong, maxLines = 1)
                        val waiting = status.waitingForNetwork
                        Txt(if (waiting) "Waiting for a connection…" else song.artistNames, Vyse.type.caption, color = if (waiting) colors.warn else colors.ink2, maxLines = 1)
                    }
                }
            }
            Spacer(Modifier.width(8.dp))
            // its lava and its sign are drawn over it
            Box(Modifier.size(46.dp).liquidSpot(liquid, Spot.MiniPlay, density).pressable({ ui.playback.togglePlay() }, pressedScale = 1f, label = if (status.wantsToPlay) "Pause" else "Play", onPress = liquid::press).semantics { })
            Box(Modifier.size(width = 48.dp, height = 56.dp).pressable({ ui.playback.next() }, pressedScale = 0.86f, label = "Next song"), contentAlignment = Alignment.Center) {
                Icon(FilledIcons.SkipForward, "Next song", size = 20.dp)
            }
        }
    }
}

/** play and pause, one turning into the other */
@Composable
fun PlayPauseIcon(playing: Boolean, size: Dp, tint: Color, modifier: Modifier = Modifier) {
    AnimatedContent(
        playing,
        modifier,
        transitionSpec = { (scaleIn(spring(dampingRatio = 0.6f, stiffness = 700f), initialScale = 0.4f) + fadeIn(tween(120))) togetherWith (scaleOut(tween(110), targetScale = 0.4f) + fadeOut(tween(90))) },
        label = "play",
    ) { on -> Icon(if (on) FilledIcons.Pause else FilledIcons.Play, if (on) "Pause" else "Play", tint = tint, size = size) }
}

/** a short note at the top: what a menu just did, or why a song can't load. It goes away on its own, or with a tap. */
@Composable
fun NoteHost(modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    var shown by remember { mutableStateOf<Notice?>(null) }
    var icon by remember { mutableStateOf(Icons.Check) }
    var visible by remember { mutableStateOf(false) }
    var count by remember { mutableIntStateOf(0) }
    LaunchedEffect(ui) {
        ui.notices.collect {
            shown = it
            icon = ui.iconOf(it) ?: if (it.isError) Icons.Alert else Icons.Check
            visible = true
            count++
        }
    }
    LaunchedEffect(count) {
        if (count > 0) {
            delay(if (shown?.isError == true) 3600 else 2400)
            visible = false
        }
    }
    Box(modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).padding(top = 6.dp), contentAlignment = Alignment.TopCenter) {
        AnimatedVisibility(
            visible = visible,
            enter = slideInVertically(spring(dampingRatio = 0.68f, stiffness = 273f)) { -it } + fadeIn() + scaleIn(initialScale = 0.9f),
            exit = slideOutVertically { -it } + fadeOut() + scaleOut(targetScale = 0.94f),
        ) {
            shown?.let { notice ->
                Row(
                    Modifier
                        .padding(horizontal = 24.dp)
                        .widthIn(max = 480.dp)
                        .menu(RoundedCornerShape(22.dp))
                        .pressable({ visible = false }, label = "Hide")
                        .padding(horizontal = 16.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(icon, null, tint = if (notice.isError) colors.warn else colors.accent, size = 17.dp)
                    Spacer(Modifier.width(10.dp))
                    Txt(notice.text, Vyse.type.callout, maxLines = 2)
                }
            }
        }
    }
}
