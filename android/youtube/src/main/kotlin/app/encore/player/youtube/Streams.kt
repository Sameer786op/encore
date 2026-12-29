package app.encore.player.youtube

import app.encore.player.core.YouTubeQuality
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

// Finding a song's audio, after the desktop app's `youtube/streams.ts`. YouTube's Vision Pro
// app gets plain links to whole Opus files that need no player script; the iPhone app's AAC
// links are the fallback. A link is only used once a range from the middle of the file has
// answered, because some links serve the start of a song and then stop.

data class AudioStream(
    /** a plain file link, fetched a range at a time */
    val url: String,
    val mimeType: String,
    val contentLength: Long,
    /** when YouTube stops honouring the link, in epoch milliseconds */
    val expiresAt: Long,
    /** how loud YouTube measured the song, for volume levelling */
    val loudnessDb: Double?,
    /** which YouTube app the link was made for; fetch it with that app's user agent */
    val client: String,
    val userAgent: String,
    /** "opus" or "mp4a.40.2" */
    val codec: String,
    /** average bits per second */
    val bitrate: Long,
    val sampleRate: Int,
    /** Premium's 256 kbps, through your own account */
    val premium: Boolean = false,
) {
    /** streamed through your account (AccountAudio.kt) rather than fetched from a file */
    val throughAccount get() = url.startsWith(AccountAudio.SCHEME)
}

class StreamUnavailableException(
    message: String,
    /** YouTube said the video itself can't play */
    val unplayable: Boolean,
    /** the song is fine, but YouTube won't hand it to this visit: since December 2026 it stops many listeners without an account */
    val refused: Boolean = false,
) : Exception(message)

private class UnplayableException(message: String) : Exception(message)

/** [wholeVisit] when it said so of this visit rather than of one song */
private class RefusedException(message: String, val wholeVisit: Boolean) : Exception(message)

