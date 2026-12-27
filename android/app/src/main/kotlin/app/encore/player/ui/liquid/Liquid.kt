package app.encore.player.ui.liquid

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import app.encore.player.core.Bead
import app.encore.player.core.Flood
import app.encore.player.core.LiquidBox
import app.encore.player.core.LiquidPoint
import app.encore.player.core.Opening
import app.encore.player.core.SongFlight
import app.encore.player.core.TabSlide
import app.encore.player.core.along
import app.encore.player.core.blend
import app.encore.player.core.eased
import app.encore.player.core.inSlices
import app.encore.player.ui.nextTick
import kotlinx.coroutines.channels.Channel
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** the places the lava goes to */
sealed interface Spot {
    data class Tab(val index: Int) : Spot
    data object Dock : Spot
    data object Mini : Spot
    data object MiniCover : Spot
    data object MiniPlay : Spot
    data object Tube : Spot
    data object Play : Spot

    /** in the player, so it goes down with it under a finger */
    val inPlayer: Boolean get() = this is Tube || this is Play
}

/**
 * The liquid's mind. It knows where the tabs, the mini player and the player's controls are (the screens tell it with
 * [liquidSpot]), moves the lava between them on springs, and works out the shapes that [LiquidLayer] draws. Nothing is drawn
 * while nothing moves.
 *
 * Two pieces of lava live here. One is the drop under the tab you're on, which becomes the head of the seek bar when the player
 * opens. The other is the play button, which runs from the mini player to its big place. Before that, the lava opens the app as
 * the logo and floods the screen; and it carries a tapped song's cover into the mini player.
 */
