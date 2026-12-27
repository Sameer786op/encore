package app.encore.player.core

import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// Spatial Audio and 8D, checked the way the desktop and the iPhone check them, and, when the desktop's own output
// is at hand, held against it.

private fun noise(count: Int, seed: String, level: Double = 0.5): DoubleArray {
    val random = SeededRandom(seed)
    return DoubleArray(count) { (random.next() * 2 - 1) * level }
}

/** a stage run over a stretch of sound in buffers of `buffer` frames; `then` switches part-way */
private fun through(stage: SpaceStage, left: DoubleArray, right: DoubleArray, buffer: Int = 512, then: Pair<Int, SpaceSettings>? = null): Pair<DoubleArray, DoubleArray> {
    val l = left.copyOf()
    val r = right.copyOf()
    val a = DoubleArray(buffer)
    val b = DoubleArray(buffer)
    var at = 0
    while (at < l.size) {
        if (then != null && at == then.first) stage.set(then.second)
        var n = min(buffer, l.size - at)
        if (then != null && at < then.first) n = min(n, then.first - at)
        l.copyInto(a, 0, at, at + n)
        r.copyInto(b, 0, at, at + n)
        stage.process(a, b, n)
        a.copyInto(l, at, 0, n)
        b.copyInto(r, at, 0, n)
        at += n
    }
    return l to r
}

private fun rms(x: DoubleArray, from: Int = 0, to: Int = x.size): Double {
    var sum = 0.0
    for (i in from until to) sum += x[i] * x[i]
    return sqrt(sum / max(1, to - from))
}

private fun db(x: Double) = 20 * log10(max(1e-12, x))
private fun steepest(x: DoubleArray) = (1 until x.size).maxOf { abs(x[it] - x[it - 1]) }

class SpaceTest {
    private val rate = 44_100.0

    @Test fun `leaves the sound as it is straight ahead and never lifts any part`() {
        for (ear in listOf(-1.0, 1.0)) {
            assertEquals(0.0, EarLaw.delay(0.0, ear), 0.0)
            assertEquals(0.0, EarLaw.levelDb(0.0, ear), 0.0)
            assertEquals(0.0, EarLaw.shelfDb(0.0, ear), 0.0)
            for (x in -20..20) assertTrue(EarLaw.levelDb(x / 20.0, ear) <= 0)
        }
        assertEquals(0.0, RearLaw.levelDb(1.0), 0.0)
        for (makeup in listOf(SpaceTuning.Speakers.MAKEUP, SpaceTuning.Turn.MAKEUP, SpaceTuning.Together.MAKEUP)) assertTrue(db(makeup) < 1.3)
    }

    @Test fun `hears a sound on the right first and brighter in the right ear`() {
        assertEquals(SpaceTuning.Turn.ITD, EarLaw.delay(1.0, -1.0), 1e-9)
        assertEquals(0.0, EarLaw.delay(1.0, 1.0), 0.0)
        assertEquals(-SpaceTuning.Turn.FAR_DB, EarLaw.levelDb(1.0, -1.0))
        assertEquals(-SpaceTuning.Turn.FAR_DARK_DB, EarLaw.shelfDb(1.0, -1.0))
        assertEquals(SpaceTuning.Turn.NEAR_BRIGHT_DB, EarLaw.shelfDb(1.0, 1.0))
    }

