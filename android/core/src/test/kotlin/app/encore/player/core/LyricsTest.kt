package app.encore.player.core

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Made-up words only; no real lyrics in tests.

class LyricsTest {
    @Test fun `lines sort, repeat and move with the offset`() {
        val lines = parseLrc("[offset:+500]\n[00:00.40]\n[00:12.5]Second\n[00:05.20][01:00.00]Chorus <00:05.50>word\n[00:20.00]\n[00:21.00]\n")
        assertEquals(listOf("Chorus word", "Second", "♪", "Chorus word"), lines.map { it.text })
        assertEquals(listOf(4.7, 12.0, 19.5, 59.5), lines.map { it.time })
    }

    @Test fun `enhanced lines time their words and their end`() {
        val lines = parseLrc("[offset:+200]\n[00:10.00]<00:10.00>Alpha <00:10.80>beta  <00:11.40>gamma <00:12.30>\n[00:14.00][00:40.00]Plain line\n")
        assertEquals(listOf("Alpha beta  gamma", "Plain line", "Plain line"), lines.map { it.text })
        assertEquals(9.8, lines[0].time)
        assertEquals(12.1, lines[0].end)
        assertEquals(listOf(0, 6, 12), lines[0].words?.map { it.offset })
        assertEquals(listOf(9.8, 10.6, 11.2), lines[0].words?.map { it.time })
        assertNull(lines[1].words)
        assertTrue(isInstrumental(listOf(LyricLine(0.0, "(Instrumental)"))))
        assertFalse(isInstrumental(lines))
    }

    @Test fun `says where they're from`() {
        assertEquals("YouTube Music · LyricFind", Lyrics("youtube", provider = "LyricFind").credit)
        assertEquals("LRCLIB · timed from Some Song", Lyrics("lrclib", original = "Some Song").credit)
    }

    @Test fun `an edit's lines are stretched all alike`() {
        assertEquals(listOf(LyricLine(12.5, "a"), LyricLine(25.625, "b", 27.5)), stretch(listOf(LyricLine(10.0, "a"), LyricLine(20.5, "b", 22.0)), 1.25))
    }
}

class MatchingTest {
    @Test fun `folding drops accents, case and punctuation`() {
        assertEquals("beyonce and jay z", fold("Beyoncé & JAY-Z"))
        assertEquals("dont stop me now", fold("Don't Stop Me Now!"))
    }

    @Test fun `the name of the song itself`() {
        assertEquals("blinding lights", coreTitle("Blinding Lights (Official Video)"))
        assertEquals("senorita", coreTitle("Señorita (feat. Camila Cabello)"))
        assertEquals("tum hi ho", coreTitle("Tum Hi Ho"))
        assertEquals("song", coreTitle("Song - Remastered 2011"))
    }

    @Test fun `features and artists`() {
        assertEquals("Danza Kuduro", stripFeatures("Danza Kuduro (feat. Don Omar)"))
        assertEquals(listOf("Don Omar"), featuredIn("Danza Kuduro (feat. Don Omar)"))
        assertEquals(listOf("A", "B", "C"), splitArtists("A, B & C"))
        assertEquals("Arijit Singh", cleanArtistName("Arijit Singh - Topic"))
        assertEquals("TaylorSwift", cleanArtistName("TaylorSwiftVEVO"))
    }

    @Test fun `video titles are read both ways`() {
        assertEquals(TitleReading("Hotline Bling", listOf("Drake")), videoReadings("Drake - Hotline Bling (Official Audio)", listOf("Drake Media")).first())
        assertEquals(TitleReading("Kesariya", listOf("Arijit Singh")), videoReadings("Kesariya - Arijit Singh | Brahmastra", listOf("Sony Music India"))[1])
        assertEquals(listOf("T-Series"), videoReadings("Tum Hi Ho", listOf("T-Series")).first().artists)
    }

    @Test fun `how alike two names are`() {
        assertEquals(1.0, similarity("tum hi ho", "tum hi ho"))
        assertTrue(similarity("blinding lights", "blinding light") > 0.85)
        assertTrue(similarity("love", "love story") < 0.85)
        assertTrue(similarity("kesariya", "tum hi ho") < 0.3)
    }

