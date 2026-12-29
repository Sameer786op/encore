package app.encore.player.core

import kotlinx.serialization.Serializable
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

// Moving from one song to the next, by the desktop's rules (`player/transitions.ts`, `player/outro.ts`): a crossfade of up to
// twelve seconds, albums played straight through unless you say so, and smart transitions, which move on where a song
// really ends. The desktop plays both songs at once. A phone has one stream of sound, so here the end of a song is held
// back as it's made, a little ahead of being heard, and laid over the start of the next one: to the sample, and on any phone.

// ---- settings and rules ----

@Serializable
data class Transitions(
    /** how long the songs overlap; 0 is off */
    val seconds: Int = 0,
    /** between songs of one album too, instead of playing it straight through */
    val albumsToo: Boolean = false,
    /** move on where a song really ends */
    val smart: Boolean = true,
) {
    companion object {
        const val LONGEST = 12
    }
}

/** albums are often mixed without gaps; they're played through instead of faded */
fun sameAlbum(a: Track?, b: Track?): Boolean {
    val x = a?.album ?: return false
    val y = b?.album ?: return false
    if (x.id != null && y.id != null) return x.id == y.id
    return x.title.equals(y.title, ignoreCase = true) && a.artists.firstOrNull()?.name == b.artists.firstOrNull()?.name
}

/** whether anything may happen between these two but one simply following the other */
fun Transitions.mayTouch(song: Track, next: Track): Boolean = !song.isLive && !next.isLive && (albumsToo || !sameAlbum(song, next))

/** how long to fade from one song into the other, in seconds; never longer than half of either */
fun Transitions.fadeBetween(song: Track, next: Track, durationMs: Long): Double {
    if (seconds <= 0 || !mayTouch(song, next)) return 0.0
    fun half(ms: Long) = if (ms > 0) ms / 2000.0 else Double.MAX_VALUE
    return minOf(seconds.toDouble(), half(durationMs), half(next.durationMs))
}

/** equal power: the two together are as loud all the way through as each is alone. [t] runs from 0 to 1 */
fun fadeIn(t: Double): Double = sin(t.coerceIn(0.0, 1.0) * PI / 2)
fun fadeOut(t: Double): Double = cos(t.coerceIn(0.0, 1.0) * PI / 2)

// ---- where a song really ends ----

/** quieter than this is silence */
const val SILENCE_DB = -50.0
/** how long each of the readings of a song's end is */
const val READING_SECONDS = 0.05
private const val A_SECOND = 20

fun rmsToDb(rms: Double): Double = if (rms > 0) 20 * log10(rms) else -120.0

/** where a song usually sits: a little above the middle of its loudness, so quiet verses don't pull it down */
fun usualDb(seconds: List<Double>): Double? = if (seconds.size < 20) null else seconds.sorted()[(seconds.size * 0.65).toInt()]

/**
 * Where to start fading out of a song, as a reading's place among the [readings] of its end (in dB, twenty a second, the last
 * [count] of them being the very end). Usually [fade] readings before the end; before the silence, when it ends in silence;
 * and where the song's own fade-out has gone well down, when it has one, so the next song comes in under it instead of after.
 */
fun outroCut(readings: DoubleArray, count: Int, usual: Double?, fade: Int): Int {
    var end = count
    while (end > 0 && readings[end - 1] < SILENCE_DB) end--
    // half a second of quiet at the end is only a breath
    if (count - end < A_SECOND / 2) end = count
    val plain = max(0, end - fade)
    if (usual == null) return plain

    /** the loudness of a stretch of readings */
    fun db(from: Int, to: Int): Double {
        var power = 0.0
        for (i in from until to) power += 10.0.pow(readings[i] / 10)
        return 10 * log10(power / (to - from))
    }
    for (at in 3 * A_SECOND..plain) {
        val now = db(at - A_SECOND, at)
        if (now > usual - 12) continue
        val before = db(at - 2 * A_SECOND, at - A_SECOND)
        val earlier = db(at - 3 * A_SECOND, at - 2 * A_SECOND)
        // still falling steadily once well down: a song dropped all at once into a quiet break levels off
        if (earlier > usual - 6 || earlier - before < 1.5 || before - now < 1.5 || earlier - now < 4) continue
        // and it doesn't come back
        var later = -120.0
        var i = at
        while (i < end) {
            later = max(later, db(i, min(end, i + A_SECOND)))
            i += A_SECOND / 2
        }
        if (later <= now + 6) return at
    }
    return plain
}

// ---- holding the end back ----

/** what the sound is told about the song being played: that it fades into the next one, once that's [ready] to play */
data class FadeAhead(/** the song that ends, by its source's id */ val from: String, val seconds: Double, val smart: Boolean, val ready: Boolean)

/**
 * Holds back the end of a song and lays it over the start of the next. Sound goes in with [push] and comes out, a little
 * later towards the end of a song, with [take]; [finish] is the end of the song, and from then on [mix] adds what was held
 * to the song that follows. Stereo, at one sample rate; a mono song has the same in both.
 */
class Handover(private val rate: Int) {
    private var ringL = FloatArray(0)
    private var ringR = FloatArray(0)
    private var head = 0
    /** how much is held, in frames */
    var held = 0
        private set

    /** what fades out over the next song */
    private var tailL = FloatArray(0)
    private var tailR = FloatArray(0)
    private var tail = 0
    private var tailAt = 0
    /** how loud the tail is played against the song it lies over, whose own level comes after */
    var tailGain = 1f

