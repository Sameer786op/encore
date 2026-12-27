package app.encore.player.core

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * Plays sound faster or slower like a record, the key rising and falling with it: "slowed" and "sped up".
 * Every sample that comes out is worked out from the 64 round its place in what went in (a windowed sinc),
 * so nothing goes dull or rough, and speeding up leaves out what would fold back over the top.
 *
 * It carries on from one call, and from one speed, to the next without a seam.
 */
class RecordSpeed {
    /** 1 is as it came */
    var speed = 1.0
        set(value) {
            if (field == value) return
            field = value
            shape()
        }

    /** what came out of the last [process] */
    var outL = FloatArray(0)
        private set
    var outR = FloatArray(0)
        private set
    /** how many frames of it */
    var came = 0
        private set

    /** the weights for each place between two samples: PLACES + 1 rows of TAPS */
    private val weights = FloatArray((PLACES + 1) * TAPS)
    private var heldL = FloatArray(TAPS * 2)
    private var heldR = FloatArray(TAPS * 2)
    private var held = 0
    /** where the next sample out falls among those held */
    private var at = 0.0

    init {
        shape()
        reset()
    }

    /** forgets what came before, for a jump to another place */
    fun reset() {
        heldL.fill(0f)
        heldR.fill(0f)
        held = HALF
        at = HALF.toDouble()
    }

    private fun shape() {
        // sped up, the top of the sound has to go before it folds back
        val top = min(1.0, 1 / speed) * 0.96
        val reach = min(HALF.toDouble(), 24 / top)
        for (place in 0..PLACES) {
            val part = place / PLACES.toDouble()
            var sum = 0.0
            for (k in 0 until TAPS) {
                val x = k - (HALF - 1) - part
                weights[place * TAPS + k] = (window(x / reach) * sinc(x * top)).toFloat()
                sum += weights[place * TAPS + k]
            }
            for (k in 0 until TAPS) weights[place * TAPS + k] = (weights[place * TAPS + k] / sum).toFloat()
        }
    }

    private fun sinc(x: Double) = if (x == 0.0) 1.0 else sin(PI * x) / (PI * x)

    /** Blackman–Harris: what leaks past it is 92 dB down */
    private fun window(x: Double): Double {
        if (x <= -1 || x >= 1) return 0.0
        val a = PI * (x + 1)
        return 0.35875 - 0.48829 * cos(a) + 0.14128 * cos(2 * a) - 0.01168 * cos(3 * a)
    }

    /** takes [frames] frames in and answers how many came out ([came]), in [outL] and [outR] */
    fun process(left: FloatArray, right: FloatArray, frames: Int): Int {
        val needed = held + frames
        if (heldL.size < needed) {
            heldL = heldL.copyOf(needed)
            heldR = heldR.copyOf(needed)
        }
        left.copyInto(heldL, held, 0, frames)
        right.copyInto(heldR, held, 0, frames)
        held = needed
        val room = ((held - at) / speed).toInt() + 2
        if (outL.size < room) {
            outL = FloatArray(room)
            outR = FloatArray(room)
        }
        val w = weights
        var out = 0
        while (at.toInt() + HALF < held) {
            val whole = at.toInt()
            val place = (at - whole) * PLACES
            val row = place.toInt()
            val mix = (place - row).toFloat()
            val first = row * TAPS
            val from = whole - (HALF - 1)
            var l = 0f
            var r = 0f
            for (k in 0 until TAPS) {
                val a = w[first + k]
                val weight = a + (w[first + TAPS + k] - a) * mix
                l += heldL[from + k] * weight
                r += heldR[from + k] * weight
            }
            outL[out] = l
            outR[out] = r
            out++
            at += speed
        }
        // what's behind the next sample's reach can go
        val gone = min(at.toInt() - HALF, held)
        if (gone > 0) {
            heldL.copyInto(heldL, 0, gone, held)
            heldR.copyInto(heldR, 0, gone, held)
            held -= gone
            at -= gone
        }
        came = out
        return out
    }

    private companion object {
        const val HALF = 32
        const val TAPS = HALF * 2
        const val PLACES = 512
    }
}
