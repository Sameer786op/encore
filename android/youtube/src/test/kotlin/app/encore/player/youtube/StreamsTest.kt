package app.encore.player.youtube

import kotlinx.coroutines.runBlocking
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

// The desktop app's stream tests (youtube/streams.test.ts).
class StreamsTest {
    private fun format(itag: Int, mime: String, kbps: Int, rate: Int, url: String? = "https://example/$itag", isDrc: Boolean = false) =
        StreamFormat(itag, url, mime, kbps * 1000L, null, rate, null, null, isDrc)

    @Test fun `takes the best audio on offer - Opus 251 over AAC 140 and the low formats`() {
        // what YouTube offered for "Tum Hi Ho" in October 2026
        val formats = listOf(
            format(139, "audio/mp4; codecs=\"mp4a.40.5\"", 50, 22050),
            format(140, "audio/mp4; codecs=\"mp4a.40.2\"", 131, 44100),
            format(249, "audio/webm; codecs=\"opus\"", 69, 48000),
            format(250, "audio/webm; codecs=\"opus\"", 88, 48000),
            format(251, "audio/webm; codecs=\"opus\"", 164, 48000),
        )
        assertEquals(251, pickAudioFormat(formats)?.itag)
    }

    @Test fun `skips video, dynamic-range-compressed copies and formats it can't fetch`() {
        val formats = listOf(
            format(18, "video/mp4; codecs=\"avc1, mp4a\"", 500, 44100),
            format(251, "audio/webm; codecs=\"opus\"", 170, 48000, isDrc = true),
            // an enciphered link needs YouTube's player script, which the phone doesn't run
            format(250, "audio/webm; codecs=\"opus\"", 160, 48000, url = null),
            format(140, "audio/mp4; codecs=\"mp4a.40.2\"", 131, 44100),
        )
        assertEquals(140, pickAudioFormat(formats)?.itag)
    }

    // ---- a YouTube that refuses this visit whole songs, and an account that has them ----

    private var now = 1_000_000L
    private val asked = mutableListOf<String>()

    /** what the TV app is told, one answer after another; the last one stays */
    private fun streams(tv: MutableList<String>, premium: Boolean, links: MutableList<String> = mutableListOf(LINKS), visit: () -> Int = { 403 }): Streams {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val body = request.body?.let { b -> Buffer().also { b.writeTo(it) }.readUtf8() }.orEmpty()
            fun say(text: String, code: Int = 200) = Response.Builder().request(request).protocol(Protocol.HTTP_1_1).message("").code(code).body(text.toResponseBody("application/json".toMediaType())).build()
            when {
                request.url.host == "files.example" -> say("", visit())
                "TVHTML5" in body -> say(if (tv.size > 1) tv.removeAt(0) else tv[0]).also { asked += "account" }
                "/player" in request.url.encodedPath -> say(if (links.size > 1) links.removeAt(0) else links[0]).also { asked += "visit" }
                else -> say("{}")
            }
        }.build()
        val api = InnerTube(http, clock = { now })
        val account = AccountAudio(api, http, object : NChallenge {
            override suspend fun timestamp() = 1
            override suspend fun solve(n: String) = n
        }, premium, { "made-up" }, {}, clock = { now })
        return Streams(api, http, account) { now }
    }

    @Test fun `with Premium a refused visit isn't the end - the account is asked once more`() = runBlocking<Unit> {
        val streams = streams(mutableListOf(NOTHING, ACCOUNT), premium = true)
        assertTrue(streams.resolve("song0000001").throughAccount)
        assertEquals(listOf("account", "visit", "account"), asked)
        // nothing at all is a bad moment, not a refusal: the player asks again rather than going to YouTube's own player
        val none = assertFailsWith<StreamUnavailableException> { streams(mutableListOf(NOTHING), premium = true).resolve("song0000002") }
        assertFalse(none.refused || none.unplayable)
    }

    @Test fun `without Premium a refused visit says so`() = runBlocking<Unit> {
        assertTrue(assertFailsWith<StreamUnavailableException> { streams(mutableListOf(NOTHING), premium = false).resolve("song0000003") }.refused)
    }

    @Test fun `asked whether this is a person, it's left alone for a moment and then has the song`() = runBlocking<Unit> {
        val streams = streams(mutableListOf(NOTHING), premium = false, links = mutableListOf(SUSPICIOUS, SUSPICIOUS, LINKS)) { 206 }
        suspend fun moment(id: String) = assertFailsWith<StreamUnavailableException> { streams.resolve(id) }.let { assertTrue(it.moment && !it.refused && !it.unplayable) }
        moment("song0000005")
        // not asked again, for another song neither
        moment("song0000005")
        moment("song0000006")
        assertEquals(1, asked.count { it == "visit" })
        now += 2_000
        moment("song0000005")
        now += 2_000
        moment("song0000005")
        assertEquals(2, asked.count { it == "visit" }, "longer the second time")
        now += 2_000
        assertFalse(streams.resolve("song0000005").throughAccount)
    }

    @Test fun `a lost connection doesn't count against the account, and breaking off does for a while`() = runBlocking<Unit> {
        val streams = streams(mutableListOf(ACCOUNT), premium = true) { 206 }
        repeat(5) { streams.accountFailed("song0000004", lost = true) }
        assertTrue(streams.resolve("song0000004").throughAccount)
        streams.accountFailed("song0000004", lost = false)
        assertTrue(streams.resolve("song0000004").throughAccount, "once can happen")
        streams.accountFailed("song0000004", lost = false)
        assertFalse(streams.resolve("song0000004").throughAccount)
        now += 11 * 60_000
        streams.forget("song0000004")
        assertTrue(streams.resolve("song0000004").throughAccount)
    }

    private companion object {
        const val SUSPICIOUS = """{"playabilityStatus":{"status":"LOGIN_REQUIRED","reason":"Sign in to confirm you’re not a bot"}}"""
        const val NOTHING = """{"playabilityStatus":{"status":"ERROR","reason":"a bad moment"}}"""
        const val LINKS = """{"playabilityStatus":{"status":"OK"},"streamingData":{"expiresInSeconds":"21540","adaptiveFormats":[{"itag":251,"url":"https://files.example/a","mimeType":"audio/webm; codecs=\"opus\"","bitrate":150000,"contentLength":"9000","audioSampleRate":"48000"}]}}"""
        const val ACCOUNT = """{"playabilityStatus":{"status":"OK"},"streamingData":{"expiresInSeconds":"21540","serverAbrStreamingUrl":"https://rr1.example.com/v?n=ab","adaptiveFormats":[{"itag":774,"mimeType":"audio/webm; codecs=\"opus\"","bitrate":262000,"contentLength":"9000","audioSampleRate":"48000","lastModified":"17","audioChannels":2}]},"playerConfig":{"mediaCommonConfig":{"mediaUstreamerRequestConfig":{"videoPlaybackUstreamerConfig":"AQID"}}}}"""
    }
}
