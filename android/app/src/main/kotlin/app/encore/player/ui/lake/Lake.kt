package app.encore.player.ui.lake

import android.content.Context
import android.graphics.Bitmap
import android.view.View
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import app.encore.player.core.LakeSpot
import app.encore.player.core.Track
import app.encore.player.core.along
import app.encore.player.core.blend
import app.encore.player.core.eased
import app.encore.player.core.sizedArtwork
import app.encore.player.ui.CoverLook
import app.encore.player.ui.PlayerSheet
import app.encore.player.ui.liquid.placeInRoot
import app.encore.player.ui.rememberAsking
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlin.math.min
import kotlin.math.pow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The lava lake as the screens know it. They keep places on it for the playing song's cover, one at the top of Home and one in
 * the player, and put buttons of clear water over it; [LakeView] draws it, behind them all.
 */
@Stable
class Lake(context: Context) {
    /** this phone can draw it; without it a framed cover stands in its place */
    var works by mutableStateOf(true)
        private set
    internal val surface = LakeView(context) { works = false }
    val view: View get() = surface

    /** where the cover can stand, in dp: at the top of Home, and in the player when that isn't pulled down */
    var onHome by mutableStateOf<Rect?>(null)
    var inPlayer by mutableStateOf<Rect?>(null)
    /** where giant letters can stand at the top of Home while nothing plays, in dp; 0 when there's no room for them */
    var foot by mutableFloatStateOf(0f)
    /** how far down Home's rows begin, in dp: above that the lake is in sight. 0 when Home isn't on the screen */
    var shore by mutableStateOf<() -> Float>({ 0f })
    /** how far the player is turned away from the song, to its lyrics or the queue, 0 to 1: the cover sinks as it goes */
    var away by mutableStateOf<() -> Float>({ 0f })
    /** where the player's own ground covers it whole, in dp */
    var depth by mutableFloatStateOf(0f)

    /** a button of clear water lying on it; [shift] is how far it's slid down from its place, in dp */
    internal class Water(val corner: Float, val there: () -> Float, val shift: () -> Float) {
        var place by mutableStateOf<Rect?>(null)
    }

    internal val waters = mutableStateMapOf<Any, Water>()

    /** the buttons as the lake draws them now */
    internal fun panes(): List<WaterPane> = waters.values.mapNotNull { water ->
        val at = water.place ?: return@mapNotNull null
        val there = water.there()
        if (there <= 0.01f) null else WaterPane(at.left, at.top + water.shift(), at.width, at.height, water.corner, there.coerceAtMost(1f))
    }

    internal fun show(wish: LakeWish) = surface.show(wish)

    /** a finger on it, in dp */
    fun touch(x: Float, y: Float) {
        if (surface.wish.seen) surface.touch(x, y)
    }

    /** the bass of what's being heard, 0 to 1 */
    fun hear(bass: Double) {
        surface.bass = bass
    }

    fun close() = surface.close()
}

/**
 * where the cover stands and how much of the lake is in sight, on Home, in the player, and on the way between them. [shore] is how
 * far down Home leaves it free, in dp. Read it while drawing
 */
