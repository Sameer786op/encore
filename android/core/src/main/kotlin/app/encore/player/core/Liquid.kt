package app.encore.player.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

// The motion of the lava and the water, in plain numbers so it can be tested without a phone: the springs they move on, the
// opening where a blob of lava becomes the logo, floods the screen and runs away, the squashed slide between tabs, and a
// song's cover flying into the mini player inside a drop. The desktop app's `visuals/liquid/motion.ts`, and the iPhone
// app's. Lengths are in dp, times in seconds.

fun clamp01(v: Double): Double = v.coerceIn(0.0, 1.0)

fun blend(a: Double, b: Double, t: Double): Double = a + (b - a) * t

/** how far [t] is from [a] to [b], 0 to 1 */
fun along(t: Double, a: Double, b: Double): Double = clamp01((t - a) / (b - a))

fun eased(t: Double): Double = t * t * (3 - 2 * t)

/** overshoots and settles, like something springy let go */
fun elastic(t: Double): Double = if (t <= 0) 0.0 else if (t >= 1) 1.0 else 1 - 2.0.pow(-9 * t) * cos(t * 13)

data class LiquidPoint(val x: Double, val y: Double) {
    companion object { val Zero = LiquidPoint(0.0, 0.0) }
}

/** a number on a spring */
class LiquidSpring(value: Double = 0.0, var stiffness: Double = 260.0, var damping: Double = 24.0) {
    var value = value
        private set
    var target = value
    var speed = 0.0

    fun step(dt: Double) {
        speed += (stiffness * (target - value) - damping * speed) * dt
        value += speed * dt
    }

    fun set(v: Double) {
        value = v
        target = v
        speed = 0.0
    }

    val settled: Boolean get() = settled(0.15)

    fun settled(near: Double): Boolean = abs(target - value) < near && abs(speed) < near * 20
}

/** runs [step] in slices short enough for the springs to stay steady, whatever the frame took */
inline fun inSlices(dt: Double, step: (Double) -> Unit) {
    val slices = max(1, ceil(dt / 0.008).toInt())
    repeat(slices) { step(dt / slices) }
}

/** a rounded box on springs: its centre, half its size, and its corners */
class LiquidBox(stiffness: Double = 260.0, damping: Double = 24.0) {
    val x = LiquidSpring(0.0, stiffness, damping)
    val y = LiquidSpring(0.0, stiffness, damping)
    val w = LiquidSpring(0.0, stiffness * 1.15, damping * 0.95)
    val h = LiquidSpring(0.0, stiffness * 1.15, damping * 0.95)
    val r = LiquidSpring(0.0, stiffness * 1.15, damping * 0.95)
    private val all = listOf(x, y, w, h, r)

    fun step(dt: Double) {
        for (spring in all) spring.step(dt)
    }

    fun set(x: Double, y: Double, w: Double, h: Double, r: Double) {
        this.x.set(x); this.y.set(y); this.w.set(w); this.h.set(h); this.r.set(r)
    }

    fun aim(x: Double, y: Double, w: Double, h: Double, r: Double) {
        this.x.target = x; this.y.target = y; this.w.target = w; this.h.target = h; this.r.target = r
    }

    /** straight to where it belongs */
    fun settle() = set(x.target, y.target, w.target, h.target, r.target)

    /** how tightly it follows its place: below 1 it hangs behind, as something heavy does */
    fun loosen(k: Double, base: Double = 260.0) {
        for (spring in all) spring.stiffness = base * k
    }

    val settled: Boolean get() = all.all { it.settled }
}

// ---- the opening ----

/**
 * What the logo looks like [t] seconds into the opening: a blob of lava pops up and snaps into the logo, a glowing play shape
 * swells out of its middle, then it floods the screen and runs away downwards. [reach] is how far the screen's farthest corner is.
 */
