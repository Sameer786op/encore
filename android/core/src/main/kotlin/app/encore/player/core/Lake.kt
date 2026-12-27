package app.encore.player.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan
import kotlin.random.Random

// The lake of lava behind Home and the player, in numbers: the playing song's cover standing in clear water at the place a
// page keeps for it, the rings the music sends out, the drops it throws up, and the camera that looks at it all. When the song
// changes, the old cover sinks into the lava as the new one rises out of it. The desktop app's `sea/world.ts`; the drawing
// is the graphics card's (app, `ui/lake`).

// ---- the beat ----

/**
 * Finds the beat in the bass, so the lake can send out a ring on every kick. It learns how loud this song's bass gets and how
 * quiet it falls, so a soft song moves the lake as much as a loud one.
 */
class BeatFinder {
    private var low = 0.35
    private var high = 0.7
    private var slow = 0.0
    private var quietFor = 1.0

    /** how far the bass is up within this song, 0 to 1, and how hard a kick just landed (0 for none) */
    var swell = 0.0
        private set
    var kick = 0.0
        private set

    /** [level] is the bass right now, 0 to 1 */
    fun feed(level: Double, dt: Double) {
        // the range follows quickly outwards and slowly back in
        high += (level - high) * if (level > high) min(1.0, dt * 14) else min(1.0, dt * 0.12)
        low += (level - low) * if (level < low) min(1.0, dt * 14) else min(1.0, dt * 0.12)
        val span = max(0.09, high - low)
        swell = if (level < 0.02) 0.0 else clamp01((level - low) / span)
        val rise = swell - slow
        slow += (swell - slow) * min(1.0, dt * 9)
        quietFor += dt
        kick = 0.0
        if (rise > 0.26 && quietFor > 0.2) {
            quietFor = 0.0
            kick = min(1.0, 0.35 + rise)
        }
    }

    fun rest() {
        swell = 0.0
        kick = 0.0
    }
}

// ---- the camera's matrices, in columns as the graphics card takes them ----

private fun perspective(tan: Double, aspect: Double, shiftX: Double, shiftY: Double): DoubleArray {
    val near = 0.1
    val far = 60.0
    // the shifts slide the picture over the screen without turning the camera
    return doubleArrayOf(tan / aspect, 0.0, 0.0, 0.0, 0.0, tan, 0.0, 0.0, -shiftX, -shiftY, (far + near) / (near - far), -1.0, 0.0, 0.0, 2 * far * near / (near - far), 0.0)
}

internal fun multiply(a: DoubleArray, b: DoubleArray): DoubleArray = DoubleArray(16) { i ->
    val c = i / 4
    val r = i % 4
    a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
}

private fun lookAt(eye: DoubleArray, to: DoubleArray): DoubleArray {
    var z = DoubleArray(3) { eye[it] - to[it] }
    val far = sqrt(z.sumOf { it * it })
    z = DoubleArray(3) { z[it] / far }
    var x = doubleArrayOf(z[2], 0.0, -z[0])
    val wide = hypot(x[0], x[2])
    x = DoubleArray(3) { x[it] / wide }
    val y = doubleArrayOf(z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0])
    fun along(a: DoubleArray) = -(a[0] * eye[0] + a[1] * eye[1] + a[2] * eye[2])
    return doubleArrayOf(x[0], y[0], z[0], 0.0, x[1], y[1], z[1], 0.0, x[2], y[2], z[2], 0.0, along(x), along(y), along(z), 1.0)
}

internal fun invert(m: DoubleArray): DoubleArray {
    // Gauss with the identity beside it: slow for a shader, plenty for once a frame
    val a = Array(4) { r -> DoubleArray(8) { c -> if (c < 4) m[c * 4 + r] else if (c - 4 == r) 1.0 else 0.0 } }
    for (c in 0 until 4) {
        var pivot = c
        for (r in c + 1 until 4) if (abs(a[r][c]) > abs(a[pivot][c])) pivot = r
        val row = a[c]
        a[c] = a[pivot]
        a[pivot] = row
        val by = a[c][c]
        for (k in 0 until 8) a[c][k] /= by
        for (r in 0 until 4) if (r != c) {
            val f = a[r][c]
            for (k in 0 until 8) a[r][k] -= f * a[c][k]
        }
    }
    return DoubleArray(16) { a[it % 4][4 + it / 4] }
}

private fun smooth(a: Double, b: Double, v: Double) = eased(along(v, a, b))

// ---- what's on the lake ----