class Streams(
    private val api: InnerTube,
    private val http: OkHttpClient,
    /** a connected YouTube Music account, which is asked first: with Premium it always has the song, and in its best quality */
    private val account: AccountAudio? = null,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    // Clients tried in order. VISIONOS serves whole files without a proof-of-origin token; the
    // iPhone client is the fallback, used only when its link passes the whole-file check.
    private val clients = listOf(ClientProfile.VisionOs, ClientProfile.Ios)

    private val cache = ConcurrentHashMap<String, AudioStream>()
    private val inFlight = ConcurrentHashMap<String, Deferred<AudioStream>>()
    /** which quality of a song was asked for last */
    private val lately = ConcurrentHashMap<String, String>()

    /** YouTube refuses this visit: until then it isn't asked again, and nothing is tried to get round it */
    @Volatile private var heldBackUntil = 0L
    /** songs refused one after another, each on its own */
    @Volatile private var refusals = 0

    // lookups outlive whoever asked first: skipping a song doesn't cancel the prefetch waiting on the same lookup
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** the same song at another quality is another file */
    private fun key(videoId: String, quality: YouTubeQuality) = if (quality == YouTubeQuality.Low) "$videoId@128" else videoId

    /** a song's audio, from the cache while its link has more than ten minutes left */
    suspend fun resolve(videoId: String, quality: YouTubeQuality = YouTubeQuality.Best, fresh: Boolean = false): AudioStream {
        val key = key(videoId, quality)
        if (fresh) cache.remove(key)
        cache[key]?.let { cached -> if (cached.expiresAt - clock() > EXPIRY_MARGIN_MS) return cached.also { lately[videoId] = key } }
        val lookup = inFlight.computeIfAbsent(key) { id ->
            // started only once it's in the map, so finishing can't race ahead of being stored
            scope.async(start = CoroutineStart.LAZY) { resolveFresh(videoId, quality).also { cache[id] = it; lately[videoId] = id } }
                .also { deferred -> deferred.invokeOnCompletion { inFlight.remove(id, deferred) } }
        }
        lookup.start()
        return lookup.await()
    }

    /** the cached link asked for last, if it is still good; for knowing a song is ready without asking YouTube */
    fun cached(videoId: String): AudioStream? = cache[lately[videoId] ?: videoId]?.takeIf { it.expiresAt - clock() > EXPIRY_MARGIN_MS }

    fun forget(videoId: String) {
        for (quality in YouTubeQuality.entries) cache.remove(key(videoId, quality))
    }

    /** another account may get other songs, and better ones */
    fun forgetAll() {
        cache.clear()
        brokeOff.clear()
    }

    private fun refused(why: String) = StreamUnavailableException("YouTube keeps $why", unplayable = false, refused = true)

    /** how often a song's sound broke off on its way through the account; after a second try it's fetched the usual way */
    private val brokeOff = ConcurrentHashMap<String, Int>()

    /** the account's stream of a song didn't come through */
    fun accountFailed(videoId: String) {
        brokeOff.merge(videoId, 1, Int::plus)
        forget(videoId)
    }

    /** the connected account has Premium, so it's never YouTube's own player that plays a song */
    val hasPremium get() = account?.hasPremium == true

    private suspend fun resolveFresh(videoId: String, quality: YouTubeQuality): AudioStream {
        account?.takeIf { (brokeOff[videoId] ?: 0) < 2 }?.let { account ->
            try {
                // the first song after the app opens waits for YouTube's player script; with Premium that's worth a while
                withTimeoutOrNull(if (account.hasPremium) PREMIUM_WAIT_MS else ACCOUNT_WAIT_MS) { account.resolve(videoId, quality) }?.let { return it }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // whatever it was, the usual way is still there
            }
        }
        if (clock() < heldBackUntil) throw refused("this visit from having songs")
        val failures = mutableListOf<String>()
        var videoIsUnplayable = false
        // a failure to reach YouTube at all says nothing about the song: the player waits for the connection instead of skipping
        var unreachable: IOException? = null
        var reachedYouTube = false
        for (client in clients) {
            try {
                resolveWithClient(videoId, client, quality)?.let {
                    refusals = 0
                    return it
                }
                reachedYouTube = true
                failures += "${client.name}: no usable audio"
            } catch (e: CancellationException) {
                throw e
            } catch (e: RefusedException) {
                // a second one in a row, and it's the visit after all
                if (e.wholeVisit || ++refusals >= 2) heldBackUntil = clock() + HELD_BACK_MS
                throw refused("$videoId to itself (${e.message})")
            } catch (e: UnplayableException) {
                reachedYouTube = true
                videoIsUnplayable = true
                failures += "${client.name}: ${e.message}"
            } catch (e: YouTubeException) {
                reachedYouTube = true
                failures += "${client.name}: ${e.message?.lineSequence()?.firstOrNull()}"
            } catch (e: IOException) {
                unreachable = e
                failures += "${client.name}: ${e.message?.lineSequence()?.firstOrNull()}"
            } catch (e: Exception) {
                reachedYouTube = true
                failures += "${client.name}: ${e.message?.lineSequence()?.firstOrNull()}"
            }
        }
        unreachable?.let { if (!reachedYouTube) throw it }
        // when YouTube didn't even say the video is gone, the session itself may be stale
        if (!videoIsUnplayable) api.resetSession()
        throw StreamUnavailableException("No playable audio for $videoId (${failures.joinToString("; ")})", videoIsUnplayable)
    }

    private suspend fun resolveWithClient(videoId: String, client: ClientProfile, quality: YouTubeQuality): AudioStream? {
        val answer = parsePlayer(
            api.call(
                "player",
                jsonOf(
                    "videoId" to videoId,
                    "racyCheckOk" to true,
                    "contentCheckOk" to true,
                    "playbackContext" to jsonOf("contentPlaybackContext" to jsonOf("vis" to 0, "splay" to false, "lactMilliseconds" to "-1")),
                ),
                client,
            ),
        )
        if (answer.status == "LOGIN_REQUIRED" && answer.reason?.contains("bot", ignoreCase = true) == true) throw RefusedException(answer.reason, wholeVisit = true)
        if (answer.status != null && answer.status != "OK") throw UnplayableException("${answer.status}: ${answer.reason ?: "unavailable"}")
        val format = pickAudioFormat(answer.formats, quality) ?: return null
        val url = format.url ?: return null
        val total = servesWholeFile(url, format.contentLength, client.userAgent) ?: return null
        return AudioStream(
            url = url,
            mimeType = format.mimeType.substringBefore(";").trim(),
            contentLength = total,
            expiresAt = clock() + (answer.expiresInSeconds ?: (5 * 60 * 60L)) * 1000,
            loudnessDb = format.loudnessDb ?: answer.loudnessDb,
            client = client.name,
            userAgent = client.userAgent,
            codec = format.codec,
            bitrate = format.averageBitrate ?: format.bitrate,
            sampleRate = format.sampleRate,
        )
    }

    /** a link that only answers the start is useless, and the start (about a megabyte) can be most of a short song, so its last bytes are asked for */
    private suspend fun servesWholeFile(url: String, knownLength: Long?, userAgent: String): Long? {
        var total = knownLength ?: 0L
        if (total <= 0) {
            total = rangeRequest(url, 0, 1, userAgent)?.let { contentRange -> contentRange.substringAfter("/").toLongOrNull() } ?: return null
            if (total <= 0) return null
        }
        return if (rangeRequest(url, maxOf(0, total - 2), total - 1, userAgent) != null) total else null
    }

    /** the Content-Range of a 206 answer, or null when the range wasn't served */
    private suspend fun rangeRequest(url: String, start: Long, end: Long, userAgent: String): String? {
        val request = Request.Builder().url(url).header("range", "bytes=$start-$end").header("user-agent", userAgent).build()
        return http.newCall(request).await().use { response ->
            // the start is answered, and the rest is not
            if (response.code == 403 && start > 0) throw RefusedException("only its start is sent", wholeVisit = false)
            if (response.code == 206) response.header("content-range") ?: "" else null
        }
    }

    companion object {
        /** refresh a cached link this long before YouTube says it expires */
        const val EXPIRY_MARGIN_MS = 10 * 60_000L
        /** how long a refused visit is left alone */
        const val HELD_BACK_MS = 30 * 60_000L
        private const val PREMIUM_WAIT_MS = 25_000L
        private const val ACCOUNT_WAIT_MS = 8_000L
    }
}
