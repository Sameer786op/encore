package app.encore.player.core

import org.junit.Test
import kotlin.math.abs
import kotlin.math.exp
import kotlin.random.Random
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class LakeTest {
    // ---- the beat ----

    /** a kick drum [bpm] times a minute between two loudnesses, seen 60 times a second */
    private fun kicks(bpm: Double, quiet: Double, loud: Double, seconds: Int = 12): Int {
        val finder = BeatFinder()
        var found = 0
        for (i in 0 until seconds * 60) {
            val beat = i / 60.0 * bpm / 60
            finder.feed(quiet + (loud - quiet) * exp(-(beat % 1) * 5), 1 / 60.0)
            // the first seconds are for learning the song
            if (finder.kick > 0 && i > 240) found++
        }
        return found
    }

    @Test fun `it finds every kick of a loud song and a soft one`() {
        val beats = (12 - 4) * 126 / 60.0
        for ((quiet, loud) in listOf(0.4 to 0.9, 0.2 to 0.42)) assertTrue(abs(kicks(126.0, quiet, loud) - beats) <= 2)
    }

    @Test fun `it doesn't invent kicks in a steady tone or in silence`() {
        assertEquals(0, kicks(126.0, 0.6, 0.6))
        assertEquals(0, kicks(126.0, 0.0, 0.0))
    }

    // ---- the lake ----

    private val spot = LakeSpot(20.0, 98.0, 156.0, 156.0)

    private fun lake() = LakeScene(Random(1)).apply { resize(411.0, 914.0) }

    private fun LakeScene.run(seconds: Double, arrived: Boolean = true) = repeat((seconds * 60).toInt()) { step(1 / 60.0) { arrived } }

    /** where a point of the lake is on the screen, in dp */
    private fun LakeScene.onScreen(x: Double, y: Double, z: Double): Pair<Double, Double> {
        look()
        val w = view[3] * x + view[7] * y + view[11] * z + view[15]
        val px = (view[0] * x + view[4] * y + view[8] * z + view[12]) / w
        val py = (view[1] * x + view[5] * y + view[9] * z + view[13]) / w
        return (px + 1) / 2 * width to (1 - py) / 2 * height
    }

    @Test fun `undoing a matrix`() {
        val m = doubleArrayOf(2.0, 0.0, 0.0, 0.0, 0.0, 3.0, 1.0, 0.0, 0.0, 0.0, 4.0, 0.0, 5.0, 6.0, 7.0, 1.0)
        val one = multiply(m, invert(m))
        for (i in 0 until 16) assertEquals(if (i % 5 == 0) 1.0 else 0.0, one[i], 1e-9)
    }

    @Test fun `the cover fills the place that's kept for it, wherever that is`() {
        for (at in listOf(spot, LakeSpot(56.0, 104.0, 300.0, 300.0), LakeSpot(24.0, 60.0, 220.0, 220.0))) {
            val lake = lake()
            lake.open()
            lake.play("a")
            lake.stand(at)
            lake.run(3.0)
            val cover = assertNotNull(lake.front)
            val (left, top) = lake.onScreen(cover.x - cover.size / 2, cover.y + cover.size / 2, LakeScene.DEEP)
            val (right, bottom) = lake.onScreen(cover.x + cover.size / 2, cover.y - cover.size / 2, LakeScene.DEEP)
            assertEquals(at.x, left, 5.0)
            assertEquals(at.x + at.width, right, 5.0)
            assertEquals(at.y, top, 7.0)
            assertEquals(at.y + at.height, bottom, 7.0)
            assertEquals(1.0, cover.picture, 0.01)
        }
    }

    @Test fun `a new song's cover rises as the old one sinks and goes`() {
        val lake = lake()
        lake.open()
        lake.play("a")
        lake.stand(spot)
        lake.run(2.0)
        lake.play("b")
        lake.run(0.1)
        assertEquals(listOf("a", "b"), lake.shown.map { it.key })
        lake.run(2.0)
        assertEquals(listOf("b"), lake.shown.map { it.key })
        assertTrue(lake.front!!.y > 0)
    }

    @Test fun `with no place to stand there's no cover, and half out it's half way up`() {
        val lake = lake()
        lake.open()
        lake.play("a")
        lake.stand(spot)
        lake.run(2.0)
        val up = lake.front!!.y
        lake.stand(spot, rise = 0.5)
        lake.run(1.0)
        assertTrue(lake.front!!.y < up * 0.5)
        lake.stand(null)
        lake.run(2.0)
        assertNull(lake.front)
        assertTrue(lake.shown.isEmpty())
    }

    @Test fun `it comes to rest once the waves are told to`() {
        val lake = lake()
        lake.open()
        lake.play("a")
        lake.stand(spot)
        lake.run(3.0)
        assertFalse(lake.still)
        assertTrue(lake.calm)
        lake.run(false)
        lake.run(8.0)
        assertTrue(lake.still)
    }

    @Test fun `a finger on the lava sends out a ring, one in the sky doesn't`() {
        val lake = lake()
        lake.open()
        lake.play("a")
        lake.stand(spot)
        lake.run(3.0)
        lake.look()
        assertFalse(lake.touch(200.0, 40.0))
        val before = lake.rings.filterIndexed { i, v -> i % 4 == 3 && v > 0 }.size
        assertTrue(lake.touch(300.0, 300.0))
        assertEquals(before + 1, lake.rings.filterIndexed { i, v -> i % 4 == 3 && v > 0 }.size)
        assertTrue(lake.drops.any { it.r > 0 })
        lake.run(4.0)
        assertTrue(lake.drops.none { it.r > 0 })
    }

    @Test fun `words rise out of it and sink again`() {
        val lake = lake()
        lake.clip = 330.0
        lake.open()
        lake.say("VYSE")
        lake.run(2.0)
        assertEquals("VYSE", lake.letters.single().text)
        assertEquals(1.0, lake.letters.single().alpha, 0.01)
        lake.say("")
        lake.run(2.0)
        assertTrue(lake.letters.isEmpty())
    }
}
