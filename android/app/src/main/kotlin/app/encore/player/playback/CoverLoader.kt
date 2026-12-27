package app.encore.player.playback

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.media3.common.util.BitmapLoader
import androidx.media3.common.util.UnstableApi
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.SettableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import java.io.IOException

/** the notification's and lock screen's covers, from the same place as the app's own, which knows every source's pictures */
@UnstableApi
class CoverLoader(private val context: Context, private val scope: CoroutineScope) : BitmapLoader {
    override fun supportsMimeType(mimeType: String): Boolean = mimeType.startsWith("image/")

    override fun decodeBitmap(data: ByteArray): ListenableFuture<Bitmap> =
        BitmapFactory.decodeByteArray(data, 0, data.size)?.let { Futures.immediateFuture(it) } ?: Futures.immediateFailedFuture(IOException("Not a picture"))

    override fun loadBitmap(uri: Uri): ListenableFuture<Bitmap> {
        val answer = SettableFuture.create<Bitmap>()
        scope.launch {
            val request = ImageRequest.Builder(context).data(uri.toString()).size(544).allowHardware(false).build()
            val picture = (context.imageLoader.execute(request) as? SuccessResult)?.image?.toBitmap()
            if (picture != null) answer.set(picture) else answer.setException(IOException("The cover didn't load"))
        }
        return answer
    }
}