/** a place on the screen, in dp */
data class LakeSpot(val x: Double, val y: Double, val width: Double, val height: Double) {
    fun toward(to: LakeSpot, t: Double) = LakeSpot(blend(x, to.x, t), blend(y, to.y, t), blend(width, to.width, t), blend(height, to.height, t))
}

/** a cover on the lake */
class LakePiece internal constructor(val key: String) {
    internal class Spring(var value: Double = 0.0) {
        var target = value
        var speed = 0.0

        fun set(v: Double) {
            value = v
            target = v
            speed = 0.0
        }
    }

    internal val at = Array(PARTS) { Spring() }
    internal var wait = 0.0

    val x get() = at[X].value
    val y get() = at[Y].value
    val yaw get() = at[YAW].value
    val size get() = at[SIZE].value
    val light get() = at[LIGHT].value
    val alpha get() = at[ALPHA].value
    /** how much water is round it */
    val rim get() = at[RIM].value
    /** how much of its picture has come in */
    val picture get() = at[PICTURE].value

    internal companion object {
        const val X = 0
        const val Y = 1
        const val YAW = 2
        const val SIZE = 3
        const val LIGHT = 4
        const val ALPHA = 5
        const val RIM = 6
        const val PICTURE = 7
        const val PARTS = 8
    }
}

/** a drop thrown up out of the lake */
class LakeDrop {
    var x = 0.0
        internal set
    var y = 0.0
        internal set
    var z = 0.0
        internal set
    /** its radius; 0 when it isn't there */
    var r = 0.0
        internal set
    var water = false
        internal set
    internal var vx = 0.0
    internal var vy = 0.0
    internal var vz = 0.0
}

/** giant letters standing in the lake */
class LakeWords internal constructor(val text: String) {
    internal val y = LiquidSpring(SUNK, 70.0, 15.0)
    internal val a = LiquidSpring(0.0, 60.0, 15.0)
    val rise get() = y.value
    val alpha get() = clamp01(a.value)

    internal companion object { const val SUNK = -1.7 }
}

class LakeScene(private val random: Random = Random.Default) {
    /** the screen, in dp */
    var width = 400.0
        private set
    var height = 800.0
        private set
    /** only this much of the screen's top is in sight, in dp; the lake lies in that part when nothing stands on it */
    var clip = 0.0
    /** where on the screen giant letters stand on the lake, in dp, while there's no cover; 0 leaves it to [clip] */
    var foot = 0.0

    private var playing: String? = null
    /** where the cover stands, null while there's no place for it, and how far it's out of the lava */
    private var spot: LakeSpot? = null
    private var rise = 1.0
    /** seconds since the scene opened, for looser springs on the way */
    private var since = 9.0
    var risen = false
        private set

    var time = 0.0
        private set
    /** 1 while the waves run, slowing to 0 to rest */
    private val flow = LiquidSpring(1.0, 6.0, 5.0)
    var swell = 0.0
        private set
    /** x, z, age and strength of each ring */
    val rings = FloatArray(RINGS * 4) { if (it % 4 == 2) 99f else 0f }
    private var nextRing = 0
    val drops = List(DROPS) { LakeDrop() }
    private val swayX = LiquidSpring(0.0, 40.0, 13.0)
    private val swayY = LiquidSpring(0.0, 40.0, 13.0)
    /** how far the picture slides up or down, so the cover's foot is where its place says */
    private val slide = LiquidSpring(0.0, 420.0, 36.0)
    /** where the light over the lake comes from, across the screen */
    private val glow = LiquidSpring(0.0, 60.0, 15.0)
    private val rooms = DoubleArray(6) { if (it % 3 == 2) 0.14 else 0.1 }
    private val wanted = rooms.copyOf()

    private val pieces = LinkedHashMap<String, LakePiece>()
    /** the covers there are, the oldest first */
    val shown: Collection<LakePiece> get() = pieces.values
    /** the cover that's playing, once it's there */
    val front: LakePiece? get() = spot?.let { playing?.let(pieces::get) }

    private var words = emptyList<LakeWords>()
    val letters: List<LakeWords> get() = words

    /** the camera, after [look] */
    var view = DoubleArray(16)
        private set
    var inverse = DoubleArray(16)
        private set
    val eye = doubleArrayOf(0.0, EYE_Y, EYE_Z)

