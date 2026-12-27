package app.encore.player.core

import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class RecordSpeedTest {
    private val rate = 48_000.0
    private fun tone(frames: Int, hz: Double) = FloatArray(frames) { (0.5 * sin(2 * PI * hz * it / rate)).toFloat() }

    private fun run(record: RecordSpeed, input: FloatArray, sizes: List<Int> = listOf(1024)): FloatArray {
        val out = ArrayList<Float>()
        var at = 0
        var turn = 0
        while (at < input.size) {
            val n = minOf(sizes[turn++ % sizes.size], input.size - at)
            val piece = input.copyOfRange(at, at + n)
            val got = record.process(piece, piece, n)
            for (i in 0 until got) out += record.outL[i]
            at += n
        }
        return out.toFloatArray()
    }

    /** how strong a tone is, and how much there is of anything else */
    private fun measure(x: FloatArray, hz: Double): Pair<Double, Double> {
        val from = 2000
        val n = x.size - 4000
        var re = 0.0
        var im = 0.0
        for (i in 0 until n) {
            re += x[from + i] * cos(2 * PI * hz * i / rate)
            im += x[from + i] * sin(2 * PI * hz * i / rate)
        }
        re *= 2.0 / n
        im *= 2.0 / n
        var rest = 0.0
        for (i in 0 until n) {
            val off = x[from + i] - (re * cos(2 * PI * hz * i / rate) + im * sin(2 * PI * hz * i / rate))
            rest += off * off
        }
        return sqrt(re * re + im * im) to 10 * log10(rest / n / 0.125)
    }

    @Test fun `a tone moves with the speed and stays clean`() {
        for (speed in listOf(0.5, 0.8, 1.25, 1.35, 2.0)) {
            for (hz in listOf(440.0, 5000.0)) {
                val out = run(RecordSpeed().also { it.speed = speed }, tone(48_000, hz))
                // all but the last few samples, which wait for what comes after them
                assertEquals((48_000 - 32) / speed, out.size.toDouble(), 2.0)
                val (level, rest) = measure(out, hz * speed)
                println("SPEED $speed× $hz Hz: level ${"%.4f".format(level)}, the rest $rest dB")
                assertEquals(0.5, level, 0.005)
                assertTrue(rest < -60, "$speed $hz: $rest")
            }
        }
    }

    @Test fun `sped up, nothing folds back over the top`() {
        // 20 kHz at twice the speed would be 40 kHz: it goes, rather than coming back as 8 kHz
        val out = run(RecordSpeed().also { it.speed = 2.0 }, tone(48_000, 20_000.0))
        assertTrue(out.drop(2000).dropLast(2000).maxOf { abs(it) } < 0.001)
    }

    @Test fun `the size of the pieces doesn't matter, and a new speed carries on without a seam`() {
        val input = tone(30_000, 700.0)
        val whole = run(RecordSpeed().also { it.speed = 1.25 }, input)
        assertContentEquals(whole, run(RecordSpeed().also { it.speed = 1.25 }, input, listOf(1, 700, 33, 1024, 5)))
        val record = RecordSpeed()
        val first = run(record, input)
        record.speed = 0.8
        val both = first + run(record, FloatArray(30_000) { (0.5 * sin(2 * PI * 700.0 * (30_000 + it) / rate)).toFloat() })
        val steepest = (1 until both.size).drop(100).maxOf { abs(both[it] - both[it - 1]) }
        assertTrue(steepest < 0.5 * 2 * PI * 700 / rate * 1.05, "$steepest")
    }
}
