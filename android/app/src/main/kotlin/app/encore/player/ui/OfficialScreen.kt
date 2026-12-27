package app.encore.player.ui

import android.content.Context
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.VectorConverter
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.geometry.lerp
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.input.pointer.util.VelocityTracker
import androidx.compose.ui.input.pointer.util.addPointerInputChange
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.zIndex
import app.encore.player.core.eased
import app.encore.player.playback.OfficialPlayer
import app.encore.player.playback.OfficialShape
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.delay

// YouTube's own player, on screen while it plays, standing exactly where the song's cover would: in the lake at the top of Home
// and in the player, with the lake's own water round it. YouTube shows a song as its cover, so it looks like any other; a film gets
// a wider screen. On pages without a place for it, it stands over the dock, and over a menu it goes to the top. Nothing of the
// app's goes on top of it, as YouTube asks.

/** YouTube's smallest, each way, in dp */
const val OFFICIAL_LEAST = 202f

/** how much of the lake's cover shows round it: the water at its edge */
const val OFFICIAL_EDGE = 5f

/** a film's screen on a phone this big */
fun officialFilm(width: Dp, height: Dp): Size {
    // YouTube's smallest is 200 high; a phone on its side has no more to spare
    val w = if (height < 480.dp) 358f else (width.value - 44).coerceAtMost(460f).coerceAtLeast(minOf(358f, width.value))
    return Size(w, w * 9 / 16)
}

/** a rectangle this big round a middle, in dp */
fun officialRound(middle: Offset, size: Size) = Rect(middle.x - size.width / 2, middle.y - size.height / 2, middle.x + size.width / 2, middle.y + size.height / 2)

/** its room over the dock, on pages where it stands there */
val officialRoom = (OFFICIAL_LEAST + 24).dp

/** where it can stand, in dp, and how much of a frame of its own it needs there: in the lake it has the lake's */
class OfficialPlace(val rect: Rect, val frame: Float)

/** what a finger dragging over it does: the same as over the cover it stands in for */
@Stable
class OfficialDrag(val by: (Offset) -> Unit, val end: (Velocity) -> Unit = {})

/** YouTube's player has the song */
@Composable
fun rememberOfficial(): Boolean = rememberOfficialShape() != null

/** the shape of what YouTube's player shows, or null when the app plays for itself */
@Composable
fun rememberOfficialShape(): OfficialShape? {
    val official = LocalAppUi.current.playback.official
    val opened by official.opened.collectAsState()
    val shape by official.shape.collectAsState()
    return if (opened == null) null else shape
}

/** it plays, or is about to: only then does it have to be in sight */
@Composable
private fun rememberOfficialOn(): State<Boolean> {
    val playback = LocalAppUi.current.playback
    val opened by playback.official.opened.collectAsState()
    val status by playback.status.collectAsState()
    return remember { derivedStateOf { opened != null && status.wantsToPlay } }
}

/** it has no place of its own on this page, so it stands over the dock */
@Composable
fun rememberOverDock(): State<Boolean> {
    val ui = LocalAppUi.current
    val on by rememberOfficialOn()
    return remember { derivedStateOf { on && ui.officialAtHome() == null } }
}

/** how much a menu has to leave free at the top for it, in dp; 0 when it doesn't play, or when this screen is too low for both */
@Composable
fun officialOverMenus(): Float {
    val on by rememberOfficialOn()
    if (!on || LocalConfiguration.current.screenHeightDp < 620) return 0f
    return statusBar() + 6 + maxOf(OFFICIAL_LEAST, officialFilm(LocalConfiguration.current.screenWidthDp.dp, 900.dp).height) + 16
}

@Composable
private fun statusBar(): Float = LocalDensity.current.let { WindowInsets.statusBars.getTop(it) / it.density }

