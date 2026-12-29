package app.encore.player.core

import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

// What the sound settings do to the music, sample by sample on the audio thread, after the iPhone app's
// Sound.swift. Speed isn't here: it's done before the music gets this far.
//
//   level ─┬─ preamp ─ 10 EQ ─┬─┬─ karaoke ─┬─ space ─┬─ dry ────────────┬─ limiter ─ speakers
//          └─ (EQ off) ───────┘ └─ (off) ───┘         └─ reverb ─ wet ───┘
//
// The space is plain, Spatial Audio or 8D (Space.kt). With Pure sound on, songs reach the speakers
// untouched: no equalizer, levelling, reverb or speed change. Only the space, when one is chosen, and
// the limiter stay, and the limiter does nothing unless a sample would clip.
//
// Nothing here makes an object once the music is playing, so the collector never has a reason to stop it:
// work happens in arrays made beforehand, and pairs of numbers come back in fields.

/** the limiter's ceiling: a little headroom normally, and with Pure sound only enough to stop clipping */
const val LIMITER_CEILING_DB = -0.3
const val PURE_CEILING_DB = 0.0

/** What the processing needs, all at once: the settings with Pure sound's rules applied. */
data class ChainParameters(
    val eqOn: Boolean = false,
    val preampDb: Double = 0.0,
    val bands: List<Double> = eqPresets[0].bands,
    val reverb: Double = 0.0,
    /** each song moves by its own levelling gain while this is on */
    val levelling: Boolean = false,
    val karaoke: KaraokeVoice = KaraokeVoice.Full,
    val ceilingDb: Double = LIMITER_CEILING_DB,
    val space: SpaceSettings = SpaceSettings(),
) {
    constructor(sound: SoundSettings, karaoke: KaraokeVoice) : this(
        eqOn = sound.eq.enabled && !sound.pure,
        preampDb = sound.eq.preamp,
        bands = sound.eq.bands,
        reverb = if (sound.pure) 0.0 else sound.reverb,
        levelling = sound.levelling && !sound.pure,
        karaoke = karaoke,
        ceilingDb = if (sound.pure) PURE_CEILING_DB else LIMITER_CEILING_DB,
        space = sound.space,
    )
}

/**
 * The settings shared between the app and the audio thread. The app swaps in a whole new set, so the
 * audio thread only ever reads one finished object and never waits.
 */
class SoundControls {
    @Volatile
    var parameters = ChainParameters()

    /**
     * how much of the music is in the sides rather than the middle while karaoke is on: near 0 for a
     * mono recording, whose voice can't be taken out; NaN while karaoke is off or nothing sounds
     */
    @Volatile
    var karaokeWidth = Double.NaN
        internal set
}

/**
 * How loud the music comes out, all of it and below about 150 Hz, a slice at a time with the moment in
 * the song each slice belongs to. The audio thread works a moment ahead of the speakers, so whoever draws
 * the bass asks for the moment being heard.
 */
class SoundMeter {
    private val lock = ReentrantLock()
    private val songs = IntArray(SLOTS)
    private val at = LongArray(SLOTS)
    private val rms = FloatArray(SLOTS)
    private val bass = FloatArray(SLOTS)
    private var next = 0
    private var size = 0

    /** one slice of sound that starts at `us` in a song; dropped when someone is reading */
    fun add(song: Int, us: Long, loud: Double, low: Double) {
        if (!lock.tryLock()) return
        try {
            songs[next] = song
            at[next] = us
            rms[next] = loud.toFloat()
            bass[next] = low.toFloat()
            next = (next + 1) % SLOTS
            if (size < SLOTS) size++
        } finally {
            lock.unlock()
        }
    }

    /** the slice being heard at `us` in a song, or null when none is near; its two levels as RMS */
    fun read(song: Int, us: Long): Level? = lock.withLock {
        var best = -1
        var near = REACH
        for (back in 1..size) {
            val i = (next - back + SLOTS) % SLOTS
            if (songs[i] != song) continue
            val off = abs(at[i] - us)
            if (off < near) {
                near = off
                best = i
            }
        }
        if (best < 0) null else Level(rms[best].toDouble(), bass[best].toDouble())
    }

    data class Level(val rms: Double, val bass: Double)

    private companion object {
        /** about ten seconds of slices */
        const val SLOTS = 512
        const val REACH = 120_000L
    }
}