    /** one over the tangent of half the camera's angle. A tall screen opens it wider, or the lake would be seen through a slot */
    private val tan: Double get() = min(1 / tan(FOV / 2), (width / height) / NARROWEST)
    private val across: Double get() = width / height / tan
    /** how high the horizon stands over the middle of a screen that hasn't slid; 1 is its top */
    private val horizon: Double get() = (EYE_Y - LOOK_Y) / EYE_Z * tan

    fun resize(width: Double, height: Double) {
        this.width = max(1.0, width)
        this.height = max(1.0, height)
    }

    /** the song that's playing, standing in water wherever its place is */
    fun play(key: String?) {
        val changed = key != playing
        playing = key
        if (changed && key != null && risen) later(0.24) {
            val x = spot?.let { place(it).x } ?: 0.0
            ripple(x, 1.0, 1.0)
            splash(x, 0.9, 7, 1.25)
        }
    }

    /** where the cover stands, or null for nowhere; [rise] is how far it's out of the lava, 0 to 1 */
    fun stand(spot: LakeSpot?, rise: Double = 1.0) {
        this.spot = spot
        this.rise = clamp01(rise)
    }

    /** lets the cover up out of the lava, once the screen has opened */
    fun open() {
        if (risen) return
        risen = true
        since = 0.0
    }

    /** puts words up in giant letters standing in the lake; "" lets them sink */
    fun say(text: String) {
        if (words.lastOrNull { it.a.target > 0 }?.text.orEmpty() == text) return
        for (old in words) {
            old.y.target = LakeWords.SUNK
            old.a.target = 0.0
        }
        if (text.isEmpty()) return
        words = words + LakeWords(text).apply {
            y.target = 0.0
            a.target = 1.0
        }
        ripple(0.0, 0.1, 1.0)
        splash(0.0, 0.4, 9, 1.35)
    }

    /** the light in the room: two colours of the playing cover, 0 to 1 each */
    fun light(colours: DoubleArray) {
        colours.copyInto(wanted)
    }

    fun roomAt(i: Int): Float = rooms[i].toFloat()

    fun ripple(x: Double, z: Double, strength: Double) {
        rings[nextRing * 4] = x.toFloat()
        rings[nextRing * 4 + 1] = z.toFloat()
        rings[nextRing * 4 + 2] = 0f
        rings[nextRing * 4 + 3] = strength.toFloat()
        nextRing = (nextRing + 1) % RINGS
    }

    /** throws drops up out of the lake: lava, and every third one clear water */
    fun splash(x: Double, z: Double, count: Int, power: Double) {
        var left = count
        for (d in drops) {
            if (left <= 0) return
            if (d.r > 0) continue
            left--
            val turn = random.nextDouble() * PI * 2
            d.x = x + cos(turn) * 0.5
            d.z = z + sin(turn) * 0.35
            d.y = 0.01
            d.vx = cos(turn) * 0.55
            d.vz = sin(turn) * 0.4
            d.vy = 1.7 * power * (0.6 + random.nextDouble() * 0.6)
            d.r = 0.03 + random.nextDouble() * 0.055
            d.water = left % 3 == 1
        }
    }

    /** a finger on the lake at a place on the screen, in dp: a ring runs out from there. False when that's above the horizon */
    fun touch(px: Double, py: Double): Boolean {
        val nx = px / width * 2 - 1
        val ny = 1 - py / height * 2
        val a = unproject(nx, ny, -1.0)
        val b = unproject(nx, ny, 1.0)
        val dy = b[1] - a[1]
        if (dy >= -1e-4) return false
        val t = -a[1] / dy
        val x = a[0] + (b[0] - a[0]) * t
        val z = a[2] + (b[2] - a[2]) * t
        if (z < -14) return false
        ripple(x, z, 0.8)
        splash(x, z, 2, 0.7)
        return true
    }

    private fun unproject(x: Double, y: Double, z: Double): DoubleArray {
        val m = inverse
        val w = m[3] * x + m[7] * y + m[11] * z + m[15]
        return DoubleArray(3) { (m[it] * x + m[4 + it] * y + m[8 + it] * z + m[12 + it]) / w }
    }

    /** the music: how far the bass is up, and a kick that just landed */
    fun beat(swell: Double, kick: Double) {
        this.swell = swell
        if (kick <= 0 || !risen) return
        val x = spot?.let { place(it).x } ?: 0.0
        ripple(x, 0.75, 0.16 + kick * 0.34)
        if (kick > 0.72) splash(x, 0.9, 2, 0.6 + kick * 0.4)
    }

    /** sets the waves running, or lets them come to rest */
    fun run(on: Boolean) {
        flow.target = if (on) 1.0 else 0.0
    }

