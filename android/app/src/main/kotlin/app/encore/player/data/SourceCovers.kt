package app.encore.player.data

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Size
import androidx.core.net.toUri
import app.encore.player.sources.Audius
import app.encore.player.sources.COVER_SCHEME
import app.encore.player.sources.onTheInternet
import app.encore.player.youtube.await
import coil3.ImageLoader
import coil3.asImage
import coil3.decode.DataSource
import coil3.decode.ImageSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import coil3.fetch.SourceFetchResult
import coil3.request.Options
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okio.Buffer
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Covers that take more than fetching an address: Audius's, which are on several computers of its network, and stations',
 * whose logos are often missing, tiny or slow, so the app makes one of the station's name. Both are kept with the others.
 */
class SourceCovers(private val audius: Audius, http: OkHttpClient) : Fetcher.Factory<coil3.Uri> {
    private val http = http.newBuilder().callTimeout(LOGO_MS, TimeUnit.MILLISECONDS).build()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val logos = ConcurrentHashMap<String, Deferred<ByteArray?>>()

    override fun create(data: coil3.Uri, options: Options, imageLoader: ImageLoader): Fetcher? =
        if (data.scheme != COVER_SCHEME) null else Fetcher { fetch(data.toString(), options, imageLoader) }

    /** the picture in the files of an album on this phone, or one made of its name */
    private fun album(uri: Uri, context: Context): Bitmap {
        val id = uri.lastPathSegment?.toLongOrNull()
        val own = id?.let {
            runCatching {
                if (Build.VERSION.SDK_INT >= 29) context.contentResolver.loadThumbnail(ContentUris.withAppendedId(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, it), Size(ALBUM_SIDE, ALBUM_SIDE), null)
                else context.contentResolver.openInputStream("content://media/external/audio/albumart/$it".toUri())?.use(BitmapFactory::decodeStream)
            }.getOrNull()
        }
        return own ?: stationCover(context, uri.getQueryParameter("n").orEmpty().ifBlank { "Music" }, null)
    }

    private suspend fun fetch(address: String, options: Options, loader: ImageLoader): FetchResult = withContext(Dispatchers.IO) {
        if (address.startsWith(LocalFiles.COVERS)) return@withContext ImageFetchResult(album(address.toUri(), options.context).asImage(), isSampled = false, dataSource = DataSource.DISK)
        val disk = loader.diskCache
        disk?.openSnapshot(address)?.let { return@withContext SourceFetchResult(ImageSource(it.data, disk.fileSystem, address, it), null, DataSource.DISK) }
        fun keep(bytes: ByteArray) {
            val editor = disk?.openEditor(address) ?: return
            try {
                disk.fileSystem.write(editor.data) { write(bytes) }
                disk.fileSystem.write(editor.metadata) { }
                editor.commit()
            } catch (e: IOException) {
                runCatching { editor.abort() }
            }
        }
        val uri = address.toUri()
        if (uri.host == "audius") {
            val bytes = audius.cover(uri.path.orEmpty().trimStart('/'), uri.getQueryParameter("h").orEmpty().split(',')) ?: throw IOException("Audius has no such picture")
            keep(bytes)
            return@withContext SourceFetchResult(ImageSource(Buffer().write(bytes), options.fileSystem), "image/jpeg", DataSource.NETWORK)
        }
        val made = station(uri, options.context) { keep(it.asBytes()) }
        ImageFetchResult(made.asImage(), isSampled = false, dataSource = DataSource.NETWORK)
    }

    /** the station's logo when it's good and comes soon, or its name on a pool of lava; a slow logo is there the next time */
    private suspend fun station(uri: Uri, context: Context, keep: (Bitmap) -> Unit): Bitmap {
        val name = uri.getQueryParameter("n").orEmpty().ifBlank { "Live radio" }
        val logo = uri.getQueryParameter("i") ?: return stationCover(context, name, null).also(keep)
        val coming = logos.computeIfAbsent(logo) {
            scope.async { runCatching { fetchLogo(logo) }.getOrNull().also { bytes -> keep(stationCover(context, name, bytes)) } }.also { job -> job.invokeOnCompletion { logos.remove(logo) } }
        }
        return stationCover(context, name, withTimeoutOrNull(LOGO_WAIT_MS) { coming.await() })
    }

    private suspend fun fetchLogo(address: String): ByteArray? {
        val url = onTheInternet(address) ?: return null
        return http.newCall(Request.Builder().url(url).build()).await().use { answer ->
            if (!answer.isSuccessful || answer.body.contentLength() > LOGO_BYTES) return null
            val source = answer.body.source()
            // one byte past the most it may be says it's too big
            source.request(LOGO_BYTES + 1L)
            if (source.buffer.size > LOGO_BYTES) null else source.buffer.readByteArray()
        }
    }

    private fun Bitmap.asBytes(): ByteArray = ByteArrayOutputStream().also { compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()

    private companion object {
        const val ALBUM_SIDE = 720
        const val LOGO_MS = 8000L
        const val LOGO_WAIT_MS = 1800L
        const val LOGO_BYTES = 700_000
    }
}
