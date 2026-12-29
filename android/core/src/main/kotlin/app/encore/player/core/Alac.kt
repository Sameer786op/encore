package app.encore.player.core

import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sign

// Apple Lossless, which Android phones can't be counted on to play: the desktop's decoder (`main/local/alac.ts`), from Apple's
// open description of the format. One or two channels at 16 to 32 bits; each packet decodes on its own.

class AlacConfig(
    /** samples in a packet, for each channel */
    val frameLength: Int,
    val bits: Int,
    val historyMult: Int,
    val history: Int,
    val limit: Int,
    val channels: Int,
    val sampleRate: Int,
) {
    companion object {
        /** the settings a file starts with, or null when it isn't one we can play */
        fun read(cookie: ByteBuffer): AlacConfig? {
            if (cookie.remaining() < 24) return null
            val at = cookie.position()
            fun byte(i: Int) = cookie.get(at + i).toInt() and 0xff
            val config = AlacConfig(cookie.getInt(at), byte(5), byte(6), byte(7), byte(8), byte(9), cookie.getInt(at + 20))
            val fine = config.bits in listOf(16, 20, 24, 32) && config.channels in 1..2 && config.frameLength in 1..16384 && config.sampleRate > 0
            return config.takeIf { fine }
        }
    }
}

class DamagedSoundException(message: String) : java.io.IOException(message)

private class Bits(private val data: ByteArray) {
    private var at = 0

    /** up to 25 bits from here, without moving on; past the end there are zeros */
    fun peek(count: Int): Int {
        val byte = at shr 3
        fun b(i: Int) = if (byte + i < data.size) data[byte + i].toInt() and 0xff else 0
        val word = (b(0) shl 24) or (b(1) shl 16) or (b(2) shl 8) or b(3)
        return (word shl (at and 7)) ushr (32 - count)
    }

    fun skip(count: Int) {
        at += count
    }

    fun read(count: Int): Int {
        if (count == 0) return 0
        if (count > 24) return (read(count - 16) shl 16) or read(16)
        return peek(count).also { at += count }
    }

    fun readSigned(count: Int): Int = read(count).let { if (count == 32) it else (it shl (32 - count)) shr (32 - count) }

    /** how many ones come before the next zero, nine at most (the zero goes with them when there are fewer) */
    fun ones(): Int {
        var n = 0
        while (n < 9 && read(1) == 1) n++
        return n
    }

    val over get() = at > data.size * 8
}

private fun log2(n: Int) = 31 - Integer.numberOfLeadingZeros(n)

class AlacDecoder(val config: AlacConfig) {
    private val out = Array(config.channels) { IntArray(config.frameLength) }
    private val low = Array(config.channels) { IntArray(config.frameLength) }
    private val errors = IntArray(config.frameLength)

    /** bytes for one sample of one channel in what [decode] gives: 20-bit sound comes as 24 */
    val sampleBytes get() = (config.bits + 7) / 8

    /** a packet's sound, the channels by turns, lowest byte first; throws when it's damaged */
    fun decode(packet: ByteArray): ByteArray {
        val bits = Bits(packet)
        var done = 0
        var samples = 0
        while (done < config.channels) {
            val kind = bits.read(3)
            // 0 is one channel and 1 is two; the others carry no sound of ours
            if (kind == 7) break
            if (kind > 1 || done + kind + 1 > config.channels) throw DamagedSoundException("ALAC: unexpected part $kind")
            samples = element(bits, done, kind + 1)
            done += kind + 1
        }
        if (done < config.channels || bits.over) throw DamagedSoundException("ALAC: a packet is cut short")
        return interleave(samples)
    }

    private class Way(val mode: Int, val quant: Int, val mult: Int, val coefs: IntArray)