@Composable
fun OfficialScreen() {
    val ui = LocalAppUi.current
    val official = ui.playback.official
    val opened by official.opened.collectAsState()
    val overMenus = officialOverMenus()
    val menu = opened != null && ui.sheets.shown != null
    // where there's no room for both, the menu covers it, and it waits
    val on by rememberOfficialOn()
    val covered = menu && on && overMenus == 0f && ui.sheets.current != null
    LaunchedEffect(covered) { official.hide("covered", covered) }
    if (opened == null) return
    val shape by official.shape.collectAsState()
    val loaded by official.loaded.collectAsState()
    val activity = LocalActivity.current
    val density = LocalDensity.current.density
    val config = LocalConfiguration.current
    val width = config.screenWidthDp.toFloat()
    val height = config.screenHeightDp.toFloat()
    val film = remember(width, height) { officialFilm(width.dp, height.dp) }
    val wide = shape == OfficialShape.Film
    val dock by rememberUpdatedState(LocalChrome.current.dock.value)
    val top = statusBar() + 6

    // over the dock it's as small as it may be, at the side, so a list's names can still be read
    val overDock by remember(width, height) {
        derivedStateOf {
            val right = width - if (height < 480) 24 else 13
            val low = ui.player.travel / density - dock - 13
            OfficialPlace(Rect(right - OFFICIAL_LEAST, low - OFFICIAL_LEAST, right, low), 1f)
        }
    }
    val rest by remember(width, height) { derivedStateOf { ui.officialAtHome() ?: overDock } }
    val at = remember(width) { Animatable(rest.rect, Rect.VectorConverter) }
    LaunchedEffect(at, rest.rect) { at.animateTo(rest.rect, spring(dampingRatio = 0.9f, stiffness = 420f)) }
    val frame = animateFloatAsState(rest.frame, tween(260), label = "frame")
    val turned = animateFloatAsState(if (wide) 1f else 0f, spring(dampingRatio = 0.9f, stiffness = 320f), label = "shape")
    val lifted = remember(wide, width, height, top) { (if (wide) film else Size(OFFICIAL_LEAST, OFFICIAL_LEAST)).let { officialRound(Offset(width / 2, top + it.height / 2), it) } }

    /** where it is on its way between its places, with no menu up */
    fun below(): OfficialPlace {
        var rect = at.value
        var ring = frame.value
        val open = ui.player.expand.coerceIn(0f, 1f)
        val there = if (open > 0f) ui.officialInPlayer(turned.value) else null
        if (there != null) {
            // the way the cover in the lake goes
            val way = eased(open.toDouble()).toFloat()
            rect = lerp(rect, there.rect, way).translate(0f, ui.player.pull / density)
            ring += (there.frame - ring) * way
        }
        return OfficialPlace(rect, ring)
    }
    // a menu that would come up over it sends it to the top; under a low one it stays where it is
    val inTheWay by remember(width, height) {
        derivedStateOf { ui.sheets.current != null && below().rect.bottom + 10 > (ui.player.travel - ui.sheets.travel) / density }
    }
    val lift = animateFloatAsState(if (inTheWay && overMenus > 0f) 1f else 0f, spring(dampingRatio = 0.92f, stiffness = 420f), label = "lift")
    fun place(): OfficialPlace {
        val now = below()
        val up = lift.value
        return if (up <= 0f) now else OfficialPlace(lerp(now.rect, lifted, up), now.frame + (1f - now.frame) * up)
    }
    // in the lake the song's cover is there until YouTube has it on
    val shown = animateFloatAsState(if (loaded || rest.frame > 0f && ui.player.expand < 0.5f) 1f else 0f, tween(if (loaded) 420 else 200), label = "shown")
    // it only plays in sight, so the phone mustn't fall asleep over it. The moment between two songs is no reason to let it
    var awake by remember { mutableStateOf(false) }
    LaunchedEffect(on) {
        if (!on) delay(4000)
        awake = on
    }
    // paused, it leaves the pages where it only stands in the way
    val away by remember(width, height) { derivedStateOf { !on && rest === overDock && ui.player.expand < 0.5f } }
    val there = animateFloatAsState(if (away) 0f else 1f, tween(if (away) 260 else 180), label = "there")
    // laid out once, at its biggest, and only shown smaller, so nothing in it has to move as it flies
    val small by remember(width, height) { derivedStateOf { rest === overDock && ui.player.expand < 0.5f && !inTheWay } }
    val whole = remember(wide && !small, film, width, height) { if (wide && !small) film else (if (height < 480) 232f else (width - 114).coerceIn(OFFICIAL_LEAST, 460f)).let { Size(it, it) } }

    Box(Modifier.fillMaxSize().zIndex(if (menu && overMenus > 0f) 1f else 0f)) {
        Box(Modifier.placed(density) { place().rect.inflate(OFFICIAL_EDGE + 1).takeIf { there.value > 0f } }.graphicsLayer { alpha = place().frame * shown.value * there.value }.water(RoundedCornerShape(20.dp)))
        Box(
            Modifier
                .placed(density) { place().rect.takeIf { there.value > 0f } }
                .graphicsLayer {
                    this.shape = RoundedCornerShape((8 + size.width / density * 0.02f).dp)
                    clip = true
                    alpha = shown.value * there.value
                }
                .draggedLikeTheCover { if (ui.player.expand > 0.5f) ui.officialDragInPlayer else ui.officialDragAtHome.takeIf { rest !== overDock } },
        ) {
            AndroidView(
                factory = { context -> Page(context, OfficialPlayer.view(context) { link -> activity?.let { ui.openWeb(it, link) } }.also(official::attach)) },
                modifier = Modifier.fillMaxSize(),
                update = {
                    it.whole((whole.width * density).roundToInt(), (whole.height * density).roundToInt())
                    it.keepScreenOn = awake
                },
                onRelease = {
                    official.detach(it.page)
                    it.page.destroy()
                },
            )
            // the cover, until YouTube has the song on
            if (!loaded) FillArtwork(official.track?.artwork, 600)
        }
    }
    DisposableEffect(Unit) { onDispose { official.hide("covered", false) } }
}

