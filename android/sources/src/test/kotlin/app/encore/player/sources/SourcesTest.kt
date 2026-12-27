package app.encore.player.sources

import app.encore.player.core.StationKind
import app.encore.player.core.searchFor
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import org.junit.Assume
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.ServerSocket
import java.net.Socket
import kotlin.concurrent.thread
import kotlin.test.assertEquals
import kotlin.test.assertFails
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

private const val PIC = "01JB0V3ZKMVGMVGVF8J3J50F0V"

/** made-up songs, stations and servers */
class SourcesTest {
    private fun song(more: String = "") = loose.parseToJsonElement(
        """{"id":"NlV7dpp","title":"  Paper   Boats ","duration":201,"genre":"Phonk","permalink":"/asha/paper-boats","user":{"id":"DBZjD","name":"Asha"},
        "is_streamable":true,"is_available":true,"access":{"stream":true},"artwork":{"480x480":"https://one.example.com/content/$PIC/480x480.jpg","mirrors":["https://two.example.com","https://one.example.com","nonsense"]},
        "stream":{"url":"https://one.example.com/tracks/cidstream/abc?signature=x","mirrors":["https://two.example.com","https://three.example.com"]}$more}""",
    )

    /** frames one after another, at 44.1 kHz, after a tag of [tag] bytes */
    private fun mp3(kbps: Int, frames: Int = 6, tag: Int = 0): ByteArray {
        val length = 144 * kbps * 1000 / 44100
        val out = ByteArray(tag + length * frames)
        if (tag > 0) {
            "ID3".forEachIndexed { i, c -> out[i] = c.code.toByte() }
            out[3] = 4
            for ((i, shift) in listOf(21, 14, 7, 0).withIndex()) out[6 + i] = (((tag - 10) shr shift) and 127).toByte()
        }
        for (i in 0 until frames) byteArrayOf(-1, 0xFB.toByte(), (if (kbps == 320) 0xE0 else 0x90).toByte(), 0).copyInto(out, tag + i * length)
        return out
    }

    // ---- Audius ----

    @Test
    fun `a song becomes a track with its page, its artist's page and a cover the app fetches itself`() {
        val track = assertNotNull(mapSong(song()))
        assertEquals("audius:NlV7dpp", track.id)
        assertEquals("Paper Boats", track.title)
        assertEquals("audius:DBZjD" to "Asha", track.artists.single().let { it.id to it.name })
        assertEquals(201_000, track.durationMs)
        assertEquals("vyse-cover://audius/tracks/NlV7dpp/$PIC/480x480?h=one.example.com,two.example.com", track.artwork)
        assertEquals("https://audius.co/asha/paper-boats", track.link)
    }

    @Test
    fun `a song that can't just be played is left out`() {
        for (more in listOf(""","is_stream_gated":true""", ""","is_unlisted":true""", ""","is_delete":true""")) assertNull(mapSong(song(more)))
        assertNull(mapSong(loose.parseToJsonElement("""{"id":"../x","title":"a"}""")))
        assertNull(mapSong(loose.parseToJsonElement("""{"id":"NlV7dpp","title":" "}""")))
    }

    @Test
    fun `covers come only from where Audius keeps them, and files from every computer that has one`() {
        for (bad in listOf("https://one.example.com/other/480x480.jpg", "http://one.example.com/content/$PIC/480x480.jpg", "https://192.168.1.1/x")) {
            assertNull(coverUrl("tracks", "a1b", loose.parseToJsonElement("""{"480x480":"$bad"}""")))
        }
        assertEquals(listOf("one", "two", "three").map { "https://$it.example.com/tracks/cidstream/abc?signature=x" }, addresses(song()["stream"]))
        assertEquals(emptyList(), addresses(null))
    }

    @Test
    fun `frames say the real bitrate, aren't mistaken for the same bytes inside the sound, and start after the tag`() {
        assertEquals(320 to 44100, firstFrame(mp3(320))!!.let { it.kbps to it.sampleRate })
        assertEquals(128, firstFrame(mp3(128))!!.kbps)
        val cut = byteArrayOf(1, -1, 0xFB.toByte(), 0x90.toByte(), 0, 7, 7, 7, 7) + mp3(320)
        assertEquals(320 to 9, firstFrame(cut)!!.let { it.kbps to it.at })
        assertNull(firstFrame(ByteArray(400)))
        assertEquals(500, tagLength(mp3(320, 2, 500)))
        assertEquals(0, tagLength(mp3(320, 2)))
    }