    @Test fun `the blocks give exactly what plain convolution gives`() {
        // echoes before the first block, across blocks, and a tail that ends part-way through one
        val left = DoubleArray(700)
        val right = DoubleArray(700)
        left[20] = 0.5
        right[97] = -0.4
        noise(560, "tail").forEachIndexed { i, v ->
            left[140 + i] = v
            right[140 + i] = v * v
        }
        val room = Room(left, right, 140, rate)
        assertEquals(128, room.block)
        assertEquals(2, room.earlyAt.size)
        val scale = 0.00125 / sqrt((left.sumOf { it * it } + right.sumOf { it * it }) / 1400)
        val l = noise(3000, "l")
        val r = noise(3000, "r")
        val gotL = DoubleArray(3000)
        val gotR = DoubleArray(3000)
        val convolver = Convolver(room)
        var at = 0
        // buffers of every size
        for (size in listOf(1, 77, 128, 500, 13, 900, 1381)) {
            val toL = DoubleArray(size)
            val toR = DoubleArray(size)
            convolver.add(l.copyOfRange(at, at + size), r.copyOfRange(at, at + size), 2.0, toL, toR, size)
            toL.copyInto(gotL, at)
            toR.copyInto(gotR, at)
            at += size
        }
        assertEquals(3000, at)
        for (n in 0 until 3000 step 7) {
            var wantL = 0.0
            var wantR = 0.0
            for (m in 0 until min(700, n + 1)) {
                wantL += left[m] * l[n - m]
                wantR += right[m] * r[n - m]
            }
            assertEquals(wantL * scale * 2, gotL[n], 1e-6)
            assertEquals(wantR * scale * 2, gotR[n], 1e-6)
        }
    }

    @Test fun `no echo is late at any sample rate`() {
        for (hz in listOf(22_050.0, 44_100.0, 48_000.0, 96_000.0)) {
            val rooms = Room.rooms(hz)
            assertTrue(rooms.small.block <= hz * 0.02)
            assertTrue(rooms.hall.block <= hz * 0.022)
        }
    }

    @Test fun `a buffer size never changes the sound`() {
        val l = noise(30_000, "a")
        val r = noise(30_000, "b")
        for (mode in listOf(SpaceMode.Spatial, SpaceMode.Orbit, SpaceMode.Both)) {
            val settings = SpaceSettings(mode, OrbitSpeed.Fast)
            val whole = through(SpaceStage(rate, settings), l, r, 512)
            val bits = through(SpaceStage(rate, settings), l, r, 137)
            assertContentEquals(whole.first, bits.first, mode.key)
            assertContentEquals(whole.second, bits.second, mode.key)
        }
    }

    @Test fun `the bass stays where it is and as loud`() {
        // 40 Hz comes out alike in both ears and within a decibel, wherever the song is
        val tone = DoubleArray(88_200) { sin(2 * PI * 40 * it / rate) * 0.5 }
        for (mode in listOf(SpaceMode.Spatial, SpaceMode.Orbit, SpaceMode.Both)) {
            val out = through(SpaceStage(rate, SpaceSettings(mode, OrbitSpeed.Fast)), tone, tone)
            for (side in listOf(out.first, out.second)) assertEquals(0.0, db(rms(side, 44_100) / rms(tone, 44_100)), 1.0, mode.key)
        }
    }

    @Test fun `the voice goes round to the right first`() {
        // a voice in the middle, 1 to 4 kHz, over one turn of 6 seconds
        val voice = DoubleArray((rate * 6).toInt()) { i -> listOf(1000.0, 2000.0, 4000.0).sumOf { sin(2 * PI * it * i / rate) } * 0.15 }
        val out = through(SpaceStage(rate, SpaceSettings(SpaceMode.Orbit, OrbitSpeed.Fast)), voice, voice)
        fun tilt(seconds: Double): Double {
            val from = ((seconds - 0.1) * rate).toInt()
            val to = ((seconds + 0.1) * rate).toInt()
            return db(rms(out.second, from, to) / rms(out.first, from, to))
        }
        assertEquals(0.0, tilt(0.12), 1.2)
        assertTrue(tilt(1.5) > 5)
        assertEquals(0.0, tilt(3.0), 0.8)
        assertTrue(tilt(4.5) < -5)
    }

    @Test fun `switching never clicks and off is exactly the song`() {
        val tone = DoubleArray(90_000) { sin(2 * PI * 300 * it / rate) * 0.4 }
        val stage = SpaceStage(rate)
        assertFalse(stage.active)
        val into = through(stage, tone, tone, then = 10_000 to SpaceSettings(SpaceMode.Both, OrbitSpeed.Medium))
        assertTrue(stage.active)
        assertContentEquals(tone.copyOf(10_000), into.first.copyOf(10_000))
        for (side in listOf(into.first, into.second)) assertTrue(steepest(side) < steepest(tone) * 1.5)
        // off again: once it has faded, the song itself, and nothing is worked out any more
        val away = through(stage, tone, tone, then = 0 to SpaceSettings())
        assertFalse(stage.active)
        assertContentEquals(tone.copyOfRange(20_000, tone.size), away.first.copyOfRange(20_000, tone.size))
    }

