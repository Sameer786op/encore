package app.encore.player.core

import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.Locale
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ListeningTest {
    private val zone = ZoneId.of("Asia/Kolkata")
    private fun at(text: String) = LocalDateTime.parse(text).atZone(zone).toInstant().toEpochMilli()
    private fun play(id: String, time: String, seconds: Double, ms: Long = 200_000) = PlayRecord(youtubeTrack(id, id, durationMs = ms), at(time), seconds)
    private val now = at("2026-12-25T20:00:00")

    @Test fun `a play counts after half a minute, or most of a short song`() {
        assertTrue(play("a", "2026-12-25T10:00:00", 30.0).counts)
        assertFalse(play("a", "2026-12-25T10:00:00", 29.0).counts)
        assertTrue(play("a", "2026-12-25T10:00:00", 21.0, ms = 40_000).counts)
    }

    @Test fun `this month adds up minutes, plays and songs`() {
        val month = monthListening(
            listOf(
                play("old", "2026-11-30T23:59:00", 600.0),
                play("a", "2026-12-01T00:01:00", 120.0),
                play("b", "2026-12-20T09:00:00", 100.0),
                play("a", "2026-12-25T09:30:00", 60.0),
                play("skipped", "2026-12-25T09:40:00", 5.0),
            ),
            now, zone,
        )
        assertEquals(5, month.minutes)
        assertEquals(3, month.plays)
        assertEquals(2, month.differentSongs)
        assertEquals(listOf("a" to 2, "b" to 1), month.top.map { it.track.title to it.plays })
        assertEquals(2.0, month.hours[0], 1e-9)
    }

    @Test fun `only songs played more than once are on repeat`() {
        val plays = listOf(play("a", "2026-12-20T09:00:00", 60.0), play("b", "2026-12-21T09:00:00", 60.0), play("b", "2026-12-22T09:00:00", 60.0), play("c", "2026-10-01T09:00:00", 60.0), play("c", "2026-10-02T09:00:00", 60.0))
        assertEquals(listOf("b"), onRepeat(plays, now).map { it.title })
    }

    @Test fun `days are the calendar's`() {
        assertEquals("Today", dayLabel(at("2026-12-25T00:01:00"), now, zone, Locale.UK))
        assertEquals("Yesterday", dayLabel(at("2026-12-24T23:59:00"), now, zone, Locale.UK))
        assertEquals("3 days ago", dayLabel(at("2026-12-22T12:00:00"), now, zone, Locale.UK))
        assertEquals("1 Dec 2026", dayLabel(at("2026-12-01T12:00:00"), now, zone, Locale.UK))
        val groups = groupedByDay(listOf(play("a", "2026-12-25T10:00:00", 60.0), play("b", "2026-12-25T09:00:00", 60.0), play("c", "2026-12-24T09:00:00", 60.0)), now, zone)
        assertEquals(listOf("Today" to 2, "Yesterday" to 1), groups.map { it.first to it.second.size })
    }
}