    /** leans the camera: -1 to 1 each way */
    fun sway(x: Double, y: Double) {
        swayX.target = x
        swayY.target = y
    }

    // ---- where things belong ----

    private class Place(val x: Double, val y: Double, val size: Double, val slide: Double)

    /** how high the surface at [z] is on a screen that hasn't slid; 1 is its top */
    private fun surface(z: Double): Double {
        val tilt = atan2(EYE_Y - LOOK_Y, EYE_Z)
        return (-EYE_Y * cos(tilt) + (EYE_Z - z) * sin(tilt)) / away(z) * tan
    }

    /** how far the surface at [z] is from the camera, straight ahead */
    private fun away(z: Double): Double {
        val tilt = atan2(EYE_Y - LOOK_Y, EYE_Z)
        return (EYE_Z - z) * cos(tilt) + EYE_Y * sin(tilt)
    }

    /** where the cover goes, so it fills [spot] and stands just over the lava */
    private fun place(spot: LakeSpot): Place {
        val depth = away(DEEP)
        val under = 1 - (spot.y + spot.height * 1.045) / height * 2
        val size = spot.height / width * 2 * depth * across * 0.985
        return Place(((spot.x + spot.width / 2) / width * 2 - 1) * depth * across, size / 2 + size * 0.05, size, under - surface(DEEP))
    }

    // ---- moving ----

    private class Later(var left: Double, val act: () -> Unit)

    private val waiting = ArrayList<Later>()

    private fun later(seconds: Double, act: () -> Unit) {
        waiting += Later(seconds, act)
    }

    private fun aim(p: LakePiece) {
        fun to(part: Int, value: Double) { p.at[part].target = value }
        val spot = spot
        if (!risen) {
            to(LakePiece.Y, LakeWords.SUNK)
            to(LakePiece.ALPHA, 0.0)
        } else if (p.key == playing && spot != null) {
            val place = place(spot)
            val size = place.size * (1 + swell * 0.01)
            val stands = place.y + sin(time * 0.8) * 0.012
            to(LakePiece.X, place.x)
            to(LakePiece.Y, blend(-size * 0.74, stands, rise))
            to(LakePiece.YAW, swayX.value * 0.08)
            to(LakePiece.SIZE, size)
            to(LakePiece.LIGHT, 1.03)
            to(LakePiece.ALPHA, 1.0)
            to(LakePiece.RIM, 1.0)
        } else {
            to(LakePiece.Y, -p.size * 0.74)
            to(LakePiece.LIGHT, 0.25)
            to(LakePiece.RIM, 0.0)
            to(LakePiece.ALPHA, if (p.y < -p.size * 0.6) 0.0 else 1.0)
        }
    }

    private fun populate() {
        val key = playing
        val here = spot
        if (key != null && here != null && key !in pieces) {
            val place = place(here)
            pieces[key] = LakePiece(key).apply {
                at[LakePiece.X].set(place.x)
                at[LakePiece.Y].set(-place.size * 0.74)
                at[LakePiece.SIZE].set(place.size)
                at[LakePiece.LIGHT].set(0.2)
                at[LakePiece.ALPHA].set(1.0)
                wait = 0.12
            }
        }
        pieces.values.removeAll { p -> (p.key != key || here == null) && p.alpha < 0.02 && (p.at[LakePiece.ALPHA].target == 0.0 || p.y < -0.4) }
    }