/** a chain of biquads for one or two channels */
internal class FilterBank(private val count: Int, private val channels: Int) {
    /** b0 b1 b2 a1 a2 for each filter */
    private val c = DoubleArray(count * 5).also { for (i in 0 until count) it[i * 5] = 1.0 }
    /** z1 z2 for each filter of each channel */
    private val z = DoubleArray(count * channels * 2)

    fun set(index: Int, f: Biquad) {
        val at = index * 5
        c[at] = f.b0
        c[at + 1] = f.b1
        c[at + 2] = f.b2
        c[at + 3] = f.a1
        c[at + 4] = f.a2
    }

    fun reset() = z.fill(0.0)

    /** one sample through every filter in turn (transposed direct form II) */
    fun run(channel: Int, input: Double): Double {
        var x = input
        var ci = 0
        var zi = channel * count * 2
        val c = c
        val z = z
        for (n in 0 until count) {
            val y = c[ci] * x + z[zi]
            z[zi] = c[ci + 1] * x - c[ci + 3] * y + z[zi + 1]
            z[zi + 1] = c[ci + 2] * x - c[ci + 4] * y
            x = y
            ci += 5
            zi += 2
        }
        return x
    }
}

/**
 * A big, soft room: eight damped combs and four allpasses per side (the Freeverb design), after a
 * short pre-delay, darker as it dies away. The desktop convolves with made-up hall noise; this
 * sounds alike and costs far less on a phone.
 */
internal class Reverb(sampleRate: Double) {
    // lines 0..<16 are the combs (8 a side), 16..<24 the allpasses (4 a side), 24 the pre-delay
    private val starts = IntArray(LINES)
    private val sizes = IntArray(LINES)
    private val cursors = IntArray(LINES)
    /** each comb's damping memory */
    private val stores = DoubleArray(16)
    private val memory: DoubleArray

    /** the room's answer to the last sample */
    var outL = 0.0
        private set
    var outR = 0.0
        private set

    init {
        val scale = sampleRate / 44_100
        val lengths = ArrayList<Int>()
        for (side in 0..1) COMBS.mapTo(lengths) { max(1, Math.round((it + side * SPREAD) * scale).toInt()) }
        for (side in 0..1) ALLPASSES.mapTo(lengths) { max(1, Math.round((it + side * SPREAD) * scale).toInt()) }
        // 25 ms before the room answers
        lengths += max(1, (sampleRate * 0.025).toInt())
        var at = 0
        lengths.forEachIndexed { i, length ->
            starts[i] = at
            sizes[i] = length
            at += length
        }
        memory = DoubleArray(at)
    }

    fun reset() {
        memory.fill(0.0)
        stores.fill(0.0)
    }

    private fun step(line: Int) {
        val next = cursors[line] + 1
        cursors[line] = if (next == sizes[line]) 0 else next
    }

    /** the room's answer to one stereo sample, in outL and outR */
    fun process(left: Double, right: Double) {
        val memory = memory
        // the room hears both speakers at once, a moment late
        val preAt = starts[24] + cursors[24]
        val late = memory[preAt]
        memory[preAt] = (left + right) * INPUT_GAIN
        step(24)
        for (side in 0..1) {
            var sum = 0.0
            for (line in side * 8 until side * 8 + 8) {
                val at = starts[line] + cursors[line]
                val o = memory[at]
                val store = o * (1 - DAMP) + stores[line] * DAMP
                stores[line] = store
                memory[at] = late + store * FEEDBACK
                step(line)
                sum += o
            }
            for (line in 16 + side * 4 until 20 + side * 4) {
                val at = starts[line] + cursors[line]
                val held = memory[at]
                memory[at] = sum + held * 0.5
                step(line)
                sum = held - sum
            }
            if (side == 0) outL = sum else outR = sum
        }
    }

    private companion object {
        val COMBS = intArrayOf(1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617)
        val ALLPASSES = intArrayOf(556, 441, 341, 225)
        const val LINES = 25
        /** the right side's lines are a little longer, so the two sides differ and the room sounds wide */
        const val SPREAD = 23
        /** how much of each pass through a comb is kept: a tail of about three seconds */
        const val FEEDBACK = 0.92
        /** how much each pass loses of its top, so the tail gets darker as it fades */
        const val DAMP = 0.3
        /** what goes into the room, set so it comes back about as loud as it went in */
        const val INPUT_GAIN = 0.018
    }
}

/**
 * A look-ahead peak limiter (the desktop's audio/limiter.ts): it keeps the music under a ceiling
 * without touching anything already under it. The sound is delayed a few milliseconds so it sees a
 * peak coming and lowers the volume smoothly before it arrives, then lets it back up gently.
 */
