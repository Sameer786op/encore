package app.encore.player.data

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.database.ContentObserver
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.util.Log
import androidx.core.content.ContextCompat
import app.encore.player.core.AlbumRef
import app.encore.player.core.ArtistRef
import app.encore.player.core.FileBytes
import app.encore.player.core.StreamQuality
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.WavOf
import app.encore.player.core.lookAt
import app.encore.player.core.trackId
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.Closeable
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

/** a music file on the phone */
data class LocalFile(val track: Track, val addedAt: Long, /** "FLAC", "MP3" */ val kind: String, val lossless: Boolean)

/**
 * The music on this phone, as Android's own list of it has it: nothing is copied or moved, and the files stay where they
 * are. Read again by itself when files come or go while the app is open.
 */
class LocalFiles(context: Context) {
    private val app = context.applicationContext
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var looking: Job? = null
    private var watched = false

    private val _files = MutableStateFlow<List<LocalFile>?>(null)
    /** null until they've been looked for */
    val files: StateFlow<List<LocalFile>?> = _files.asStateFlow()

    /** what a file really is, known once it has been opened */
    private val sounds = ConcurrentHashMap<String, StreamQuality>()
    private val sizes = ConcurrentHashMap<String, Long>()

    /** what Android calls being let to read music */
    val permission = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
    val allowed get() = ContextCompat.checkSelfPermission(app, permission) == PackageManager.PERMISSION_GRANTED