    private fun element(bits: Bits, first: Int, count: Int): Int {
        bits.skip(16)
        val sized = bits.read(1) == 1
        val lowBits = bits.read(2) * 8
        val packed = bits.read(1) == 0
        val samples = if (sized) bits.read(32) else config.frameLength
        if (samples !in 0..config.frameLength) throw DamagedSoundException("ALAC: a packet is too long")
        if (!packed) {
            for (i in 0 until samples) for (c in 0 until count) out[first + c][i] = bits.readSigned(config.bits)
            return samples
        }
        val width = config.bits - lowBits + count - 1
        if (width > 32) throw DamagedSoundException("ALAC: samples are too wide")
        val shift = bits.read(8)
        val weight = bits.read(8)
        val ways = List(count) {
            val mode = bits.read(4)
            val quant = bits.read(4)
            val mult = bits.read(3)
            val coefs = IntArray(bits.read(5))
            for (i in coefs.indices.reversed()) coefs[i] = bits.readSigned(16)
            Way(mode, quant, mult, coefs)
        }
        if (lowBits > 0) for (i in 0 until samples) for (c in 0 until count) low[first + c][i] = bits.read(lowBits)
        for ((c, way) in ways.withIndex()) {
            numbers(bits, samples, width, way.mult * config.historyMult / 4)
            if (way.mode == 15) predict(errors, errors, samples, width, IntArray(31), 0)
            predict(errors, out[first + c], samples, width, way.coefs, way.quant)
        }
        // two channels are kept as one and what the other differs by
        if (count == 2 && weight != 0) {
            val left = out[first]
            val right = out[first + 1]
            for (i in 0 until samples) {
                val a = left[i] - ((right[i] * weight) shr shift)
                left[i] = right[i] + a
                right[i] = a
            }
        }
        if (lowBits > 0) for (c in 0 until count) for (i in 0 until samples) out[first + c][i] = (out[first + c][i] shl lowBits) or low[first + c][i]
        return samples
    }

    /** how far each sample is from what was predicted: small numbers take few bits, and runs of nothing hardly any */
    private fun numbers(bits: Bits, samples: Int, width: Int, mult: Int) {
        var history = config.history
        var sign = 0
        var i = 0
        while (i < samples) {
            // 32-bit sound has numbers too big for an Int's sign
            val x = (scalar(bits, min(log2((history shr 9) + 3), config.limit), width).toLong() and 0xffffffffL) + sign
            sign = 0
            errors[i] = (if (x and 1L == 0L) x shr 1 else -((x + 1) shr 1)).toInt()
            history = if (x > 0xffff) 0xffff else (history + x * mult - ((history.toLong() * mult) shr 9)).toInt()
            if (history < 128 && i + 1 < samples) {
                val run = scalar(bits, min(7 - log2(max(1, history)) + ((history + 16) shr 6), config.limit), 16)
                val zeros = min(run, samples - i - 1)
                errors.fill(0, i + 1, i + 1 + zeros)
                i += zeros
                if (run <= 0xffff) sign = 1
                history = 0
            }
            i++
        }
    }

    private fun interleave(samples: Int): ByteArray {
        val size = sampleBytes
        // 20-bit sound sits at the top of its 24
        val up = size * 8 - config.bits
        val bytes = ByteArray(samples * config.channels * size)
        var at = 0
        for (i in 0 until samples) for (channel in out) {
            val v = channel[i] shl up
            for (b in 0 until size) bytes[at++] = (v shr (b * 8)).toByte()
        }
        return bytes
    }
}

private fun scalar(bits: Bits, k: Int, width: Int): Int {
    val ones = bits.ones()
    if (ones > 8) return bits.read(width)
    if (k <= 1) return ones
    val extra = bits.peek(k)
    val x = ones * ((1 shl k) - 1)
    if (extra > 1) {
        bits.skip(k)
        return x + extra - 1
    }
    bits.skip(k - 1)
    return x
}

/** turns the differences into samples; the prediction learns from each one as it goes */
private fun predict(errors: IntArray, out: IntArray, samples: Int, width: Int, coefs: IntArray, quant: Int) {
    if (samples == 0) return
    val spare = 32 - width
    fun fit(n: Int) = (n shl spare) shr spare
    val order = coefs.size
    out[0] = errors[0]
    if (order == 0) {
        if (out !== errors) errors.copyInto(out, 1, 1, samples)
        return
    }
    val warm = if (order == 31) samples else min(order + 1, samples)
    for (i in 1 until warm) out[i] = fit(out[i - 1] + errors[i])
    val half = if (quant > 0) 1 shl (quant - 1) else 0
    for (i in warm until samples) {
        val base = out[i - order - 1]
        var sum = 0
        for (j in 0 until order) sum += (out[i - order + j] - base) * coefs[j]
        var error = errors[i]
        out[i] = fit(((sum + half) shr quant) + base + error)
        val way = error.sign
        var j = 0
        while (j < order && error * way > 0) {
            val difference = base - out[i - order + j]
            val sign = difference.sign * way
            coefs[j] -= sign
            error -= ((difference * sign) shr quant) * (j + 1)
            j++
        }
    }
}
