package app.encore.player.core

import java.util.concurrent.ConcurrentHashMap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

// Spatial Audio and 8D, for headphones: the desktop's player/spatial.ts and the iPhone's Space.swift, sample for
// sample. One step in the sound chain (SoundChain.kt) between karaoke and the reverb, and both keep working with
// Pure sound on.
//
//   Spatial Audio  the song as from a pair of speakers in a small room instead of inside your head: each ear
//                  also hears the other speaker a moment later and darker, the way a head hears speakers,
//                  with the room's early reflections around it.
//   8D             the middle of the mix (voice, lead, drums: what's the same in both channels) goes round your
//                  head while the sides stay put. The far ear hears it a fraction of a millisecond later,
//                  quieter and darker, and from behind it's a little softer.
//   Both           8D's turning, heard through Spatial Audio's speakers and room.
//
// The bass goes past everything untouched, no part is ever made louder than it was, and the little makeup each
// mode has was measured on the desktop, so songs play about as loud as they come. The numbers here are the
// desktop's, which the user approved by ear: change them there first.

/** each mode's sound, the desktop's TUNING */
internal object SpaceTuning {
    object Speakers {
        const val BASS_HZ = 150.0
        const val CROSS_DELAY = 0.00022
        const val CROSS = 0.34
        const val CROSS_HZ = 480.0
        const val CROSS_LOW_HZ = 150.0
        const val DIRECT_LOW_DB = -1.6
        const val DIRECT_LOW_HZ = 330.0
        const val DIRECT_LOW_Q = 0.8
        const val WALL_DELAY = 0.012
        const val WALL = 0.25
        const val WALL_HZ = 6000.0
        const val ROOM = 0.14
        const val MAKEUP = 1.03
    }

    object Turn {
        const val BASS_HZ = 120.0
        const val ITD = 0.00065
        const val FAR_DB = 4.0
        const val NEAR_DB = 0.0
        const val SHADOW_HZ = 2500.0
        const val FAR_DARK_DB = 10.0
        const val NEAR_BRIGHT_DB = 1.5
        const val REAR_HZ = 4000.0
        const val REAR_DARK_DB = 4.0
        const val REAR_DIP_DB = 0.75
        const val SIDE_GAIN = 1.0
        const val ROOM = 0.1
        const val MAKEUP = 1.12
    }

    object Together {
        const val ROOM = 0.12
        const val MAKEUP = 1.15
    }

    /** the old way fades out as the new one fades in, over this long */
    const val SWITCH_SECONDS = 0.35
    /** a new speed glides in with this time constant */
    const val SPEED_SECONDS = 0.4
}

/**
 * How one ear hears 8D's moving sound when it is `right` of straight ahead (-1 full left, 1 full right): the far
 * ear waits, is quieter and darker; the near one a touch brighter. `ear` is -1 for the left ear, 1 for the right.
 */
internal object EarLaw {
    fun delay(right: Double, ear: Double): Double = SpaceTuning.Turn.ITD * max(0.0, -ear * right)

    fun levelDb(right: Double, ear: Double): Double =
        max(0.0, ear * right) * SpaceTuning.Turn.NEAR_DB - max(0.0, -ear * right) * SpaceTuning.Turn.FAR_DB

    fun shelfDb(right: Double, ear: Double): Double =
        max(0.0, ear * right) * SpaceTuning.Turn.NEAR_BRIGHT_DB - max(0.0, -ear * right) * SpaceTuning.Turn.FAR_DARK_DB
}

/** how 8D's moving sound changes with `ahead` (1 straight ahead, -1 behind): softer and darker behind */
internal object RearLaw {
    fun levelDb(ahead: Double): Double = -max(0.0, -ahead) * SpaceTuning.Turn.REAR_DIP_DB
    fun shelfDb(ahead: Double): Double = -max(0.0, -ahead) * SpaceTuning.Turn.REAR_DARK_DB
}

// ---- the rooms ----

/** A room's echoes and their spectrum in blocks. Made once for a sample rate and shared. */
internal class Room(left: DoubleArray, right: DoubleArray, quietFor: Int, sampleRate: Double) {
    /** samples in a block, a power of two; no echo comes sooner than this but the few in `early` */
    val block: Int
    val parts: Int
    /** echoes too early for the blocks: how many samples late, which channel, how loud */
    val earlyAt: IntArray
    val earlyChannel: IntArray
    val earlyGain: FloatArray
    /** each part's spectrum: left real, left imaginary, right real, right imaginary, `bins` of each */
    val spectra: FloatArray
    val bins: Int
    val fft: FFT