class PeakLimiter(sampleRate: Double, ceilingDb: Double, lookaheadMs: Double = 5.0, releaseMs: Double = 150.0) {
    /** samples of look-ahead */
    val lookahead = max(1, Math.round(lookaheadMs / 1000 * sampleRate).toInt())
    private var ceiling = dbToGain(ceilingDb)
    private val releaseCoef = 1 - exp(-1 / (releaseMs / 1000 * sampleRate))
    private val delay = DoubleArray(lookahead * 2)
    private var pos = 0
    private val size = lookahead + 2
    private val queueGain = DoubleArray(size) { 1.0 }
    private val queueAt = LongArray(size)
    // where the queue starts and ends, as places in its ring, and how many wait in it
    private var head = 0
    private var tail = 0
    private var waiting = 0
    private var count = 0L
    private val held = DoubleArray(lookahead) { 1.0 }
    private var heldSum = lookahead.toDouble()
    private var heldBelow = 0
    private var gain = 1.0
    private var lowest = 1.0

    /** the sample that came out last */
    var outL = 0.0
        private set
    var outR = 0.0
        private set

    fun setCeiling(db: Double) {
        ceiling = dbToGain(db)
    }

    /** the lowest gain applied since the last call, in dB (0 when nothing was limited) */
    fun takeReductionDb(): Double {
        val db = 20 * log10(lowest)
        lowest = 1.0
        return db
    }

    /** one stereo sample in; the sample from a look-ahead ago comes out, limited, in outL and outR */
    fun process(left: Double, right: Double) {
        val length = lookahead
        val peak = max(abs(left), abs(right))
        val need = if (peak > ceiling) ceiling / peak else 1.0

        // hold the smallest need of the last lookahead + 1 samples
        val at = count++
        while (waiting > 0) {
            val last = if (tail == 0) size - 1 else tail - 1
            if (queueGain[last] < need) break
            tail = last
            waiting--
        }
        queueGain[tail] = need
        queueAt[tail] = at
        tail = if (tail + 1 == size) 0 else tail + 1
        waiting++
        while (queueAt[head] < at - length) {
            head = if (head + 1 == size) 0 else head + 1
            waiting--
        }
        val hold = queueGain[head]

        // average the held gain over the look-ahead: a ramp that reaches the needed gain just as the peak comes out
        val old = held[pos]
        held[pos] = hold
        heldSum += hold - old
        heldBelow += (if (hold < 1) 1 else 0) - (if (old < 1) 1 else 0)
        val target = if (heldBelow == 0) {
            heldSum = length.toDouble()
            1.0
        } else {
            heldSum / length
        }

        // down at once (the ramp already makes that smooth), back up slowly
        if (target <= gain) {
            gain = target
        } else {
            gain += (target - gain) * releaseCoef
            if (target == 1.0 && gain > 0.999999) gain = 1.0
        }
        if (gain < lowest) lowest = gain

        val l = delay[pos * 2]
        val r = delay[pos * 2 + 1]
        delay[pos * 2] = left
        delay[pos * 2 + 1] = right
        pos = if (pos + 1 == length) 0 else pos + 1
        outL = l * gain
        outR = r * gain
    }
}

/** a value that glides to its target, so a change never clicks; `seconds` is the time constant, as in Web Audio's setTargetAtTime */
internal class Glide(start: Double, seconds: Double, private val sampleRate: Double) {
    var value = start
        private set
    var target = start
    private val usual = 1 - exp(-1 / (seconds * sampleRate))
    private var rate = usual

    fun jump() {
        value = target
    }

    /** gets to where it's going sooner than usual, this once */
    fun hurry(seconds: Double) {
        rate = 1 - exp(-1 / (seconds * sampleRate))
    }

    fun next(): Double {
        val to = target
        if (value != to) {
            value += (to - value) * rate
            if (abs(to - value) < 1e-7) {
                value = to
                rate = usual
            }
        }
        return value
    }
}

/** works out Spatial Audio's and 8D's rooms for a sample rate, which takes a moment: a chain places nothing until they're there */
fun warmRooms(sampleRate: Double) {
    Room.rooms(sampleRate)
}

/**
 * The sound of the playing music, one buffer at a time, on the audio thread. It reads the shared
 * controls at the start of each buffer and glides every level to its new value.
 */
class SoundChain(val sampleRate: Double, channels: Int, private val controls: SoundControls, songLevelDb: Double = 0.0) {
    val channels = channels.coerceIn(1, 2)