@Stable
class Liquid(
    /** the phone's "Remove animations" is on: the lava is simply where it belongs */
    private val still: Boolean,
    /** this phone can draw the liquid; without it the logo's opening is left out */
    real: Boolean,
    /** how much of the song has gone by, 0 to 1 */
    private val songPart: () -> Double,
    private val isPlaying: () -> Boolean,
    /** play was pressed: the button is square while the music plays and round while it waits */
    private val wantsToPlay: () -> Boolean,
    private val hasSong: () -> Boolean,
    /** the bass of what's being heard, 0 to 1: the player's lava swells with it */
    private val bass: () -> Double = { 0.0 },
) {
    /** the logo is still on screen */
    var opening by mutableStateOf(!still && real)
        private set
    /** the screen is full of lava, or has been: what's behind it may come in */
    var revealed by mutableStateOf(still || !real)
        private set
    /** the flood has run off the dock, so its icons and words show */
    var docked by mutableStateOf(still || !real)
        private set
    /** a song's drop is in the air; the mini player waits for it */
    var flying by mutableStateOf(false)
        private set
    /** counts the drops that landed in the mini player */
    var landings by mutableIntStateOf(0)
        private set
    /** where the mini player is, in dp, once it has been laid out: the player grows out of it */
    var miniPlace by mutableStateOf<Rect?>(null)
        private set
    /** where the play button's lava is, in dp: its sign rides on it. Read it while drawing or placing */
    var playAt by mutableStateOf(Rect.Zero)
        private set
    /** the flying cover: where it is, half its size, and how round it is (1 a drop, 0 its own corners); read it while drawing */
    var flightAt by mutableStateOf<Flight?>(null)
        private set

    class Flight(val at: Offset, val half: Float, val round: Float)

    /** where the head of the seek bar's stream is, in dp from its left end; read it while drawing */
    var headAt by mutableFloatStateOf(0f)
        private set

    // ---- what the layer draws ----

    /** a part of the screen with lava on it, in dp; [frame] goes up with each new drawing */
    @Stable
    internal class Sheet {
        val scene = LiquidScene()
        var region by mutableStateOf(Rect.Zero)
        var on by mutableStateOf(false)
        var frame by mutableIntStateOf(0)

        fun show(part: Rect) {
            region = part
            on = true
            frame++
        }
    }

    /** all of the screen, while things run about on it; else only the dock, or the player's button and seek bar */
    internal val whole = Sheet()
    internal val dock = Sheet()
    internal val play = Sheet()
    internal val tube = Sheet()
    internal val sheets = listOf(dock, play, tube)

    private val spots = HashMap<Spot, Rect>()
    private var screen = Size.Zero
    private var time = 0.0
    private var openingTime: Double? = if (opening) 0.0 else null
    private var tab = 0
    private val drop = LiquidBox()
    private val button = LiquidBox(300.0, 25.0)
    private var slide: TabSlide? = null
    private var slideTime = 0.0
    private var flight: SongFlight? = null
    private var flightTime = 0.0
    private var beads = emptyList<Bead>()
    private var seeking: Double? = null
    private var square = 1.0
    private var pressed = false
    private val wakes = Channel<Unit>(Channel.CONFLATED)

    /** how far the player is open, 0 to 1, and how far down it's pulled, in dp. Its places are kept as they are when it isn't */
    var openness: () -> Float = { 0f }
    var pull: () -> Float = { 0f }
    private var opened = 0f
    private var pulled = 0f

    /** where a finger last came down, in dp, and when: a song can fly from there */
    private var touchAt = Offset.Zero
    private var touchWhen = 0L

    private val centre: LiquidPoint get() = LiquidPoint(screen.width / 2.0, screen.height * 0.44)

    // ---- what the screens say ----

    fun resize(size: Size) {
        if (size == screen) return
        screen = size
        wake()
    }

    fun place(spot: Spot, seen: Rect) {
        val rect = if (spot.inPlayer) seen.translate(0f, -pull()) else seen
        if (rect.width < 1 || spots[spot] == rect) return
        spots[spot] = rect
        if (spot == Spot.Mini) miniPlace = rect
        // laid out for the first time, or the screen has turned: the lava is simply there
        if (openingTime == null && slide == null && (opened == 0f || opened == 1f)) {
            aim()
            drop.settle()
            button.settle()
        }
        wake()
    }

    fun touched(at: Offset, now: Long) {
        touchAt = at
        touchWhen = now
    }

    fun finishOpening() {
        if (!opening && docked) return
        openingTime = null
        opening = false
        revealed = true
        docked = true
        beads = emptyList()
        aim()
        drop.settle()
        button.settle()
        wake()
    }

    fun go(index: Int) {
        if (index == tab) return
        val from = drop.x.value
        tab = index
        val there = spots[Spot.Tab(index)]
        if (openness() > 0f || openingTime != null) return wake()
        if (there == null || still) {
            aim()
            drop.settle()
            return wake()
        }
        slide = TabSlide(from, there.center.x.toDouble())
        slideTime = 0.0
        wake()
    }

    /** a song just started: from a tap on one above the mini player, its cover falls into it from under the finger */
    fun songChanged(now: Long) {
        val to = spots[Spot.MiniCover]
        val mini = spots[Spot.Mini]
        val tapped = now - touchWhen < 900 && mini != null && touchAt.y < mini.top
        if (!tapped || to == null || still || openingTime != null || openness() > 0f) return wake()
        flight = SongFlight(LiquidPoint(touchAt.x.toDouble(), touchAt.y.toDouble()), LiquidPoint(to.center.x.toDouble(), to.center.y.toDouble()), to.width.toDouble())
        flightTime = 0.0
        flying = true
        wake()
    }

    /** the seek bar is under a finger at this part of the song; null lets go */
    fun seek(part: Double?) {
        seeking = part
        wake()
    }

    /** a finger on the play button: it gives way under it */
    fun press(on: Boolean) {
        if (pressed == on) return
        pressed = on
        wake()
    }

    fun wake() {
        wakes.trySend(Unit)
    }

    // ---- where things belong ----

    private fun thumb(tube: Rect): Double = tube.left + THUMB + (tube.width - THUMB * 2) * (seeking ?: songPart())

    /** tells both pieces where to go: between the dock and the player, as far as that's open */
    private fun aim() {
        val e = eased(along(opened.toDouble(), 0.04, 0.92))
        fun send(box: LiquidBox, a: DoubleArray?, b: DoubleArray?) {
            val from = a ?: b ?: return
            val to = b ?: a ?: return
            fun at(i: Int) = blend(from[i], to[i], e)
            box.aim(at(0), at(1), at(2), at(3), at(4))
        }
        send(
            drop,
            spots[Spot.Tab(tab)]?.let { doubleArrayOf(it.center.x.toDouble(), it.center.y.toDouble(), DROP_W, DROP_H, DROP_R) },
            spots[Spot.Tube]?.let { doubleArrayOf(thumb(it), it.center.y.toDouble() + pulled, THUMB, THUMB, THUMB) },
        )
        // square while it plays, round while it waits
        fun body(rect: Rect, corner: Double, down: Float): DoubleArray {
            val give = if (pressed) 0.9 else 1.0
            val w = rect.width / 2.0 * give
            val h = rect.height / 2.0 * give
            return doubleArrayOf(rect.center.x.toDouble(), rect.center.y.toDouble() + down, w, h, blend(min(w, h), corner * give, square))
        }
        send(button, spots[Spot.MiniPlay]?.let { body(it, 15.0, 0f) }, spots[Spot.Play]?.let { body(it, 28.0, pulled) })
    }

    // ---- time ----

    /** runs for as long as the screen shows, and sleeps while nothing moves */
    suspend fun run() {
        while (true) {
            wakes.receive()
            var last = 0L
            var more = true
            while (more) {
                withFrameNanos { now ->
                    val dt = if (last == 0L) 1 / 60.0 else ((now - last) / 1e9).coerceIn(0.001, 0.05)
                    last = now
                    more = advance(dt)
                }
                // only the seek bar creeps along: a few frames a second will do
                if (more && !moving) nextTick()
            }
        }
    }

    /** moves everything on by [dt] seconds; false when there's nothing left to move */
    private fun advance(dt: Double): Boolean {
        if (screen == Size.Zero) return false
        time += dt
        val p = openness().coerceIn(0f, 1f)
        val down = pull()
        val dragged = p != opened || down != pulled
        opened = p
        pulled = down
        square += ((if (wantsToPlay()) 1.0 else 0.0) - square) * min(1.0, dt * 14)
        if (abs(square - if (wantsToPlay()) 1.0 else 0.0) < 0.01) square = if (wantsToPlay()) 1.0 else 0.0
        aim()
        if (still) {
            drop.settle()
            button.settle()
        }
        inSlices(dt) { step(it) }
        shape()
        return dragged || moving || (opened == 1f && isPlaying())
    }

    /** something is on its way */
    private val moving: Boolean
        get() = openingTime != null || slide != null || flight != null || beads.isNotEmpty() || seeking != null || !drop.settled || !button.settled ||
            (square != 0.0 && square != 1.0) || opened > 0f && opened < 1f

    private fun step(dt: Double) {
        openingTime?.let { openingStep(it, it + dt * OPENING_SPEED) }

        slide?.let { path ->
            slideTime += dt
            val at = path.at(slideTime)
            drop.set(at.x, drop.y.target + at.sink, DROP_W + at.wider, DROP_H - at.flatter, DROP_R - at.flatter * 0.7)
            if (slideTime >= TabSlide.LENGTH) {
                slide = null
                aim()
                // it pops up past its height, then settles
                drop.h.speed = 120.0
                drop.w.speed = -140.0
            }
        } ?: run {
            // on the seek bar it keeps up with the song and the finger instead of trailing on its spring
            if (opened == 1f) spots[Spot.Tube]?.let { drop.x.set(blend(drop.x.value, thumb(it), if (seeking != null) 0.4 else 0.25)) }
            drop.step(dt)
        }
        button.step(dt)

        flight?.let { path ->
            flightTime += dt
            if (flightTime >= SongFlight.LENGTH) land(path)
        }
        if (beads.isNotEmpty()) {
            beads.forEach { it.step(dt) }
            beads = beads.filterNot { it.gone }
        }
    }

    private fun openingStep(before: Double, now: Double) {
        openingTime = now
        if (before < Opening.SPLASH && now >= Opening.SPLASH) beads = Bead.splash(centre, 7, 460.0, centre, water = true)
        if (before < Opening.POUR && now >= Opening.POUR) {
            // the play shape lets go and falls to the tab
            drop.set(centre.x, centre.y, 24.0, 24.0, 24.0)
            drop.loosen(0.42)
            button.set(button.x.target, button.y.target, 0.0, 0.0, 0.0)
            aim()
            revealed = true
        }
        if (before < DOCKED && now >= DOCKED) {
            docked = true
            drop.loosen(1.0)
        }
        if (now >= Opening.END) {
            openingTime = null
            opening = false
        }
    }

    private fun land(path: SongFlight) {
        flight = null
        flightAt = null
        val at = path.to
        beads = Bead.splash(LiquidPoint(at.x, at.y - 18), 4, 280.0, at)
        flying = false
        landings++
    }

    // ---- the shapes ----

    private fun LiquidScene.box(box: LiquidBox, swell: Double = 1.0, stretch: Boolean = false) {
        var sx = 0.0
        var sy = 0.0
        if (stretch) {
            val vx = box.x.speed / 900
            val vy = box.y.speed / 900
            val fast = sqrt(vx * vx + vy * vy)
            if (fast > 0.05) {
                val much = min(1.1, fast) / fast
                sx = vx * much
                sy = vy * much
            }
        }
        val h = max(0.0, box.h.value)
        drop(box.x.value.toFloat(), box.y.value.toFloat(), (box.w.value * swell).toFloat(), (h * swell).toFloat(), (min(box.r.value, h) * swell).toFloat(), alongX = sx.toFloat(), alongY = sy.toFloat())
    }

    /** works out what the lava looks like now */
    private fun shape() {
        if (opened > 0f) spots[Spot.Tube]?.let { headAt = ((if (opened == 1f) drop.x.value else thumb(it)) - it.left).toFloat() }
        if (hasSong() || opened > 0f) playAt = button.run {
            Rect((x.value - w.value).toFloat(), (y.value - h.value).toFloat(), (x.value + w.value).toFloat(), (y.value + h.value).toFloat())
        }
        val everywhere = openingTime != null || flight != null || beads.isNotEmpty() || opened > 0f && opened < 1f || pulled > 0f && opened > 0f ||
            opened == 0f && (!drop.y.settled(6.0) || !button.y.settled(6.0) && hasSong())
        whole.on = everywhere
        if (everywhere) {
            for (sheet in sheets) sheet.on = false
            return whole()
        }
        whole.scene.clear()
        if (opened == 0f) {
            play.on = false
            tube.on = false
            val bar = spots[Spot.Dock] ?: return
            dock.scene.apply {
                clear()
                if (hasSong()) box(button)
                box(drop, stretch = slide == null)
            }
            dock.show(Rect(bar.left - 4, bar.top - 14, bar.right + 4, bar.bottom + 4))
        } else {
            dock.on = false
            // in the player the lava is alive: its currents run, and the bass goes through it
            val beat = if (isPlaying()) bass() else 0.0
            spots[Spot.Play]?.let { rect ->
                play.scene.apply {
                    clear()
                    time = (this@Liquid.time % 600).toFloat()
                    glow = (0.35 + beat * 0.25).toFloat()
                    box(button, 1 + beat * 0.035)
                }
                play.show(rect.inflate(20f))
            }
            spots[Spot.Tube]?.let { rect ->
                tube.scene.apply {
                    clear()
                    glow = 0.45f
                    time = (this@Liquid.time % 600).toFloat()
                    box(drop, if (seeking != null) 1.28 else 1 + beat * 0.14)
                }
                val x = drop.x.value.toFloat()
                tube.show(Rect(x - 38, rect.center.y + pulled - 38, x + 38, rect.center.y + pulled + 38))
            }
        }
    }

    private fun whole() {
        val scene = whole.scene
        scene.clear()
        scene.time = (time % 600).toFloat()
        openingTime?.let { t ->
            val reach = hypot(screen.width / 2.0, screen.height * 0.56)
            val now = Opening(t, reach)
            scene.time = t.toFloat()
            scene.glow = 0.4f
            if (now.gone) {
                val flood = Flood(now.drained, screen.height.toDouble())
                scene.flood(flood.edge.toFloat(), flood.strands.toFloat())
            } else {
                scene.logo(centre.x.toFloat(), centre.y.toFloat(), LOGO * min(1.3f, min(screen.width, screen.height) / 390f), now.ringsOff.toFloat(), now.disc.toFloat(), now.rings.toFloat(), now.playOff.toFloat())
            }
            if (now.gone) scene.box(drop, stretch = true)
            if (docked && hasSong()) scene.box(button)
        } ?: run {
            scene.glow = 0.35f
            if (hasSong()) scene.box(button, stretch = true)
            scene.box(drop, stretch = slide == null && seeking == null)
        }
        flight?.let { path ->
            val at = path.at(flightTime)
            val half = at.half + 4
            scene.drop(at.x.toFloat(), at.y.toFloat(), half.toFloat(), half.toFloat(), blend(13.0, half, at.round).toFloat(), alongX = at.stretch.x.toFloat(), alongY = at.stretch.y.toFloat())
            flightAt = Flight(Offset(at.x.toFloat(), at.y.toFloat()), (at.half - 1.5 * at.round).toFloat().coerceAtLeast(0f), at.round.toFloat())
        }
        for (b in beads) {
            val r = b.radius.toFloat()
            scene.drop(b.x.toFloat(), b.y.toFloat(), r, r, r, water = b.water, alongX = (b.vx / 900).coerceIn(-0.8, 0.8).toFloat(), alongY = (b.vy / 900).coerceIn(-0.8, 0.8).toFloat())
        }
        whole.region = Rect(Offset.Zero, screen)
        whole.frame++
    }

    private companion object {
        /** the opening plays a little faster than it was drawn */
        const val OPENING_SPEED = 1.25
        /** when the flood has run off the dock */
        const val DOCKED = 3.02
        const val LOGO = 300f
        const val THUMB = 12.0
        /** half the drop under a tab, and its corners */
        const val DROP_W = 33.0
        const val DROP_H = 24.0
        const val DROP_R = 20.0
    }
}

val LocalLiquid = staticCompositionLocalOf<Liquid> { error("the liquid isn't provided") }

/** tells the liquid where this element is */
fun Modifier.liquidSpot(liquid: Liquid, spot: Spot, density: Float): Modifier = onGloballyPositioned { liquid.place(spot, it.placeInRoot(density)) }

/** where an element is on the screen, in dp */
fun LayoutCoordinates.placeInRoot(density: Float): Rect {
    val at = positionInRoot()
    return Rect(at.x / density, at.y / density, (at.x + size.width) / density, (at.y + size.height) / density)
}
