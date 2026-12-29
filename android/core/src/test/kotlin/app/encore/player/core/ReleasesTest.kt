package app.encore.player.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ReleasesTest {
    private val day = 24L * 60 * 60 * 1000
    private val now = 1_798_500_000_000
    private fun artist(name: String) = ArtistSummary("UC$name", name)
    private fun album(id: String, year: String? = "2026", kind: String? = "Single") = AlbumSummary(id, "Song $id", year = year, kind = kind)
    private fun seen(id: String, by: String, at: Long = now, baseline: Boolean = false, year: String? = "2026") = SeenRelease(album(id, year), artist(by), at, baseline)

    @Test fun `what was out at the first look is not new`() {
        val first = diffReleases(artist("a"), listOf(album("1"), album("2")), emptySet(), firstLook = true, now)
        assertTrue(first.all { it.baseline })
        val later = diffReleases(artist("a"), listOf(album("3"), album("1"), album("2"), album("3")), setOf("1", "2"), firstLook = false, now)
        assertEquals(listOf("3"), later.map { it.album.id })
        assertTrue(later.none { it.baseline })
    }

    @Test fun `new ones come first, then this year's by artist`() {
        val all = listOf(
            seen("old", "a", baseline = true, year = "2024"), seen("base", "b", baseline = true), seen("top", "a", baseline = true),
            seen("fresh", "b", at = now - day), seen("newest", "c", at = now), seen("stale", "a", at = now - 60 * day),
        )
        val rank = mapOf("UCa" to 0, "UCb" to 1)
        val shown = releasesToShow(all, rank, now, year = 2026, month = 12)
        assertEquals(listOf("newest", "fresh", "top", "base"), shown.map { it.album.id })
        assertEquals(listOf(true, true, false, false), shown.map { it.isNew })
        // in January last year's still count
        assertTrue(releasesToShow(listOf(seen("dec", "a", baseline = true)), rank, now, year = 2027, month = 1).isNotEmpty())
        assertTrue(releasesToShow(listOf(seen("dec", "a", baseline = true)), rank, now, year = 2027, month = 3).isEmpty())
    }

    @Test fun `what the notification says`() {
        assertNull(releaseNotice(emptyList()))
        assertEquals("New from Aria" to "Song 1 (Single)", releaseNotice(listOf(seen("1", "Aria"))))
        assertEquals("3 new releases" to "From One, Two", releaseNotice(listOf(seen("1", "One"), seen("2", "Two"), seen("3", "One"))))
        assertEquals("From A, B, C and more", releaseNotice(listOf("A", "B", "C", "D").map { seen(it, it) })?.second)
    }

    @Test fun `artists by how long they were heard`() {
        fun play(name: String, seconds: Double, at: Long = now - day, id: String? = "UC$name") = PlayRecord(youtubeTrack("v$name$seconds", "t", listOf(ArtistRef(id, name)), durationMs = 200_000), at, seconds)
        val plays = listOf(play("a", 100.0), play("b", 90.0), play("b", 80.0), play("c", 5.0), play("old", 900.0, at = now - 300 * day), play("nameless", 500.0, id = null))
        assertEquals(listOf("b", "a"), mostPlayedArtists(plays, now, 10).map { it.name })
        assertEquals(listOf("b"), mostPlayedArtists(plays, now, 1).map { it.name })
    }

    @Test fun `the edge light glides and swells`() {
        val settings = EdgeLightSettings(colours = "ocean")
        val look = edgeLook(settings, emptyList())
        assertEquals(0x00 / 255f, look.colours[0])
        assertEquals(0xd4 / 255f, look.colours[1])
        val motion = EdgeMotion(look, settings.glow, still = false)
        assertEquals(0.0, motion.shown)
        repeat(60) { motion.step(1 / 60.0, look, settings, bass = 0.0, awake = true, still = false) }
        val calm = motion.energy
        repeat(6) { motion.step(1 / 60.0, look, settings, bass = 0.9, awake = true, still = false) }
        assertTrue(motion.kick > 0.9 && motion.energy > calm + 0.2)
        // twice the frames, the same motion
        val a = EdgeMotion(look, 50, still = false)
        val b = EdgeMotion(look, 50, still = false)
        val other = edgeLook(settings.copy(colours = EDGE_COVER), listOf(0x112233, 0x884422, 0x777777))
        repeat(60) { a.step(1 / 60.0, other, settings, 0.5, awake = true, still = false) }
        repeat(120) { b.step(1 / 120.0, other, settings, 0.5, awake = true, still = false) }
        for (i in 0 until 9) assertEquals(a.colours[i], b.colours[i], 0.01f)
        assertEquals(a.phase, b.phase, 0.003)
        // a grey cover glows white, whatever its first colours
        assertEquals(listOf(0xdbdbdb), forGlow(listOf(0x777777), 1))
        val still = EdgeMotion(look, 50, still = true)
        still.step(0.05, look, settings, 1.0, awake = true, still = true)
        assertEquals(1.0, still.shown)
        assertEquals(0.0, still.phase)
    }
}
