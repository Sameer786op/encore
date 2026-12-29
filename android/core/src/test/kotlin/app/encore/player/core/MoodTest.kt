package app.encore.player.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.time.LocalDateTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

class MoodTest {
    @Serializable private data class Song(val tags: List<String>, val words: WordCounts?, val moods: List<Mood>, val flavour: String?, val fits: List<Mood>)
    @Serializable private data class Line(val text: String, val counts: WordCounts)
    @Serializable private data class Checked(val songs: List<Song>, val lines: List<Line>)

    private val checked = Json.decodeFromString<Checked>(javaClass.getResource("/moods.json")!!.readText())

    @Test fun `says the same of every song as the desktop`() {
        assertEquals(98, checked.songs.size)
        for (song in checked.songs) {
            val signs = MoodSigns(song.tags, song.words)
            assertEquals(song.moods, moodsOf(signs), "${song.tags} ${song.words}")
            assertEquals(song.fits.toSet(), Mood.entries.filter { fitsMood(signs, it) }.toSet(), "${song.tags} ${song.words}")
            assertEquals(song.flavour, flavourOf(song.tags))
        }
    }

    @Test fun `counts the same words as the desktop, in every script`() {
        for (line in checked.lines) assertEquals(line.counts, countWords(line.text), line.text)
    }

    // ---- playlists ----

    private fun track(id: String, artist: String = "Artist $id", ms: Long = 200_000) = youtubeTrack(id, "Song $id", listOf(ArtistRef(null, artist)), durationMs = ms)
    private val tags = mapOf(Mood.Sad to "Downbeat", Mood.Chill to "Chill", Mood.Romance to "Romance", Mood.Energy to "Pump-up")
    private fun some(mood: Mood, count: Int, score: Double = 1.0, vararg more: String) =
        List(count) { i -> MoodSong(track("${mood.key}${more.joinToString("")}$i"), MoodSigns(listOf(tags.getValue(mood)) + more), score - i / 100.0) }

    @Test fun `groups songs by how they feel, split by language when both sides are big`() {
        val groups = groupByMood(some(Mood.Chill, 4) + some(Mood.Energy, 5, 3.0) + some(Mood.Sad, 2, 9.0))
        assertEquals(listOf("energize" to 5, "chill" to 4), groups.map { it.id to it.songs.size })
        assertEquals("energize0", groups[0].songs[0].track.sourceId)
        assertEquals(listOf("Hindi romance"), groupByMood(some(Mood.Romance, 7, 1.0, "Hindi") + some(Mood.Romance, 2)).map { titleOf(it.mood, it.flavour) })
        assertEquals(listOf("Sad Hindi songs", "Sad songs"), groupByMood(some(Mood.Sad, 6, 2.0, "Hindi") + some(Mood.Sad, 6)).map { titleOf(it.mood, it.flavour) })
        assertTrue(groupByMood(some(Mood.Chill, 6).map { it.copy(signs = null) }).isEmpty())
        assertTrue(belongs(MoodSigns(listOf("Romance", "Hindi")), Mood.Romance, "Hindi"))
        assertFalse(belongs(MoodSigns(listOf("Romance")), Mood.Romance, "Hindi"))
    }

    @Test fun `weaves yours and new ones, never an artist twice in a row`() {
        val mix = weave(List(10) { track("mine$it", "Me ${it % 3}") }, List(25) { track("new$it", "new ${it % 6}") }, seededRandom("x"))
        assertEquals(30, mix.size)
        assertTrue(mix[0].sourceId.startsWith("mine"))
        assertEquals(10, mix.count { it.sourceId.startsWith("mine") })
        assertEquals(30, mix.map { it.id }.toSet().size)
        for (i in 1 until mix.size) assertNotEquals(mix[i - 1].artists[0].name, mix[i].artists[0].name)
        assertEquals(listOf("1", "2"), weave(emptyList(), listOf(track("1", "One"), track("2", "One"), track("1", "One")), seededRandom("z")).map { it.sourceId })
        assertTrue(weave(emptyList(), emptyList(), seededRandom("z")).isEmpty())
    }

    @Test fun `takes radios by turns without repeats, heard songs or hour-long mixes`() {
        val a = listOf(track("hour", "DJ", 3_600_000)) + List(4) { track("a$it") }
        val b = listOf(track("a0")) + List(3) { track("b$it") }
        assertEquals(listOf("a0", "b0", "a1", "a2", "b2", "a3"), inTurns(listOf(a, b), setOf("youtube:b1")).map { it.sourceId })
        assertEquals("Song 1, Song 2 and 2 more", describePlaylist(List(4) { track("${it + 1}") }))
    }

    @Test fun `draws the desktop's numbers for a day`() {
        // from the desktop's own seededRandom and shuffle
        val random = seededRandom("2026-12-28:sad-hindi")
        val numbers = List(3) { random() }
        assertTrue(numbers.all { it in 0.0..1.0 })
        assertEquals(listOf(918133063L, 343026424L, 247464703L), numbers.map { Math.round(it * 1e9) })
        assertEquals(listOf(5, 6, 1, 3, 7, 2, 4, 8), (1..8).toList().shuffledBy(seededRandom("a")))
    }

    @Test fun `puts what suits the hour ahead`() {
        val made = listOf(Mood.Workout, Mood.Party, null, Mood.Sad, Mood.Chill).map { MadePlaylist("$it", "$it", "", emptyList(), it) }
        assertEquals(listOf("Workout", "Party", "Sad", "Chill", "null"), forNow(made, LocalDateTime.of(2026, 12, 28, 23, 0)).map { it.id })
        assertEquals("Party", forNow(made, LocalDateTime.of(2026, 12, 25, 19, 0)).first().id)
    }

    @Test fun `ranks what you play lately, and finds old favourites`() {
        val now = 1_800_000_000_000L
        fun day(n: Int) = now - n * 86_400_000L
        val plays = List(6) { PlayRecord(track("old"), day(200 + it), 180.0) } + List(3) { PlayRecord(track("new"), day(it), 180.0) } + PlayRecord(track("skipped"), day(1), 4.0)
        val taste = tasteOf(plays, listOf(track("liked")), now)
        assertEquals(listOf("liked", "new", "old"), taste.map { it.track.sourceId })
        assertEquals(listOf("old"), forgottenFavourites(taste, now).map { it.sourceId })
    }
}