class Opening(t: Double, reach: Double) {
    /** the blob's radius, before it's the logo */
    val disc: Double = 112 * elastic(along(t, 0.05, 0.95))
    /** 0 the blob, 1 the logo's rings */
    val rings: Double = if (t > SWELL) 1 - eased(along(t, SWELL, SWELL + 0.17)) else eased(along(t, 0.45, 1.0))
    /** how much is missing from the edges of the rings and of the play shape; big numbers hide them, and below 0 they swell */
    val ringsOff: Double = if (t < 0.05) 200.0 else -(reach + 60) * along(t, SWELL, POUR).pow(2.2)
    val playOff: Double = if (t < 0.66) 99.0 else if (t > POUR) 40 * eased(along(t, POUR, POUR + 0.12)) else 40 * (1 - elastic(along(t, 0.66, 1.44)))
    /** the logo has filled the screen: from here on it's a flood */
    val gone: Boolean = t >= POUR
    /** how far the flood has run away, 0 to 1 */
    val drained: Double = along(t, POUR, END - 0.1)

    companion object {
        /** when the play shape throws off a few beads of water as it snaps into place */
        const val SPLASH = 0.86
        private const val SWELL = 1.85
        /** when the screen is full of lava, and what's behind it can change */
        const val POUR = 2.3
        const val END = 3.5
    }
}

/** the flood on a screen [height] tall: where its top edge is, and how long the strands are that it leaves hanging */
class Flood(drained: Double, height: Double) {
    val edge: Double = blend(-190.0, height + 300, drained * drained * (1.6 - 0.6 * drained))
    val strands: Double = min(520.0, height * 0.62) * (1 - 0.6 * drained)
}

// ---- drops ----

/** the drop's slide to another tab: it flattens, runs along the bar and pops back up */
class TabSlide(val from: Double, val to: Double) {
    /** where it is, how far it has sunk, and how much wider and flatter it is */
    class At(val x: Double, val sink: Double, val wider: Double, val flatter: Double)

    fun at(t: Double): At {
        val q = clamp01(t / LENGTH)
        val v = sin(q * PI)
        return At(blend(from, to, eased(q)), v * 9, v * 14, v * 13)
    }

    companion object { const val LENGTH = 0.42 }
}

/** a song's cover on its way into the mini player inside a drop. It rises a little first, then falls in. */
class SongFlight(val from: LiquidPoint, val to: LiquidPoint, private val size: Double) {
    /** where it is, half its size, how round it is (1 a drop, 0 the cover's own corners), and how it's stretched along its way */
    class At(val x: Double, val y: Double, val half: Double, val round: Double, val stretch: LiquidPoint)

    fun at(t: Double): At {
        val q = clamp01(t / LENGTH)
        val e = eased(q)
        val arc = sin(q * PI)
        val lift = (hypot(to.x - from.x, to.y - from.y) * 0.12).coerceIn(30.0, 90.0)
        return At(
            x = blend(from.x, to.x, e),
            y = blend(from.y, to.y, q * q) - lift * arc * (1 - q),
            half = blend(30.0, size / 2, e) * min(1.0, q * 6),
            round = 1 - eased(along(q, 0.8, 1.0)),
            stretch = if (q < 0.94) LiquidPoint((to.x - from.x) / 620 * arc * 0.7, max(0.05, q) * 0.6 * arc) else LiquidPoint.Zero,
        )
    }

    companion object { const val LENGTH = 0.6 }
}

/** a bead thrown up by a splash, which falls and is drawn back to where it came from */
class Bead(var x: Double, var y: Double, var vx: Double, var vy: Double, var radius: Double, val water: Boolean, private val home: LiquidPoint) {
    private var age = 0.0

    fun step(dt: Double) {
        age += dt
        vy += 900 * dt
        if (age > 0.28) {
            val q = min(1.0, (age - 0.28) * 2.6)
            vx += ((home.x - x) * 60 - vx * 9) * dt * q
            vy += ((home.y - y) * 60 - vy * 9 - 900) * dt * q
        }
        x += vx * dt
        y += vy * dt
        if (age > 0.6) radius -= dt * 20
    }

    val gone: Boolean get() = radius <= 0.6

    companion object {
        /** every other one is clear water, or all of them */
        fun splash(at: LiquidPoint, count: Int, speed: Double, home: LiquidPoint, water: Boolean = false): List<Bead> = List(count) { i ->
            val angle = -PI * (0.12 + 0.76 * (i + 0.5) / count)
            val v = speed * (0.7 + 0.05 * (i * 37 % 10))
            Bead(at.x, at.y, cos(angle) * v, sin(angle) * v, 4.0 + i * 53 % 7, water || i % 2 == 0, home)
        }
    }
}