    // ---- trying one way after another ----

    @Test
    fun `the others are left alone when the first way is quick`() = runBlocking {
        val tried = ArrayList<String>()
        assertEquals("a", firstToWork(listOf("a", "b"), 60) { tried += it; delay(5); it })
        assertEquals(listOf("a"), tried)
    }

    @Test
    fun `it goes on at once from one that fails, and past one that's slow, which it calls off`() = runBlocking {
        assertEquals("b", firstToWork(listOf("a", "b"), 5000) { if (it == "a") throw IOException("no") else it })
        val stopped = CompletableDeferred<Boolean>()
        assertEquals("b", firstToWork(listOf("a", "b"), 15) { way ->
            try {
                delay(if (way == "a") 4000 else 5)
            } finally {
                if (way == "a") stopped.complete(true)
            }
            way
        })
        assertTrue(stopped.await())
    }

    @Test
    fun `it gives up with every reason once no way is left`() = runBlocking {
        val error = assertFailsWith<NoneWorked> { firstToWork(listOf("a", "b"), 5) { throw IOException(it) } }
        assertEquals(listOf("a", "b"), error.reasons.map { it.message })
        assertFails { firstToWork(emptyList<String>(), 5) { it } }
        Unit
    }

    // ---- addresses ----

    @Test
    fun `a list from outside is kept away from this phone and the home network`() {
        for (good in listOf("https://a.example.com/x", "http://81.2.69.142:8000/;", "http://[2a01:4f8::1]/live")) assertNotNull(onTheInternet(good), good)
        for (bad in listOf("http://localhost/x", "http://127.0.0.1/", "http://10.0.0.8/", "http://172.20.1.1/", "http://192.168.0.1/", "http://169.254.1.1/", "http://[::1]/", "http://[fe80::1]/", "http://printer.local/", "file:///c:/x", "ftp://a.example.com/", "nonsense", null)) {
            assertNull(onTheInternet(bad), bad)
        }
    }

    // ---- what a station says is on ----

    @Test
    fun `a good name stays as it is`() {
        for (name in listOf("Asha Rao - Paper Boats", "Asha Rao, R.D. Mehta - Paper Boats (From \"The Long Monsoon\")", "काग़ज़ की नाव - आशा")) assertEquals(name, songOf(name))
        assertEquals("Isolate.exe - Crystals (Sped Up)", songOf("Isolate.exe - Crystals (Sped Up) "))
    }

    @Test
    fun `websites, file names, bitrates and web spelling are taken out`() {
        assertEquals("Paper Boats Paper", songOf("Paper Boats Paper_320(Some-Songs.com)_(new)"))
        assertEquals("Asha Rao - Paper Boats", songOf("Asha Rao -  (SONGSITE.COM) - Paper Boats -  (SONGSITE.COM)"))
        assertEquals("Asha - Boats", songOf("Asha - songworld.org - Boats - songworld.org"))
        assertEquals("Paper boats on water", songOf("Paper boats on water - Paper boats on water.mp3"))
        assertEquals("Opening Theme", songOf("someconverter.com - Opening Theme (320 kbps)"))
        assertEquals("Paper Boats - Full Audio", songOf("Paper_Boats_-_Full_Audio"))
        assertEquals("Asha Rao - Paper Boats", songOf("Asha+Rao+-+Paper+Boats"))
        assertEquals("Asha & Ravi - Don't Go", songOf("Asha &amp; Ravi - Don&#39;t Go"))
        assertEquals("Paper Boats - The Long Monsoon - Orange Music", songOf("041 PAPER BOATS - THE LONG MONSOON - ORANGE MUSIC"))
        assertEquals("NTSB - Lawan", songOf("NTSB - Lawan"))
    }

