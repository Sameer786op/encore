package app.encore.player.youtube

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.ProtocolException
import java.net.SocketException
import java.net.UnknownHostException
import javax.net.ssl.SSLException

// SABR, YouTube's newer streaming protocol, as googlevideo's SabrStream speaks it, with audio only; the iPhone's Sabr.swift
// in Kotlin. YouTube's TV app gets no plain file links: each request says how far the song has come, and YouTube answers
// with the next few seconds as UMP parts: the format's details, then segments, each a header, its media and an end. The
// init segment and the media segments, in order, make up the format's whole file, which is what the phone plays.

internal class UmpPart(val type: Int, val payload: ByteArray)

internal object Ump {
    const val MEDIA_HEADER = 20
    const val MEDIA = 21
    const val MEDIA_END = 22
    const val NEXT_REQUEST_POLICY = 35
    const val FORMAT_INITIALIZATION = 42
    const val SABR_REDIRECT = 43
    const val SABR_ERROR = 44
    const val RELOAD_PLAYER = 46
    const val CONTEXT_UPDATE = 57
    const val STREAM_PROTECTION = 58
    const val CONTEXT_SENDING_POLICY = 59

    /** finds the parts in an answer still arriving: a run of them, each a type, a size and a payload */
    class Reader {
        private var waiting = ByteArray(64 * 1024)
        private var from = 0
        private var to = 0
        private var at = 0

        /** a part has started and isn't all here yet */
        val isMidPart get() = to > from

        /** the parts completed by these bytes */
        fun add(bytes: ByteArray, count: Int = bytes.size): List<UmpPart> {
            if (to + count > waiting.size) {
                val held = to - from
                val room = if (held + count > waiting.size) ByteArray(maxOf(waiting.size * 2, held + count)) else waiting
                waiting.copyInto(room, 0, from, to)
                waiting = room
                from = 0
                to = held
            }
            bytes.copyInto(waiting, to, 0, count)
            to += count
            val parts = mutableListOf<UmpPart>()
            while (true) {
                at = from
                val type = number()
                val size = number()
                if (type < 0 || size < 0 || size > to - at) break
                parts += UmpPart(type.toInt(), waiting.copyOfRange(at, at + size.toInt()))
                from = at + size.toInt()
            }
            return parts
        }

        /** UMP's own way with numbers: the first byte says how many follow; -1 when it isn't all here */
        private fun number(): Long {
            if (at >= to) return -1
            val first = waiting[at].toInt() and 0xFF
            val length = if (first < 0x80) 1 else if (first < 0xC0) 2 else if (first < 0xE0) 3 else if (first < 0xF0) 4 else 5
            if (at + length > to) return -1
            fun b(i: Int) = waiting[at + i].toLong() and 0xFF
            val value = when (length) {
                1 -> first.toLong()
                2 -> (first and 0x3F).toLong() or (b(1) shl 6)
                3 -> (first and 0x1F).toLong() or (b(1) shl 5) or (b(2) shl 13)
                4 -> (first and 0x0F).toLong() or (b(1) shl 4) or (b(2) shl 12) or (b(3) shl 20)
                else -> b(1) or (b(2) shl 8) or (b(3) shl 16) or (b(4) shl 24)
            }
            at += length
            return value
        }
    }
}

/** an audio format as SABR names it, from the player's answer */
internal data class SabrFormat(
    val itag: Int, val lastModified: Long, val xtags: String?, val contentLength: Long, val channels: Int = 2, val audioTrackId: String? = null, val opus: Boolean = false,
)

/** where a song streams from: the address with its "n" already worked out, and the settings that go back with every request */
internal class SabrSource(val url: String, val config: ByteArray)

/** the connection was lost or went quiet, rather than YouTube saying no */
fun Throwable.isLostConnection(): Boolean = generateSequence(this) { it.cause.takeIf { cause -> cause !== it } }.any { e ->
    e is UnknownHostException || e is ConnectException || e is NoRouteToHostException || e is SocketException || e is SSLException || e is InterruptedIOException ||
        e is EOFException || e is ProtocolException || e.javaClass.name.startsWith("okhttp3.internal.http2.")
}

/** a refusal that trying again won't change */
internal class SabrStop(message: String) : IOException(message)

/** what a SABR session knows between requests, and what goes in the next one */
internal class SabrState(private val videoId: String, private val format: SabrFormat, private val client: ClientProfile, private var config: ByteArray) {
    private class Bytes : ByteArrayOutputStream() {
        fun from(start: Int): ByteArray = buf.copyOfRange(start, count)
    }

    private class Segment(val number: Int, val isInit: Boolean, val startMs: Long, val durationMs: Long, val expected: Long) {
        val bytes = Bytes()
    }

