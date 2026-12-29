package app.encore.player.core

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

// What's in a music file, and its sound as a WAV when the phone can't play it as it is, after the desktop's `main/local/asWav.ts`:
// Apple Lossless and AIFF are turned into a WAV as they're read. Every sample is the file's own, and seeking anywhere works,
// since where each byte of the WAV comes from is known beforehand.

/** a file that can be read anywhere */
interface FileBytes {
    val size: Long
    /** up to [length] bytes from [at]; fewer only at the end */
    fun read(at: Long, length: Int): ByteArray
}

/** how a file's sound is stored */
data class FileSound(val codec: String, val sampleRate: Int, val bits: Int, val lossless: Boolean)

/** a file's sound as a WAV that's made as it's read */
class WavOf(val sound: FileSound, private val channels: Int, private val bytes: Long, private val pieceBytes: Int, private val piece: (FileBytes, Int) -> ByteArray) {
    val size get() = HEADER + bytes

    private val header: ByteArray = ByteBuffer.allocate(HEADER).order(ByteOrder.LITTLE_ENDIAN).apply {
        val frame = channels * sound.bits / 8
        put("RIFF".toByteArray()).putInt((HEADER - 8 + bytes).toInt()).put("WAVEfmt ".toByteArray()).putInt(16)
        putShort(1).putShort(channels.toShort()).putInt(sound.sampleRate).putInt(sound.sampleRate * frame).putShort(frame.toShort()).putShort(sound.bits.toShort())
        put("data".toByteArray()).putInt(bytes.toInt())
    }.array()

    /** the last piece made: reading goes on from it */
    private var last = -1
    private var made = ByteArray(0)

    /** some bytes of the WAV from [at], as many as are at hand (up to [length]); empty at its end */
    fun read(file: FileBytes, at: Long, length: Int): ByteArray {
        if (at >= size) return ByteArray(0)
        if (at < HEADER) return header.copyOfRange(at.toInt(), min(HEADER.toLong(), at + length).toInt())
        val index = ((at - HEADER) / pieceBytes).toInt()
        if (index != last) {
            made = piece(file, index)
            last = index
        }
        val from = (at - HEADER - index.toLong() * pieceBytes).toInt()
        if (from >= made.size) throw DamagedSoundException("The file ends early")
        return made.copyOfRange(from, min(made.size, from + length))
    }

    private companion object {
        const val HEADER = 44
    }
}

private fun ByteArray.big(): ByteBuffer = ByteBuffer.wrap(this)
private fun ByteBuffer.name(at: Int) = String(CharArray(4) { (get(at + it).toInt() and 0xff).toChar() })
private fun ByteBuffer.word(at: Int) = getInt(at).toLong() and 0xffffffffL
private fun ByteBuffer.part(from: Int, to: Int = limit()): ByteBuffer = duplicate().apply { position(from); limit(to) }.slice()

/** what a file is, from its first bytes; null when it's none of the lossless kinds this knows */
fun lookAt(file: FileBytes): Pair<FileSound, WavOf?>? {
    val head = file.read(0, 64).big()
    if (head.limit() < 44) return null
    val name = head.name(0)
    return when {
        name == "fLaC" -> {
            // the stream's own description comes first: 20 bits of rate, 3 of channels, 5 of depth
            val packed = head.getInt(18)
            FileSound("flac", packed ushr 12, ((packed ushr 4) and 31) + 1, true) to null
        }
        name == "RIFF" && head.name(8) == "WAVE" -> wav(file)?.let { it to null }
        name == "FORM" -> aiff(file)?.let { it.sound to it }
        head.name(4) == "ftyp" -> appleLossless(file)?.let { it.sound to it }
        else -> null
    }
}

private fun wav(file: FileBytes): FileSound? {
    var at = 12L
    while (at + 8 <= file.size) {
        val chunk = file.read(at, 24).big().order(ByteOrder.LITTLE_ENDIAN)
        if (chunk.limit() < 24) return null
        if (chunk.name(0) == "fmt ") return FileSound("wav", chunk.getInt(12), chunk.getShort(22).toInt(), true)
        val length = chunk.word(4)
        at += 8 + length + length % 2
    }
    return null
}

// ---- AIFF ----

