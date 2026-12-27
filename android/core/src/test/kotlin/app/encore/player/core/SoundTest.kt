package app.encore.player.core

import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The sound settings and processing, checked the way the iPhone app checks them.

private val flat = eqPresets[0].bands

class EqualizerTest {
    @Test fun `every preset has a full set of bands`() {
        for (preset in eqPresets) {
            assertEquals(eqFrequencies.size, preset.bands.size, preset.name)
            assertTrue(preset.bands.all { abs(it) <= EQ_MAX_DB }, preset.name)
        }
        assertEquals(eqPresets.size, eqPresets.map { it.name }.toSet().size)
    }

    @Test fun `flat when every band is at zero, and the preamp moves the whole range`() {
        for (db in eqResponse(flat, 0.0, logFrequencies(30))) assertEquals(0.0, db, 1e-6)
        for (db in eqResponse(flat, -3.0, listOf(50.0, 1000.0, 12000.0))) assertEquals(-3.0, db, 1e-6)
    }

    @Test fun `boosts around a raised band and leaves far frequencies alone`() {
        val r = eqResponse(flat.with(5, 6.0), 0.0, listOf(1000.0, 60.0, 15000.0))
        assertEquals(6.0, r[0], 0.5)
        assertTrue(abs(r[1]) < 0.5 && abs(r[2]) < 0.5)
    }

    @Test fun `shelves lift everything below the lowest band`() {
        val r = eqResponse(flat.with(0, 6.0), 0.0, listOf(20.0, 10000.0))
        assertTrue(r[0] > 5)
        assertTrue(abs(r[1]) < 0.2)
    }

    @Test fun `suggests a preamp that leaves room for boosts`() {
        assertEquals(-6.0, suggestedPreamp(eqPresets.first { it.name == "Bass boost" }.bands))
        assertEquals(0.0, suggestedPreamp(eqPresets.first { it.name == "Bass cut" }.bands))
        assertEquals(12.0, clampDb(13.0))
        assertEquals(2.5, clampDb(2.26))
        assertEquals(-12.0, clampDb(-40.0))
    }

    @Test fun `picking a preset turns it on and moving a band makes it custom`() {
        val rock = EqSettings.of(eqPresets.first { it.name == "Rock" })
        assertTrue(rock.enabled)
        assertEquals(-4.0, rock.preamp)
        val moved = rock.setting(3, 2.3)
        assertEquals("Custom", moved.preset)
        assertEquals(2.5, moved.bands[3])
        assertEquals(-4.0, moved.preamp)
        assertEquals(rock, rock.setting(99, 1.0))
        assertFalse(EqSettings.Flat.enabled)
    }

    @Test fun `the filters match their curve`() {
        val rate = 48_000.0
        val bank = FilterBank(10, 1)
        val bands = flat.with(5, 6.0)
        eqFilters(bands, rate).forEachIndexed(bank::set)
        var peak = 0.0
        for (n in 0 until rate.toInt()) {
            val y = bank.run(0, sin(2 * PI * 1000 * n / rate))
            if (n > rate / 2) peak = max(peak, abs(y))
        }
        assertEquals(dbToGain(eqResponse(bands, 0.0, listOf(1000.0), rate)[0]), peak, 0.01)
    }
}

private fun List<Double>.with(index: Int, value: Double) = toMutableList().also { it[index] = value }

class SoundSettingsTest {
    @Test fun `loud songs come down fully and quiet ones up a little`() {
        assertEquals(-7.3, levellingDb(7.3))
        assertEquals(4.0, levellingDb(-10.0))
        assertEquals(2.0, levellingDb(-2.0))
        assertEquals(0.0, levellingDb(null))
        assertEquals(-15.0, levellingDb(30.0))
        assertEquals(0.501, dbToGain(-6.0), 0.001)
    }

    @Test fun `presets and pure sound`() {
        var sound = SoundSettings()
        assertTrue(sound.isNormalSound)
        assertEquals("normal", sound.soundPreset?.id)
        assertFalse(sound.isShaped)
        assertEquals("As recorded", sound.summary)
        sound = sound.copy(speed = 0.8, reverb = 0.4)
        assertEquals("Slowed + reverb", sound.soundPreset?.name)
        assertTrue(sound.isShaped)
        sound = sound.copy(speed = 0.85)
        assertNull(sound.soundPreset)
        sound = sound.copy(pure = true)
        assertEquals(1.0, sound.playbackSpeed)
        assertFalse(sound.isShaped)
        sound = sound.copy(space = SpaceSettings(SpaceMode.Orbit))
        assertTrue(sound.isShaped)
        assertEquals("Pure sound · 8D, medium", sound.summary)
    }