    class Outcome {
        /** the song's next bytes, in order, to hand on: a segment's as they arrive, not only once it's whole */
        val ready = mutableListOf<ByteArray>()
        var redirect: String? = null
        /** YouTube wants a fresh player answer before going on */
        var reload = false
        /** anything moved: a segment arrived, or YouTube pointed somewhere else */
        var progressed = false
    }

    var playerTimeMs = 0L
        private set
    var backoffMs = 0L
    var bandwidthBps = 0L
    private var cookie: ByteArray? = null
    private val contexts = sortedMapOf<Int, ByteArray>()
    private val active = HashSet<Int>()
    /** YouTube described the format, so it needn't send the init segment again */
    private var initialized = false
    private var endSegment: Int? = null
    /** the segment to hand on next: 0 is the init segment, media segments count from 1 */
    private var nextSegment = 0
    var delivered = 0L
        private set
    /** how much of that segment was handed on already */
    private var handedOn = 0
    private val held = HashMap<Int, Segment>()
    private val pending = HashMap<Int, Segment>()
    private var firstStartMs: Long? = null
    private var firstNumber = 0
    private var lastNumber = 0

    val finished get() = delivered >= format.contentLength || endSegment?.let { nextSegment > it } == true

    /** a fresh player answer starts the contexts over */
    fun reloaded(fresh: ByteArray) {
        config = fresh
        contexts.clear()
        active.clear()
    }

    /**
     * The answer was cut short: what's left of it comes again with the next request. What was handed on of a segment is kept
     * count of, since the same bytes come again.
     */
    fun abandon() {
        pending.clear()
        // the init segment only comes again when the format isn't said to be set up
        if (nextSegment == 0) initialized = false
    }

    private fun ProtoWriter.formatId() {
        int(1, format.itag)
        int(2, format.lastModified)
        format.xtags?.let { string(3, it) }
    }

    /** the next request's body */
    fun body(elapsedMs: Long): ByteArray = ProtoWriter().apply {
        message(1) {
            bool(22, false)
            if (bandwidthBps > 0) int(23, bandwidthBps)
            int(28, playerTimeMs)
            int(29, elapsedMs)
            int(34, 2)
            int(36, elapsedMs)
            message(38) {
                // which codec this phone wants (1 is AAC, 3 Opus), and nothing spatial
                message(2) {
                    int(1, if (format.opus) 3 else 1)
                    int(2, format.channels)
                    int(6, 0)
                }
                int(5, 3)
            }
            int(39, elapsedMs)
            // audio only
            int(40, 1)
            bool(46, false)
            format.audioTrackId?.let { string(69, it) }
            bool(71, true)
            bool(85, false)
        }
        if (initialized) message(2) { formatId() }
        firstStartMs?.let { start ->
            val duration = maxOf(0, playerTimeMs - start)
            message(3) {
                message(1) { formatId() }
                if (start > 0) int(2, start)
                int(3, duration)
                int(4, firstNumber)
                int(5, lastNumber)
                message(6) {
                    int(1, start)
                    int(2, duration)
                    int(3, 1000)
                }
            }
        }
        data(5, config)
        message(16) { formatId() }
        message(19) {
            message(1) {
                int(16, client.id)
                string(17, client.version)
            }
            cookie?.let { data(3, it) }
            for ((type, value) in contexts) if (type in active) message(5) {
                int(1, type)
                data(2, value)
            }
            packed(6, contexts.keys.filter { it !in active }.map { it.toLong() })
        }
    }.bytes

    private fun ProtoMessage.isOurs(videoIdField: Int) = string(videoIdField).let { it.isNullOrEmpty() || it == videoId }

    /** reads some of an answer's parts */
    fun take(parts: List<UmpPart>): Outcome {
        val outcome = Outcome()
        for (part in parts) take(part, outcome)
        pass(outcome)
        return outcome
    }