    @Test
    fun `the station's own name, things said twice, adverts and numbers say nothing`() {
        assertEquals("Paper Boats by Asha", songOf("Paper Boats by Asha - Evening Vinyl", "Evening Vinyl HD"))
        assertEquals("Paper Boats by Asha", songOf("Paper Boats by Asha - Evening Vinyl on Songworld.com", "Evening Vinyl HD"))
        assertNull(songOf("Radio 105", "Radio 105 Network"))
        assertEquals("light songs", songOf("light songs - light songs"))
        assertEquals("Boats - Asha Rao", songOf("Boats - --- Asha Rao"))
        assertEquals("Asha Rao - Boats", songOf("Asha Rao - text=\"Boats\" song_spot=\"M\" MediaBaseId=\"3246270\""))
        for (nothing in listOf(" - text=\"Spot Block End\" amgTrackId=\"9876543\" length=\"00:00:00\"", "2290 - 2290", "www.somewhere.blog", "")) assertNull(songOf(nothing), nothing)
    }

    @Test
    fun `a station's song is looked up by the words that find it`() {
        assertEquals("Asha Rao, Ravi Paper Boats", searchFor("Asha Rao, Ravi - Paper Boats (From \"The Long Monsoon\")"))
        assertEquals("Asha Boats [Remix]", searchFor("Asha - Boats (feat. Ravi) [Remix]"))
    }

    // ---- stations ----

    private val uuid = "d1a7a38d-cbf2-4203-ba3a-1feb7f84c3ea"
    private fun listed(more: String = "", url: String = "https://radio.example.com/live") = loose.parseToJsonElement(
        """{"stationuuid":"$uuid","name":"  Evening   Vinyl ","url":"https://radio.example.com/listen.m3u","url_resolved":"$url","homepage":"https://radio.example.com",
        "favicon":"https://radio.example.com/logo.png","countrycode":"IN","codec":"MP3","bitrate":320,"hls":0,"lastcheckok":1$more}""",
    )

    @Test
    fun `a listed station becomes a track without a length, with its bitrate`() {
        val (station, url) = assertNotNull(toStation(listed()))
        assertEquals("https://radio.example.com/live", url.toString())
        assertEquals(Triple(320, "MP3", "India"), Triple(station.kbps, station.codec, station.country))
        assertEquals("station:$uuid", station.track.id)
        assertTrue(station.track.isLive)
        assertEquals("Evening Vinyl" to "Live radio, India", station.track.title to station.track.artistNames)
        assertEquals("vyse-cover://station/$uuid?n=Evening+Vinyl&i=https%3A%2F%2Fradio.example.com%2Flogo.png", station.track.artwork)
        assertEquals("India", countryName("IN"))
        for (bad in listOf("in", "ZZ1", null)) assertNull(countryName(bad))
    }

