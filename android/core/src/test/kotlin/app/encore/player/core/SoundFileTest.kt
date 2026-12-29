package app.encore.player.core

import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class SoundFileTest {
    private class Bytes(val data: ByteArray) : FileBytes {
        override val size get() = data.size.toLong()
        override fun read(at: Long, length: Int) = if (at >= data.size) ByteArray(0) else data.copyOfRange(at.toInt(), minOf(data.size.toLong(), at + length).toInt())
    }

    private fun file(name: String) = Bytes(javaClass.getResource("/$name")!!.readBytes())
    private fun all(wav: WavOf, file: FileBytes, from: Long = 0, step: Int = 7000): ByteArray {
        val out = ByteArrayOutputStream()
        while (from + out.size() < wav.size) out.write(wav.read(file, from + out.size(), step))
        return out.toByteArray()
    }
    private fun sha(data: ByteArray) = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }

    // made-up tones stored by ffmpeg, and the SHA-256 of what ffmpeg reads back; the desktop's files and sums
    @Test fun `every sample comes out as it was`() {
        for ((name, sound, sum) in listOf(
            Triple("cd.m4a", FileSound("alac", 44100, 16, true), "aaebdd46a1de759edbe8549acf8d5cc92b0feff53ada2b85fa599d2c924b2062"),
            Triple("mono.m4a", FileSound("alac", 48000, 16, true), "a8a8324e95a0d4c051991f2699bbaa11b2c0b4de6d0e6deefbef09d088f4621f"),
            Triple("hires.m4a", FileSound("alac", 96000, 24, true), "c9892c6bf8e9996e24f39175d8d231df3a8789c4fd9a79a915f9b98c0280fb00"),
            Triple("hires.aiff", FileSound("aiff", 48000, 24, true), "a46b6c139a5ba198b39665275bf5c1d4ec91edf1b8182798970e096620096f0b"),
        )) {
            val file = file(name)
            val (found, wav) = lookAt(file)!!
            assertEquals(sound, found, name)
            val data = all(wav!!, file)
            assertEquals(wav.size, data.size.toLong())
            assertEquals("RIFF", String(data, 0, 4))
            assertEquals(sum, sha(data.copyOfRange(44, data.size)), name)
        }
    }

    @Test fun `it can be read from anywhere`() {
        val file = file("hires.m4a")
        val wav = lookAt(file)!!.second!!
        val whole = all(wav, file)
        for (from in listOf(0, 43, 44, 24_631, 30_001, whole.size - 5)) assertContentEquals(whole.copyOfRange(from, whole.size), all(wav, file, from.toLong(), 997))
    }

    @Test fun `a WAV made of it reads as one, and what isn't lossless is left alone`() {
        val file = file("hires.m4a")
        val wav = Bytes(all(lookAt(file)!!.second!!, file))
        assertEquals(FileSound("wav", 96000, 24, true) to null, lookAt(wav))
        assertNull(lookAt(Bytes(ByteArray(500) { it.toByte() })))
        assertNull(lookAt(Bytes(ByteArray(10))))
    }

    @Test fun `a FLAC says what it is`() {
        // 96,000 samples a second, 2 channels, 24 bits
        val head = ByteArray(80)
        "fLaC".toByteArray().copyInto(head)
        val packed = (96_000 shl 12) or (1 shl 9) or (23 shl 4)
        for (i in 0..3) head[18 + i] = (packed ushr (24 - i * 8)).toByte()
        assertEquals(FileSound("flac", 96_000, 24, true) to null, lookAt(Bytes(head)))
    }

    @Test fun `a damaged packet is said to be, rather than played`() {
        val decoder = AlacDecoder(AlacConfig(4096, 16, 40, 10, 14, 2, 44100))
        assertFailsWith<DamagedSoundException> { decoder.decode(ByteArray(4)) }
        assertFailsWith<DamagedSoundException> { decoder.decode(ByteArray(40) { -1 }) }
    }
}