    init {
        val length = left.size
        // Web Audio's ConvolverNode brings every response to the same strength; this is its rule
        var power = 0.0
        for (v in left) power += v * v
        for (v in right) power += v * v
        val rms = max(0.000125, sqrt(power / (2 * max(1, length))))
        val scale = 0.00125 / rms * 44_100 / sampleRate

        var size = 64
        while (size * 2 <= min(quietFor, 2048)) size *= 2
        block = size
        bins = size + 1
        fft = FFT(size * 2)
        val at = ArrayList<Int>()
        val channels = ArrayList<Int>()
        val gains = ArrayList<Float>()
        for ((channel, side) in listOf(left, right).withIndex()) {
            for (i in 0 until min(size, length)) if (side[i] != 0.0) {
                at += i
                channels += channel
                gains += (side[i] * scale).toFloat()
            }
        }
        earlyAt = at.toIntArray()
        earlyChannel = channels.toIntArray()
        earlyGain = gains.toFloatArray()
        parts = max(1, (length - size + size - 1) / size)
        val stride = bins * 4
        spectra = FloatArray(parts * stride)
        val n = size * 2
        val re = FloatArray(n)
        val im = FloatArray(n)
        // the inverse transform adds up n numbers, so the 1/n goes in here
        val share = scale / n
        for (p in 0 until parts) {
            // a block late already, which is the time the blocks take
            val from = (p + 1) * size
            for (i in 0 until n) {
                val s = from + i
                val inside = i < size && s < length
                re[i] = if (inside) (left[s] * share).toFloat() else 0f
                im[i] = if (inside) (right[s] * share).toFloat() else 0f
            }
            fft.run(re, im, inverse = false)
            fft.unpack(re, im, spectra, p * stride)
        }
    }

    class Pair(val small: Room, val hall: Room)

    companion object {
        /** a small room: a few early reflections either side, then a short tail */
        private fun small(rate: Double): Room {
            val length = (rate * 0.45).toInt()
            val sides = arrayOf(DoubleArray(length), DoubleArray(length))
            val ms = doubleArrayOf(7.0, 11.0, 17.0, 23.0, 31.0, 41.0)
            val channel = intArrayOf(0, 1, 1, 0, 0, 1)
            val level = doubleArrayOf(0.5, 0.45, 0.32, 0.3, 0.2, 0.18)
            for (t in ms.indices) sides[channel[t]][(ms[t] / 1000 * rate).toInt()] += level[t]
            val start = (rate * 0.02).toInt()
            val random = SeededRandom(NOISE_SEED)
            for (side in sides) {
                var smoothed = 0.0
                for (i in start until length) {
                    val t = (i - start).toDouble() / (length - start)
                    smoothed += (random.next() * 2 - 1 - smoothed) * (0.7 - 0.5 * t)
                    side[i] += smoothed * 0.35 * (1 - t).pow(3)
                }
            }
            return Room(sides[0], sides[1], start, rate)
        }

        /** 8D's hall: brighter and shorter than the reverb's, so the song stays clear in it */
        private fun hall(rate: Double): Room {
            val length = (rate * 1.8).toInt()
            val predelay = (rate * 0.022).toInt()
            val sides = arrayOf(DoubleArray(length), DoubleArray(length))
            val random = SeededRandom(NOISE_SEED)
            for (side in sides) {
                var smoothed = 0.0
                for (i in predelay until length) {
                    val t = (i - predelay).toDouble() / (length - predelay)
                    smoothed += (random.next() * 2 - 1 - smoothed) * (0.95 - 0.35 * t)
                    side[i] = smoothed * 0.6 * (1 - t).pow(2.6)
                }
            }
            return Room(sides[0], sides[1], predelay, rate)
        }

        /** the noise is made up the same way every time, so every song hears the same room */
        private const val NOISE_SEED = "vyse"
        private val made = ConcurrentHashMap<Double, Pair>()

        /** both rooms for a sample rate; the first time takes a moment, so never on the audio thread */
        fun rooms(sampleRate: Double): Pair = made[sampleRate] ?: synchronized(made) {
            made.getOrPut(sampleRate) { Pair(small(sampleRate), hall(sampleRate)) }
        }

        fun ready(sampleRate: Double) = made.containsKey(sampleRate)
    }
}