    /** looks through the music, unless that isn't allowed */
    fun look() {
        if (!allowed) return
        if (!watched) {
            watched = true
            app.contentResolver.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, object : ContentObserver(Handler(Looper.getMainLooper())) {
                override fun onChange(selfChange: Boolean) = again()
            })
        }
        again()
    }

    private fun again() {
        looking?.cancel()
        looking = scope.launch {
            // files copied over come one after another
            if (_files.value != null) delay(700)
            _files.value = try {
                read()
            } catch (e: Exception) {
                Log.w("VyseFiles", "couldn't list the music: ${e.message}")
                _files.value ?: emptyList()
            }
        }
    }

    private fun read(): List<LocalFile> {
        val columns = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI.let {
            arrayOf(
                MediaStore.Audio.Media._ID, MediaStore.Audio.Media.TITLE, MediaStore.Audio.Media.ARTIST, MediaStore.Audio.Media.ALBUM, MediaStore.Audio.Media.ALBUM_ID,
                MediaStore.Audio.Media.DURATION, MediaStore.Audio.Media.DATE_ADDED, MediaStore.Audio.Media.DISPLAY_NAME,
                @Suppress("DEPRECATION") MediaStore.Audio.Media.DATA,
            )
        }
        val found = mutableListOf<LocalFile>()
        app.contentResolver.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, columns, "${MediaStore.Audio.Media.IS_MUSIC} != 0", null, "${MediaStore.Audio.Media.DATE_ADDED} DESC")?.use { rows ->
            while (rows.moveToNext()) {
                val duration = rows.getLong(5)
                val path = rows.getString(8).orEmpty()
                // voice notes and recordings count as music to Android
                if (duration in 1 until SHORTEST_MS || NOT_MUSIC.containsMatchIn(path)) continue
                val name = rows.getString(7) ?: path.substringAfterLast('/')
                val address = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, rows.getLong(0)).toString()
                val (title, artist) = named(rows.getString(1), rows.getString(2), name)
                val album = rows.getString(3)?.takeIf { it.isNotBlank() && it != UNKNOWN && it != path.substringBeforeLast('/').substringAfterLast('/') }
                val kind = name.substringAfterLast('.', "").uppercase()
                found += LocalFile(
                    Track(
                        id = trackId(TrackSource.Local, address), source = TrackSource.Local, sourceId = address, title = title, artists = listOfNotNull(artist?.let { ArtistRef(name = it) }),
                        album = album?.let { AlbumRef(title = it) }, durationMs = duration, artwork = "$COVERS${rows.getLong(4)}?n=${Uri.encode(album ?: title)}",
                    ),
                    addedAt = rows.getLong(6) * 1000, kind = KINDS[kind] ?: kind, lossless = kind in LOSSLESS,
                )
            }
        }
        return found
    }

    /** a song's name and artist from its tags, or from "Artist - Title.flac" */
    private fun named(title: String?, artist: String?, file: String): Pair<String, String?> {
        val stem = file.substringBeforeLast('.')
        val by = artist?.takeIf { it.isNotBlank() && it != UNKNOWN }
        val name = title?.takeIf { it.isNotBlank() } ?: stem
        if (by == null && name == stem && " - " in stem) return stem.substringAfter(" - ").trim() to stem.substringBefore(" - ").trim().trimStart { it.isDigit() || it in ". " }.ifEmpty { null }
        return name to by
    }

    /** a file opened to be played: its sound is the file's own bytes, or a WAV made of it */
    inner class Opened(private val descriptor: ParcelFileDescriptor, address: String) : FileBytes, Closeable {
        private val channel = FileInputStream(descriptor.fileDescriptor).channel
        override val size = channel.size()
        private val wav: WavOf?
        /** how many bytes the player gets */
        val length: Long

        init {
            val seen = runCatching { lookAt(this) }.getOrNull()
            wav = seen?.second
            length = wav?.size ?: size
            sizes[address] = size
            seen?.first?.let { sounds[address] = StreamQuality(it.codec, 0, it.sampleRate, it.bits, it.lossless) }
        }

        override fun read(at: Long, length: Int): ByteArray {
            val buffer = ByteBuffer.allocate(length)
            while (buffer.hasRemaining()) if (channel.read(buffer, at + buffer.position()) < 0) break
            return if (buffer.hasRemaining()) buffer.array().copyOf(buffer.position()) else buffer.array()
        }

        fun read(at: Long, into: ByteArray, offset: Int, length: Int): Int {
            if (wav == null) return channel.read(ByteBuffer.wrap(into, offset, length), at)
            val bytes = wav.read(this, at, length)
            bytes.copyInto(into, offset)
            return if (bytes.isEmpty()) -1 else bytes.size
        }

        override fun close() {
            channel.close()
            descriptor.close()
        }
    }

    fun open(address: String): Opened = Opened(app.contentResolver.openFileDescriptor(Uri.parse(address), "r") ?: throw java.io.FileNotFoundException("the file is gone"), address)

    /** what a file really is, once it has been opened; the player tells the rest for those with less than all the sound */
    fun quality(address: String): StreamQuality? = sounds[address]

    /** what the player found out about one of the other kinds by playing it; [bitrate] when the file says */
    fun learned(address: String, mimeType: String?, sampleRate: Int, bitrate: Int, durationMs: Long) {
        val codec = when (mimeType) {
            "audio/mpeg" -> "mp3"
            "audio/mp4a-latm" -> "aac"
            else -> mimeType?.substringAfter('/') ?: return
        }
        val size = sizes[address] ?: 0
        val kbps = if (bitrate > 0) (bitrate + 500) / 1000 else if (durationMs > 0) (size * 8 / durationMs).toInt() else 0
        sounds.putIfAbsent(address, StreamQuality(codec, kbps, maxOf(sampleRate, 0)))
    }

    companion object {
        /** an album's picture, by its number in Android's list */
        const val COVERS = "vyse-cover://album/"
        private const val UNKNOWN = "<unknown>"
        private const val SHORTEST_MS = 20_000L
        private val NOT_MUSIC = Regex("whatsapp|telegram audio|voice|recording|recorder|/call|notifications|ringtones", RegexOption.IGNORE_CASE)
        private val LOSSLESS = setOf("FLAC", "WAV", "AIFF", "AIF", "ALAC", "AIFC")
        private val KINDS = mapOf("M4A" to "M4A", "AIF" to "AIFF", "AIFC" to "AIFF", "OGA" to "OGG")
    }
}