    private fun take(part: UmpPart, outcome: Outcome) {
        val payload = part.payload
        fun read() = ProtoMessage.orNull(payload)
        when (part.type) {
            Ump.FORMAT_INITIALIZATION -> read()?.takeIf { it.isOurs(1) && it.message(2)?.int(1) == format.itag.toLong() }?.let {
                initialized = true
                it.int(4)?.let { end -> if (end > 0) endSegment = end.toInt() }
            }
            Ump.MEDIA_HEADER -> read()?.takeIf { it.isOurs(2) && (it.int(3) ?: it.message(13)?.int(1)) == format.itag.toLong() }?.let {
                val isInit = it.bool(8) ?: false
                val time = it.message(15)
                val scale = maxOf(1, time?.int(3) ?: 1000)
                val start = it.int(11) ?: time?.int(1)?.let { t -> t * 1000 / scale } ?: 0
                val duration = it.int(12) ?: time?.int(2)?.let { t -> (t * 1000 + scale - 1) / scale } ?: 0
                pending[(it.int(1) ?: 0).toInt()] = Segment(if (isInit) 0 else (it.int(9) ?: 0).toInt(), isInit, start, duration, it.int(14) ?: 0)
            }
            Ump.MEDIA -> payload.firstOrNull()?.let { pending[it.toInt() and 0xFF] }?.let { segment ->
                segment.bytes.write(payload, 1, payload.size - 1)
                if (segment.number == nextSegment && handOn(segment, outcome)) outcome.progressed = true
            }
            Ump.MEDIA_END -> payload.firstOrNull()?.let { pending.remove(it.toInt() and 0xFF) }?.let { segment ->
                // a segment that came in short is left out; YouTube sends it again
                if (segment.expected > 0 && segment.bytes.size().toLong() != segment.expected) return
                if (segment.number < nextSegment || segment.number in held) return
                held[segment.number] = segment
                outcome.progressed = true
                // the next one's media may follow in this same answer
                pass(outcome)
            }
            Ump.NEXT_REQUEST_POLICY -> read()?.let {
                backoffMs = it.int(4) ?: 0
                cookie = it.data(7)
            }
            Ump.SABR_REDIRECT -> read()?.string(1)?.let {
                outcome.redirect = it
                outcome.progressed = true
            }
            Ump.SABR_ERROR -> throw SabrStop("YouTube's stream answered ${read()?.string(1) ?: "an error"} ${read()?.int(2) ?: 0}")
            Ump.RELOAD_PLAYER -> {
                outcome.reload = true
                outcome.progressed = true
            }
            Ump.CONTEXT_UPDATE -> read()?.let {
                val type = it.int(1)?.toInt() ?: return
                val value = it.data(3)?.takeIf { bytes -> bytes.isNotEmpty() } ?: return
                // 2: keep the one already held
                if (it.int(5) == 2L && type in contexts) return
                contexts[type] = value
                if (it.bool(4) == true) active += type
            }
            Ump.CONTEXT_SENDING_POLICY -> read()?.let {
                it.ints(1).forEach { type -> active += type.toInt() }
                it.ints(2).forEach { type -> active -= type.toInt() }
                it.ints(3).forEach { type -> contexts.remove(type.toInt()) }
            }
            // 3: YouTube wants proof of being its own app, which only its apps can give
            Ump.STREAM_PROTECTION -> if (read()?.int(1) == 3L) throw SabrStop("YouTube asked for proof this is its own app")
        }
    }

    /** hands on what's new of the segment that comes next */
    private fun handOn(segment: Segment, outcome: Outcome): Boolean {
        if (segment.bytes.size() <= handedOn) return false
        val fresh = segment.bytes.from(handedOn)
        outcome.ready += fresh
        delivered += fresh.size
        handedOn = segment.bytes.size()
        return true
    }

    /** moves past the segments that are whole and in order */
    private fun pass(outcome: Outcome) {
        while (true) {
            val segment = held.remove(nextSegment) ?: return
            handOn(segment, outcome)
            handedOn = 0
            if (!segment.isInit) {
                if (firstStartMs == null) {
                    firstStartMs = segment.startMs
                    firstNumber = segment.number
                }
                lastNumber = segment.number
                playerTimeMs = segment.startMs + segment.durationMs
            }
            nextSegment++
        }
    }
}

/** runs [work] with the answer to a call, and lets go of the connection at once when the coroutine is stopped */
private suspend fun <T> Call.answered(work: suspend (Response) -> T): T = coroutineScope {
    val guard = launch(start = CoroutineStart.UNDISPATCHED) {
        try {
            awaitCancellation()
        } finally {
            this@answered.cancel()
        }
    }
    try {
        await().use { withContext(Dispatchers.IO) { work(it) } }
    } finally {
        guard.cancel()
    }
}

