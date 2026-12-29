package app.encore.player.core

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private const val RATE = 8000

/** made-up songs at a low sample rate, played through the handover the way the player does it */
class HandoverTest {
    private fun song(seconds: Double, hz: Double, level: (Double) -> Double = { 0.5 }) =
        FloatArray((seconds * RATE).toInt()) { val t = it.toDouble() / RATE; (sin(2 * PI * hz * t) * level(t)).toFloat() }

    /** what comes out, and how much is held at most while a piece of input is in hand */
    private class Played(val sound: FloatArray, val nextAt: Int, val leastOut: Double)

    /** plays [a], then [b] after it; [ready] says whether the next song is there when so many seconds are left */
    private fun play(a: FloatArray, b: FloatArray, seconds: Double, smart: Boolean, ready: (Double) -> Boolean = { true }): Played {
        val line = Handover(RATE)
        val out = ArrayList<Float>()
        val l = FloatArray(160)
        val r = FloatArray(160)
        val bigL = FloatArray(RATE)
        val bigR = FloatArray(RATE)
        fun drain(due: Int) {
            var left = due
            while (left > 0) {
                val n = line.take(bigL, bigR, min(left, bigL.size))
                if (n == 0) return
                for (i in 0 until n) { out += bigL[i]; assertEquals(bigL[i], bigR[i]) }
                left -= n
            }
        }
        line.reset(keepTail = false, songStarts = true)
        var least = 1.0
        var at = 0
        var last = true
        while (at < a.size) {
            val n = min(160, a.size - at)
            a.copyInto(l, 0, at, at + n)
            a.copyInto(r, 0, at, at + n)
            at += n
            val left = a.size - at
            last = ready(left.toDouble() / RATE)
            val fade = FadeAhead("a", seconds, smart, last)
            val due = min(line.push(l, r, n, if (last || left > RATE) line.wanted(fade, left.toDouble()) else 0), n + RATE)
            if (n == 160) least = min(least, due / 160.0)
            drain(due)
        }
        line.finish(if (last) FadeAhead("a", seconds, smart, true) else null)
        drain(line.held)
        assertEquals(0, line.held)
        val nextAt = out.size
        // the sink says the end twice over when one song follows another
        line.reset(keepTail = true, songStarts = true)
        line.reset(keepTail = true, songStarts = true)
        at = 0
        while (at < b.size) {
            val n = min(160, b.size - at)
            b.copyInto(l, 0, at, at + n)
            b.copyInto(r, 0, at, at + n)
            at += n
            if (line.fading) line.mix(l, r, n)
            for (i in 0 until n) out += l[i]
        }
        assertFalse(line.fading)
        return Played(out.toFloatArray(), nextAt, least)
    }

    private fun rms(sound: FloatArray, from: Double, to: Double): Double {
        val part = sound.copyOfRange((from * RATE).toInt(), (to * RATE).toInt())
        return sqrt(part.sumOf { it.toDouble() * it } / part.size)
    }

    @Test fun `songs overlap by exactly the time asked for, as loud as ever`() {
        val a = song(60.0, 200.0)
        val b = song(40.0, 310.0)
        val played = play(a, b, 6.0, smart = false)
        assertEquals(a.size + b.size - 6 * RATE, played.sound.size)
        assertEquals(54 * RATE, played.nextAt)
        // untouched before and after, sample for sample
        for (i in 0 until played.nextAt) assertEquals(a[i], played.sound[i])
        for (i in 6 * RATE until b.size) assertEquals(b[i], played.sound[played.nextAt + i])
        // two different tones at equal power: the same loudness in every half second of the fade
        val usual = rms(a, 10.0, 11.0)
        for (half in 0 until 12) assertTrue(abs(rms(played.sound, 54 + half / 2.0, 54.5 + half / 2.0) / usual - 1) < 0.04, "half second $half")
        // and nothing jumps where they meet
        for (i in played.nextAt - 5..played.nextAt + 5) assertTrue(abs(played.sound[i] - played.sound[i - 1]) < 0.12)
        // while it saves up, the sound going out never falls under half of what comes in
        assertTrue(played.leastOut >= 0.5)
    }

