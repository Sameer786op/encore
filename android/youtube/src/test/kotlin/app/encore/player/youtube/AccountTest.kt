package app.encore.player.youtube

import app.encore.player.core.ArtistRef
import app.encore.player.core.MatchStatus
import app.encore.player.core.SourceTrack
import app.encore.player.core.Track
import app.encore.player.core.classify
import app.encore.player.core.songKey
import app.encore.player.core.youtubeTrack
import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assume.assumeTrue
import java.io.IOException
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// The TV sign-in and library reader against made-up TV pages in the shape YouTube's TV app gets (no
// real account data), and the matcher against a pretend YouTube Music.

class AccountTest {
    private fun tile(id: String, kind: String = "TILE_CONTENT_TYPE_VIDEO", title: String, lines: List<String> = emptyList(), badge: String? = null) = lenientJson.parseToJsonElement(
        """{"tileRenderer":{"contentType":"$kind","contentId":"$id","onSelectCommand":{"watchEndpoint":{"videoId":"$id"}},
        "header":{"tileHeaderRenderer":{"thumbnail":{"thumbnails":[{"url":"https://i.ytimg.com/vi/$id/default.jpg"},{"url":"https://i.ytimg.com/vi/$id/hqdefault.jpg"}]}
        ${badge?.let { ""","thumbnailOverlays":[{"thumbnailOverlayTimeStatusRenderer":{"text":{"simpleText":"$it"}}}]""" } ?: ""}}},
        "metadata":{"tileMetadataRenderer":{"title":{"simpleText":"$title"},"lines":[${lines.joinToString(",") { """{"lineRenderer":{"items":[{"lineItemRenderer":{"text":{"runs":[{"text":"$it"}]}}}]}}""" }}]}}}}""",
    )

    private fun song(tile: kotlinx.serialization.json.JsonElement, music: Boolean) = songFromTile(tile.at("tileRenderer")!!, music)

    @Test fun `leaves how often a video was watched out of its artist's name`() {
        val lines = listOf("TXM  846K  1mo ago", "TXM • 1.2M views • 3 weeks ago", "TXM\u2003846K views", "TXM - Topic", "Blink 182", "3 Days Ago")
        assertEquals(listOf("TXM", "TXM", "TXM", "TXM", "Blink 182", "3 Days Ago"), lines.map(::madeBy))
    }

    @Test fun `a song tile is ready to play`() {
        val song = song(tile("J7p4bzqLvCw", title = "Blinding Lights", lines = listOf("The Weeknd", "Song • 1.2B views"), badge = "3:22"), true)
        assertEquals(youtubeTrack("J7p4bzqLvCw", "Blinding Lights", listOf(ArtistRef(name = "The Weeknd")), durationMs = 202_000, artwork = "https://i.ytimg.com/vi/J7p4bzqLvCw/hqdefault.jpg"), song)
    }

    @Test fun `an upload's title names the artist only in Liked Music`() {
        val upload = tile("fJ9rUzIMcZQ", title = "Queen - Bohemian Rhapsody", lines = listOf("Some Uploader - Topic", "Video"))
        val liked = song(upload, true)!!
        assertEquals("Bohemian Rhapsody" to "Queen", liked.title to liked.artistNames)
        val other = song(upload, false)!!
        assertEquals("Queen - Bohemian Rhapsody" to "Some Uploader", other.title to other.artistNames)
        // playlists and channels aren't songs
        assertNull(song(tile("PL123", "TILE_CONTENT_TYPE_PLAYLIST", "Gym"), true))
    }