/** a fast Fourier transform of a power of two complex numbers, in place */
internal class FFT(private val n: Int) {
    // each stage's own turns, end to end, so the inner loop reads them in order
    private val cosines = FloatArray(n) { 1f }
    private val sines = FloatArray(n)
    /** the places that change over, two by two */
    private val swaps: IntArray

    init {
        var half = 1
        while (half < n) {
            for (k in 0 until half) {
                val angle = -PI * k / half
                cosines[half + k] = cos(angle).toFloat()
                sines[half + k] = sin(angle).toFloat()
            }
            half *= 2
        }
        val pairs = ArrayList<Int>()
        val bits = Integer.numberOfTrailingZeros(n)
        for (i in 0 until n) {
            val j = Integer.reverse(i) ushr (32 - bits)
            if (j > i) {
                pairs += i
                pairs += j
            }
        }
        swaps = pairs.toIntArray()
    }

    fun run(re: FloatArray, im: FloatArray, inverse: Boolean) {
        // backwards is forwards with the two parts changed over
        val a = if (inverse) im else re
        val b = if (inverse) re else im
        var s = 0
        while (s < swaps.size) {
            val i = swaps[s]
            val j = swaps[s + 1]
            val x = a[i]
            a[i] = a[j]
            a[j] = x
            val y = b[i]
            b[i] = b[j]
            b[j] = y
            s += 2
        }
        var half = 1
        while (half < n) {
            var from = 0
            while (from < n) {
                turn(a, b, from, half)
                from += half * 2
            }
            half *= 2
        }
    }

    private fun turn(a: FloatArray, b: FloatArray, from: Int, half: Int) {
        val c = cosines
        val s = sines
        val far = from + half
        for (k in 0 until half) {
            val tr = a[far + k] * c[half + k] - b[far + k] * s[half + k]
            val ti = a[far + k] * s[half + k] + b[far + k] * c[half + k]
            a[far + k] = a[from + k] - tr
            b[far + k] = b[from + k] - ti
            a[from + k] += tr
            b[from + k] += ti
        }
    }

    /**
     * the spectra of two real signals that went in as the two parts of one: the first's real and imaginary
     * halves, then the second's, n/2 + 1 of each, from `at` on in `out`
     */
    fun unpack(re: FloatArray, im: FloatArray, out: FloatArray, at: Int) {
        val bins = n / 2 + 1
        for (k in 0 until bins) {
            val m = (n - k) and (n - 1)
            out[at + k] = (re[k] + re[m]) * 0.5f
            out[at + bins + k] = (im[k] - im[m]) * 0.5f
            out[at + bins * 2 + k] = (im[k] + im[m]) * 0.5f
            out[at + bins * 3 + k] = (re[m] - re[k]) * 0.5f
        }
    }

    /** the other way: two spectra back into one, ready for the inverse transform */
    fun pack(sum: FloatArray, re: FloatArray, im: FloatArray) {
        val bins = n / 2 + 1
        for (k in 0 until bins) {
            re[k] = sum[k] - sum[bins * 3 + k]
            im[k] = sum[bins + k] + sum[bins * 2 + k]
        }
        for (k in 1 until n / 2) {
            re[n - k] = sum[k] + sum[bins * 3 + k]
            im[n - k] = sum[bins * 2 + k] - sum[bins + k]
        }
    }
}

/** plays stereo sound in a room, left in the left echoes and right in the right ones, with nothing added to the delay */
internal class Convolver(private val room: Room) {
    private val block = room.block
    private val stride = room.bins * 4
    /** the last `parts` blocks' spectra, the newest at `newest` */
    private val heard = FloatArray(room.parts * stride)
    private var newest = 0
    // two blocks of sound: the one before and the one coming in
    private val inL = FloatArray(block * 2)
    private val inR = FloatArray(block * 2)
    private val outL = FloatArray(block)
    private val outR = FloatArray(block)
    private val re = FloatArray(block * 2)
    private val im = FloatArray(block * 2)
    private val sum = FloatArray(stride)
    private var at = 0