    /** [arrived] says whether a cover's picture is there to be drawn */
    fun step(dt: Double, arrived: (String) -> Boolean) {
        time += dt * flow.value
        since += dt
        if (waiting.isNotEmpty()) {
            for (w in waiting) w.left -= dt
            val due = waiting.filter { it.left <= 0 }
            waiting.removeAll(due)
            for (w in due) w.act()
        }
        populate()
        for (i in 0 until RINGS) {
            if (rings[i * 4 + 2] < 9) rings[i * 4 + 2] += dt.toFloat()
            if (rings[i * 4 + 2] > 5) rings[i * 4 + 3] = 0f
        }
        for (d in drops) {
            if (d.r <= 0) continue
            d.vy -= 4.4 * dt
            d.x += d.vx * dt
            d.y += d.vy * dt
            d.z += d.vz * dt
            if (d.y < -d.r) {
                ripple(d.x, d.z, 0.22 + d.r * 2)
                d.r = 0.0
            }
        }
        val melt = 1 - exp(-dt * 3)
        for (i in rooms.indices) rooms[i] += (wanted[i] - rooms[i]) * melt

        val here = spot
        val to = here?.let(::place)
        // with no cover to stand on it, the lake still lies in the part of the screen that's in sight
        slide.target = to?.slide ?: if (foot > 0) 1 - foot / height * 2 - surface(WORDS_DEEP) else if (clip > 0) 1 - clip * 0.84 / height - horizon else 0.0
        glow.target = if (here != null) (here.x + here.width / 2) / width * 2 - 1 else 0.0

        // loose as the screen opens, tight once it's there so the cover keeps up with its place
        val loose = since < 1.1
        val stiffness = if (loose) blend(70.0, 420.0, smooth(0.25, 1.1, since)) else 420.0
        val damping = 2 * sqrt(stiffness) * if (loose) 0.78 else 0.86
        for (p in pieces.values) {
            p.at[LakePiece.PICTURE].target = if (arrived(p.key)) 1.0 else 0.0
            p.wait -= dt
            if (p.wait <= 0) aim(p)
        }
        inSlices(dt) { h ->
            for (p in pieces.values) for (s in p.at) {
                s.speed += (stiffness * (s.target - s.value) - damping * s.speed) * h
                s.value += s.speed * h
            }
            flow.step(h)
            swayX.step(h)
            swayY.step(h)
            slide.step(h)
            glow.step(h)
            for (w in words) {
                w.y.step(h)
                w.a.step(h)
            }
        }
        if (words.any { it.a.target == 0.0 && it.a.value < 0.01 }) words = words.filterNot { it.a.target == 0.0 && it.a.value < 0.01 }
    }

    /** jumps to where everything belongs, as for a screen that has turned */
    fun settle() {
        for (p in pieces.values) {
            aim(p)
            for (s in p.at) s.set(s.target)
        }
        slide.set(slide.target)
        glow.set(glow.target)
    }

    /** only the slow waves are moving: nothing that would be missed at half the frames */
    val calm: Boolean
        get() = since >= 1.6 && drops.none { it.r > 0 } && slide.settled(0.004) && words.all { it.y.settled(0.01) } &&
            pieces.values.all { p -> p.wait <= 0 && MOVES.all { abs(p.at[it].target - p.at[it].value) < 0.02 } }

    /** nothing is moving any more: the last picture will do until something does */
    val still: Boolean
        get() {
            if (flow.value > 0.004 || since < 1.5 || waiting.isNotEmpty() || drops.any { it.r > 0 }) return false
            for (i in 0 until RINGS) if (rings[i * 4 + 3] > 0 && rings[i * 4 + 2] < 4) return false
            if (rooms.indices.any { abs(rooms[it] - wanted[it]) > 0.004 }) return false
            if (pieces.values.any { p -> p.wait > 0 || p.at.any { abs(it.target - it.value) >= 0.002 || abs(it.speed) >= 0.04 } }) return false
            return listOf(flow, swayX, swayY, slide, glow).all { it.settled(0.002) } && words.all { it.y.settled(0.002) && it.a.settled(0.002) }
        }

    // ---- looking at it ----

    /** where the light comes from, across the screen */
    val glowAt: Double get() = glow.value

    /** how wide round the cover's foot the lake runs hot */
    val hearth: Double get() = front?.let { max(0.0, it.size * 0.95 * clamp01((it.y + it.size * 0.5) / max(0.01, it.size))) } ?: 0.0

    /** puts the camera where it is now; [down] slides the whole picture down the screen, in dp */
    fun look(down: Double = 0.0, right: Double = 0.0) {
        eye[0] = swayX.value * 0.42
        eye[1] = EYE_Y + swayY.value * 0.16
        view = multiply(perspective(tan, width / height, right / width * 2, slide.value - down / height * 2), lookAt(eye, doubleArrayOf(0.0, LOOK_Y, 0.0)))
        inverse = invert(view)
    }

    companion object {
        const val RINGS = 10
        const val DROPS = 14
        /** how deep the cover stands */
        const val DEEP = 0.55
        /** and the letters, behind it */
        const val WORDS_DEEP = -0.6
        private const val FOV = 0.61
        /** a screen shows at least this much of the lake to each side, for every unit of distance */
        private const val NARROWEST = 0.23
        /** the camera, and the point it looks at */
        private const val EYE_Y = 1.28
        private const val EYE_Z = 6.0
        private const val LOOK_Y = 0.86
        private val MOVES = intArrayOf(LakePiece.X, LakePiece.Y, LakePiece.SIZE)
    }
}
