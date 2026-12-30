package app.encore.player.youtube

import app.encore.player.core.YouTubeQuality
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import java.io.ByteArrayOutputStream
import java.net.UnknownHostException
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

// SABR for Premium audio: the protobuf and UMP pieces, a session fed made-up answers, a whole download from a made-up
// YouTube, and the link's n. The iPhone's SabrTests.swift, and what goes round it on Android.
class SabrTest {
    private fun number(value: Int): ByteArray = when {
        value < 0x80 -> byteArrayOf(value.toByte())
        value < (1 shl 14) -> byteArrayOf((0x80 or (value and 0x3F)).toByte(), (value shr 6).toByte())
        value < (1 shl 21) -> byteArrayOf((0xC0 or (value and 0x1F)).toByte(), (value shr 5).toByte(), (value shr 13).toByte())
        else -> byteArrayOf((0xE0 or (value and 0x0F)).toByte(), (value shr 4).toByte(), (value shr 12).toByte(), (value shr 20).toByte())
    }

    private fun part(type: Int, payload: ByteArray) = number(type) + number(payload.size) + payload
    private fun part(type: Int, build: ProtoWriter.() -> Unit) = part(type, ProtoWriter().apply(build).bytes)
    private fun parts(bytes: ByteArray) = Ump.Reader().add(bytes)
    private fun List<ByteArray>.joined() = fold(ByteArray(0)) { a, b -> a + b }

    private val format = SabrFormat(774, 1_700_000_000_000_000, null, 65, opus = true)

    private fun metadata(end: Int) = part(Ump.FORMAT_INITIALIZATION) {
        string(1, "song")
        message(2) { int(1, 774) }
        int(4, end)
    }

    /** a whole segment: its header, its media in [pieces], its end */
    private fun segment(header: Int, number: Int, startMs: Int = 0, durationMs: Int = 0, bytes: ByteArray, expected: Int = bytes.size, pieces: Int = 1, itag: Int = 774): ByteArray {
        var out = part(Ump.MEDIA_HEADER) {
            int(1, header)
            string(2, "song")
            int(3, itag)
            if (number == 0) bool(8, true) else {
                int(9, number)
                int(11, startMs)
                int(12, durationMs)
            }
            int(14, expected)
        }
        val size = maxOf(1, (bytes.size + pieces - 1) / pieces)
        for (at in bytes.indices step size) out += part(Ump.MEDIA, byteArrayOf(header.toByte()) + bytes.copyOfRange(at, minOf(bytes.size, at + size)))
        return out + part(Ump.MEDIA_END, byteArrayOf(header.toByte()))
    }

    @Test fun `protobuf goes out and comes back`() {
        val message = ProtoMessage(ProtoWriter().apply {
            int(1, 141)
            int(2, -5)
            int(3, 1_700_000_000_123_456)
            bool(4, true)
            string(5, "audio/mp4")
            message(6) { int(1, 7) }
            packed(7, listOf(3, 300, 70_000))
            int(8, 1)
            int(8, 2)
        }.bytes)
        assertEquals(141, message.int(1))
        assertEquals(-5, message.int(2))
        assertEquals(1_700_000_000_123_456, message.int(3))
        assertEquals(true, message.bool(4))
        assertEquals("audio/mp4", message.string(5))
        assertEquals(7, message.message(6)?.int(1))
        assertEquals(listOf<Long>(3, 300, 70_000), message.ints(7))
        assertEquals(listOf<Long>(1, 2), message.ints(8))
        assertEquals(2, message.int(8), "the last value wins")
        assertNull(message.int(9))
        assertFailsWith<ProtoException> { ProtoMessage(byteArrayOf(0x0A, 0x05, 0x01)) }
    }

    @Test fun `the reader finds parts however they're cut`() {
        val big = ByteArray(200_000) { 7 }
        val whole = part(20, byteArrayOf(1, 2, 3)) + part(21, big) + part(300, ByteArray(0)) + part(21, ByteArray(3_000_000))
        for (size in listOf(500, 7_001, 40_000, whole.size)) {
            val reader = Ump.Reader()
            val found = (whole.indices step size).flatMap { reader.add(whole.copyOfRange(it, minOf(whole.size, it + size))) }
            assertEquals(listOf(20 to 3, 21 to 200_000, 300 to 0, 21 to 3_000_000), found.map { it.type to it.payload.size }, "$size at a time")
            assertContentEquals(big, found[1].payload)
            assertFalse(reader.isMidPart)
        }
        assertTrue(Ump.Reader().also { it.add(whole.copyOf(1000)) }.isMidPart)
    }

