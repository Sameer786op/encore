package app.encore.player.playback

import android.net.Uri
import android.os.MemoryFile
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import app.encore.player.youtube.AccountAudio
import app.encore.player.youtube.AudioStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.io.IOException
import java.io.InterruptedIOException
import java.net.SocketTimeoutException
import kotlin.math.min

// Songs through your own YouTube Music account, for Premium's 256 kbps: they come over YouTube's streaming protocol from
// the start onwards (youtube/AccountAudio.kt), so each is gathered in memory as it arrives and the player reads it there,
// anywhere it likes. Nothing is written to disk.

class AccountSongs(private val account: AccountAudio, /** [lost]: only the connection was, so the account is still the way to the song */ private val failed: (videoId: String, lost: Boolean) -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** the songs in memory, the one read longest ago first */
    private val songs = LinkedHashMap<String, Song>(8, 0.75f, true)

    /** starts reading a song; it's fetched from now on, unless it's here already */
    fun open(stream: AudioStream): Song = synchronized(songs) {
        val song = songs.getOrPut(stream.url) { Song(stream.url, stream.contentLength) }
        song.opened()
        // the oldest go first, but never one that's being read
        var total = songs.values.sumOf { it.size }
        val old = songs.values.iterator()
        while (old.hasNext() && (songs.size > KEEP_SONGS || total > KEEP_BYTES)) {
            val one = old.next()
            if (one.isRead) continue
            old.remove()
            total -= one.size
            one.drop()
        }
        song
    }

    inner class Song(private val address: String, val size: Long) {
        private val lock = Object()
        // outside the app's own heap, and only as big as what has arrived
        private val memory = MemoryFile(null, size.toInt())
        private var arrived = 0L
        private var failure: IOException? = null
        private var gone = false
        /** where the player is reading, for how much further to fetch */
        private var wanted = 0L
        private var readers = 0
        private val more = Channel<Unit>(Channel.CONFLATED)
        private var fetching: Job? = null
        private var stopping: Job? = null

        val isRead get() = synchronized(lock) { readers > 0 }

        internal fun opened() = synchronized(lock) {
            readers++
            stopping?.cancel()
            if (arrived < size && fetching?.isActive != true) fetching = scope.launch { fetch() }
        }

        private suspend fun fetch() {
            var at = 0L
            val began = SystemClock.elapsedRealtime()
            fun say(what: String) = Log.i("VysePremium", "${address.substringAfter("://")}: $what after ${SystemClock.elapsedRealtime() - began} ms")
            try {
                account.download(address, deliver = { bytes ->
                    if (at == 0L) say("first bytes")
                    synchronized(lock) {
                        // fetched again after a break, what's here already comes once more
                        if (!gone && at + bytes.size > arrived) {
                            memory.writeBytes(bytes, 0, at.toInt(), bytes.size)
                            arrived = at + bytes.size
                            lock.notifyAll()
                        }
                        at += bytes.size
                        !gone && arrived < wanted + AHEAD
                    }
                }, rest = {
                    while (synchronized(lock) { arrived >= wanted + AHEAD / 2 }) more.receive()
                })
                say("whole")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                fail(IOException("The song stopped coming: ${e.message?.lineSequence()?.firstOrNull()}", e))
            }
        }

        private fun fail(why: IOException) {
            synchronized(lock) {
                if (failure != null || gone) return
                failure = why
                lock.notifyAll()
            }
            fetching?.cancel()
            synchronized(songs) { songs.remove(address) }
            failed(address.removePrefix("${AccountAudio.SCHEME}://").substringBefore('/'), why.isConnectionProblem())
        }

        /** reads from [at], waiting for it to arrive */
        fun read(at: Long, buffer: ByteArray, offset: Int, length: Int): Int {
            synchronized(lock) {
                wanted = at
                more.trySend(Unit)
                var quiet = 0
                while (at >= arrived) {
                    failure?.let { throw IOException(it.message, it) }
                    if (gone) throw IOException("The song's sound was let go")
                    val before = arrived
                    try {
                        lock.wait(1_000)
                    } catch (e: InterruptedException) {
                        throw InterruptedIOException("Stopped waiting for the song")
                    }
                    quiet = if (arrived > before) 0 else quiet + 1
                    if (quiet >= STALL_SECONDS) break
                }
                if (at < arrived) {
                    val count = min(length.toLong(), arrived - at).toInt()
                    return memory.readBytes(buffer, at.toInt(), offset, count)
                }
            }
            // the download waits for a lost connection itself and says so when it gives up: this is for one that hangs
            val why = SocketTimeoutException("No sound came for $STALL_SECONDS s")
            fail(why)
            throw why
        }

        /** done reading, for now: a jump reads on at once, a skipped song needn't come any further */
        fun closed() = synchronized(lock) {
            readers--
            if (readers == 0 && fetching?.isActive == true) {
                stopping?.cancel()
                stopping = scope.launch {
                    delay(LINGER_MS)
                    synchronized(lock) { if (readers == 0) fetching?.cancel() }
                }
            }
        }

        internal fun drop() = synchronized(lock) {
            gone = true
            fetching?.cancel()
            lock.notifyAll()
            memory.close()
        }
    }

    private companion object {
        const val KEEP_SONGS = 4
        const val KEEP_BYTES = 96L * 1024 * 1024
        /** how far past the player's reading a song is fetched */
        const val AHEAD = 6L * 1024 * 1024
        const val STALL_SECONDS = 120
        const val LINGER_MS = 12_000L
    }
}

@UnstableApi
internal class AccountDataSource(private val songs: AccountSongs) : BaseDataSource(/* isNetwork = */ true) {
    private var uri: Uri? = null
    private var song: AccountSongs.Song? = null
    private var mimeType = ""
    private var position = 0L
    private var end = 0L

    fun open(dataSpec: DataSpec, stream: AudioStream): Long {
        transferInitializing(dataSpec)
        if (dataSpec.position > stream.contentLength) throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        uri = dataSpec.uri
        mimeType = stream.mimeType
        position = dataSpec.position
        end = if (dataSpec.length != C.LENGTH_UNSET.toLong()) min(stream.contentLength, position + dataSpec.length) else stream.contentLength
        song = songs.open(stream)
        transferStarted(dataSpec)
        return end - position
    }

    override fun open(dataSpec: DataSpec): Long = throw UnsupportedOperationException("a song through the account is opened by its stream")

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (position >= end) return C.RESULT_END_OF_INPUT
        val count = song!!.read(position, buffer, offset, min(length.toLong(), end - position).toInt())
        position += count
        bytesTransferred(count)
        return count
    }

    override fun getUri(): Uri? = uri

    override fun getResponseHeaders(): Map<String, List<String>> = mapOf("Content-Type" to listOf(mimeType))

    override fun close() {
        uri = null
        val open = song ?: return
        song = null
        open.closed()
        transferEnded()
    }
}