/** downloads one audio format of a song over SABR, handing on its bytes in order as they arrive */
internal class SabrDownload(
    private val http: OkHttpClient, videoId: String, private val format: SabrFormat, client: ClientProfile, private var source: SabrSource,
    /** how long a lost connection is waited for, and the first wait before another go */
    private val patienceMs: Long = PATIENCE_MS, private val againMs: Long = 500,
    /** a fresh source, for when YouTube asks for one or the address has run out */
    private val reload: suspend () -> SabrSource,
) {
    private val state = SabrState(videoId, format, client, source.config)
    private var url = source.url
    private var reloads = 0

    private suspend fun refresh() {
        if (++reloads > MAX_RELOADS) throw SabrStop("YouTube kept asking for the song afresh")
        source = reload()
        url = source.url
        state.reloaded(source.config)
    }

    /**
     * Fetches the format from start to end, calling [deliver] with each run of bytes as it arrives. When that answers false,
     * enough has come for now: the request is dropped, [rest] waits until more is wanted, and a new one carries on from there.
     */
    suspend fun run(deliver: (ByteArray) -> Boolean, rest: suspend () -> Unit) {
        var number = 0
        var stalls = 0
        var failures = 0
        val began = System.nanoTime()
        fun since(from: Long) = (System.nanoTime() - from) / 1_000_000
        // how long nothing has come through, while the connection is what's missing
        var lostSince = 0L
        while (!state.finished) {
            currentCoroutineContext().ensureActive()
            if (state.backoffMs > 0) {
                delay(state.backoffMs.coerceAtMost(10_000))
                state.backoffMs = 0
            }
            val request = request(url, number, state.body(since(began)))
            var progressed = false
            var enough = false
            var wantsReload = false
            var ranOut = false
            try {
                http.newCall(request).answered { answer ->
                    number++
                    if (answer.code == 403 && reloads < 2) {
                        // the address ran out: a fresh player answer, then the same again
                        ranOut = true
                        return@answered
                    }
                    if (!answer.isSuccessful) throw IOException("YouTube's stream answered ${answer.code}")
                    val type = answer.header("content-type").orEmpty()
                    if (!type.startsWith("application/vnd.yt-ump")) throw IOException("YouTube's stream answered ${type.ifEmpty { "nothing it should" }}")
                    val reader = Ump.Reader()
                    val buffer = ByteArray(32 * 1024)
                    val input = answer.body.byteStream()
                    val asked = System.nanoTime()
                    var size = 0L
                    while (!enough) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        size += count
                        val outcome = state.take(reader.add(buffer, count))
                        outcome.redirect?.let { url = it }
                        if (outcome.reload) wantsReload = true
                        if (outcome.progressed) progressed = true
                        if (state.delivered > format.contentLength) throw SabrStop("More audio arrived than YouTube said there would be")
                        for (bytes in outcome.ready) if (!deliver(bytes)) enough = true
                    }
                    val ms = since(asked)
                    if (ms > 10 && size > 16_384) state.bandwidthBps = size * 8_000 / ms
                    if (enough || reader.isMidPart) state.abandon()
                    failures = 0
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: SabrStop) {
                throw e
            } catch (e: IOException) {
                currentCoroutineContext().ensureActive()
                state.abandon()
                number++
                failures++
                if (lostSince == 0L || progressed) lostSince = System.nanoTime()
                // a lost connection is waited for: the player has minutes in hand, and the song goes on from where it was
                if (if (e.isLostConnection()) since(lostSince) >= patienceMs else failures > MAX_RETRIES) throw e
                delay((againMs shl (failures - 1).coerceAtMost(4)).coerceAtMost(5_000))
                continue
            }
            lostSince = 0
            if (ranOut || wantsReload) {
                while (true) {
                    try {
                        refresh()
                        break
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: SabrStop) {
                        throw e
                    } catch (e: IOException) {
                        if (lostSince == 0L) lostSince = System.nanoTime()
                        if (!e.isLostConnection() || since(lostSince) >= patienceMs) throw e
                        reloads--
                        delay((againMs * 4).coerceAtMost(5_000))
                    }
                }
                lostSince = 0
                if (ranOut) continue
            }
            if (enough) {
                rest()
                stalls = 0
                continue
            }
            stalls = if (progressed) 0 else stalls + 1
            if (stalls >= MAX_STALLS) throw SabrStop("YouTube stopped sending the song at ${state.delivered} of ${format.contentLength} bytes")
        }
        if (state.delivered != format.contentLength) throw SabrStop("The audio stopped at ${state.delivered} of ${format.contentLength} bytes")
    }

    companion object {
        /** tries for each request */
        private const val MAX_RETRIES = 3
        /** answers in a row that bring nothing new */
        private const val MAX_STALLS = 3
        private const val MAX_RELOADS = 4
        const val PATIENCE_MS = 90_000L
        private val PROTOBUF = "application/x-protobuf".toMediaType()

        fun request(url: String, number: Int, body: ByteArray): Request {
            // the other values stay exactly as YouTube wrote them
            val (address, query) = url.substringBefore('?') to url.substringAfter('?', "")
            val kept = query.split('&').filter { it.isNotEmpty() && !it.startsWith("rn=") }
            return Request.Builder().url("$address?${(kept + "rn=$number").joinToString("&")}")
                .header("accept", "application/vnd.yt-ump").header("accept-encoding", "identity")
                .post(body.toRequestBody(PROTOBUF)).build()
        }
    }
}