    fun reset() {
        heard.fill(0f)
        inL.fill(0f)
        inR.fill(0f)
        outL.fill(0f)
        outR.fill(0f)
        at = 0
    }

    /** adds the room's answer to `left` and `right`, times `gain`, onto `toL` and `toR` */
    fun add(left: DoubleArray, right: DoubleArray, gain: Double, toL: DoubleArray, toR: DoubleArray, frames: Int) {
        var done = 0
        while (done < frames) {
            val n = min(frames - done, block - at)
            val now = block + at
            for (i in 0 until n) {
                inL[now + i] = left[done + i].toFloat()
                inR[now + i] = right[done + i].toFloat()
            }
            for (i in 0 until n) {
                toL[done + i] += outL[at + i] * gain
                toR[done + i] += outR[at + i] * gain
            }
            for (e in room.earlyAt.indices) {
                // reaches back into the block before; an echo is never earlier than now
                val from = if (room.earlyChannel[e] == 0) inL else inR
                val to = if (room.earlyChannel[e] == 0) toL else toR
                val start = now - room.earlyAt[e]
                val g = room.earlyGain[e] * gain
                for (i in 0 until n) to[done + i] += from[start + i] * g
            }
            at += n
            done += n
            if (at == block) turn()
        }
    }

    /** a block is full: its spectrum joins the ones before, and together they make the next block of echoes */
    private fun turn() {
        inL.copyInto(re)
        inR.copyInto(im)
        room.fft.run(re, im, inverse = false)
        newest = if (newest == 0) room.parts - 1 else newest - 1
        room.fft.unpack(re, im, heard, newest * stride)
        sum.fill(0f)
        val half = room.bins * 2
        for (p in 0 until room.parts) {
            val slot = if (newest + p < room.parts) newest + p else newest + p - room.parts
            multiplyAdd(heard, slot * stride, room.spectra, p * stride, sum, 0, room.bins)
            multiplyAdd(heard, slot * stride + half, room.spectra, p * stride + half, sum, half, room.bins)
        }
        room.fft.pack(sum, re, im)
        room.fft.run(re, im, inverse = true)
        // the first half wrapped round; the second is the sound
        re.copyInto(outL, 0, block, block * 2)
        im.copyInto(outR, 0, block, block * 2)
        inL.copyInto(inL, 0, block, block * 2)
        inR.copyInto(inR, 0, block, block * 2)
        at = 0
    }

    /** one spectrum times another, added onto a third: nearly all of a room's work is here, in loops the phone runs several numbers at a time */
    private fun multiplyAdd(x: FloatArray, xr: Int, h: FloatArray, hr: Int, s: FloatArray, sr: Int, count: Int) {
        val xi = xr + count
        val hi = hr + count
        val si = sr + count
        for (k in 0 until count) s[sr + k] += x[xr + k] * h[hr + k] - x[xi + k] * h[hi + k]
        for (k in 0 until count) s[si + k] += x[xr + k] * h[hi + k] + x[xi + k] * h[hr + k]
    }
}

// ---- the pieces ----

/** one filter on one channel */
internal class Section(f: Biquad) {
    private val b0 = f.b0
    private val b1 = f.b1
    private val b2 = f.b2
    private val a1 = f.a1
    private val a2 = f.a2
    private var z1 = 0.0
    private var z2 = 0.0

    fun run(x: Double): Double {
        val y = b0 * x + z1
        z1 = b1 * x - a1 * y + z2
        z2 = b2 * x - a2 * y
        return y
    }

    fun reset() {
        z1 = 0.0
        z2 = 0.0
    }
}

/** a high shelf whose gain moves all the time: its numbers are worked out every few samples and slid between */
internal class MovingShelf(frequency: Double, sampleRate: Double) {
    private val cosw: Double
    private val slope: Double
    // b0 b1 b2 a1 a2: where the numbers are now, how they move each sample, and where they're going
    private val now = DoubleArray(5).also { it[0] = 1.0 }
    private val step = DoubleArray(5)
    private val to = DoubleArray(5)
    private var z1 = 0.0
    private var z2 = 0.0

    init {
        val w0 = 2 * PI * min(frequency, sampleRate * 0.49) / sampleRate
        cosw = cos(w0)
        slope = sin(w0) / 2 * sqrt(2.0)
    }

