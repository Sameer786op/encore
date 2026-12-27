package app.encore.player.sources

// What an MP3 says about itself in the header of its frames: how many kbps it really has.

private val KBPS_1 = intArrayOf(0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0)
/** MPEG 2 and 2.5, for the lower sample rates */
private val KBPS_2 = intArrayOf(0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0)
private val RATES = intArrayOf(44100, 48000, 32000, 0)

/** [at] is where the frame starts, [bytes] how long it is */
data class Mp3Frame(val kbps: Int, val sampleRate: Int, val at: Int, val bytes: Int)

private fun ByteArray.u(i: Int) = this[i].toInt() and 0xFF

private fun frameAt(b: ByteArray, at: Int, end: Int): Mp3Frame? {
    // eleven bits set, layer III
    if (at + 4 > end || b.u(at) != 0xFF || (b.u(at + 1) and 0xE6) != 0xE2) return null
    val version = (b.u(at + 1) shr 3) and 3
    if (version == 1) return null
    val kbps = (if (version == 3) KBPS_1 else KBPS_2)[b.u(at + 2) shr 4]
    val rate = RATES[(b.u(at + 2) shr 2) and 3]
    if (kbps == 0 || rate == 0) return null
    val sampleRate = if (version == 3) rate else if (version == 2) rate / 2 else rate / 4
    val padding = (b.u(at + 2) shr 1) and 1
    return Mp3Frame(kbps, sampleRate, at, (if (version == 3) 144 else 72) * kbps * 1000 / sampleRate + padding)
}

/** the first frame that another one follows, since the start of one turns up in the sound itself too */
fun firstFrame(bytes: ByteArray, from: Int = 0, end: Int = bytes.size): Mp3Frame? {
    var at = from
    while (at + 4 <= end) {
        val frame = frameAt(bytes, at, end)
        if (frame != null && (at + frame.bytes + 4 > end || frameAt(bytes, at + frame.bytes, end) != null)) return frame
        at++
    }
    return null
}

/** how long the tag at the very start is (the song's name, often its cover), or 0 without one */
fun tagLength(b: ByteArray): Int {
    if (b.size < 10 || b[0] != 'I'.code.toByte() || b[1] != 'D'.code.toByte() || b[2] != '3'.code.toByte()) return 0
    return 10 + ((b.u(6) and 127) shl 21) + ((b.u(7) and 127) shl 14) + ((b.u(8) and 127) shl 7) + (b.u(9) and 127)
}
