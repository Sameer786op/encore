package app.encore.player.playback

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.okhttp.OkHttpDataSource
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.YouTubeQuality
import app.encore.player.data.LocalFiles
import app.encore.player.sources.Audius
import app.encore.player.sources.AudiusException
import app.encore.player.sources.StationException
import app.encore.player.sources.Stations
import app.encore.player.youtube.AccountAudio
import app.encore.player.youtube.AudioStream
import app.encore.player.youtube.StreamUnavailableException
import app.encore.player.youtube.Streams
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import java.io.FileNotFoundException
import java.io.IOException
import java.io.InterruptedIOException

// How the player gets a song's sound. A queue item's address is vyse://yt/<videoId>, vyse://audius/<id> or
// vyse://station/<id>. The link to the actual file is looked up only when the player opens it, so links are always fresh,
// and the file is fetched a few megabytes at a time, each range a request of its own, as YouTube's own apps do. A station
// has no file: its sound comes for as long as it's listened to.

private const val SCHEME = "vyse"
private const val YOUTUBE_HOST = "yt"
private const val AUDIUS_HOST = "audius"
private const val STATION_HOST = "station"
private const val QUALITY = "q"
private const val LOW = "128"

/** the address the player is given for a song; at another quality it's another file, so that's part of it */
fun Track.playUri(quality: YouTubeQuality = YouTubeQuality.Best): Uri {
    fun of(host: String) = Uri.Builder().scheme(SCHEME).authority(host).appendPath(sourceId)
    return when (source) {
        TrackSource.YouTube -> of(YOUTUBE_HOST).apply { if (quality == YouTubeQuality.Low) appendQueryParameter(QUALITY, LOW) }.build()
        TrackSource.Audius -> of(AUDIUS_HOST).build()
        TrackSource.Station -> of(STATION_HOST).build()
        TrackSource.Local -> Uri.parse(sourceId)
    }
}

/** which source an address belongs to, and the song's id there */
internal fun Uri.source(): Pair<TrackSource, String>? {
    if (scheme == ContentResolver.SCHEME_CONTENT) return TrackSource.Local to toString()
    if (scheme != SCHEME) return null
    val source = when (host) {
        YOUTUBE_HOST -> TrackSource.YouTube
        AUDIUS_HOST -> TrackSource.Audius
        STATION_HOST -> TrackSource.Station
        else -> return null
    }
    return lastPathSegment?.let { source to it }
}

/** there was no audio for the song; `unplayable` when it was plainly said that it can't be played */
class SongUnavailableException(message: String?, val unplayable: Boolean, /** YouTube only plays it in its own player */ val refused: Boolean = false, /** YouTube wants a moment first */ val moment: Boolean = false) : IOException(message)

@UnstableApi
class AudioDataSourceFactory(
    context: Context, private val streams: Streams, account: AccountAudio, private val audius: Audius, private val stations: Stations, private val files: LocalFiles, private val connectivity: Connectivity, http: OkHttpClient,
) : DataSource.Factory {
    private val app = context.applicationContext
    private val upstream = OkHttpDataSource.Factory(http)
    private val songs = AccountSongs(account, streams::accountFailed)

    override fun createDataSource(): DataSource = RoutingDataSource(
        mapOf(
            YOUTUBE_HOST to YouTubeDataSource(streams, songs, upstream),
            AUDIUS_HOST to AudiusDataSource(audius, upstream),
            STATION_HOST to StationDataSource(stations, connectivity),
        ),
        LocalDataSource(files),
        DefaultDataSource.Factory(app, upstream).createDataSource(),
    )
}

/** each source's songs its own way, and your own files theirs */
@UnstableApi
private class RoutingDataSource(private val own: Map<String, DataSource>, private val files: DataSource, private val other: DataSource) : DataSource {
    private var active: DataSource? = null

    override fun addTransferListener(transferListener: TransferListener) {
        own.values.forEach { it.addTransferListener(transferListener) }
        files.addTransferListener(transferListener)
        other.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val source = when (dataSpec.uri.scheme) {
            SCHEME -> own[dataSpec.uri.host]
            ContentResolver.SCHEME_CONTENT -> files
            else -> null
        } ?: other
        active = source
        return source.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = active!!.read(buffer, offset, length)

    override fun getUri(): Uri? = active?.uri

    override fun getResponseHeaders(): Map<String, List<String>> = active?.responseHeaders ?: emptyMap()

    override fun close() {
        try {
            active?.close()
        } finally {
            active = null
        }
    }
}

/** where a song's file is right now; [head] is its first bytes, when they're at hand already */
private class Found(val url: String, val contentLength: Long, val mimeType: String, val userAgent: String? = null, val head: ByteArray? = null)

/** a song's file, a range at a time, from an address that's looked up */
@UnstableApi
private abstract class FileDataSource(private val upstreamFactory: OkHttpDataSource.Factory) : BaseDataSource(/* isNetwork = */ true) {
    private var spec: DataSpec? = null
    private var found: Found? = null
    private var upstream: DataSource? = null
    /** the next byte to hand over, in the whole file */
    private var position = 0L
    /** where this read ends, exclusive */
    private var end = 0L
    /** where the open range ends, exclusive */
    private var chunkEnd = 0L
    private var opened = false