    @Test fun `the chain leaves a song alone with the space off and places it with pure sound on`() {
        warmRooms(rate)
        val l = noise(20_000, "x", 0.4).let { x -> FloatArray(x.size) { x[it].toFloat() } }
        val r = noise(20_000, "y", 0.4).let { x -> FloatArray(x.size) { x[it].toFloat() } }
        fun play(space: SpaceSettings, channels: Int = 2): FloatArray {
            val controls = SoundControls().also { it.parameters = ChainParameters(SoundSettings(pure = true, space = space), KaraokeVoice.Full) }
            val chain = SoundChain(rate, channels, controls)
            val a = l.copyOf()
            chain.process(a, r.copyOf(), a.size)
            return a
        }
        val late = 221 // the limiter's look-ahead
        val plain = play(SpaceSettings())
        assertContentEquals(l.copyOf(l.size - late), plain.copyOfRange(late, plain.size))
        assertFalse(play(SpaceSettings(SpaceMode.Spatial)).contentEquals(plain))
        // a mono file has one channel, so it plays as it is
        assertContentEquals(plain, play(SpaceSettings(SpaceMode.Orbit), channels = 1))
    }

    /**
     * the desktop's own output for the same song, sample against sample. Made on the PC by
     * `bash ios/scripts/space-reference/make.sh`; set VYSE_SPACE to that folder.
     */
    @Test fun `sounds like the desktop`() {
        val folder = System.getenv("VYSE_SPACE")
        assumeTrue("set VYSE_SPACE to the folder with the desktop's output", folder != null)
        fun read(name: String): Pair<DoubleArray, DoubleArray> {
            val floats = ByteBuffer.wrap(File(folder, "$name.f32").readBytes()).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer()
            val half = floats.limit() / 2
            return DoubleArray(half) { floats[it].toDouble() } to DoubleArray(half) { floats[half + it].toDouble() }
        }
        data class Run(val name: String, val hz: Int, val mode: SpaceMode, val speed: OrbitSpeed)
        val runs = listOf(
            Run("spatial", 44_100, SpaceMode.Spatial, OrbitSpeed.Medium), Run("8d", 44_100, SpaceMode.Orbit, OrbitSpeed.Fast),
            Run("both", 44_100, SpaceMode.Both, OrbitSpeed.Fast), Run("switch", 44_100, SpaceMode.Orbit, OrbitSpeed.Fast),
            Run("spatial", 48_000, SpaceMode.Spatial, OrbitSpeed.Medium), Run("8d", 48_000, SpaceMode.Orbit, OrbitSpeed.Fast),
            Run("both", 48_000, SpaceMode.Both, OrbitSpeed.Slow),
        )
        for (run in runs) {
            val (l, r) = read("input-${run.hz}")
            val want = read("${run.name}-${run.hz}")
            val stage = SpaceStage(run.hz.toDouble(), SpaceSettings(SpaceMode.Off, run.speed), startLate = 0.01)
            stage.set(SpaceSettings(run.mode, run.speed))
            // Web Audio moves on in steps of 128 samples
            val change = (3.2 * run.hz).toInt() / 128 * 128
            val started = System.nanoTime()
            val got = through(stage, l, r, then = if (run.name == "switch") change to SpaceSettings(SpaceMode.Spatial, run.speed) else null)
            val took = (System.nanoTime() - started) / 1e9
            var worst = -200.0
            for ((a, b) in listOf(got.first to want.first, got.second to want.second)) {
                worst = max(worst, db(rms(DoubleArray(min(a.size, b.size)) { a[it] - b[it] }) / rms(b)))
            }
            println("SPACE %-8s %d: difference %.1f dB under the sound; %.2f%% of real time".format(run.name, run.hz, worst, took / (l.size / run.hz.toDouble()) * 100))
            assertTrue(worst < -50, "${run.name} ${run.hz}: $worst")
        }
    }
}
