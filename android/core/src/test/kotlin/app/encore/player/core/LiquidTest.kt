package app.encore.player.core

import org.junit.Test
import kotlin.math.hypot
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class LiquidTest {
    @Test fun `a spring gets where it's going and stops, however slow the frames`() {
        for (dt in listOf(1 / 120.0, 1 / 60.0, 0.05)) {
            val spring = LiquidSpring(0.0)
            spring.target = 100.0
            var t = 0.0
            while (t < 2) {
                inSlices(dt) { spring.step(it) }
                t += dt
            }
            assertTrue(spring.settled, "$dt")
            assertEquals(100.0, spring.value, 0.2)
        }
    }

    @Test fun `the opening pops up a blob, becomes the logo, fills the screen and runs away`() {
        val blob = Opening(0.4, 600.0)
        assertEquals(0.0, blob.rings)
        assertFalse(blob.gone)
        val logo = Opening(1.6, 600.0)
        assertTrue(logo.disc > 100)
        assertEquals(1.0, logo.rings)
        assertEquals(0.0, logo.ringsOff, 1e-9)
        assertEquals(0.0, logo.playOff, 1.0)
        val full = Opening(Opening.POUR - 0.001, 600.0)
        assertTrue(full.disc - full.ringsOff > 600)
        assertTrue(Opening(Opening.POUR, 600.0).gone)
        assertEquals(0.0, Opening(Opening.POUR, 600.0).drained)
        assertEquals(1.0, Opening(Opening.END, 600.0).drained)
    }

    @Test fun `the flood starts above the screen and ends below it, strands and all`() {
        for (height in listOf(480.0, 915.0, 1280.0)) {
            assertTrue(Flood(0.0, height).edge < -100)
            val end = Flood(1.0, height)
            assertTrue(end.edge - end.strands > height, "$height")
        }
    }

    @Test fun `the tab's drop starts and ends where it should, flat in between`() {
        val slide = TabSlide(40.0, 240.0)
        assertEquals(40.0, slide.at(0.0).x)
        assertEquals(240.0, slide.at(TabSlide.LENGTH).x, 1e-9)
        assertTrue(slide.at(TabSlide.LENGTH / 2).flatter > 12)
        assertEquals(0.0, slide.at(TabSlide.LENGTH).flatter, 1e-9)
    }

    @Test fun `a song's drop leaves the finger and lands on the mini player's cover at its size`() {
        val flight = SongFlight(LiquidPoint(200.0, 300.0), LiquidPoint(40.0, 700.0), 44.0)
        assertEquals(0.0, flight.at(0.0).half)
        val end = flight.at(SongFlight.LENGTH)
        assertEquals(40.0, end.x, 1e-9)
        assertEquals(700.0, end.y, 1e-9)
        assertEquals(22.0, end.half, 1e-9)
        assertEquals(0.0, end.round, 1e-9)
        assertEquals(LiquidPoint.Zero, end.stretch)
        var t = 0.0
        while (t < SongFlight.LENGTH) {
            val at = flight.at(t)
            assertTrue(at.y > 300 - 100 && hypot(at.stretch.x, at.stretch.y) < 1.4, "$t")
            t += 0.02
        }
    }

    @Test fun `splashed beads fall back and go, every other one of them water`() {
        val beads = Bead.splash(LiquidPoint(0.0, 0.0), 4, 260.0, LiquidPoint(0.0, 24.0))
        assertEquals(listOf(true, false, true, false), beads.map { it.water })
        repeat(200) { beads.forEach { it.step(0.008) } }
        assertTrue(beads.all { it.gone })
    }
}
