package app.encore.player.youtube

import app.encore.player.core.ArtistRef
import app.encore.player.core.INTERLUDE
import app.encore.player.core.LyricLine
import app.encore.player.core.Lyrics
import app.encore.player.core.SongEdit
import app.encore.player.core.Track
import app.encore.player.core.youtubeTrack
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Rule
import org.junit.rules.TemporaryFolder
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Made-up words only; no real lyrics in tests.

class LyricsFinderTest {
    @get:Rule val temporary = TemporaryFolder()

    private val asked = ArrayList<String>()
    private val youtube = HashMap<String, Lyrics>()
    private val library = HashMap<String, String>()
    private var songs = emptyList<Track>()
    private var offline = false
    private var now = 1_000_000_000_000L

    /** LRCLIB answers from the table above, by path and title */
    private val stand = Interceptor { chain ->
        if (offline) throw IOException("offline")
        val url = chain.request().url
        val body = library["${url.encodedPath.removePrefix("/api/")}?${url.queryParameter("q") ?: url.queryParameter("track_name")}"]
        Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).code(if (body == null) 404 else 200).message("").body((body ?: "").toResponseBody("application/json".toMediaType())).build()
    }

    private fun finder() = LyricsFinder(
        OkHttpClient.Builder().addInterceptor(stand).build(),
        youtube = { id ->
            asked += id
            if (offline) throw IOException("offline") else youtube[id]
        },
        songs = { songs },
        folder = temporary.root,
        clock = { now },
    )

    private fun track(title: String, artist: String = "Some Artist", seconds: Int = 200, id: String = "video00001") =
        youtubeTrack(id, title, listOf(ArtistRef(null, artist)), durationMs = seconds * 1000L)

    private fun find(track: Track) = runBlocking { finder().lookup(track) }

    @Test fun `timed lyrics from YouTube Music's page`() {
        val page = lenientJson.parseToJsonElement(
            """{"contents":{"elementRenderer":{"model":{"timedLyricsModel":{"lyricsData":{"timedLyricsData":[
            {"lyricLine":"♪","cueRange":{"startTimeMilliseconds":"0","endTimeMilliseconds":"7980"}},
            {"lyricLine":"first made-up line","cueRange":{"startTimeMilliseconds":"7980","endTimeMilliseconds":"16460"}},
            {"lyricLine":"second made-up line","cueRange":{"startTimeMilliseconds":"16460","endTimeMilliseconds":"20000"}}
            ],"sourceMessage":"Source: LyricFind"}}}}}}""",
        )
        val lyrics = parseLyricsPage(page)!!
        assertEquals("YouTube Music · LyricFind", lyrics.credit)
        assertEquals(listOf(0.0, 7.98, 16.46), lyrics.synced?.map { it.time })
        assertEquals(listOf("♪", "first made-up line", "second made-up line"), lyrics.synced?.map { it.text })
        assertEquals(16.46, lyrics.synced!![1].end)
        assertEquals("first made-up line\nsecond made-up line", lyrics.plain)
    }

    @Test fun `pages with only the words, and where the page is`() {
        val untimed = parseLyricsPage(lenientJson.parseToJsonElement("""{"timedLyricsData":[{"lyricLine":"one"},{"lyricLine":"two"}],"sourceMessage":"Source: Musixmatch"}"""))!!
        assertNull(untimed.synced)
        assertEquals("one\ntwo", untimed.plain)
        assertEquals("Musixmatch", untimed.provider)
        val web = parseLyricsPage(lenientJson.parseToJsonElement("""{"musicDescriptionShelfRenderer":{"description":{"runs":[{"text":"one\ntwo"}]},"footer":{"runs":[{"text":"Source: LyricFind"}]}}}"""))!!
        assertEquals("one\ntwo", web.plain)
        assertEquals("LyricFind", web.provider)
        val next = lenientJson.parseToJsonElement("""{"tabs":[{"browseEndpoint":{"browseId":"FEmusic_x"}},{"browseEndpoint":{"browseId":"MPLYt_abc"}}]}""")
        assertEquals("MPLYt_abc", lyricsPageId(next))
        assertNull(lyricsPageId(lenientJson.parseToJsonElement("{}")))
        assertNull(parseLyricsPage(lenientJson.parseToJsonElement("{}")))
    }

    @Test fun `the same song at the same length is picked`() {
        val records = listOf(
            LyricsFinder.Record("Kesariya (From \"Brahmastra\")", "Pritam, Arijit Singh", duration = 268.0, syncedLyrics = "[00:01.00]x"),
            LyricsFinder.Record("Kesariya", "Arijit Singh", duration = 300.0, syncedLyrics = "[00:01.00]x"),
            LyricsFinder.Record("Kesariya Rang", "Someone Else", duration = 268.0, syncedLyrics = "[00:01.00]x"),
        )
        assertEquals(records[0], LyricsFinder.pickBest("Kesariya", listOf("Arijit Singh"), 268_000, records))
        // a label's channel as the artist only passes a free search, with a sure title and length
        assertNull(LyricsFinder.pickBest("Kesariya", listOf("Sony Music India"), 268_000, records.take(1)))
        assertNotNull(LyricsFinder.pickBest("Kesariya", listOf("Sony Music India"), 268_000, records.take(1), strictArtist = false))
    }

    @Test fun `YouTube Music's own times come first, unless they can't be this recording's`() {
        youtube["video00001"] = Lyrics("youtube", listOf(LyricLine(3.0, "made-up line")), "made-up line", "LyricFind")
        assertEquals("LyricFind", find(track("A Song")).lyrics?.provider)
        youtube["video00002"] = Lyrics("youtube", listOf(LyricLine(500.0, "far too late")), "far too late")
        val other = find(track("B Song", id = "video00002")).lyrics
        assertNull(other?.synced)
        assertEquals("far too late", other?.plain)
    }

    @Test fun `LRCLIB is asked when YouTube Music has only the words`() {
        youtube["video00001"] = Lyrics("youtube", null, "made-up line")
        library["get?A Song"] = """{"trackName":"A Song","artistName":"Some Artist","duration":200,"syncedLyrics":"[00:05.00] made-up line"}"""
        assertEquals(listOf(LyricLine(5.0, "made-up line")), find(track("A Song")).lyrics?.synced)
    }

    @Test fun `a slowed edit gets the original's lines, stretched`() {
        library["search?Sem Tempo"] = """[{"trackName":"Sem Tempo (Slowed)","artistName":"Other","duration":120,"syncedLyrics":"[00:01.00] x"},
            {"trackName":"Sem Tempo","artistName":"Original Artist","duration":100,"syncedLyrics":"[00:10.00] first\n[00:20.00] second"}]"""
        val lyrics = find(track("Sem Tempo (Slowed)", "Edit Channel", 125)).lyrics!!
        assertEquals(listOf(12.5, 25.0), lyrics.synced?.map { it.time })
        assertEquals("Sem Tempo", lyrics.original)
        // no edit of that kind can be this much longer
        assertNull(LyricsFinder.pickOriginal("Sem Tempo", "", SongEdit.SpedUp, 121.0, listOf(LyricsFinder.Record("Sem Tempo", "x", duration = 101.0, syncedLyrics = "[00:01.00] y"))))
    }

    @Test fun `the original can come from YouTube Music too`() {
        songs = listOf(track("Sem Tempo (Slowed)", id = "slow000001", seconds = 100), track("Sem Tempo", "Original Artist", 100, "orig00001"))
        youtube["orig00001"] = Lyrics("youtube", listOf(LyricLine(8.0, "a line")), "a line")
        assertEquals(listOf(LyricLine(6.4, "a line")), find(track("Sem Tempo (Sped Up)", "Edit Channel", 80)).lyrics?.synced)
    }

    @Test fun `words alone, then instrumental by title, then nothing`() {
        youtube["video00001"] = Lyrics("youtube", null, "only words")
        assertEquals("only words", find(track("Words Song")).lyrics?.plain)
        assertEquals(listOf(LyricLine(0.0, INTERLUDE)), find(track("Dark Beat (Instrumental)", id = "video00002")).lyrics?.synced)
        assertEquals(LyricsFinder.Lookup(null, reachable = true), find(track("Unknown", id = "video00003")))
    }

    @Test fun `what's found is kept for weeks and nothing for days`() {
        youtube["video00001"] = Lyrics("youtube", listOf(LyricLine(1.0, "made up")))
        find(track("A"))
        find(track("B", id = "video00002"))
        asked.clear()
        assertEquals("made up", find(track("A")).lyrics?.synced?.first()?.text)
        assertNull(find(track("B", id = "video00002")).lyrics)
        assertTrue(asked.isEmpty())
        now += 4 * 86_400_000L
        find(track("A"))
        find(track("B", id = "video00002"))
        assertEquals(listOf("video00002"), asked)
    }

    @Test fun `being offline isn't remembered as having nothing`() {
        offline = true
        assertFalse(find(track("A")).reachable)
        offline = false
        youtube["video00001"] = Lyrics("youtube", listOf(LyricLine(1.0, "made up")))
        assertNotNull(find(track("A")).lyrics)
    }

    @Test fun `two askers share one lookup`() = runBlocking {
        youtube["video00001"] = Lyrics("youtube", listOf(LyricLine(1.0, "made up")))
        val finder = finder()
        val song = track("A")
        assertNull(finder.known(song))
        val both = listOf(async { finder.lookup(song) }, async { finder.lookup(song) }).awaitAll()
        assertEquals(both[0], both[1])
        assertEquals(1, asked.size)
        assertEquals(both[0], finder.known(song))
    }
}