    @Test fun `an answer that never comes is asked for again, once`() = runBlocking {
        val limits = ArrayList<Int>()
        var silent = 1
        val http = OkHttpClient.Builder().readTimeout(20, TimeUnit.SECONDS).addInterceptor { chain ->
            val asked = chain.request()
            if ("youtubei" in asked.url.encodedPath) {
                limits += chain.readTimeoutMillis()
                if (limits.size <= silent) throw SocketTimeoutException("silence")
            }
            Response.Builder().request(asked).protocol(Protocol.HTTP_2).code(200).message("").body("{}".toResponseBody("application/json".toMediaType())).build()
        }.build()
        InnerTube(http).call("search", jsonOf("query" to "a"))
        assertEquals(listOf(10_000, 20_000), limits)
        limits.clear(); silent = 9
        assertTrue(runCatching { InnerTube(http).call("search", jsonOf("query" to "a")) }.exceptionOrNull() is SocketTimeoutException)
        assertEquals(2, limits.size)
    }

    @Test fun `lengths and credits`() {
        assertEquals(185_000, badgeMs("3:05"))
        assertEquals(3_723_000, badgeMs("1:02:03"))
        assertEquals(0, badgeMs("12 videos"))
        assertEquals(listOf("A", "B", "C"), tvArtists("A, B, & C"))
        assertEquals(listOf("A", "B"), tvArtists("A & B"))
    }

    @Test fun `Liked Music comes first, mixes and YouTube's own lists are left out`() {
        val liked = lenientJson.parseToJsonElement("""{"contents":[${tile("aaaaaaaaaaa", title = "One")},${tile("bbbbbbbbbbb", title = "Two")}]}""")
        val tiles = listOf("PLgym", "WL", "RDCLAKmix", "PLgym", "PLroad").mapIndexed { i, id ->
            tile(id, "TILE_CONTENT_TYPE_PLAYLIST", if (i == 4) "Road" else "Gym", listOf("Updated today"), "12").at("tileRenderer")!!
        }
        val lists = accountPlaylists(liked, tiles, 7)
        assertEquals(listOf("LM", "PLgym", "PLroad"), lists.map { it.remoteId })
        assertEquals(AccountPlaylist("LM", "Liked Music", true, "aaaaaaaaaaa,bbbbbbbbbbb|7"), lists[0])
        assertEquals("12|Updated today|7", lists[1].version)
    }

    @Test fun `the TV script and its client`() {
        assertEquals("/s/tv/abc/base.js", TvSignIn.scriptAddress("""<html><script id="base-js" src="/s/tv/abc/base.js" nonce="x"></script></html>"""))
        assertEquals(TvClient("made-up-id.example", "made-up-secret"), TvSignIn.clientIn("""var a={clientId:"made-up-id.example",zz:"made-up-secret"};"""))
        assertNull(TvSignIn.clientIn("nothing here"))
    }

    @Test fun `Google's answers while waiting, and a link that carries the code`() {
        val client = TvClient("id", "secret")
        fun answer(json: String) = TvSignIn.deviceAnswer(lenientJson.parseToJsonElement(json), client, 1000)
        assertIs<DeviceAnswer.Pending>(answer("""{"error":"authorization_pending"}"""))
        assertIs<DeviceAnswer.SlowDown>(answer("""{"error":"slow_down"}"""))
        assertIs<DeviceAnswer.Expired>(answer("""{"error":"expired_token"}"""))
        assertIs<DeviceAnswer.Refused>(answer("""{"error":"access_denied"}"""))
        assertIs<DeviceAnswer.Pending>(TvSignIn.deviceAnswer(null, client, 0))
        val signedIn = assertIs<DeviceAnswer.SignedIn>(answer("""{"access_token":"a","refresh_token":"r","expires_in":3600}"""))
        assertEquals(3_601_000, signedIn.tokens.expiresAt)
        assertEquals("https://www.google.com/device?user_code=ABC-DEF", DeviceCode("d", "ABC-DEF", "https://www.google.com/device", 1, 1).link)
    }