internal fun lakeWish(lake: Lake, player: PlayerSheet, shore: Float, veil: Float, height: Float, density: Float): LakeWish {
    val open = player.expand.coerceIn(0f, 1f)
    val home = lake.onHome?.takeIf { shore > 0 }
    val here = lake.inPlayer
    // the rows push the cover down into the lava as they come up to it, and so do the lyrics and the queue
    val onHome = if (home == null) 0.0 else eased(along(shore.toDouble(), home.bottom - home.height * 0.45, home.bottom + 50.0))
    val inPlayer = 1 - eased(lake.away().toDouble())
    val way = eased(open.toDouble())
    val spot: LakeSpot?
    val rise: Double
    when {
        open <= 0f || here == null -> {
            spot = home?.spot()
            rise = onHome
        }
        home == null -> {
            spot = here.spot()
            rise = inPlayer * eased(along(open.toDouble(), 0.12, 0.85))
        }
        else -> {
            spot = home.spot().toward(here.spot(), way)
            rise = blend(onHome, inPlayer, way)
        }
    }
    val pull = player.pull / density
    return LakeWish(
        seen = open > 0f || shore > 0f && veil < 1f,
        spot = spot,
        rise = rise,
        clip = if (open <= 0f) shore.toDouble() else blend(if (shore > 0) shore.toDouble() else height * 0.7, height.toDouble(), way),
        // a little more than is in sight, for the next frame
        cut = if (open <= 0f) shore + 48.0 else if (open >= 1f && lake.depth > 0) lake.depth + pull + 8.0 else 0.0,
        down = pull.toDouble(),
        panes = lake.panes(),
        faint = open >= 1f && lake.away() > 0.95f,
    )
}

private fun Rect.spot() = LakeSpot(left.toDouble(), top.toDouble(), width.toDouble(), height.toDouble())

/** the lake, or null where it isn't drawn */
val LocalLake = staticCompositionLocalOf<Lake?> { null }

/** the two colours a cover lends the lake, dimmed the way light in a room is */
internal fun CoverLook.room(): List<Double> {
    fun part(c: Color) = listOf(c.red, c.green, c.blue).map { it.toDouble().pow(1.4) * 0.9 }
    return part(tint) + part(second)
}

/** a square of the cover, small at once and then as big as it's shown */
private suspend fun coverOf(context: Context, url: String, px: Int): Bitmap? = try {
    val request = ImageRequest.Builder(context).data(sizedArtwork(url, px)).size(px).allowHardware(false).build()
    (context.imageLoader.execute(request) as? SuccessResult)?.let { result ->
        withContext(Dispatchers.Default) {
            val whole = result.image.toBitmap()
            val side = min(whole.width, whole.height)
            val square = if (whole.width == whole.height) whole else Bitmap.createBitmap(whole, (whole.width - side) / 2, (whole.height - side) / 2, side, side)
            if (square.config == Bitmap.Config.ARGB_8888) square else square.copy(Bitmap.Config.ARGB_8888, false)
        }
    }
} catch (e: CancellationException) {
    throw e
} catch (e: Exception) {
    null
}

/** hands the lake the covers it needs: the playing song's, then the next one's, so that's there when it starts */
@Composable
internal fun LakeCovers(lake: Lake, track: Track?, next: Track?) {
    val context = LocalContext.current.applicationContext
    val asking = rememberAsking(track?.artwork)
    LaunchedEffect(lake, track?.id, track?.artwork, next?.id, asking.times) {
        for (song in listOfNotNull(track, next)) {
            val url = song.artwork ?: continue
            for (px in if (song == track) listOf(240, 900) else listOf(900)) {
                val picture = coverOf(context, url, px)
                if (picture != null) lake.surface.picture(song.id, picture) else if (song == track) asking.gone()
            }
        }
    }
}

/**
 * A button of clear water over the lake, which bends what's behind it. Where there's no lake it does nothing. [shift] is how far
 * it's slid down from where it's laid out, in dp
 */
fun Modifier.bendsLake(corner: Dp, on: Boolean = true, there: () -> Float = { 1f }, shift: () -> Float = { 0f }): Modifier = composed {
    val lake = LocalLake.current ?: return@composed this
    if (!on) return@composed this
    val density = LocalDensity.current.density
    val shown by rememberUpdatedState(there)
    val slid by rememberUpdatedState(shift)
    val water = remember { Lake.Water(corner.value, { shown() }, { slid() }) }
    DisposableEffect(lake) {
        lake.waters[water] = water
        onDispose { lake.waters.remove(water) }
    }
    onGloballyPositioned { water.place = it.placeInRoot(density).translate(0f, -slid()) }
}