    /** Biquad's high shelf, without its sine and cosine, into `to` */
    private fun aim(db: Double) {
        // at 0 dB the shelf's poles and zeros cancel; keeping them, rather than Biquad's plain 1, lets it slide away from there smoothly
        val a = 10.0.pow((if (db == 0.0) 1e-9 else db) / 40)
        val sq = 2 * sqrt(a) * slope
        val a0 = a + 1 - (a - 1) * cosw + sq
        to[0] = a * (a + 1 + (a - 1) * cosw + sq) / a0
        to[1] = -2 * a * (a - 1 + (a + 1) * cosw) / a0
        to[2] = a * (a + 1 + (a - 1) * cosw - sq) / a0
        to[3] = 2 * (a - 1 - (a + 1) * cosw) / a0
        to[4] = (a + 1 - (a - 1) * cosw - sq) / a0
    }

    fun jump(db: Double) {
        aim(db)
        for (i in 0 until 5) now[i] = to[i]
    }

    /** slides to `db` over the next `count` samples */
    fun slide(db: Double, count: Double) {
        aim(db)
        for (i in 0 until 5) step[i] = (to[i] - now[i]) / count
    }

    fun run(x: Double): Double {
        val now = now
        val step = step
        now[0] += step[0]
        now[1] += step[1]
        now[2] += step[2]
        now[3] += step[3]
        now[4] += step[4]
        val y = now[0] * x + z1
        z1 = now[1] * x - now[3] * y + z2
        z2 = now[2] * x - now[4] * y
        return y
    }

    fun reset() {
        z1 = 0.0
        z2 = 0.0
    }
}

/** a short delay of any length, between samples too (a straight line between the two nearest, as in Web Audio) */
internal class ShortDelay(longest: Double, sampleRate: Double) {
    private val memory: DoubleArray
    private val mask: Int
    private var at = 0

    init {
        var size = 64
        while (size < longest * sampleRate + 4) size *= 2
        mask = size - 1
        memory = DoubleArray(size)
    }

    fun reset() = memory.fill(0.0)

    fun run(x: Double, late: Double): Double {
        memory[at] = x
        val whole = late.toInt()
        val part = late - whole
        val a = memory[(at - whole) and mask]
        val b = memory[(at - whole - 1) and mask]
        at = (at + 1) and mask
        return a + (b - a) * part
    }
}

/**
 * The song split at `hz`: the bass, past everything, and the rest, which is the song minus that bass, so the two
 * add back up to exactly the song.
 */
internal class BassSplit(hz: Double, sampleRate: Double) {
    private val low = Biquad.of(FilterKind.LowPass, hz, q = flatQ, sampleRate = sampleRate)
    private val l1 = Section(low)
    private val l2 = Section(low)
    private val r1 = Section(low)
    private val r2 = Section(low)

    fun left(x: Double) = l2.run(l1.run(x))
    fun right(x: Double) = r2.run(r1.run(x))

    fun reset() {
        l1.reset()
        l2.reset()
        r1.reset()
        r2.reset()
    }
}

/**
 * Spatial Audio's speakers: each ear hears its own speaker and, round the head, the other one a moment later and
 * darker; and the side walls. The room comes after, in blocks.
 */
internal class SpeakerPair(sampleRate: Double) {
    private val trim = Biquad.of(FilterKind.Peaking, SpaceTuning.Speakers.DIRECT_LOW_HZ, SpaceTuning.Speakers.DIRECT_LOW_DB, SpaceTuning.Speakers.DIRECT_LOW_Q, sampleRate)
    private val trimL = Section(trim)
    private val trimR = Section(trim)
    private val crossLow = Biquad.of(FilterKind.HighPass, SpaceTuning.Speakers.CROSS_LOW_HZ, q = flatQ, sampleRate = sampleRate)
    private val crossLowL = Section(crossLow)
    private val crossLowR = Section(crossLow)
    /** the gentle 6 dB an octave lowpass: b, a1 and each side's memory */
    private val softB: Double
    private val softA: Double
    private var softL = 0.0
    private var softR = 0.0
    private val aroundL = ShortDelay(SpaceTuning.Speakers.CROSS_DELAY, sampleRate)
    private val aroundR = ShortDelay(SpaceTuning.Speakers.CROSS_DELAY, sampleRate)
    private val late = SpaceTuning.Speakers.CROSS_DELAY * sampleRate
    private val wall = ShortDelay(SpaceTuning.Speakers.WALL_DELAY, sampleRate)
    private val wallLow = Section(Biquad.of(FilterKind.LowPass, SpaceTuning.Speakers.WALL_HZ, q = flatQ, sampleRate = sampleRate))
    private val wallLate = SpaceTuning.Speakers.WALL_DELAY * sampleRate

