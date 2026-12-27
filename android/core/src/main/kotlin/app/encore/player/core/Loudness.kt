package app.encore.player.core

import kotlin.math.log10
import kotlin.math.max

// How loud a song or a station really is, for sources that don't say it, so volume levelling works for them too. It's heard
// from the sound itself as it plays, before anything in the app changes it, the way loudness is measured for broadcasting
// (ITU-R BS.1770). What was found is kept, so it's right from the first second next time.

/** the loudness YouTube brings songs to; the levels of songs are given against it */
const val YOUTUBE_LUFS = -14.0
/** how loud a song or station is taken to be until it's known: most are mastered louder than YouTube's level */
const val LIKELY_DB = 4.0

/**
 * Listens to what's playing until its loudness is settled: a first guess after a few seconds, then better ones. It runs on
 * the audio thread, and makes nothing there.
 */
class LoudnessListener(sampleRate: Double, /** a song may start quietly: until it has gone on for a while it isn't taken for quieter than most */ private val isSong: Boolean) {
    // what the ear makes of it: treble counts for more, the lowest bass hardly at all
    private val ear = FilterBank(2, 2).also {
        // the standard's shelf, whose middle lies a little higher the way it counts
        it.set(0, Biquad.of(FilterKind.HighShelf, 1500.0, gainDb = 4.0, q = flatQ, sampleRate = sampleRate))
        it.set(1, Biquad.of(FilterKind.HighPass, 38.135, q = 0.5003, sampleRate = sampleRate))
    }
    private val look = max(1, (sampleRate * LOOK).toInt())
    private val most = if (isSong) SONG_LOOKS else STATION_LOOKS
    private val readings = DoubleArray(most)
    private var count = 0
    private var sum = 0.0
    private var into = 0
    private var last = Double.NaN

    /** the latest guess, in dB against YouTube's level; NaN before the first */
    var db = Double.NaN
        private set
    /** enough was heard: nothing more would change it */
    val settled: Boolean get() = count >= most
    /** enough was heard for the guess to be worth keeping */
    val worthKeeping: Boolean get() = count >= WORTH && !db.isNaN()

    /** listens to these samples; true when there's a better guess in [db] */
    fun add(left: FloatArray, right: FloatArray, samples: Int): Boolean {
        if (settled) return false
        var better = false
        for (i in 0 until samples) {
            val l = ear.run(0, left[i].toDouble())
            val r = ear.run(1, right[i].toDouble())
            sum += l * l + r * r
            if (++into < look) continue
            readings[count++] = sum / look
            sum = 0.0
            into = 0
            if (count >= FIRST && (count - FIRST) % AGAIN == 0) better = guess() || better
            if (settled) break
        }
        return better
    }

    /** the loudness of the readings so far, with pauses and quiet passages left out */
    private fun guess(): Boolean {
        var total = 0.0
        var loud = 0
        for (i in 0 until count) if (readings[i] > PAUSE) {
            total += readings[i]
            loud++
        }
        if (loud < 10) return false
        val gate = total / loud / 10
        total = 0.0
        loud = 0
        for (i in 0 until count) if (readings[i] > PAUSE && readings[i] > gate) {
            total += readings[i]
            loud++
        }
        var next = -0.691 + 10 * log10(total / loud) - YOUTUBE_LUFS
        if (isSong && count < WORTH) next = max(next, LIKELY_DB)
        // a guess this near the last one changes nothing worth hearing
        if (!last.isNaN() && kotlin.math.abs(next - last) < SAME_DB) return false
        last = next
        db = next
        return true
    }

    private companion object {
        /** seconds to a reading */
        const val LOOK = 0.1
        /** the first guess, how often it's looked at again, and when it's settled, in readings */
        const val FIRST = 35
        const val AGAIN = 30
        const val WORTH = 300
        const val STATION_LOOKS = 320
        const val SONG_LOOKS = 1800
        /** quieter than this (-45 LUFS) is a pause between songs, not the programme */
        const val PAUSE = 3.7e-5
        const val SAME_DB = 0.8
    }
}