    @Test fun `pure sound steps the equalizer, levelling and reverb aside but keeps karaoke and the space`() {
        val sound = SoundSettings(eq = EqSettings.of(eqPresets[1]), reverb = 0.5, space = SpaceSettings(SpaceMode.Orbit))
        var p = ChainParameters(sound, KaraokeVoice.Guide)
        assertTrue(p.eqOn && p.levelling)
        assertEquals(0.5, p.reverb)
        assertEquals(LIMITER_CEILING_DB, p.ceilingDb)
        p = ChainParameters(sound.copy(pure = true), KaraokeVoice.Guide)
        assertFalse(p.eqOn || p.levelling)
        assertEquals(0.0, p.reverb)
        assertEquals(KaraokeVoice.Guide, p.karaoke)
        assertEquals(SpaceMode.Orbit, p.space.mode)
        assertEquals(PURE_CEILING_DB, p.ceilingDb)
        assertFalse(ChainParameters(sound.copy(levelling = false), KaraokeVoice.Full).levelling)
    }

    @Test fun `old or broken saves keep what they can`() {
        val sound = SoundSettings.fromJson("""{"speed": 9, "reverb": 0.3, "eq": {"enabled": true, "preset": "Rock", "preamp": -4, "bands": [1, 2]}}""")
        assertEquals(2.0, sound.speed)
        assertEquals(0.3, sound.reverb)
        assertEquals(EqSettings.Flat, sound.eq)
        assertTrue(sound.levelling)
        assertEquals(SpaceSettings(SpaceMode.Orbit, OrbitSpeed.Fast), SoundSettings.fromJson("""{"space":{"mode":"8d","speed":"fast"}}""").space)
        assertEquals(SpaceSettings(), SoundSettings.fromJson("""{"space":{"mode":"9d","speed":"warp"}}""").space)
        assertEquals(SoundSettings(), SoundSettings.fromJson("not json"))
        assertEquals(SoundSettings(), SoundSettings.fromJson(null))
        val round = SoundSettings(keepPitch = true, eq = EqSettings.of(eqPresets[4]), space = SpaceSettings(SpaceMode.Both, OrbitSpeed.Slow), speed = 1.15)
        assertEquals(round, SoundSettings.fromJson(round.toJson()))
    }

    @Test fun `speed reads like the desktop`() {
        assertEquals("1×", formatSpeed(1.0))
        assertEquals("1.25×", formatSpeed(1.25))
        assertEquals("0.8×", formatSpeed(0.8))
        assertEquals("1.35×", formatSpeed(1.35))
    }

    @Test fun `the same made-up numbers as the desktop`() {
        val random = SeededRandom("vyse")
        val first = List(1000) { random.next() }
        assertTrue(first.all { it >= 0 && it < 1 })
        assertEquals(0.5, first.average(), 0.03)
        val again = SeededRandom("vyse")
        assertEquals(first, List(1000) { again.next() })
        assertNotEquals(first[0], SeededRandom("other").next())
    }
}

class PeakLimiterTest {
    private val rate = 48_000.0

    private fun run(limiter: PeakLimiter, left: DoubleArray, right: DoubleArray = left): Pair<DoubleArray, DoubleArray> {
        val l = DoubleArray(left.size)
        val r = DoubleArray(left.size)
        for (i in left.indices) {
            limiter.process(left[i], right[i])
            l[i] = limiter.outL
            r[i] = limiter.outR
        }
        return l to r
    }

    private fun sine(seconds: Double, amplitude: Double, hz: Double = 440.0) =
        DoubleArray((seconds * rate).toInt()) { amplitude * sin(2 * PI * hz * it / rate) }

    @Test fun `passes music under the ceiling through untouched, only delayed`() {
        val limiter = PeakLimiter(rate, 0.0)
        val input = sine(0.5, 0.9)
        val (out, _) = run(limiter, input)
        assertEquals(240, limiter.lookahead) // 5 ms at 48 kHz
        for (i in 240 until input.size) assertEquals(input[i - 240], out[i])
        assertEquals(0.0, limiter.takeReductionDb())
    }

    @Test fun `never lets a peak past the ceiling`() {
        val ceiling = dbToGain(-0.5)
        val limiter = PeakLimiter(rate, -0.5)
        val input = sine(1.0, 1.4, 97.0)
        for (at in listOf(3000, 3001, 20000, 33333)) input[at] = if (at % 2 == 1) -3.0 else 3.0
        val (l, r) = run(limiter, input)
        assertTrue(l.maxOf(::abs) <= ceiling * (1 + 1e-6))
        assertTrue(r.maxOf(::abs) <= ceiling * (1 + 1e-6))
        assertTrue(limiter.takeReductionDb() < -9)
    }