    var earL = 0.0
        private set
    var earR = 0.0
        private set

    init {
        val k = tan(PI * SpaceTuning.Speakers.CROSS_HZ / sampleRate)
        softB = k / (k + 1)
        softA = (k - 1) / (k + 1)
    }

    fun reset() {
        for (s in listOf(trimL, trimR, crossLowL, crossLowR, wallLow)) s.reset()
        softL = 0.0
        softR = 0.0
        aroundL.reset()
        aroundR.reset()
        wall.reset()
    }

    fun run(l: Double, r: Double, side: Double) {
        // what goes round to the other ear, named after where it comes from
        val hl = crossLowL.run(l) * softB
        val fromL = hl + softL
        softL = hl - softA * fromL
        val hr = crossLowR.run(r) * softB
        val fromR = hr + softR
        softR = hr - softA * fromR
        val w = wallLow.run(wall.run(side, wallLate)) * SpaceTuning.Speakers.WALL
        earL = trimL.run(l) + aroundR.run(fromR * SpaceTuning.Speakers.CROSS, late) + w
        earR = trimR.run(r) + aroundL.run(fromL * SpaceTuning.Speakers.CROSS, late) - w
    }
}

/** 8D's turning: the middle goes round the head while the sides stay put */
internal class Orbit(private val sampleRate: Double, speed: OrbitSpeed, startLate: Double) {
    private class Ear(private val side: Double, private val sampleRate: Double) {
        private val wait = ShortDelay(SpaceTuning.Turn.ITD, sampleRate)
        private val tone = MovingShelf(SpaceTuning.Turn.SHADOW_HZ, sampleRate).also { it.jump(0.0) }
        private var late = 0.0
        private var lateStep = 0.0
        private var level = 1.0
        private var levelStep = 0.0

        fun run(x: Double): Double {
            late += lateStep
            level += levelStep
            return tone.run(wait.run(x, late)) * level
        }

        fun slide(right: Double, count: Double) {
            lateStep = (EarLaw.delay(right, side) * sampleRate - late) / count
            levelStep = (dbToGain(EarLaw.levelDb(right, side)) - level) / count
            tone.slide(EarLaw.shelfDb(right, side), count)
        }

        fun jump(right: Double) {
            late = EarLaw.delay(right, side) * sampleRate
            level = dbToGain(EarLaw.levelDb(right, side))
            tone.jump(EarLaw.shelfDb(right, side))
        }

        fun reset() {
            wait.reset()
            tone.reset()
        }
    }

    private val left = Ear(-1.0, sampleRate)
    private val right = Ear(1.0, sampleRate)
    private val rearTone = MovingShelf(SpaceTuning.Turn.REAR_HZ, sampleRate).also { it.jump(0.0) }
    private var rear = 1.0
    private var rearStep = 0.0
    /** samples until the numbers are worked out again */
    private var wait = 0
    /** how far round it is, in turns: 0 straight ahead, a quarter to the right */
    private var phase = -startLate / speed.seconds
    /** turns a second, gliding to a new speed */
    private var speed = 1 / speed.seconds
    private val speedGlide = 1 - exp(-EVERY / (SpaceTuning.SPEED_SECONDS * sampleRate))

    var earL = 0.0
        private set
    var earR = 0.0
        private set

    fun reset() {
        left.reset()
        right.reset()
        rearTone.reset()
    }

    /** carries on from where another one is, at its speed */
    fun follow(other: Orbit) {
        phase = other.phase
        speed = other.speed
        val angle = 2 * PI * max(0.0, phase)
        left.jump(sin(angle))
        right.jump(sin(angle))
        rear = dbToGain(RearLaw.levelDb(cos(angle)))
        rearTone.jump(RearLaw.shelfDb(cos(angle)))
        wait = 0
    }

