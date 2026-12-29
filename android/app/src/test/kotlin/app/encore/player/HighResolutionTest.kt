package app.encore.player

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import app.encore.player.playback.Unpack
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** sound finer than 16 bits goes through Media3 disguised as 16-bit sound with more channels, and comes back whole */
class HighResolutionTest {
    private fun through(encoding: Int, bytes: ByteBuffer): List<Float> {
        val unpack = Unpack()
        unpack.next = AudioProcessor.AudioFormat(96_000, 2, encoding)
        val disguised = AudioProcessor.AudioFormat(96_000, if (encoding == C.ENCODING_PCM_24BIT) 3 else 4, C.ENCODING_PCM_16BIT)
        assertEquals(AudioProcessor.AudioFormat(96_000, 2, C.ENCODING_PCM_FLOAT), unpack.configure(disguised))
        unpack.flush(AudioProcessor.StreamMetadata.DEFAULT)
        assertTrue(unpack.isActive)
        // the way Media3 asks whether there's more
        unpack.queueInput(AudioProcessor.EMPTY_BUFFER)
        unpack.queueInput(bytes)
        assertFalse(bytes.hasRemaining(), "all of it is taken")
        val out = unpack.output
        return List(out.remaining() / 4) { out.getFloat() }
    }

    private fun room(size: Int): ByteBuffer = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())

    @Test fun `every bit of 24 comes through`() {
        val samples = listOf(0, 1, -1, 8_388_607, -8_388_608, 1_234_567, -7_654_321, 255)
        val bytes = room(samples.size * 3)
        for (s in samples) for (b in 0..2) bytes.put((s shr (8 * b)).toByte())
        bytes.flip()
        assertEquals(samples, through(C.ENCODING_PCM_24BIT, bytes).map { (it * 8_388_608f).toInt() })
    }

    @Test fun `32 bits and floats come through`() {
        val ints = room(16).putInt(0).putInt(Int.MIN_VALUE).putInt(1 shl 30).putInt(-(1 shl 8)).also { it.flip() }
        assertEquals(listOf(0f, -1f, 0.5f, -1f / (1 shl 23)), through(C.ENCODING_PCM_32BIT, ints))
        val floats = room(8).putFloat(0.123f).putFloat(-1.5f).also { it.flip() }
        assertEquals(listOf(0.123f, -1.5f), through(C.ENCODING_PCM_FLOAT, floats))
    }

    @Test fun `ordinary sound is left alone`() {
        val unpack = Unpack()
        unpack.configure(AudioProcessor.AudioFormat(44_100, 2, C.ENCODING_PCM_16BIT))
        assertFalse(unpack.isActive)
    }
}
