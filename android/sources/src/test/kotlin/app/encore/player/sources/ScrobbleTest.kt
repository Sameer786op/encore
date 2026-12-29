package app.encore.player.sources

import app.encore.player.core.AlbumRef
import app.encore.player.core.ArtistRef
import app.encore.player.core.youtubeTrack
import com.sun.net.httpserver.HttpServer
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.io.File
import java.net.InetSocketAddress
import java.net.URLDecoder
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** against a tiny stand-in for both services, the desktop's own checks (`scrobble.test.ts`) */
class ScrobbleTest {
    private class Received(val path: String, val parameters: Map<String, String>, val body: String, val auth: String?)

    private val received = CopyOnWriteArrayList<Received>()
    @Volatile private var lbStatus = 200
    @Volatile private var approvedAfter = 0
    @Volatile private var fmError: Int? = null
    private lateinit var server: HttpServer
    private lateinit var base: String
    private lateinit var file: File
    private var secret: String? = null
    private val vault = object : ScrobbleVault {
        override fun read() = secret
        override fun write(value: String?) { secret = value }
    }
    @Volatile private var clock = 1_700_000_100_000

    @Before fun start() {
        file = File.createTempFile("scrobbles", ".json").apply { delete() }
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            val body = exchange.requestBody.readBytes().decodeToString()
            val path = exchange.requestURI.path
            val form = if (exchange.requestMethod == "POST" && !path.startsWith("/lb")) body else exchange.requestURI.rawQuery.orEmpty()
            val parameters = form.split('&').filter { '=' in it }.associate { URLDecoder.decode(it.substringBefore('='), "UTF-8") to URLDecoder.decode(it.substringAfter('='), "UTF-8") }
            val auth = exchange.requestHeaders.getFirst("Authorization")
            received += Received(path, parameters, body, auth)
            val (status, answer) = when {
                path == "/lb/1/validate-token" -> 200 to if (auth == "Token good") """{"valid":true,"user_name":"tester"}""" else """{"valid":false,"message":"Invalid token"}"""
                path == "/lb/1/submit-listens" -> lbStatus to if (lbStatus == 200) """{"status":"ok"}""" else """{"error":"down"}"""
                parameters["method"] == "auth.getToken" -> 200 to """{"token":"tok123"}"""
                parameters["method"] == "auth.getSession" -> if (approvedAfter-- > 0) 403 to """{"error":14,"message":"This token has not been authorized"}""" else 200 to """{"session":{"name":"tester-fm","key":"sk999"}}"""
                parameters["method"] == "track.scrobble" && fmError != null -> 403 to """{"error":$fmError,"message":"Invalid session key"}"""
                else -> 200 to """{"ok":true}"""
            }
            val bytes = answer.toByteArray()
            exchange.sendResponseHeaders(status, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()
        base = "http://127.0.0.1:${server.address.port}"
    }

    @After fun stop() {
        server.stop(0)
        file.delete()
    }

    private fun scrobbler() = OkHttpClient().let { Scrobbler(file, vault, ListenBrainz(it, "1.2.3", "$base/lb"), Lastfm(it, "$base/fm/", "$base/auth/"), pollMs = 10, now = { clock }) }

    private val song = youtubeTrack("J7p4bzqLvCw", "Paper Boats", listOf(ArtistRef(name = "Asha & Vale - Topic"), ArtistRef(name = "Someone")), AlbumRef(title = "After Rain"), 200_000)

    private suspend fun Scrobbler.until(what: (ScrobbleStatus) -> Boolean) = withTimeout(5_000) { status.first(what) }
    private fun sent(path: String) = received.filter { it.path == path }

    @Test fun `a play counts after half the song or four minutes`() {
        assertEquals(100_000, scrobbleAfter(200_000))
        assertEquals(240_000, scrobbleAfter(600_000))
        assertNull(scrobbleAfter(25_000))
        assertEquals(240_000, scrobbleAfter(0))
    }

    @Test fun `a song as the services want it, and a signature`() {
        assertEquals(
            Scrobble("Asha", "Asha & Vale, Someone", "Paper Boats", "After Rain", 200_000, 1_700_000_000, "https://music.youtube.com/watch?v=J7p4bzqLvCw"),
            scrobbleOf(song, 1_700_000_000_500),
        )
        val digest = java.security.MessageDigest.getInstance("MD5").digest("api_keyKmethodauth.getSessiontokenTS".toByteArray()).joinToString("") { "%02x".format(it) }
        assertEquals(digest, lastfmSignature(mapOf("method" to "auth.getSession", "token" to "T", "api_key" to "K", "format" to "json"), "S"))
    }

    @Test fun `connects to ListenBrainz with a token and sends plays`() = runBlocking {
        val it = scrobbler()
        it.connectListenBrainz("bad").join()
        assertEquals("Invalid token", it.status.value.listenBrainz.problem)
        assertNull(it.status.value.listenBrainz.user)
        it.connectListenBrainz(" good ").join()
        assertEquals(ServiceStatus("tester"), it.status.value.listenBrainz)
        it.played(song, 1_700_000_000_000).join()
        it.until { s -> s.waiting == 0 }
        val one = sent("/lb/1/submit-listens").single()
        assertEquals("Token good", one.auth)
        assertTrue(""""listen_type":"single"""" in one.body && """"listened_at":1700000000""" in one.body && """"artist_name":"Asha & Vale, Someone"""" in one.body && """"submission_client_version":"1.2.3"""" in one.body, one.body)
        assertFalse("good" in file.takeIf(File::exists)?.readText().orEmpty())
        // a song that starts is told too, without a time
        it.nowPlaying(song).join()
        val now = sent("/lb/1/submit-listens").last()
        assertTrue(""""playing_now"""" in now.body && "listened_at" !in now.body)
    }

    @Test fun `plays wait while the service is down, through a restart, and go later`() = runBlocking {
        val first = scrobbler()
        first.connectListenBrainz("good").join()
        lbStatus = 503
        first.played(song, 1_700_000_000_000).join()
        withTimeout(5_000) { while (sent("/lb/1/submit-listens").isEmpty()) delay(10) }
        first.played(song.copy(title = "Second"), 1_700_000_050_000).join()
        delay(100)
        // it isn't asked again at once
        assertEquals(1, sent("/lb/1/submit-listens").size)
        assertEquals(2, first.status.value.waiting)
        lbStatus = 200
        val again = scrobbler()
        again.until { s -> s.listenBrainz.user == "tester" && s.waiting == 0 && sent("/lb/1/submit-listens").size == 2 }
        val both = sent("/lb/1/submit-listens").last().body
        assertTrue(""""import"""" in both && "Paper Boats" in both && "Second" in both, both)
    }

    @Test fun `connects to Lastfm through its page and sends signed plays`() = runBlocking {
        approvedAfter = 2
        val opened = CopyOnWriteArrayList<String>()
        var back = 0
        val it = scrobbler()
        it.connectLastfm("KEY", " SECRET ", opened::add) { back++ }
        it.until { s -> s.lastfm.user != null }
        assertEquals(listOf("$base/auth/?api_key=KEY&token=tok123"), opened)
        assertEquals(1, back)
        assertEquals(ServiceStatus("tester-fm"), it.status.value.lastfm)
        it.played(song, 1_700_000_000_000).join()
        it.until { s -> s.waiting == 0 && received.any { r -> r.parameters["method"] == "track.scrobble" } }
        val sent = assertNotNull(received.firstOrNull { it.parameters["method"] == "track.scrobble" }).parameters
        assertEquals(listOf("Asha", "Paper Boats", "1700000000", "After Rain", "200", "sk999", "KEY"), listOf("artist[0]", "track[0]", "timestamp[0]", "album[0]", "duration[0]", "sk", "api_key").map { k -> sent[k] })
        assertEquals(lastfmSignature(sent - "api_sig" - "format", "SECRET"), sent["api_sig"])
    }

    @Test fun `a refused session is said, and the plays are kept until it is connected again`() = runBlocking {
        val it = scrobbler()
        it.connectLastfm("KEY", "SECRET", {}, {})
        it.until { s -> s.lastfm.user != null }
        fmError = 9
        it.played(song, 1_700_000_000_000).join()
        assertEquals("Invalid session key", it.until { s -> s.lastfm.problem != null }.lastfm.problem)
        assertEquals(1, it.status.value.waiting)
        fmError = null
        it.connectLastfm("KEY", "SECRET", {}, {})
        it.until { s -> s.lastfm.problem == null && !s.lastfm.connecting }
        it.tryAgain().join()
        it.until { s -> s.waiting == 0 }
        Unit
    }

    @Test fun `nothing is kept without a service, and disconnecting forgets`() = runBlocking {
        val it = scrobbler()
        it.played(song, clock).join()
        assertEquals(0, it.status.value.waiting)
        it.connectListenBrainz("good").join()
        lbStatus = 503
        it.played(song, clock).join()
        it.disconnect(ScrobbleService.ListenBrainz).join()
        assertEquals(ScrobbleStatus(), it.status.value)
        assertNull(secret)
    }
}