    private fun plan(wanted: Double) {
        val count = EVERY.toDouble()
        speed += (wanted - speed) * speedGlide
        phase += speed * count / sampleRate
        if (phase >= 1) phase -= 1.0
        // before it starts, straight ahead
        val angle = 2 * PI * max(0.0, phase)
        left.slide(sin(angle), count)
        right.slide(sin(angle), count)
        rearStep = (dbToGain(RearLaw.levelDb(cos(angle))) - rear) / count
        rearTone.slide(RearLaw.shelfDb(cos(angle)), count)
        wait = EVERY
    }

    /** `wanted` is the speed to be turning at, in turns a second */
    fun run(mid: Double, side: Double, wanted: Double) {
        if (wait == 0) plan(wanted)
        wait--
        rear += rearStep
        val moving = rearTone.run(mid) * rear
        val sides = side * SpaceTuning.Turn.SIDE_GAIN
        earL = left.run(moving) + sides
        earR = right.run(moving) - sides
    }

    private companion object {
        /** the numbers for each ear are worked out this often, and slid between */
        const val EVERY = 32
    }
}

// ---- the stage ----

/** a level on its way to another in a straight line */
internal class Ramp(start: Double) {
    var value = start
        private set
    private var target = start
    private var step = 0.0
    private var left = 0

    fun go(to: Double, over: Int) {
        if (to == target) return
        target = to
        left = max(1, over)
        step = (to - value) / left
    }

    fun next(): Double {
        if (left > 0) {
            left--
            value = if (left == 0) target else value + step
        }
        return value
    }

    val silent get() = value == 0.0 && target == 0.0
}

/**
 * Where the song is heard: plain, in a pair of speakers, going round, or both. It sits in the sound chain and
 * makes nothing new once made.
 */
internal class SpaceStage(sampleRate: Double, private var settings: SpaceSettings = SpaceSettings(), startLate: Double = 0.0) {
    private val switchSamples = (SpaceTuning.SWITCH_SECONDS * sampleRate).toInt()

    // a song that starts with a mode on starts in it
    private val plain = Ramp(if (settings.mode == SpaceMode.Off) 1.0 else 0.0)
    private val spatialMix = Ramp(if (settings.mode == SpaceMode.Spatial) 1.0 else 0.0)
    private val orbitMix = Ramp(if (settings.mode == SpaceMode.Orbit) 1.0 else 0.0)
    private val bothMix = Ramp(if (settings.mode == SpaceMode.Both) 1.0 else 0.0)

    private val spatialSplit = BassSplit(SpaceTuning.Speakers.BASS_HZ, sampleRate)
    private val orbitSplit = BassSplit(SpaceTuning.Turn.BASS_HZ, sampleRate)
    private val bothSplit = BassSplit(SpaceTuning.Turn.BASS_HZ, sampleRate)
    private val spatialPair = SpeakerPair(sampleRate)
    private val bothPair = SpeakerPair(sampleRate)
    /** `startLate` holds 8D straight ahead for that long first, as the desktop's does for 10 ms */
    private val orbit = Orbit(sampleRate, settings.speed, startLate)
    private val bothOrbit = Orbit(sampleRate, settings.speed, startLate)
    private val rooms = Room.rooms(sampleRate)
    private val spatialRoom = Convolver(rooms.small)
    private val bothRoom = Convolver(rooms.small)
    private val hall = Convolver(rooms.hall)

    // a stretch of sound at a time: what came in, the bass, the ears, and the ears in their room
    private val inL = DoubleArray(MOST)
    private val inR = DoubleArray(MOST)
    private val bassL = DoubleArray(MOST)
    private val bassR = DoubleArray(MOST)
    private val earL = DoubleArray(MOST)
    private val earR = DoubleArray(MOST)
    private val wetL = DoubleArray(MOST)
    private val wetR = DoubleArray(MOST)

    /** something other than the plain song is heard, or on its way in or out */
    val active get() = !(spatialMix.silent && orbitMix.silent && bothMix.silent)

    fun set(new: SpaceSettings) {
        if (new == settings) return
        // 8D carries on from where it is when Spatial Audio joins it or leaves
        if (new.mode == SpaceMode.Both && bothMix.silent && !orbitMix.silent) bothOrbit.follow(orbit)
        if (new.mode == SpaceMode.Orbit && orbitMix.silent && !bothMix.silent) orbit.follow(bothOrbit)
        settings = new
        plain.go(if (new.mode == SpaceMode.Off) 1.0 else 0.0, switchSamples)
        spatialMix.go(if (new.mode == SpaceMode.Spatial) 1.0 else 0.0, switchSamples)
        orbitMix.go(if (new.mode == SpaceMode.Orbit) 1.0 else 0.0, switchSamples)
        bothMix.go(if (new.mode == SpaceMode.Both) 1.0 else 0.0, switchSamples)
    }