    @Test fun `links the channels so the stereo image stays`() {
        val (l, r) = run(PeakLimiter(rate, 0.0), sine(0.2, 2.0), sine(0.2, 0.5))
        for (i in 2000 until l.size step 97) if (abs(r[i]) > 1e-4) assertEquals(4.0, l[i] / r[i], 1e-3)
    }

    @Test fun `ramps down smoothly before a peak and back up slowly`() {
        val limiter = PeakLimiter(rate, 0.0, releaseMs = 150.0)
        val input = DoubleArray((3 * rate).toInt()) { 0.25 }
        input[24000] = 2.0
        val (out, _) = run(limiter, input)
        val late = limiter.lookahead
        val gain = DoubleArray(out.size) { if (it < late) 1.0 else out[it] / input[it - late] }
        val peak = 24000 + late
        assertEquals(1.0, gain[peak - late - 1])
        for (i in peak - late until peak + 2 * late) assertTrue(abs(gain[i + 1] - gain[i]) < 0.005)
        assertEquals(1.0, out[peak], 1e-5)
        assertTrue(gain[peak + 2400] < 0.95)
        assertTrue(gain[peak + 2400] > out[peak] / 2)
        for (i in peak + (2.2 * rate).toInt() until out.size) assertEquals(input[i - late], out[i])
    }

    @Test fun `can change its ceiling`() {
        val limiter = PeakLimiter(rate, 0.0)
        limiter.setCeiling(-6.0)
        val (loud, _) = run(limiter, sine(0.2, 0.9))
        assertTrue(loud.drop(2000).maxOf(::abs) <= dbToGain(-6.0) * (1 + 1e-6))
    }
}

class SoundChainTest {
    private val rate = 44_100.0

    private fun run(chain: SoundChain, left: FloatArray, right: FloatArray): Pair<FloatArray, FloatArray> {
        val l = left.copyOf()
        val r = right.copyOf()
        var at = 0
        while (at < l.size) {
            val n = min(1024, l.size - at)
            chain.process(l, r, n, at)
            at += n
        }
        return l to r
    }

    private fun tone(seconds: Double, amplitude: Double, hz: Double) =
        FloatArray((seconds * rate).toInt()) { (amplitude * sin(2 * PI * hz * it / rate)).toFloat() }

    private fun rms(x: FloatArray, from: Int = 0, to: Int = x.size): Double {
        var sum = 0.0
        for (i in from until to) sum += x[i].toDouble() * x[i]
        return sqrt(sum / (to - from))
    }

    /** how strong one frequency is in the second half of a sound (a single bin of a Fourier transform) */
    private fun amplitude(x: FloatArray, hz: Double): Double {
        var re = 0.0
        var im = 0.0
        val from = 22050
        for (n in from until x.size) {
            val phase = 2 * PI * hz * n / rate
            re += x[n] * cos(phase)
            im += x[n] * sin(phase)
        }
        return 2 * sqrt(re * re + im * im) / (x.size - from)
    }

    private fun controls(sound: SoundSettings = SoundSettings(), karaoke: KaraokeVoice = KaraokeVoice.Full) =
        SoundControls().also { it.parameters = ChainParameters(sound, karaoke) }

    @Test fun `the room comes back about as loud as it went in`() {
        val room = Reverb(rate)
        val random = SeededRandom("room")
        var input = 0.0
        var output = 0.0
        for (n in 0 until (rate * 3).toInt()) {
            val x = (random.next() - 0.5) * 0.4
            room.process(x, x)
            if (n > rate) {
                input += x * x
                output += room.outL * room.outL
            }
        }
        val ratio = sqrt(output / input)
        assertTrue(ratio > 0.4 && ratio < 1.6, "$ratio")
    }

    @Test fun `leaves music alone when nothing is on`() {
        val controls = SoundControls()
        val left = tone(0.5, 0.5, 440.0)
        val right = tone(0.5, 0.3, 660.0)
        val chain = SoundChain(rate, 2, controls)
        val (l, r) = run(chain, left, right)
        // only the limiter's look-ahead delay
        val late = chain.latencyFrames
        assertEquals(221, late)
        for (i in late until left.size step 31) {
            assertEquals(left[i - late], l[i])
            assertEquals(right[i - late], r[i])
        }
        assertTrue(controls.karaokeWidth.isNaN())
    }