    /** looks the file up; [fresh] when the address known so far stopped working */
    protected abstract fun find(uri: Uri, fresh: Boolean): Found

    /** the address didn't answer: the next try may go another way */
    protected open fun failed(uri: Uri) = Unit

    override fun open(dataSpec: DataSpec): Long {
        spec = dataSpec
        if (dataSpec.uri.lastPathSegment == null) throw DataSourceException(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
        transferInitializing(dataSpec)
        val file = find(dataSpec.uri, fresh = false)
        if (dataSpec.position > file.contentLength) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        found = file
        position = dataSpec.position
        end = if (dataSpec.length != C.LENGTH_UNSET.toLong()) minOf(file.contentLength, position + dataSpec.length) else file.contentLength
        if (position < end && position >= (file.head?.size ?: 0)) openRange(mayRefresh = true)
        opened = true
        transferStarted(dataSpec)
        return end - position
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        while (true) {
            if (position >= end) return C.RESULT_END_OF_INPUT
            val head = found?.head
            if (head != null && position < head.size) {
                val n = minOf(length.toLong(), head.size - position, end - position).toInt()
                head.copyInto(buffer, offset, position.toInt(), position.toInt() + n)
                position += n
                bytesTransferred(n)
                return n
            }
            if (upstream == null || position >= chunkEnd) {
                closeUpstream()
                openRange(mayRefresh = true)
            }
            val source = upstream!!
            val read = source.read(buffer, offset, minOf(length.toLong(), chunkEnd - position).toInt())
            if (read == C.RESULT_END_OF_INPUT) {
                // the range closed before all of it came: the player retries from here
                if (position < chunkEnd) throw IOException("The connection ended early")
                continue
            }
            position += read
            bytesTransferred(read)
            return read
        }
    }

    override fun getUri(): Uri? = spec?.uri

    override fun getResponseHeaders(): Map<String, List<String>> = found?.let { mapOf("Content-Type" to listOf(it.mimeType)) } ?: emptyMap()

    override fun close() {
        try {
            closeUpstream()
        } finally {
            spec = null
            if (opened) {
                opened = false
                transferEnded()
            }
        }
    }

    private fun closeUpstream() {
        val source = upstream ?: return
        upstream = null
        source.close()
    }

    private fun openRange(mayRefresh: Boolean) {
        val current = found!!
        val uri = spec!!.uri
        val length = minOf(RANGE_BYTES, end - position)
        val range = DataSpec.Builder()
            .setUri(current.url)
            .setPosition(position)
            .setLength(length)
            .setHttpRequestHeaders(if (current.userAgent != null) mapOf("User-Agent" to current.userAgent) else emptyMap())
            .build()
        val source = upstreamFactory.createDataSource()
        try {
            source.open(range)
        } catch (e: HttpDataSource.InvalidResponseCodeException) {
            runCatching { source.close() }
            // a link that isn't honoured any more: ask for a new one once
            if (mayRefresh && e.responseCode in GONE) {
                failed(uri)
                val fresh = find(uri, fresh = true)
                if (fresh.contentLength != current.contentLength || fresh.mimeType != current.mimeType) {
                    // a different file than the one being played; starting over is the only way
                    if (position > 0) throw SongChangedException()
                    end = fresh.contentLength
                }
                found = fresh
                openRange(mayRefresh = false)
                return
            }
            throw e
        } catch (e: IOException) {
            runCatching { source.close() }
            failed(uri)
            throw e
        }
        upstream = source
        chunkEnd = position + length
    }

    private companion object {
        /** each request asks for at most this much */
        const val RANGE_BYTES = 4L * 1024 * 1024
        val GONE = setOf(403, 404, 410)
    }
}

/** waits for a lookup on the player's loading thread; called off, it says so the way the player understands */
private fun <T> waitFor(look: suspend () -> T): T = try {
    runBlocking { look() }
} catch (e: InterruptedException) {
    throw InterruptedIOException("Stopped looking up the song")
}

private fun Streams.find(uri: Uri, fresh: Boolean): AudioStream = try {
    val quality = if (uri.getQueryParameter(QUALITY) == LOW) YouTubeQuality.Low else YouTubeQuality.Best
    waitFor { resolve(uri.lastPathSegment!!, quality, fresh) }
} catch (e: StreamUnavailableException) {
    throw SongUnavailableException(e.message, e.unplayable, e.refused, e.moment)
}

/** the song's sound is now another file than the one that was playing: the player has to start it afresh from where it was */
class SongChangedException : IOException("The song's audio changed while it played")

/** a YouTube song: a file that's fetched, or a stream through your own account */
@UnstableApi
private class YouTubeDataSource(private val streams: Streams, songs: AccountSongs, upstream: OkHttpDataSource.Factory) : DataSource {
    private val linked = YouTubeFileDataSource(streams, upstream)
    private val account = AccountDataSource(songs)
    private var active: DataSource? = null
    /** which file this has been reading */
    private var file: String? = null