    @Test fun `a session hands on segments in order and says where it is`() {
        val (start, one, two, three) = listOf(ByteArray(10) { 1 }, ByteArray(20) { 2 }, ByteArray(20) { 3 }, ByteArray(15) { 4 })
        val state = SabrState("song", format, ClientProfile.Tv, byteArrayOf(42, 43))

        // the first request: from the top, nothing known yet
        var body = ProtoMessage(state.body(0))
        assertEquals(0, body.message(1)?.int(28))
        assertEquals(1, body.message(1)?.int(40), "audio only")
        assertEquals(3, body.message(1)?.message(38)?.message(2)?.int(1), "Opus")
        assertContentEquals(byteArrayOf(42, 43), body.data(5))
        assertEquals(774, body.messages(16).first().int(1))
        assertEquals(1_700_000_000_000_000, body.messages(16).first().int(2))
        assertEquals(7, body.message(19)?.message(1)?.int(16))
        assertEquals(ClientProfile.Tv.version, body.message(19)?.message(1)?.string(17))
        assertTrue(body.messages(2).isEmpty() && body.messages(3).isEmpty())

        // the init segment in two pieces, then segment 2 before segment 1, plus a video segment to ignore
        var outcome = state.take(parts(
            metadata(3) + segment(0, 0, bytes = start, pieces = 2) + segment(1, 2, 10_000, 10_000, two) + segment(4, 1, bytes = byteArrayOf(9, 9), itag = 137) +
                part(Ump.NEXT_REQUEST_POLICY) { int(4, 0); data(7, byteArrayOf(9, 9)) } +
                part(Ump.CONTEXT_UPDATE) { int(1, 5); data(3, byteArrayOf(1, 2)); bool(4, true) } +
                part(Ump.CONTEXT_UPDATE) { int(1, 6); data(3, byteArrayOf(3)) },
        ))
        assertContentEquals(start, outcome.ready.joined(), "segment 2 waits for segment 1")
        assertTrue(outcome.progressed)
        assertEquals(0, state.playerTimeMs)

        body = ProtoMessage(state.body(500))
        assertEquals(774, body.messages(2).first().int(1), "the format is set up, so no init segment again")
        assertContentEquals(byteArrayOf(9, 9), body.message(19)?.data(3), "the playback cookie goes back")
        assertEquals(listOf<Long?>(5), body.message(19)?.messages(5)?.map { it.int(1) })
        assertEquals(listOf<Long>(6), body.message(19)?.ints(6), "a context that isn't sent by default is named as unsent")

        // segment 1 cut short is handed on as far as it goes; whole, only its last byte is new, and it lets segment 2 through
        outcome = state.take(parts(
            segment(2, 1, 0, 10_000, one.copyOf(19), expected = 20) + segment(3, 1, 0, 10_000, one, pieces = 3) +
                part(Ump.CONTEXT_SENDING_POLICY) { packed(1, listOf(6)); packed(2, listOf(5)) },
        ))
        assertContentEquals(one + two, outcome.ready.joined())
        assertEquals(20_000, state.playerTimeMs)
        body = ProtoMessage(state.body(900))
        val range = assertNotNull(body.message(3))
        assertEquals(listOf<Long?>(20_000, 1, 2), listOf(range.int(3), range.int(4), range.int(5)))
        assertEquals(listOf<Long?>(6), body.message(19)?.messages(5)?.map { it.int(1) }, "the sending policy swapped the contexts")

        // segment 2 again is ignored; the last segment finishes the song
        assertFalse(state.take(parts(segment(5, 2, 10_000, 10_000, two))).progressed)
        assertContentEquals(three, state.take(parts(segment(6, 3, 20_000, 7_000, three))).ready.joined())
        assertTrue(state.finished)
        assertEquals(65, state.delivered)
    }

    @Test fun `a session stops on errors and follows redirects`() {
        val state = SabrState("song", format, ClientProfile.Tv, ByteArray(0))
        assertEquals("https://rr1.example.com/videoplayback?a=1", state.take(parts(part(Ump.SABR_REDIRECT) { string(1, "https://rr1.example.com/videoplayback?a=1") })).redirect)
        assertTrue(state.take(parts(part(Ump.RELOAD_PLAYER, ByteArray(0)))).reload)
        assertFailsWith<SabrStop> { state.take(parts(part(Ump.SABR_ERROR) { string(1, "sabr.malformed_config"); int(2, 1) })) }
        assertFailsWith<SabrStop> { state.take(parts(part(Ump.STREAM_PROTECTION) { int(1, 3) })) }
        state.take(parts(part(Ump.STREAM_PROTECTION) { int(1, 1) }))
    }