    /** how many dB levelling moves the song coming in, when levelling is on */
    var songLevelDb = songLevelDb
        private set

    /**
     * a new level for the song coming in: at the start of a song it's there at once, near enough; found out while it plays
     * ([slowly]), it moves too gently to be noticed
     */
    fun setSongLevel(db: Double, songStarts: Boolean, slowly: Boolean = false) {
        if (songLevelDb == db) return
        songLevelDb = db
        level.target = if (applied.levelling) dbToGain(db) else 1.0
        if (songStarts) level.hurry(0.008) else if (slowly) level.hurry(1.6)
    }

    /** what levelling does to a song that's moved by so many dB, as things are now */
    fun gainOf(songLevelDb: Double): Double = if (applied.levelling) dbToGain(songLevelDb) else 1.0

    /** the parameters the chain is working to right now */
    private var applied = controls.parameters
    private var shapingBands: List<Double>? = null

    private val eq = FilterBank(eqFrequencies.size, 2)
    private val preamp = Glide(1.0, 0.03, sampleRate)
    private val eqMix = Glide(0.0, 0.03, sampleRate)
    private val level = Glide(1.0, 0.15, sampleRate)

    /** karaoke: the middle's bass (two low passes) and its very top, and the way back in */
    private val karaokeLow = FilterBank(2, 1).also {
        val low = Biquad.of(FilterKind.LowPass, 170.0, q = flatQ, sampleRate = sampleRate)
        it.set(0, low)
        it.set(1, low)
    }
    private val karaokeHigh = FilterBank(1, 1).also { it.set(0, Biquad.of(FilterKind.HighPass, 9000.0, q = flatQ, sampleRate = sampleRate)) }
    private val karaokeMix = Glide(0.0, 0.04, sampleRate)
    private val bleed = Glide(KaraokeVoice.None.bleed, 0.08, sampleRate)

    /**
     * Spatial Audio and 8D, made when first wanted: null until then, while their rooms aren't ready (`warmRooms`),
     * and for a mono file, whose one channel leaves nowhere to put them
     */
    private var space: SpaceStage? = null
    /** a stretch of the music on its way through the chain */
    private val midL = DoubleArray(SpaceStage.MOST)
    private val midR = DoubleArray(SpaceStage.MOST)

    private val reverb = Reverb(sampleRate)
    private val wet = Glide(0.0, 0.05, sampleRate)
    private val dry = Glide(1.0, 0.05, sampleRate)
    private var reverbRunning = false

    private val limiter = PeakLimiter(sampleRate, LIMITER_CEILING_DB)

    /** the sound that has come in but not gone out yet, held by the limiter */
    val latencyFrames get() = limiter.lookahead

    /** the bass meter: a gentle low pass at about 150 Hz, twice over */
    private var bassLow1 = 0.0
    private var bassLow2 = 0.0
    private val bassCoef = 1 - exp(-2 * PI * 150 / sampleRate)
    /** output power since takeLevels, all of it and the bass */
    private var power = 0.0
    private var bassPower = 0.0
    private var measured = 0

    var lastRms = 0.0
        private set
    var lastBass = 0.0
        private set

    init {
        // a song that starts with a space on starts in it
        if (this.channels == 2 && applied.space.mode != SpaceMode.Off && Room.ready(sampleRate)) space = SpaceStage(sampleRate, applied.space)
        apply(applied)
        for (glide in listOf(preamp, eqMix, level, karaokeMix, bleed, wet, dry)) glide.jump()
    }

    private fun apply(p: ChainParameters) {
        if (p.bands != shapingBands) {
            eqFilters(p.bands, sampleRate).forEachIndexed(eq::set)
            shapingBands = p.bands
        }
        preamp.target = dbToGain(p.preampDb)
        eqMix.target = if (p.eqOn) 1.0 else 0.0
        level.target = if (p.levelling) dbToGain(songLevelDb) else 1.0
        val removing = p.karaoke != KaraokeVoice.Full
        karaokeMix.target = if (removing) 1.0 else 0.0
        if (removing) bleed.target = p.karaoke.bleed
        // the dry signal dips a little as the room fills in, so turning it up doesn't just make it louder
        wet.target = p.reverb * 1.1
        dry.target = 1 - p.reverb * 0.45
        limiter.setCeiling(p.ceilingDb)
        space?.set(p.space)
        applied = p
    }