    override fun addTransferListener(transferListener: TransferListener) {
        linked.addTransferListener(transferListener)
        account.addTransferListener(transferListener)
    }

    override fun open(dataSpec: DataSpec): Long {
        val stream = streams.find(dataSpec.uri, fresh = false)
        val now = "${stream.mimeType} ${stream.contentLength}"
        if (dataSpec.position > 0 && file != null && file != now) throw SongChangedException()
        file = now
        active = if (stream.throughAccount) account else linked
        return if (stream.throughAccount) account.open(dataSpec, stream) else linked.open(dataSpec)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int = active!!.read(buffer, offset, length)
    override fun getUri(): Uri? = active?.uri
    override fun getResponseHeaders(): Map<String, List<String>> = active?.responseHeaders ?: emptyMap()

    override fun close() {
        val open = active
        active = null
        open?.close()
    }
}

@UnstableApi
private class YouTubeFileDataSource(private val streams: Streams, upstream: OkHttpDataSource.Factory) : FileDataSource(upstream) {
    override fun find(uri: Uri, fresh: Boolean): Found =
        streams.find(uri, fresh).let { if (it.throughAccount) throw SongChangedException() else Found(it.url, it.contentLength, it.mimeType, it.userAgent) }
}

/** one of your own files, as it is or, for the kinds phones can't play, as a WAV made of it */
@UnstableApi
private class LocalDataSource(private val files: LocalFiles) : BaseDataSource(/* isNetwork = */ false) {
    private var spec: DataSpec? = null
    private var file: LocalFiles.Opened? = null
    private var position = 0L
    private var end = 0L

    override fun open(dataSpec: DataSpec): Long {
        transferInitializing(dataSpec)
        val opened = try {
            files.open(dataSpec.uri.toString())
        } catch (e: FileNotFoundException) {
            throw SongUnavailableException("the file isn’t on this phone any more", unplayable = true)
        } catch (e: SecurityException) {
            throw SongUnavailableException("Vyse Music isn’t allowed to read your music any more", unplayable = true)
        }
        spec = dataSpec
        file = opened
        if (dataSpec.position > opened.length) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        position = dataSpec.position
        end = if (dataSpec.length != C.LENGTH_UNSET.toLong()) minOf(opened.length, position + dataSpec.length) else opened.length
        transferStarted(dataSpec)
        return end - position
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (position >= end) return C.RESULT_END_OF_INPUT
        val count = file!!.read(position, buffer, offset, minOf(length.toLong(), end - position).toInt())
        if (count <= 0) return C.RESULT_END_OF_INPUT
        position += count
        bytesTransferred(count)
        return count
    }

    override fun getUri(): Uri? = spec?.uri

    override fun close() {
        spec = null
        val open = file ?: return
        file = null
        open.close()
        transferEnded()
    }
}

@UnstableApi
private class AudiusDataSource(private val audius: Audius, upstream: OkHttpDataSource.Factory) : FileDataSource(upstream) {
    override fun find(uri: Uri, fresh: Boolean): Found = try {
        waitFor { audius.file(uri.lastPathSegment!!, fresh) }.let { Found(it.url, it.contentLength, "audio/mpeg", head = it.head) }
    } catch (e: AudiusException) {
        throw SongUnavailableException(e.message, unplayable = true)
    }

    // the song is on several computers: the next one has a go
    override fun failed(uri: Uri) = audius.forget(uri.lastPathSegment!!)
}

/** a radio station: sound without an end, and without the station's notes about its songs, which the app reads itself */
@UnstableApi
private class StationDataSource(private val stations: Stations, private val connectivity: Connectivity) : BaseDataSource(/* isNetwork = */ true) {
    private var spec: DataSpec? = null
    private var broadcast: Stations.Broadcast? = null

    override fun open(dataSpec: DataSpec): Long {
        spec = dataSpec
        transferInitializing(dataSpec)
        broadcast = try {
            stations.open(dataSpec.uri.lastPathSegment!!)
        } catch (e: InterruptedIOException) {
            throw e
        } catch (e: IOException) {
            // with no connection it's tried until there is one; else it's the station that doesn't answer
            if (e is StationException || connectivity.isOnline) throw SongUnavailableException(e.message, unplayable = true)
            throw e
        }
        transferStarted(dataSpec)
        return C.LENGTH_UNSET.toLong()
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        try {
            return broadcast!!.read(buffer, offset, length).also { bytesTransferred(it) }
        } catch (e: StationException) {
            throw SongUnavailableException(e.message, unplayable = true)
        }
    }

    override fun getUri(): Uri? = spec?.uri

    override fun getResponseHeaders(): Map<String, List<String>> = broadcast?.let { mapOf("Content-Type" to listOf(it.mimeType)) } ?: emptyMap()

    override fun close() {
        spec = null
        val open = broadcast ?: return
        broadcast = null
        open.close()
        transferEnded()
    }
}