    /** a YouTube that streams a made-up song of ten segments, two to an answer, and can break off */
    private inner class MadeUp(val song: ByteArray, val breaksAt: Set<Int> = emptySet(), val ranOutAt: Set<Int> = emptySet(), val lostAt: IntRange = IntRange.EMPTY) : Interceptor {
        val asked = mutableListOf<String>()
        val pieces = song.asList().chunked((song.size + 10) / 11).map { it.toByteArray() }

        override fun intercept(chain: Interceptor.Chain): Response {
            val request = chain.request()
            val turn = asked.size
            asked += request.url.toString()
            if (turn in lostAt) throw UnknownHostException("no such host")
            val body = ProtoMessage(Buffer().also { request.body!!.writeTo(it) }.readByteArray())
            val answer = Response.Builder().request(request).protocol(Protocol.HTTP_1_1).message("").header("content-type", "application/vnd.yt-ump")
            val type = "application/vnd.yt-ump".toMediaType()
            if (turn in ranOutAt) return answer.code(403).body(ByteArray(0).toResponseBody(type)).build()
            val next = body.message(3)?.int(5)?.toInt()?.plus(1) ?: 1
            var out = metadata(10)
            if (body.messages(2).isEmpty()) out += segment(0, 0, bytes = pieces[0])
            for (n in next..minOf(10, next + 1)) out += segment(n, n, (n - 1) * 10_000, 10_000, pieces[n], pieces = 5)
            if (turn in breaksAt) out = out.copyOf(out.size * 2 / 3)
            return answer.code(200).body(out.toResponseBody(type)).build()
        }
    }

    private fun download(youtube: MadeUp, patienceMs: Long = 5_000, againMs: Long = 500, reload: suspend () -> SabrSource = { error("not asked for") }) =
        SabrDownload(OkHttpClient.Builder().addInterceptor(youtube).build(), "song", format.copy(contentLength = youtube.song.size.toLong()), ClientProfile.Tv, SabrSource("https://rr1.example.com/videoplayback?a=b%2Cc&rn=4&n=x", byteArrayOf(1)), patienceMs, againMs, reload)

    @Test fun `a song arrives whole, also when answers break off and the address runs out`() = runBlocking<Unit> {
        val song = ByteArray(400_000) { (it * 31 % 251).toByte() }
        for (youtube in listOf(MadeUp(song), MadeUp(song, breaksAt = setOf(0, 2)), MadeUp(song, ranOutAt = setOf(3)))) {
            val out = ByteArrayOutputStream()
            var reloads = 0
            withTimeout(20_000) {
                download(youtube) { SabrSource("https://rr2.example.com/videoplayback?n=y", byteArrayOf(2)).also { reloads++ } }.run({ out.write(it); true }, { })
            }
            assertContentEquals(song, out.toByteArray())
            assertEquals(youtube.ranOutAt.size, reloads)
            assertEquals("https://rr1.example.com/videoplayback?a=b%2Cc&n=x&rn=0", youtube.asked[0], "the rest of the address stays as YouTube wrote it")
            if (reloads > 0) assertTrue(youtube.asked.last().startsWith("https://rr2.example.com/videoplayback?n=y&rn="))
        }
    }

    @Test fun `a lost connection is waited for, and the song goes on from where it was`() = runBlocking<Unit> {
        val song = ByteArray(400_000) { (it * 31 % 251).toByte() }
        val youtube = MadeUp(song, lostAt = 2..30)
        val out = ByteArrayOutputStream()
        withTimeout(20_000) { download(youtube, againMs = 1).run({ out.write(it); true }, { }) }
        assertContentEquals(song, out.toByteArray())
        // one that stays away is given up on in the end, and it's plain what was missing
        val gone = assertFailsWith<UnknownHostException> {
            withTimeout(20_000) { download(MadeUp(song, lostAt = 2..Int.MAX_VALUE), patienceMs = 100, againMs = 1).run({ true }, { }) }
        }
        assertTrue(gone.isLostConnection())
        assertFalse(SabrStop("no").isLostConnection())
    }

    @Test fun `it stops when enough has come, and goes on from there`() = runBlocking<Unit> {
        val song = ByteArray(400_000) { (it * 31 % 251).toByte() }
        val out = ByteArrayOutputStream()
        var limit = 150_000
        val waiting = CompletableDeferred<Unit>()
        val more = CompletableDeferred<Unit>()
        val youtube = MadeUp(song)
        val job = launch {
            download(youtube).run({ out.write(it); out.size() < limit }, {
                waiting.complete(Unit)
                more.await()
                limit = Int.MAX_VALUE
            })
        }
        withTimeout(10_000) { waiting.await() }
        val before = youtube.asked.size
        assertTrue(out.size() in 150_000 until 300_000, "${out.size()}")
        more.complete(Unit)
        withTimeout(10_000) { job.join() }
        assertTrue(youtube.asked.size > before)
        assertContentEquals(song, out.toByteArray())
    }