    @Test fun `without the next song ready it plays to its very end`() {
        val a = song(60.0, 200.0)
        val b = song(30.0, 310.0)
        val played = play(a, b, 12.0, smart = true, ready = { false })
        assertEquals(a.size + b.size, played.sound.size)
        for (i in a.indices) assertEquals(a[i], played.sound[i])
        // ready only at the last moment, it still fades with what there is
        val late = play(a, b, 6.0, smart = false, ready = { it < 0.5 })
        assertTrue(late.sound.size <= a.size + b.size && late.sound.size >= a.size + b.size - 6 * RATE)
    }

    @Test fun `silence at the end is left out`() {
        val a = song(60.0, 200.0) { if (it < 52) 0.5 else 0.0 }
        val b = song(30.0, 310.0)
        val played = play(a, b, 4.0, smart = true)
        assertEquals(48.0, played.nextAt.toDouble() / RATE, 0.11)
        // on a plain crossfade the silence is what fades
        assertEquals(56 * RATE, play(a, b, 4.0, smart = false).nextAt)
    }

    @Test fun `the next song comes in under a fade-out`() {
        // falls 40 dB over its last ten seconds
        val a = song(70.0, 200.0) { t -> 0.5 * if (t < 60) 1.0 else 10.0.pow(-40 * (t - 60) / 10 / 20) }
        val b = song(30.0, 310.0)
        val at = play(a, b, 3.0, smart = true).nextAt.toDouble() / RATE
        assertTrue(at in 63.0..65.0, "at $at")
        // a quiet break before a loud end isn't an end
        val back = song(70.0, 200.0) { t -> 0.5 * if (t < 60) 1.0 else if (t < 66) 10.0.pow(-40 * (t - 60) / 10 / 20) else 1.0 }
        assertEquals(67.0, play(back, b, 3.0, smart = true).nextAt.toDouble() / RATE, 0.11)
    }

    @Test fun `what fades out keeps its own loudness`() {
        val line = Handover(RATE)
        val l = FloatArray(RATE) { 1f }
        line.reset(keepTail = false, songStarts = true)
        line.push(l, l, RATE, RATE)
        line.finish(FadeAhead("a", 1.0, smart = false, ready = true))
        line.tailGain = 0.5f
        val next = FloatArray(RATE)
        line.mix(next, FloatArray(RATE), RATE)
        assertEquals(0.5f, next[0])
        assertEquals((0.5 * fadeOut(0.5)).toFloat(), next[RATE / 2], 1e-4f)
    }

    @Test fun `the rules of when to fade`() {
        fun track(id: String, album: AlbumRef? = null, ms: Long = 200_000) = youtubeTrack(id, id, listOf(ArtistRef(name = "x")), album, ms)
        val on = Transitions(seconds = 8)
        assertEquals(8.0, on.fadeBetween(track("a"), track("b"), 200_000))
        assertEquals(0.0, Transitions().fadeBetween(track("a"), track("b"), 200_000))
        // never longer than half of either song
        assertEquals(5.0, on.fadeBetween(track("a"), track("b", ms = 10_000), 200_000))
        assertEquals(3.0, on.fadeBetween(track("a"), track("b"), 6_000))
        val one = track("a", AlbumRef("m1", "One"))
        assertEquals(0.0, on.fadeBetween(one, track("b", AlbumRef("m1", "One")), 200_000))
        assertEquals(8.0, on.copy(albumsToo = true).fadeBetween(one, track("b", AlbumRef("m1", "One")), 200_000))
        assertEquals(8.0, on.fadeBetween(one, track("b", AlbumRef("m2", "One")), 200_000))
        assertTrue(sameAlbum(track("a", AlbumRef(title = "One")), track("b", AlbumRef(title = "ONE"))))
        assertEquals(0.0, on.fadeBetween(one, one.copy(source = TrackSource.Station), 200_000))
    }
}