private fun aiff(file: FileBytes): WavOf? {
    val kind = file.read(8, 4).big().name(0)
    if (kind != "AIFF" && kind != "AIFC") return null
    var channels = 0
    var bits = 0
    var rate = 0
    var swapped = true
    var start = 0L
    var bytes = 0L
    var at = 12L
    while (at + 8 <= file.size && (channels == 0 || start == 0L)) {
        val chunk = file.read(at, 34).big()
        if (chunk.limit() < 16) break
        val length = chunk.word(4)
        when (chunk.name(0)) {
            "COMM" -> {
                val packing = if (kind == "AIFC") chunk.name(26) else "NONE"
                if (packing != "NONE" && packing != "sowt") return null
                channels = chunk.getShort(8).toInt()
                bits = chunk.getShort(14).toInt()
                // the rate is an 80-bit number
                val exponent = (chunk.getShort(16).toInt() and 0x7fff) - 16383
                rate = (chunk.word(18) * 2.0.pow(exponent - 31) + chunk.word(22) * 2.0.pow(exponent - 63)).roundToInt()
                swapped = packing == "NONE"
            }
            "SSND" -> {
                val offset = chunk.word(8)
                start = at + 16 + offset
                bytes = min(length - 8 - offset, file.size - start)
            }
        }
        at += 8 + length + length % 2
    }
    if (channels !in 1..8 || bits !in listOf(8, 16, 24, 32) || rate <= 0 || start == 0L) return null
    val width = bits / 8
    val frame = channels * width
    val piece = frame * 8192
    return WavOf(FileSound("aiff", rate, bits, true), channels, bytes / frame * frame, piece) { from, index ->
        val data = from.read(start + index.toLong() * piece, piece)
        if (width == 1) for (i in data.indices) data[i] = (data[i].toInt() xor 0x80).toByte()
        else if (swapped) for (i in 0..data.size - width step width) data.reverse(i, i + width)
        data
    }
}

// ---- Apple Lossless in an MP4 ----

private fun boxes(data: ByteBuffer): List<Pair<String, ByteBuffer>> {
    val out = mutableListOf<Pair<String, ByteBuffer>>()
    var at = 0
    while (at + 8 <= data.limit()) {
        var size = data.word(at)
        var head = 8
        if (size == 1L && at + 16 <= data.limit()) {
            size = data.getLong(at + 8)
            head = 16
        } else if (size == 0L) size = (data.limit() - at).toLong()
        if (size < head || at + size > data.limit()) break
        out += data.name(at + 4) to data.part(at + head, (at + size).toInt())
        at += size.toInt()
    }
    return out
}

private fun ByteBuffer.inside(vararg path: String): ByteBuffer? = path.fold(this as ByteBuffer?) { within, type -> within?.let(::boxes)?.firstOrNull { it.first == type }?.second }

/** the part of an MP4 that says where everything is; it can be at either end */
private fun movie(file: FileBytes): ByteBuffer? {
    var at = 0L
    while (at + 8 <= file.size) {
        val head = file.read(at, 16).big()
        if (head.limit() < 8) return null
        var length = head.word(0)
        var skip = 8
        if (length == 1L && head.limit() == 16) {
            length = head.getLong(8)
            skip = 16
        } else if (length == 0L) length = file.size - at
        if (length < skip) return null
        if (head.name(4) == "moov") return if (length > 64 * 1024 * 1024) null else file.read(at + skip, (length - skip).toInt()).big()
        at += length
    }
    return null
}

/** where each packet is, from the MP4's tables */
private fun packets(table: ByteBuffer): Pair<LongArray, IntArray>? {
    val stsz = table.inside("stsz") ?: return null
    val stsc = table.inside("stsc") ?: return null
    val stco = table.inside("stco")
    val co64 = table.inside("co64")
    val chunks = (stco ?: co64 ?: return null).getInt(4)
    val same = stsz.getInt(4)
    val count = stsz.getInt(8)
    val at = LongArray(count)
    val sizes = IntArray(count)
    var n = 0
    var run = 0
    val runs = stsc.getInt(4)
    for (chunk in 0 until chunks) {
        while (run + 1 < runs && stsc.getInt(8 + (run + 1) * 12) - 1 <= chunk) run++
        var from = stco?.word(8 + chunk * 4) ?: co64!!.getLong(8 + chunk * 8)
        for (i in 0 until stsc.getInt(12 + run * 12)) {
            if (n >= count) return at to sizes
            sizes[n] = if (same != 0) same else stsz.getInt(12 + n * 4)
            at[n] = from
            from += sizes[n]
            n++
        }
    }
    return at to sizes
}

private fun appleLossless(file: FileBytes): WavOf? {
    for ((type, track) in boxes(movie(file) ?: return null)) {
        if (type != "trak") continue
        val table = track.inside("mdia", "minf", "stbl") ?: continue
        val (kind, entry) = table.inside("stsd")?.let { boxes(it.part(8)) }?.firstOrNull() ?: continue
        if (kind != "alac") continue
        // the description of the sound has the settings in another box called "alac"
        val config = entry.part(min(28, entry.limit())).inside("alac")?.let { AlacConfig.read(it.part(4)) } ?: return null
        val (at, sizes) = packets(table) ?: return null
        val stts = table.inside("stts") ?: return null
        val samples = (0 until stts.getInt(4)).sumOf { stts.word(8 + it * 8) * stts.word(12 + it * 8) }
        val decoder = AlacDecoder(config)
        val frame = config.channels * decoder.sampleBytes
        return WavOf(FileSound("alac", config.sampleRate, decoder.sampleBytes * 8, true), config.channels, samples * frame, config.frameLength * frame) { from, index ->
            if (index >= at.size) throw DamagedSoundException("The file ends early")
            decoder.decode(from.read(at[index], max(0, sizes[index])))
        }
    }
    return null
}