    @Test fun `an edit and its original`() {
        assertEquals(SongEdit.Slowed, editOf("Sem Tempo (Super Slowed)"))
        assertEquals(SongEdit.Slowed, editOf("MONTAGEM X - ULTRA SLOWED"))
        assertEquals(SongEdit.SpedUp, editOf("Song (Sped Up)"))
        assertEquals(SongEdit.SpedUp, editOf("Song - Nightcore"))
        assertNull(editOf("Song (Remix)"))
        assertEquals(listOf("Sem Tempo"), originalTitles("Sem Tempo (Super Slowed)"))
        assertEquals(listOf("worry", "Someone, Other"), originalTitles("Someone, Other - worry [best part only version + slowed]"))
        assertEquals(listOf("MONTAGEM GUERREIRO"), originalTitles("MONTAGEM GUERREIRO ULTRA SLOWED"))
        assertEquals(1.2, editRatio(SongEdit.Slowed, 120.0, 100.0))
        assertNull(editRatio(SongEdit.Slowed, 100.0, 100.0))
        assertNull(editRatio(SongEdit.Slowed, 200.0, 100.0))
        assertEquals(0.8, editRatio(SongEdit.SpedUp, 80.0, 100.0))
        assertNull(editRatio(SongEdit.SpedUp, 120.0, 100.0))
    }
}

class LyricsTimelineTest {
    @Test fun `a short line fills the gap and a long break gets dots`() {
        val timeline = LyricsTimeline(listOf(LyricLine(1.0, "one two three"), LyricLine(3.0, "short gap"), LyricLine(30.0, "after a long break")), 40.0)
        val (first, second, pause) = timeline.entries
        assertEquals(listOf(false, false, true, false), timeline.entries.map { it.isBreak })
        assertTrue(first.end <= 3 && first.end > 2.5) // never past the next line
        assertTrue(second.end < 8) // sung in a few seconds, not dragged over the break
        assertEquals(30.0, pause.end)
        assertEquals(listOf(-1, 0, 2, 3), listOf(0.5, 2.0, 29.0, 31.0).map(timeline::index))
    }

    @Test fun `a count-in and the source's own breaks`() {
        val entries = LyricsTimeline(
            listOf(
                LyricLine(0.0, INTERLUDE), LyricLine(8.0, "first words", 10.0), LyricLine(10.0, INTERLUDE),
                LyricLine(12.0, "too short a break"), LyricLine(15.0, INTERLUDE), LyricLine(25.0, "last"),
            ),
            30.0,
        ).entries
        // the opening ♪ is the count-in; the 2-second ♪ isn't shown; the 10-second one is
        assertEquals(listOf(true, false, false, true, false), entries.map { it.isBreak })
        assertEquals(0.5, entries[0].progress(4.0), 0.001)
        assertTrue(entries[1].end <= 10)
        // a song that starts late is counted in
        val late = LyricsTimeline(listOf(LyricLine(6.0, "hello there")), 20.0).entries
        assertTrue(late[0].isBreak)
        assertEquals(6.0, late[0].end)
    }

    @Test fun `words fill in order`() {
        val line = LyricsTimeline(listOf(LyricLine(0.0, "aa bbbb cc"), LyricLine(3.0, "next")), 10.0).entries[0]
        assertEquals(listOf("aa", "bbbb", "cc"), line.words.map { it.text })
        assertEquals(listOf(0, 3, 8), line.words.map { it.from })
        val early = line.sung(0.3)
        val middle = line.sung(1.5)
        val late = line.sung(line.end)
        assertTrue(line.fill(line.words[1], early) < 0.01)
        assertTrue(line.fill(line.words[0], middle) > 0.99)
        assertEquals(1.0, line.fill(line.words[2], late))
        assertTrue(early < middle && middle < late)
    }

    @Test fun `word marks are followed exactly`() {
        val line = LyricLine(10.0, "aa bb", 12.0, listOf(WordTime(10.0, 0), WordTime(11.5, 3)))
        val entries = LyricsTimeline(listOf(line), 20.0).entries
        assertEquals(listOf(true, false), entries.map { it.isBreak })
        val entry = entries[1]
        assertEquals(12.0, entry.end)
        assertEquals(0.0, entry.fill(entry.words[1], entry.sung(11.4)))
        assertEquals(1.0, entry.fill(entry.words[0], entry.sung(11.5)))
        assertEquals(0.5, entry.fill(entry.words[1], entry.sung(11.75)), 0.01)
    }

    @Test fun `no lines make an empty timeline`() {
        assertTrue(LyricsTimeline(emptyList(), 100.0).entries.isEmpty())
        assertEquals(-1, LyricsTimeline(emptyList()).index(3.0))
    }
}