    /** up to `MOST` stereo frames, in place */
    fun process(left: DoubleArray, right: DoubleArray, frames: Int) {
        left.copyInto(inL, 0, 0, frames)
        right.copyInto(inR, 0, 0, frames)
        if (plain.silent) {
            left.fill(0.0, 0, frames)
            right.fill(0.0, 0, frames)
        } else {
            for (i in 0 until frames) {
                val g = plain.next()
                left[i] *= g
                right[i] *= g
            }
        }
        if (!spatialMix.silent) {
            speakers(frames)
            mix(spatialMix, SpaceTuning.Speakers.MAKEUP, left, right, frames)
            if (spatialMix.silent) {
                spatialSplit.reset()
                spatialPair.reset()
                spatialRoom.reset()
            }
        }
        if (!orbitMix.silent) {
            turning(frames)
            mix(orbitMix, SpaceTuning.Turn.MAKEUP, left, right, frames)
            if (orbitMix.silent) {
                orbitSplit.reset()
                orbit.reset()
                hall.reset()
            }
        }
        if (!bothMix.silent) {
            turningSpeakers(frames)
            mix(bothMix, SpaceTuning.Together.MAKEUP, left, right, frames)
            if (bothMix.silent) {
                bothSplit.reset()
                bothOrbit.reset()
                bothPair.reset()
                bothRoom.reset()
            }
        }
    }

    /** what a way made, with its bass (which skips the makeup), added to what goes out */
    private fun mix(ramp: Ramp, makeup: Double, left: DoubleArray, right: DoubleArray, frames: Int) {
        for (i in 0 until frames) {
            val gain = ramp.next()
            left[i] += (wetL[i] * makeup + bassL[i]) * gain
            right[i] += (wetR[i] * makeup + bassR[i]) * gain
        }
    }

    private fun intoRoom(room: Convolver, gain: Double, frames: Int) {
        earL.copyInto(wetL, 0, 0, frames)
        earR.copyInto(wetR, 0, 0, frames)
        room.add(earL, earR, gain, wetL, wetR, frames)
    }

    private fun speakers(frames: Int) {
        for (i in 0 until frames) {
            val bl = spatialSplit.left(inL[i])
            val br = spatialSplit.right(inR[i])
            val l = inL[i] - bl
            val r = inR[i] - br
            bassL[i] = bl
            bassR[i] = br
            spatialPair.run(l, r, (l - r) * 0.5)
            earL[i] = spatialPair.earL
            earR[i] = spatialPair.earR
        }
        intoRoom(spatialRoom, SpaceTuning.Speakers.ROOM, frames)
    }

    private fun turning(frames: Int) {
        val speed = 1 / settings.speed.seconds
        for (i in 0 until frames) {
            val bl = orbitSplit.left(inL[i])
            val br = orbitSplit.right(inR[i])
            val l = inL[i] - bl
            val r = inR[i] - br
            bassL[i] = bl
            bassR[i] = br
            orbit.run((l + r) * 0.5, (l - r) * 0.5, speed)
            earL[i] = orbit.earL
            earR[i] = orbit.earR
        }
        intoRoom(hall, SpaceTuning.Turn.ROOM, frames)
    }

    private fun turningSpeakers(frames: Int) {
        val speed = 1 / settings.speed.seconds
        for (i in 0 until frames) {
            val bl = bothSplit.left(inL[i])
            val br = bothSplit.right(inR[i])
            val l = inL[i] - bl
            val r = inR[i] - br
            bassL[i] = bl
            bassR[i] = br
            val side = (l - r) * 0.5
            bothOrbit.run((l + r) * 0.5, side, speed)
            bothPair.run(bothOrbit.earL, bothOrbit.earR, side)
            earL[i] = bothPair.earL
            earR[i] = bothPair.earR
        }
        intoRoom(bothRoom, SpaceTuning.Together.ROOM, frames)
    }

    companion object {
        /** the most frames `process` takes at once */
        const val MOST = 512
    }
}
