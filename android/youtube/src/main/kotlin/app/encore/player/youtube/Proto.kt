package app.encore.player.youtube

import java.io.ByteArrayOutputStream
import java.io.IOException

// Just enough protobuf for SABR, YouTube's streaming protocol (Sabr.kt): writing a message field by field, and reading one
// back into its fields. Field numbers come from googlevideo's protos. The iPhone's Protobuf.swift, in Kotlin.

/** builds one protobuf message */
internal class ProtoWriter {
    private val out = ByteArrayOutputStream()
    val bytes: ByteArray get() = out.toByteArray()

    private fun varint(value: Long) {
        var rest = value
        while (rest and 0x7FL.inv() != 0L) {
            out.write((rest and 0x7F or 0x80).toInt())
            rest = rest ushr 7
        }
        out.write(rest.toInt())
    }

    private fun key(field: Int, wireType: Int) = varint((field shl 3 or wireType).toLong())

    /** int32, int64 and uint64 (a negative number takes ten bytes, as protobuf has it) */
    fun int(field: Int, value: Long) {
        key(field, 0)
        varint(value)
    }

    fun int(field: Int, value: Int) = int(field, value.toLong())

    fun bool(field: Int, value: Boolean) = int(field, if (value) 1L else 0L)

    fun data(field: Int, value: ByteArray) {
        key(field, 2)
        varint(value.size.toLong())
        out.write(value, 0, value.size)
    }

    fun string(field: Int, value: String) = data(field, value.toByteArray())

    fun message(field: Int, build: ProtoWriter.() -> Unit) = data(field, ProtoWriter().apply(build).bytes)

    /** a repeated number field, packed into one run the way proto3 writes them */
    fun packed(field: Int, values: List<Long>) {
        if (values.isEmpty()) return
        data(field, ProtoWriter().apply { values.forEach { varint(it) } }.bytes)
    }
}

internal class ProtoException(message: String) : IOException(message)

/** one protobuf message, read into its fields (the last value wins for a single field) */
internal class ProtoMessage(private val data: ByteArray) {
    private sealed interface Value
    private class Number(val value: Long) : Value
    private class Bytes(val value: ByteArray) : Value

    private val fields = HashMap<Int, MutableList<Value>>()
    private var at = 0

    init {
        while (at < data.size) {
            val key = varint()
            val value = when ((key and 7).toInt()) {
                0 -> Number(varint())
                1 -> Number(fixed(8))
                2 -> {
                    val length = varint()
                    if (length < 0 || length > data.size - at) throw ProtoException("a field runs past the end")
                    Bytes(data.copyOfRange(at, at + length.toInt())).also { at += length.toInt() }
                }
                5 -> Number(fixed(4))
                else -> throw ProtoException("wire type ${key and 7} isn't one SABR uses")
            }
            fields.getOrPut((key ushr 3).toInt()) { mutableListOf() } += value
        }
    }

    private fun varint(): Long {
        var value = 0L
        var shift = 0
        while (at < data.size) {
            val byte = data[at++].toInt()
            if (shift < 64) value = value or ((byte and 0x7F).toLong() shl shift)
            if (byte and 0x80 == 0) return value
            shift += 7
        }
        throw ProtoException("a number runs past the end")
    }

    private fun fixed(size: Int): Long {
        if (at + size > data.size) throw ProtoException("a number runs past the end")
        var value = 0L
        for (i in 0 until size) value = value or ((data[at + i].toLong() and 0xFF) shl (8 * i))
        at += size
        return value
    }

    fun int(field: Int): Long? = (fields[field]?.lastOrNull { it is Number } as? Number)?.value
    fun bool(field: Int): Boolean? = int(field)?.let { it != 0L }
    fun data(field: Int): ByteArray? = (fields[field]?.lastOrNull { it is Bytes } as? Bytes)?.value
    fun string(field: Int): String? = data(field)?.decodeToString()
    fun message(field: Int): ProtoMessage? = data(field)?.let(::orNull)
    fun messages(field: Int): List<ProtoMessage> = fields[field].orEmpty().mapNotNull { (it as? Bytes)?.let { bytes -> orNull(bytes.value) } }

    /** a repeated number field, packed or not */
    fun ints(field: Int): List<Long> = fields[field].orEmpty().flatMap { value ->
        when (value) {
            is Number -> listOf(value.value)
            is Bytes -> buildList {
                var at = 0
                while (at < value.value.size) {
                    var number = 0L
                    var shift = 0
                    while (at < value.value.size) {
                        val byte = value.value[at++].toInt()
                        if (shift < 64) number = number or ((byte and 0x7F).toLong() shl shift)
                        shift += 7
                        if (byte and 0x80 == 0) break
                    }
                    add(number)
                }
            }
        }
    }

    companion object {
        fun orNull(bytes: ByteArray): ProtoMessage? = try {
            ProtoMessage(bytes)
        } catch (e: ProtoException) {
            null
        }
    }
}