/** puts it at a place in dp that's read while laying out, so moving it draws nothing anew; with no place it's out of the way */
private fun Modifier.placed(density: Float, at: () -> Rect?) = layout { measurable, constraints ->
    val rect = at()
    if (rect == null) {
        measurable.measure(Constraints.fixed(1, 1))
        return@layout layout(constraints.maxWidth, constraints.maxHeight) {}
    }
    val it = measurable.measure(Constraints.fixed((rect.width * density).roundToInt().coerceAtLeast(1), (rect.height * density).roundToInt().coerceAtLeast(1)))
    layout(constraints.maxWidth, constraints.maxHeight) { it.place((rect.left * density).roundToInt(), (rect.top * density).roundToInt()) }
}

/** taps are for YouTube's page; a drag does what it would on the song's cover */
private fun Modifier.draggedLikeTheCover(drag: () -> OfficialDrag?) = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)
        val to = drag() ?: return@awaitEachGesture
        val speed = VelocityTracker()
        speed.addPointerInputChange(down)
        var moved = Offset.Zero
        /** which way it goes, once that's clear: only along it from then on */
        var along: Offset? = null
        while (true) {
            val change = awaitPointerEvent(PointerEventPass.Initial).changes.firstOrNull { it.id == down.id } ?: break
            if (!change.pressed) {
                if (along != null) change.consume()
                break
            }
            speed.addPointerInputChange(change)
            val by = change.positionChange()
            moved += by
            if (along == null && moved.getDistance() > viewConfiguration.touchSlop) along = if (abs(moved.x) > abs(moved.y)) Offset(1f, 0f) else Offset(0f, 1f)
            along?.let {
                change.consume()
                to.by(Offset(by.x * it.x, by.y * it.y))
            }
        }
        along?.let { way -> speed.calculateVelocity().let { to.end(Velocity(it.x * way.x, it.y * way.y)) } }
    }
}

/** YouTube's page at one size, however big it's shown */
private class Page(context: Context, val page: WebView) : FrameLayout(context) {
    private var wide = 1
    private var tall = 1

    init {
        setBackgroundColor(android.graphics.Color.BLACK)
        addView(page)
        page.pivotX = 0f
        page.pivotY = 0f
    }

    fun whole(width: Int, height: Int) {
        if (width == wide && height == tall) return
        wide = width
        tall = height
        requestLayout()
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        page.measure(MeasureSpec.makeMeasureSpec(wide, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(tall, MeasureSpec.EXACTLY))
        setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        page.layout(0, 0, wide, tall)
        val scale = (right - left) / wide.toFloat()
        page.scaleX = scale
        page.scaleY = scale
        // on its way from one shape to the other it stays in the middle
        page.translationY = (bottom - top - tall * scale) / 2
    }
}
