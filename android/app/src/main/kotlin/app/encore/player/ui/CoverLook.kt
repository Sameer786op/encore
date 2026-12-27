package app.encore.player.ui

import android.content.Context
import android.util.LruCache
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.palette.graphics.Palette
import app.encore.player.core.sizedArtwork
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** the two colours a cover lends to the lake and to the lava's clear coat: its liveliest, and another beside it */
@Immutable
data class CoverLook(val tint: Color, val second: Color) {
    companion object {
        /** a dim warm room, for when nothing plays */
        val None = CoverLook(Color(0.46f, 0.24f, 0.2f), Color(0.34f, 0.24f, 0.32f))
    }
}

object CoverLooks {
    private val cache = LruCache<String, CoverLook>(64)

    fun peek(url: String): CoverLook? = cache.get(url)

    suspend fun load(context: Context, url: String): CoverLook? {
        cache.get(url)?.let { return it }
        return try {
            val request = ImageRequest.Builder(context).data(sizedArtwork(url, 120)).size(120).allowHardware(false).build()
            val result = context.imageLoader.execute(request) as? SuccessResult ?: return null
            val look = withContext(Dispatchers.Default) {
                val palette = Palette.from(result.image.toBitmap()).maximumColorCount(16).generate()
                val first = palette.vibrantSwatch ?: palette.lightVibrantSwatch ?: palette.dominantSwatch ?: palette.mutedSwatch
                val second = listOfNotNull(palette.lightVibrantSwatch, palette.mutedSwatch, palette.lightMutedSwatch, palette.dominantSwatch).firstOrNull { it != first }
                val tint = first?.let { Color(it.rgb) } ?: CoverLook.None.tint
                CoverLook(tint, second?.let { Color(it.rgb) } ?: tint)
            }
            cache.put(url, look)
            look
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            null
        }
    }
}

/** the look of a cover, keeping the last one until the next is ready so colours change smoothly */
@Composable
fun rememberCoverLook(url: String?): CoverLook {
    val context = LocalContext.current
    var look by remember { mutableStateOf(url?.let(CoverLooks::peek) ?: CoverLook.None) }
    val asking = rememberAsking(url)
    LaunchedEffect(url, asking.times) {
        val found = if (url == null) CoverLook.None else CoverLooks.peek(url) ?: CoverLooks.load(context, url)
        if (found != null) look = found else asking.gone()
    }
    return look
}
