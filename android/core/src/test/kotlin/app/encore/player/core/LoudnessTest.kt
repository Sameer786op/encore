package app.encore.player.core

import org.junit.Test
import kotlin.math.PI
import kotlin.math.pow
import kotlin.math.sin
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LoudnessTest {
    private val rate = 48_000

    /** [seconds] of a 997 Hz tone, as loud in both ears */
    private fun LoudnessListener.hear(dbfs: Double, seconds: Double): Int {
        val a = 10.0.pow(dbfs / 20)
        val piece = FloatArray(1024)
        var better = 0
        var n = 0
        while (n < seconds * rate) {
            for (i in piece.indices) piece[i] = (a * sin(2 * PI * 997 * n++ / rate)).toFloat()
            if (add(piece, piece, piece.size)) better++
        }
        return better
    }

    @Test
    fun `a tone is as loud as the standard says`() {
        // in both ears a full 997 Hz tone is 0 LUFS, so 14 above YouTube's level
        for (level in listOf(-6.0, -14.0, -23.0)) {
            val listener = LoudnessListener(rate.toDouble(), isSong = false)
            listener.hear(level, 4.0)
            assertEquals(level - YOUTUBE_LUFS, listener.db, 0.25)
        }
    }

    @Test
    fun `pauses don't count, and it's settled after half a minute`() {
        val listener = LoudnessListener(rate.toDouble(), isSong = false)
        listener.hear(-10.0, 5.0)
        assertFalse(listener.worthKeeping)
        listener.hear(-80.0, 12.0)
        listener.hear(-10.0, 16.0)
        assertEquals(4.0, listener.db, 0.4)
        assertTrue(listener.settled && listener.worthKeeping)
        assertEquals(0, listener.hear(-40.0, 5.0))
    }

    @Test
    fun `a song that starts quietly isn't turned up before its loud part comes`() {
        val listener = LoudnessListener(rate.toDouble(), isSong = true)
        listener.hear(-30.0, 10.0)
        assertEquals(LIKELY_DB, listener.db)
        listener.hear(-6.0, 25.0)
        assertEquals(8.0, listener.db, 0.4)
        // one that stays quiet is a quiet one
        val quiet = LoudnessListener(rate.toDouble(), isSong = true)
        quiet.hear(-24.0, 40.0)
        assertEquals(-10.0, quiet.db, 0.4)
    }
}