    /** how loud it came out since the last call, in lastRms and lastBass; false when nothing played */
    fun takeLevels(): Boolean {
        if (measured == 0) return false
        lastRms = sqrt(power / measured)
        lastBass = sqrt(bassPower / measured)
        power = 0.0
        bassPower = 0.0
        measured = 0
        return true
    }

    /** processes `frames` frames in place, from `from` on; `right` is left alone for a mono song */
    fun process(left: FloatArray, right: FloatArray, frames: Int, from: Int = 0) {
        val now = controls.parameters
        if (now !== applied) apply(now)
        val stereo = channels == 2
        if (stereo && space == null && now.space.mode != SpaceMode.Off && Room.ready(sampleRate)) {
            space = SpaceStage(sampleRate, SpaceSettings(SpaceMode.Off, now.space.speed)).also { it.set(now.space) }
        }
        val eqActive = eqMix.target > 0 || eqMix.value > 0
        val karaokeActive = stereo && (karaokeMix.target > 0 || karaokeMix.value > 0)
        val reverbWanted = wet.target > 0 || wet.value > 1e-5
        if (reverbWanted != reverbRunning) {
            // off, the room empties so it starts clean next time
            if (!reverbWanted) reverb.reset()
            reverbRunning = reverbWanted
        }
        if (!eqActive) eq.reset()
        if (!karaokeActive) {
            karaokeLow.reset()
            karaokeHigh.reset()
        }
        val roomOn = reverbRunning
        val space = space
        val placed = space != null && space.active
        val midL = midL
        val midR = midR
        val coef = bassCoef
        var midEnergy = 0.0
        var sideEnergy = 0.0
        var loud = 0.0
        var low = 0.0
        var low1 = bassLow1
        var low2 = bassLow2

        // a stretch at a time: as far as the space, through it when it's on, and the rest
        var done = 0
        while (done < frames) {
            val count = min(SpaceStage.MOST, frames - done)
            val base = from + done
            for (i in 0 until count) {
                val gain = level.next()
                midL[i] = left[base + i] * gain
                midR[i] = if (stereo) right[base + i] * gain else midL[i]
            }

            if (eqActive) {
                for (i in 0 until count) {
                    val mix = eqMix.next()
                    val pre = preamp.next()
                    val l = midL[i]
                    val r = midR[i]
                    val el = eq.run(0, l * pre)
                    val er = if (stereo) eq.run(1, r * pre) else el
                    midL[i] = l + (el - l) * mix
                    midR[i] = r + (er - r) * mix
                }
            }

            if (karaokeActive) {
                for (i in 0 until count) {
                    val mix = karaokeMix.next()
                    val trace = bleed.next()
                    val l = midL[i]
                    val r = midR[i]
                    val mid = (l + r) * 0.5
                    val side = (l - r) * 0.5
                    // of the middle, the bass and the very top stay, and a trace of the rest
                    val keep = karaokeLow.run(0, mid) * 0.8 + karaokeHigh.run(0, mid) * 0.8 + mid * trace
                    // taking the middle out leaves it quieter; the limiter catches any peak this makes
                    midL[i] = l + ((keep + side) * 1.4 - l) * mix
                    midR[i] = r + ((keep - side) * 1.4 - r) * mix
                    midEnergy += mid * mid
                    sideEnergy += side * side
                }
            }

            if (placed) space.process(midL, midR, count)

            for (i in 0 until count) {
                var l = midL[i]
                var r = midR[i]
                val w = wet.next()
                val d = dry.next()
                if (roomOn) {
                    reverb.process(l, r)
                    l = l * d + reverb.outL * w
                    r = r * d + reverb.outR * w
                } else if (d != 1.0) {
                    l *= d
                    r *= d
                }
                limiter.process(l, r)
                val ol = limiter.outL
                val or = limiter.outR
                left[base + i] = ol.toFloat()
                if (stereo) right[base + i] = or.toFloat()
                val mono = (ol + or) * 0.5
                loud += mono * mono
                low1 += (mono - low1) * coef
                low2 += (low1 - low2) * coef
                low += low2 * low2
            }
            done += count
        }
        bassLow1 = if (low1.isFinite()) low1 else 0.0
        bassLow2 = if (low2.isFinite()) low2 else 0.0
        power += loud
        bassPower += low
        measured += frames

        controls.karaokeWidth = if (karaokeActive && frames > 0) {
            val mid = sqrt(midEnergy / frames)
            if (mid < 0.003) Double.NaN else sqrt(sideEnergy / frames) / mid
        } else {
            Double.NaN
        }
    }
}