    @Test
    fun `one the player couldn't play is left out, and names are written the way people would`() {
        for (more in listOf(""","codec":"OGG"""", ""","hls":1""", ""","lastcheckok":0""", ""","name":" # """", ""","stationuuid":"x"""")) assertNull(toStation(listed(more)), more)
        assertEquals("90s Tamil Melodies", stationName("90s-tamil-melodies"))
        assertEquals("70s 80s RdMix Network", stationName("# 70s 80s RdMix Network"))
        assertEquals("Evening Vinyl Radio", stationName("evening vinyl radio"))
        assertEquals("West Coast – G-Funk", stationName("West Coast – G-Funk"))
        assertEquals("dinamo.fm sleep HD", stationName("dinamo.fm sleep HD"))
        for (rate in listOf(0, 128000)) assertEquals(0, toStation(listed(""","bitrate":$rate"""))!!.first.kbps)
    }

    /** a note as stations send it: its length in sixteens, then its words and nothing up to that length */
    private fun note(text: String): ByteArray {
        val words = text.toByteArray()
        val sixteens = (words.size + 15) / 16
        return byteArrayOf(sixteens.toByte()) + words.copyOf(sixteens * 16)
    }

    /** hands out at most [most] bytes at a time, as a network does */
    private class InPieces(bytes: ByteArray, private val most: Int) : InputStream() {
        private val all = ByteArrayInputStream(bytes)
        override fun read(): Int = all.read()
        override fun read(b: ByteArray, off: Int, len: Int): Int = all.read(b, off, minOf(len, most))
    }

    @Test
    fun `the notes in a station's sound are taken out wherever the pieces are cut`() {
        val sound = ByteArray(24) { (it + 1).toByte() }
        val stream = sound.copyOfRange(0, 8) + note("StreamTitle='Asha - Boats';StreamUrl='';") + sound.copyOfRange(8, 16) + byteArrayOf(0) + sound.copyOfRange(16, 24)
        fun read(gap: Int, piece: Int, said: MutableList<String>): List<Byte> {
            val reader = WithoutNotes(InPieces(stream, piece), gap) { said += noteText(it) }
            val out = ArrayList<Byte>()
            val buffer = ByteArray(50)
            while (true) {
                val n = reader.read(buffer, 0, 50)
                if (n < 0) return out
                for (i in 0 until n) out += buffer[i]
            }
        }
        for (piece in listOf(1, 3, 7, 16, 200)) {
            val said = ArrayList<String>()
            assertEquals(sound.toList(), read(8, piece, said))
            assertEquals(listOf("Asha - Boats"), said)
        }
        assertEquals(stream.toList(), read(0, 5, ArrayList()))
        assertEquals("Don't Go", noteText("StreamTitle='Don't Go';StreamUrl='x';".toByteArray()))
        assertEquals("Una Más", noteText("StreamTitle='Una M".toByteArray() + 0xE1.toByte() + "s';".toByteArray() + ByteArray(2)))
        assertEquals("", noteText("StreamUrl='x';".toByteArray()))
    }

    /** a station on this computer: each connection gets the next of [parts], which is then broken off unless it's the last */
    private class Mast(private vararg val parts: (Socket) -> Unit) : AutoCloseable {
        private val server = ServerSocket(0)
        val address = "http://127.0.0.1:${server.localPort}/live"
        @Volatile var asked = 0
        @Volatile var letGo = 0

        init {
            thread(isDaemon = true) {
                while (!server.isClosed) {
                    val socket = runCatching { server.accept() }.getOrNull() ?: break
                    val part = parts[minOf(asked++, parts.size - 1)]
                    thread(isDaemon = true) {
                        socket.use {
                            while (!it.getInputStream().bufferedReader().readLine().isNullOrEmpty()) break
                            runCatching { part(it) }.onFailure { letGo++ }
                        }
                    }
                }
            }
        }

        override fun close() = server.close()
    }

    private fun Socket.say(headers: String, sound: ByteArray) {
        getOutputStream().write("HTTP/1.1 200 OK\r\ncontent-type: audio/mpeg\r\n$headers\r\n".toByteArray())
        getOutputStream().write(sound)
        getOutputStream().flush()
    }

    /** the station's own answer, without asking the directory for it */
    private fun stations(mast: Mast, slowAfterMs: Long = 10_000) = Stations(OkHttpClient(), { "IN" }, slowAfterMs = slowAfterMs).also { it.know(uuid, "Evening Vinyl", mast.address) }

    private fun Stations.Broadcast.take(count: Int): ByteArray {
        val out = ByteArray(count)
        var got = 0
        while (got < count) got += read(out, got, count - got).also { check(it > 0) }
        return out
    }

    @Test
    fun `it tunes in to a station, and says its song and what it really broadcasts at`() {
        val sound = mp3(128, 40)
        Mast({ it.say("icy-br: 128\r\nicy-metaint: 8000\r\n", sound.copyOfRange(0, 8000) + note("StreamTitle='Asha - Boats';") + sound.copyOfRange(8000, 12000)); Thread.sleep(3000) }).use { mast ->
            val stations = stations(mast)
            val broadcast = stations.open(uuid)
            assertEquals("audio/mpeg", broadcast.mimeType)
            assertEquals(sound.take(12000), broadcast.take(12000).toList())
            assertEquals("Asha - Boats", stations.now.value?.song)
            assertEquals(128 to 44100, stations.quality(uuid)?.let { it.kbps to it.sampleRate })
            broadcast.close()
        }
    }

    @Test
    fun `it comes back by itself when the station breaks off, until it's let go of`() {
        val forever: (Socket) -> Unit = { it.say("", byteArrayOf(3)); while (true) { Thread.sleep(50); it.getOutputStream().write(ByteArray(4096)) } }
        Mast({ it.say("", byteArrayOf(1)) }, { it.say("", byteArrayOf(2)) }, forever).use { mast ->
            val broadcast = stations(mast).open(uuid)
            assertEquals(listOf<Byte>(1, 2, 3), List(3) { broadcast.take(1)[0] })
            assertEquals(3, mast.asked)
            broadcast.close()
            Thread.sleep(400)
            assertEquals(1, mast.letGo)
        }
    }

    @Test
    fun `it gives up on one that sends less than it takes to play it, and says so`() {
        fun drip(bytes: Int): (Socket) -> Unit = { it.say("icy-br: 128\r\n", ByteArray(1)); while (true) { Thread.sleep(10); it.getOutputStream().write(ByteArray(bytes)) } }
        fun listen(part: (Socket) -> Unit): String? = Mast(part).use { mast ->
            val stations = stations(mast, slowAfterMs = 100)
            val broadcast = stations.open(uuid)
            val buffer = ByteArray(8192)
            runCatching { repeat(60) { broadcast.read(buffer, 0, buffer.size) } }
            broadcast.close()
            stations.problemWith(uuid)
        }
        // 128 kbps are 16 bytes a millisecond
        assertEquals(STATION_SLOW, listen(drip(20)))
        assertNull(listen(drip(1200)))
        // nor on one that answers and then sends nothing at all
        assertEquals(STATION_SLOW, listen { it.say("", ByteArray(0)) })
    }

    @Test
    fun `a paused station is let go of, and whoever reads waits until the reading is called off`() {
        Mast({ it.say("", byteArrayOf(1)); while (true) { Thread.sleep(20); it.getOutputStream().write(ByteArray(4096)) } }).use { mast ->
            val stations = stations(mast)
            val broadcast = stations.open(uuid)
            broadcast.take(1)
            var ended: Throwable? = null
            val reader = thread { ended = runCatching { while (true) broadcast.take(4096) }.exceptionOrNull() }
            stations.rest()
            Thread.sleep(300)
            assertEquals(1, mast.letGo)
            assertTrue(reader.isAlive)
            broadcast.close()
            reader.join(1000)
            assertTrue(ended is java.io.InterruptedIOException, "$ended")
        }
    }

    @Test
    fun `it says why a station can't be heard`() {
        for ((code, why) in listOf(451 to STATION_ELSEWHERE, 404 to "it isn’t on the air right now")) {
            Mast({ it.getOutputStream().write("HTTP/1.1 $code No\r\ncontent-length: 0\r\n\r\n".toByteArray()) }).use { mast ->
                val stations = stations(mast)
                assertFails { stations.open(uuid) }
                assertEquals(why, stations.problemWith(uuid))
            }
        }
    }

    // ---- the real thing, only when asked for ----

    @Test
    fun live() = runBlocking {
        Assume.assumeTrue(System.getProperty("vyse.live") == "true")
        val http = OkHttpClient()
        val audius = Audius(http)
        val popular = audius.trending()
        println("Audius: ${popular.size} popular songs")
        for (track in popular.take(4)) {
            val began = System.nanoTime()
            val file = audius.file(track.sourceId)
            println("  ${file.kbps} kbps, ${file.sampleRate} Hz, ${file.contentLength} bytes, ${(System.nanoTime() - began) / 1_000_000} ms, cover ${audius.cover(track.artwork!!.substringAfter("audius/").substringBefore('?'), track.artwork!!.substringAfter("?h=").split(','))?.size}")
        }
        println("  search: ${audius.search("phonk").tracks.size}, similar: ${audius.similar(popular[0]).size}, artist: ${audius.artist(popular[0].artists[0].id!!).topTracks.size}")
        val stations = Stations(http, { "IN" })
        for (kind in StationKind.entries) println("${kind.title}: ${runCatching { stations.browse(kind).size }.getOrElse { it.message }}")
        val near = stations.browse(StationKind.Near)
        println("near: ${stations.near}, search jazz: ${stations.search("jazz").size}")
        for (station in near.take(5)) {
            val began = System.nanoTime()
            val said = runCatching {
                val broadcast = stations.open(station.track.sourceId)
                val opened = (System.nanoTime() - began) / 1_000_000
                broadcast.take(60_000)
                broadcast.close()
                "open in $opened ms, 60 KB after ${(System.nanoTime() - began) / 1_000_000} ms, ${stations.quality(station.track.sourceId)?.described}, says a song: ${stations.now.value?.song != null}"
            }.getOrElse { "failed: ${stations.problemWith(station.track.sourceId) ?: it.message}" }
            println("  listed at ${station.kbps}: $said")
        }
    }
}
