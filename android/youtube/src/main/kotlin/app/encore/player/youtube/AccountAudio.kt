package app.encore.player.youtube

import app.encore.player.core.YouTubeQuality
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient
import java.util.Base64

// Premium's 256 kbps audio through your own YouTube Music sign-in, after the desktop's `youtube/premium.ts` and the iPhone's
// AccountAudio.swift. YouTube hands it to a Premium account through its TV app, which is how Vyse Music signs in
// (Account.kt), but the TV app gets no plain file links: it streams over SABR (Sabr.kt). The player reads the song from
// memory as it arrives; nothing is written to disk.

class AccountAudio(
    private val api: InnerTube,
    private val http: OkHttpClient,
    private val challenge: NChallenge,
    /** what was settled before: true (it has Premium), false (it gets nothing), or null to find out */
    knownPremium: Boolean?,
    /** a fresh access token, or null when no account is connected */
    private val token: suspend () -> String?,
    /** told when it's settled that the account has Premium, or gets nothing at all, so the answer outlasts the app */
    private val verdict: (Boolean) -> Unit,
    /** what happened, in a line, for the log (never the token) */
    private val note: (String) -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private class Entry(val videoId: String, val format: SabrFormat, @Volatile var source: SabrSource)

    /** songs looked up, oldest first; only the last few are kept */
    private val entries = object : LinkedHashMap<String, Entry>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry>?) = size > KEEP_ENTRIES
    }
    private var made = 0
    @Volatile private var misses = if (knownPremium == false) MISSES_BEFORE_GIVING_UP else 0
    @Volatile private var retryAt = 0L

    /** whether the account is known to have Premium */
    @Volatile var hasPremium = knownPremium == true
        private set

    /** a new sign-in, maybe a different account, or none: find out again whether it has Premium */
    fun signedInChanged() {
        misses = 0
        hasPremium = false
        retryAt = 0
    }

    /** the song through the account, or null when that isn't to be had: Premium's sound, or its usual one for [YouTubeQuality.Low] */
    suspend fun resolve(videoId: String, quality: YouTubeQuality): AudioStream? {
        if (clock() < retryAt || (!hasPremium && misses >= MISSES_BEFORE_GIVING_UP)) return null
        val bearer = try {
            token() ?: return null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            note("the sign-in didn't load: ${e.message?.lineSequence()?.firstOrNull()}")
            retryAt = clock() + SIGN_IN_RETRY_MS
            return null
        }
        val (answer, source) = try {
            playerInfo(api, videoId, bearer, challenge)
        } catch (e: NothingForAccount) {
            note("$videoId: ${e.message}")
            // an account without Premium usually gets nothing, and needn't be asked for every song
            if (!hasPremium && ++misses == MISSES_BEFORE_GIVING_UP) verdict(false)
            return null
        }
        val usable = answer.formats.filter { it.isAudioOnly && !it.isDrc && (it.contentLength ?: 0) > 0 }
        val premium = PREMIUM_ITAGS.firstNotNullOfOrNull { itag -> usable.firstOrNull { it.itag == itag } }
        if (premium != null) {
            if (!hasPremium) verdict(true)
            hasPremium = true
        } else note("$videoId: no Premium formats among ${answer.formats.size}")
        misses = 0
        // without Premium the account gets the usual sound this way, when it gets any
        val format = (if (quality == YouTubeQuality.Low) null else premium) ?: pickAudioFormat(usable, quality, linked = false) ?: return null
        val length = format.contentLength!!
        val address = synchronized(entries) {
            "$SCHEME://$videoId/${format.itag}-${++made}".also { entries[it] = Entry(videoId, sabrFormat(format, length), source) }
        }
        note("$videoId: itag ${format.itag} through the account")
        return AudioStream(
            url = address, mimeType = format.mimeType.substringBefore(";").trim(), contentLength = length,
            expiresAt = clock() + (answer.expiresInSeconds ?: (5 * 60 * 60L)) * 1000,
            loudnessDb = format.loudnessDb ?: answer.loudnessDb, client = ClientProfile.Tv.name, userAgent = "",
            codec = format.codec, bitrate = format.averageBitrate ?: format.bitrate, sampleRate = format.sampleRate, premium = format.itag in PREMIUM_ITAGS,
        )
    }

    /**
     * Fetches a song [resolve] found, by its address, handing on its bytes in order as they arrive. When [deliver] answers
     * false the download stops until [rest] comes back.
     */
    suspend fun download(address: String, deliver: (ByteArray) -> Boolean, rest: suspend () -> Unit) {
        val entry = synchronized(entries) { entries[address] } ?: throw YouTubeException("This song's stream was let go")
        SabrDownload(http, entry.videoId, entry.format, ClientProfile.Tv, entry.source) {
            val bearer = token() ?: throw SignedOutException("not connected")
            val (answer, source) = playerInfo(api, entry.videoId, bearer, challenge)
            if (answer.formats.none { it.itag == entry.format.itag }) throw SabrStop("YouTube no longer offers this song")
            entry.source = source
            source
        }.run(deliver, rest)
    }

    companion object {
        const val SCHEME = "vyse-account"
        /** Opus first, then AAC; both are about 256 kbps */
        internal val PREMIUM_ITAGS = listOf(774, 141)
        /** songs in a row it gets nothing for before the account isn't asked any more, until the sign-in changes */
        internal const val MISSES_BEFORE_GIVING_UP = 3
        private const val SIGN_IN_RETRY_MS = 60_000L
        private const val KEEP_ENTRIES = 48

        internal fun sabrFormat(format: StreamFormat, length: Long) =
            SabrFormat(format.itag, format.lastModified, format.xtags, length, format.channels, format.audioTrackId, opus = format.codec.startsWith("opus"))

        /**
         * What the TV app is told about a song: its formats and where to stream them from. The request names the player
         * script's version, and the address's n is worked out with that same script: without them YouTube refuses the stream.
         */
        internal suspend fun playerInfo(api: InnerTube, videoId: String, bearer: String?, challenge: NChallenge): Pair<PlayerAnswer, SabrSource> {
            val timestamp = challenge.timestamp() ?: throw YouTubeException("YouTube's player script isn't ready")
            val root = api.call(
                "player",
                jsonOf(
                    "videoId" to videoId, "racyCheckOk" to true, "contentCheckOk" to true,
                    "playbackContext" to jsonOf("contentPlaybackContext" to jsonOf("vis" to 0, "splay" to false, "lactMilliseconds" to "-1", "signatureTimestamp" to timestamp)),
                ),
                ClientProfile.Tv, bearer,
            )
            val answer = parsePlayer(root)
            if (answer.status != "OK") throw NothingForAccount("${answer.status ?: "no answer"}: ${answer.reason ?: "unavailable"}")
            val address = root.at("streamingData", "serverAbrStreamingUrl").str() ?: throw NothingForAccount("YouTube gave the TV app no stream")
            val config = root.config()?.let(::base64Bytes) ?: throw NothingForAccount("YouTube gave the TV app no stream settings")
            return answer to SabrSource(PlayerScript.decipher(address, challenge), config)
        }

        private fun JsonElement.config() = at("playerConfig", "mediaCommonConfig", "mediaUstreamerRequestConfig", "videoPlaybackUstreamerConfig").str()

        /** standard or URL-safe base64, padded or not */
        internal fun base64Bytes(text: String): ByteArray? = runCatching { Base64.getDecoder().decode(text.replace('-', '+').replace('_', '/').trimEnd('=')) }.getOrNull()
    }
}

/** YouTube answered, and the account gets nothing for this song */
internal class NothingForAccount(message: String) : Exception(message)