    /** the loudness of the last stretch of the song, twenty readings a second, and of every second of it */
    private val readings = DoubleArray(READINGS)
    private var read = 0
    private val seconds = ArrayList<Double>()
    private val step = (rate * READING_SECONDS).toInt()
    private var power = 0.0
    private var measured = 0
    private var secondPower = 0.0
    private var secondCount = 0

    val fading get() = tailAt < tail

    /** another song starts here, or another place in it: nothing of what came before is held. What fades out goes on with [keepTail] */
    fun reset(keepTail: Boolean, songStarts: Boolean) {
        held = 0
        head = 0
        read = 0
        power = 0.0
        measured = 0
        secondPower = 0.0
        secondCount = 0
        if (songStarts) seconds.clear()
        if (!keepTail) {
            tail = 0
            tailAt = 0
        }
    }

    /**
     * How much should be held when [left] frames of the song are still to come, so that all that's needed is there at its end:
     * it's saved up over the time before, half of what comes in at most, so the sound never runs dry.
     */
    fun wanted(fade: FadeAhead, left: Double): Int {
        val all = ((fade.seconds + if (fade.smart) OUTRO else 0.0) * rate).toInt()
        return ((3.0 * all - left) / 2).coerceIn(0.0, all.toDouble()).toInt()
    }

    /** takes in [count] frames and answers how many are due out: what's more than [wanted], but never less than half of what came */
    fun push(l: FloatArray, r: FloatArray, count: Int, wanted: Int): Int {
        if (held + count > ringL.size) grow(held + count)
        val size = ringL.size
        for (i in 0 until count) {
            var at = head + held + i
            if (at >= size) at -= size
            ringL[at] = l[i]
            ringR[at] = r[i]
        }
        held += count
        listen(l, r, count)
        return (held - wanted).coerceIn(min(held, (count + 1) / 2), held)
    }

    private fun grow(needed: Int) {
        // room for all of it at once: this happens on the way out to the speaker
        val size = max(needed + rate, if (ringL.isEmpty()) rate * 4 else ringL.size * 2)
        val l = FloatArray(size)
        val r = FloatArray(size)
        val first = min(held, ringL.size - head)
        ringL.copyInto(l, 0, head, head + first)
        ringR.copyInto(r, 0, head, head + first)
        ringL.copyInto(l, first, 0, held - first)
        ringR.copyInto(r, first, 0, held - first)
        ringL = l
        ringR = r
        head = 0
    }

    private fun listen(l: FloatArray, r: FloatArray, count: Int) {
        for (i in 0 until count) {
            power += (l[i] * l[i] + r[i] * r[i]) / 2.0
            if (++measured < step) continue
            val mean = power / measured
            if (read == READINGS) {
                // the oldest half goes
                readings.copyInto(readings, 0, READINGS / 2, READINGS)
                read = READINGS / 2
            }
            readings[read++] = if (mean > 0) 10 * log10(mean) else -120.0
            secondPower += mean
            if (++secondCount == A_SECOND) {
                if (seconds.size < MOST_SECONDS) seconds += if (secondPower > 0) 10 * log10(secondPower / A_SECOND) else -120.0
                secondPower = 0.0
                secondCount = 0
            }
            power = 0.0
            measured = 0
        }
    }

    /** the oldest of what's held, up to [most] frames; answers how many came */
    fun take(l: FloatArray, r: FloatArray, most: Int): Int {
        val count = min(most, held)
        for (i in 0 until count) {
            var at = head + i
            if (at >= ringL.size) at -= ringL.size
            l[i] = ringL[at]
            r[i] = ringR[at]
        }
        head = (head + count).let { if (it >= ringL.size && ringL.isNotEmpty()) it - ringL.size else it }
        held -= count
        return count
    }

    /**
     * The song is over. With a [fade] its end becomes the tail, to be mixed into the next song, and what's still held goes out
     * as it is before that; without one all of it goes out.
     */
    fun finish(fade: FadeAhead?) {
        val length = if (fade == null) 0 else min((fade.seconds * rate).toInt(), held)
        if (fade == null || length < rate / 4) return
        val from = if (!fade.smart) held - length else {
            // the readings end where what's held ends
            val known = min(read, held / step)
            val end = readings.copyOfRange(read - known, read)
            // the seconds before the end are what's usual for the song
            val usual = usualDb(seconds.dropLast((known / A_SECOND).coerceAtMost(seconds.size)))
            held - (known - outroCut(end, known, usual, length / step)) * step
        }.coerceIn(0, held)
        val count = min(length, held - from)
        if (tailL.size < count) {
            tailL = FloatArray(count)
            tailR = FloatArray(count)
        }
        for (i in 0 until count) {
            var at = head + from + i
            if (at >= ringL.size) at -= ringL.size
            tailL[i] = ringL[at]
            tailR[i] = ringR[at]
        }
        tail = count
        tailAt = 0
        // what comes after the fade is the silence, or the last of the song's own fade-out
        held = from
    }

    /** lays the tail over the start of the next song, which comes in as it goes */
    fun mix(l: FloatArray, r: FloatArray, count: Int) {
        val some = min(count, tail - tailAt)
        for (i in 0 until some) {
            val t = (tailAt + i).toDouble() / tail
            val a = fadeIn(t).toFloat()
            val b = fadeOut(t).toFloat() * tailGain
            l[i] = l[i] * a + tailL[tailAt + i] * b
            r[i] = r[i] * a + tailR[tailAt + i] * b
        }
        tailAt += some
    }

    companion object {
        /** how much more of the end is looked at than what fades, for smart transitions: a fade-out or a silence can be this long */
        const val OUTRO = 14.0
        /** more than is ever held */
        private const val READINGS = 2000
        private const val MOST_SECONDS = 3600
    }
}