    private object Reversing : NChallenge {
        override suspend fun timestamp() = 20_000
        override suspend fun solve(n: String) = n.reversed()
    }

    @Test fun `the player's id and the address's n`() = runBlocking<Unit> {
        assertEquals("b6fad11a", PlayerScript.playerId("var a=\"https:\\/\\/www.youtube.com\\/s\\/player\\/b6fad11a\\/www-widgetapi.vflset\\/www-widgetapi.js\";"))
        assertNull(PlayerScript.playerId("nothing here"))
        val address = PlayerScript.decipher("https://rr2.example.com/videoplayback?expire=17&sig=AB%3D%3D&n=abc123&c=TVHTML5&cver=1.0&sabr=1", Reversing)
        assertEquals("https://rr2.example.com/videoplayback?expire=17&sig=AB%3D%3D&n=321cba&c=TVHTML5&cver=${ClientProfile.Tv.version}&sabr=1", address)
    }

    @Test fun `the stream settings are read whichever base64 they come in`() {
        assertContentEquals(byteArrayOf(1, 2, 3), AccountAudio.base64Bytes("AQID"))
        assertContentEquals(byteArrayOf(-5, -1), AccountAudio.base64Bytes("-_8"))
        assertContentEquals(byteArrayOf(-5, -1), AccountAudio.base64Bytes("-_8="))
    }

    // ---- which account gets what ----

    /** a YouTube whose TV app answers a player request with [answer] */
    private fun account(answer: String, known: Boolean? = null, verdicts: MutableList<Boolean> = mutableListOf(), token: String? = "made-up"): AccountAudio {
        val http = OkHttpClient.Builder().addInterceptor { chain ->
            Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1).message("").code(200).body(answer.toResponseBody("application/json".toMediaType())).build()
        }.build()
        return AccountAudio(InnerTube(http), http, Reversing, known, { token }, { verdicts += it })
    }

    private fun answer(vararg itags: Int) = """{"playabilityStatus":{"status":"OK"},"streamingData":{"expiresInSeconds":"21540","serverAbrStreamingUrl":"https://rr1.example.com/v?n=ab","adaptiveFormats":[${itags.joinToString { itag ->
        val opus = itag in listOf(251, 774)
        """{"itag":$itag,"mimeType":"audio/${if (opus) "webm" else "mp4"}; codecs=\"${if (opus) "opus" else "mp4a.40.2"}\"","bitrate":${if (itag in listOf(774, 141)) 262000 else if (itag == 251) 150000 else 129000},"contentLength":"9000","audioSampleRate":"48000","lastModified":"17","audioChannels":2}"""
    }}]},"playerConfig":{"mediaCommonConfig":{"mediaUstreamerRequestConfig":{"videoPlaybackUstreamerConfig":"AQID"}}}}"""

    @Test fun `a Premium account gets 256 kbps, or the light sound when that's chosen`() = runBlocking<Unit> {
        val verdicts = mutableListOf<Boolean>()
        val account = account(answer(140, 251, 141, 774), verdicts = verdicts)
        val best = assertNotNull(account.resolve("song", YouTubeQuality.Best))
        assertEquals("opus", best.codec)
        assertTrue(best.premium && best.throughAccount && account.hasPremium)
        val light = assertNotNull(account.resolve("song", YouTubeQuality.Low))
        assertEquals("mp4a.40.2", light.codec)
        assertFalse(light.premium)
        assertTrue(light.url != best.url)
        assertEquals(listOf(true), verdicts)
    }

    @Test fun `an account that gets nothing isn't asked for ever`() = runBlocking<Unit> {
        val verdicts = mutableListOf<Boolean>()
        val account = account("""{"playabilityStatus":{"status":"UNPLAYABLE","reason":"The page needs to be reloaded."}}""", verdicts = verdicts)
        repeat(5) { assertNull(account.resolve("song$it", YouTubeQuality.Best)) }
        assertEquals(listOf(false), verdicts)
        assertNull(account(answer(774), known = false).resolve("song", YouTubeQuality.Best))
        assertNull(account(answer(774), token = null).resolve("song", YouTubeQuality.Best))
        val again = account(answer(774), known = false).also { it.signedInChanged() }
        assertNotNull(again.resolve("song", YouTubeQuality.Best), "another sign-in is another account")
    }

    @Test fun `an account without Premium still gets the usual sound when YouTube gives it`() = runBlocking<Unit> {
        val account = account(answer(140, 251))
        repeat(4) { assertEquals("opus", account.resolve("song$it", YouTubeQuality.Best)?.codec) }
        assertFalse(account.hasPremium)
    }
}