    @Test fun `levelling and the equalizer change the level`() {
        var sound = SoundSettings()
        val controls = controls(sound)
        val chain = SoundChain(rate, 2, controls, songLevelDb = -6.0)
        val input = tone(1.0, 0.5, 1000.0)
        fun level(): Double = run(chain, input, input).let { rms(it.first, 22050) / rms(input, 22050) }
        assertEquals(dbToGain(-6.0), level(), 0.01)
        chain.takeLevels()

        // a band at 1 kHz up 6 dB with the preamp left at 0: the tone comes back up to where it was
        sound = sound.copy(eq = EqSettings(true, "Custom", 0.0, flat.with(5, 6.0)))
        controls.parameters = ChainParameters(sound, KaraokeVoice.Full)
        assertEquals(1.0, level(), 0.05)
        // the meter heard it
        assertTrue(chain.takeLevels())
        assertEquals(rms(input, 22050), chain.lastRms, 0.05)
        assertFalse(chain.takeLevels())

        // a new song's level glides in; levelling off leaves it alone
        chain.setSongLevel(0.0, songStarts = false)
        sound = sound.copy(eq = sound.eq.copy(enabled = false))
        controls.parameters = ChainParameters(sound, KaraokeVoice.Full)
        assertEquals(1.0, level(), 0.02)
        chain.setSongLevel(-6.0, songStarts = true)
        controls.parameters = ChainParameters(sound.copy(levelling = false), KaraokeVoice.Full)
        assertEquals(1.0, level(), 0.02)
    }

    @Test fun `the bass meter hears the bass`() {
        val chain = SoundChain(rate, 2, SoundControls())
        val low = tone(1.0, 0.5, 50.0)
        run(chain, low, low)
        chain.takeLevels()
        val bass = chain.lastBass
        val high = tone(1.0, 0.5, 3000.0)
        run(chain, high, high)
        chain.takeLevels()
        assertTrue(bass > 0.25)
        assertTrue(chain.lastBass < bass / 10)
    }

    @Test fun `karaoke takes out the middle and tells a mono recording apart`() {
        val controls = controls(karaoke = KaraokeVoice.None)
        // a "voice" in the middle at 1 kHz, and a guitar hard left at 500 Hz
        val voice = tone(1.0, 0.3, 1000.0)
        val guitar = tone(1.0, 0.3, 500.0)
        val (l, r) = run(SoundChain(rate, 2, controls), FloatArray(voice.size) { voice[it] + guitar[it] }, voice)
        // the voice is nearly gone from both sides, and the guitar stays
        assertTrue(amplitude(r, 1000.0) < 0.3 * 0.15)
        assertTrue(amplitude(l, 1000.0) < 0.3 * 0.15)
        assertTrue(amplitude(l, 500.0) > 0.15)
        assertTrue(controls.karaokeWidth > 0.1)
        // the same voice in both speakers: nothing to tell apart
        run(SoundChain(rate, 2, controls), voice, voice)
        assertTrue(controls.karaokeWidth < 0.04)
    }

    @Test fun `reverb leaves a tail after the music stops`() {
        val chain = SoundChain(rate, 2, controls(SoundSettings(reverb = 0.5)))
        val burst = tone(0.3, 0.5, 300.0).copyOf((1.3 * rate).toInt())
        val (l, r) = run(chain, burst, burst)
        val after = (0.6 * rate).toInt()
        assertTrue(rms(l, after, after + 4410) > 0.001)
        assertTrue(rms(r, after, after + 4410) > 0.001)
        // the two sides of the room differ, so it sounds wide
        assertNotEquals(l[after + 100], r[after + 100])
        assertTrue(l.maxOf(::abs) <= dbToGain(LIMITER_CEILING_DB) * 1.0001)
    }

    @Test fun `a mono song plays through one channel`() {
        val chain = SoundChain(rate, 1, controls(karaoke = KaraokeVoice.None), songLevelDb = -6.0)
        val samples = tone(0.5, 0.5, 440.0)
        chain.process(samples, samples, samples.size)
        assertEquals(dbToGain(-6.0), rms(samples, 11025) / sqrt(0.5) / 0.5, 0.02)
    }

    @Test fun `the meter gives the slice being heard`() {
        val meter = SoundMeter()
        assertNull(meter.read(1, 0))
        for (i in 0 until 600) meter.add(1, i * 20_000L, i / 600.0, 0.0)
        assertEquals(500 / 600.0, meter.read(1, 500 * 20_000L + 4_000)!!.rms, 1e-6)
        assertNull(meter.read(1, 30_000_000))
        // another song's sound isn't this one's
        assertNull(meter.read(2, 500 * 20_000L))
        // the oldest slices have made way
        assertNull(meter.read(1, 0))
    }
}