    @Test fun `Google really gives a code to show`() = runBlocking {
        assumeTrue("live tests are off", System.getProperty("vyse.live") == "true")
        val signIn = TvSignIn(OkHttpClient())
        val client = signIn.client()
        val code = signIn.deviceCode(client)
        // the code itself is nobody's business
        println("LYRICS code of ${code.userCode.length} signs at ${code.page}, every ${code.intervalMs} ms for ${code.expiresInMs / 60_000} minutes")
        assertIs<DeviceAnswer.Pending>(signIn.poll(client, code))
        assertTrue(code.link.startsWith("https://www.google.com/device?user_code="))
    }
}

class MatcherTest {
    private fun track(id: String, title: String, artist: String, seconds: Int): Track = youtubeTrack(id, title, listOf(ArtistRef(name = artist)), durationMs = seconds * 1000L)

    private inner class Pretend(private var failures: Int = 0) : MatchCatalog {
        val songSearches = ArrayList<String>()
        val videoSearches = ArrayList<String>()
        // the song search only has covers of One Dance; the video search has the song
        private val songs = mapOf(
            "One Dance Drake" to listOf(track("karaoke0001", "One Dance (Karaoke Version)", "Karaoke Guru", 199), track("lullaby0001", "One Dance", "Rockabye Baby!", 177)),
            "Blinding Lights The Weeknd" to listOf(track("blinding001", "Blinding Lights", "The Weeknd", 202)),
        )
        private val videos = mapOf("One Dance Drake" to listOf(track("lyrics00001", "Drake - One Dance (Lyrics) ft. Wizkid & Kyla", "Billion Stars", 175)))

        override suspend fun searchSongs(query: String): List<Track> {
            if (failures-- > 0) throw IOException("offline")
            songSearches += query
            return songs[query] ?: emptyList()
        }

        override suspend fun searchVideos(query: String): List<Track> {
            videoSearches += query
            return videos[query] ?: emptyList()
        }

        override suspend fun trackById(videoId: String) = track(videoId, "Title of $videoId", "Someone", 180)
    }

    private val oneDance = SourceTrack("One Dance", listOf("Drake", "Wizkid", "Kyla"), durationMs = 173_986)

    @Test fun `a song the song search doesn't carry is found among the videos`() = runBlocking {
        val catalog = Pretend()
        val best = Matcher(catalog, retryDelays = emptyList()).candidates(oneDance).first()
        assertEquals("lyrics00001", best.track.sourceId)
        assertEquals("One Dance" to listOf("Drake", "Wizkid", "Kyla"), best.track.title to best.track.artists.map { it.name })
        assertEquals(MatchStatus.Matched, classify(oneDance, best))
    }

    @Test fun `videos aren't searched when the song search has it, nor anything twice`() = runBlocking {
        val catalog = Pretend(failures = 1)
        val matcher = Matcher(catalog, retryDelays = listOf(0, 0))
        val source = SourceTrack("Blinding Lights", listOf("The Weeknd"), durationMs = 200_040)
        assertEquals("blinding001", matcher.candidates(source).first().track.sourceId)
        matcher.candidates(source)
        assertEquals(1, catalog.songSearches.size)
        assertTrue(catalog.videoSearches.isEmpty())
    }

    @Test fun `a weak guess kept from before videos were searched is looked at again`() = runBlocking {
        val catalog = Pretend()
        val old = MatchCacheEntry(listOf(track("lullaby0001", "One Dance", "Rockabye Baby!", 177)), videos = false, at = System.currentTimeMillis())
        val matcher = Matcher(catalog, mapOf(songKey("Drake", "One Dance") to old), emptyList())
        assertEquals("lyrics00001", matcher.candidates(oneDance).first().track.sourceId)
        matcher.candidates(oneDance)
        assertEquals(1, catalog.videoSearches.size)
    }

    @Test fun `a song with only a video id is looked up`() = runBlocking {
        val found = Matcher(Pretend(), retryDelays = emptyList()).candidates(SourceTrack("", videoId = "abcdefghijk"))
        assertEquals("Title of abcdefghijk", found.single().track.title)
        assertNotNull(found.single().takeIf { it.score == 1.0 })
        Unit
    }
}
