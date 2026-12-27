package app.encore.player.ui.liquid

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Paint
import android.graphics.RuntimeShader
import android.graphics.Shader
import android.os.Build
import android.util.Half
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.molten
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.ShortBuffer
import kotlin.math.min

private const val TAG = "VyseLiquid"

/** shapes to draw as one liquid, in dp; one is filled again for every drawing */
class LiquidScene {
    internal val values = FloatArray(LIQUID_VALUES * 4)
    internal val logo = FloatArray(12)
    internal var count = 0
        private set
    /** the logo or the flood is part of it */
    internal var opening = false
        private set
    var time = 1.3f
    /** how far apart drops start pulling together */
    var reach = 17f
    /** turns it under the light */
    var spin = 0f
    var shadow = 0.2f
    /** how much light it throws round itself, 0 to 1 */
    var glow = 0.35f
    /** how hot the drops are, 0 a deep ruby to 1 glowing, bright enough for a dark icon */
    var hot = 1f

    fun clear() {
        values.fill(0f)
        logo.fill(0f)
        count = 0
        opening = false
        values[11] = 0f
    }

    private fun put(i: Int, a: Float, b: Float, c: Float, d: Float) {
        values[i * 4] = a
        values[i * 4 + 1] = b
        values[i * 4 + 2] = c
        values[i * 4 + 3] = d
    }

    /** a rounded box: its centre, half its size, its corners, and how it's stretched along its way */
    fun drop(x: Float, y: Float, w: Float, h: Float, r: Float, water: Boolean = false, alongX: Float = 0f, alongY: Float = 0f) {
        if (count >= LIQUID_DROPS || w <= 0.4f || h <= 0.4f) return
        put(9 + count * 2, x, y, w, h)
        put(10 + count * 2, min(r, min(w, h)), if (water) 1f else 0f, alongX, alongY)
        if (water) values[11] = 1f
        count++
    }

    fun logo(x: Float, y: Float, size: Float, ringsOff: Float, disc: Float, rings: Float, playOff: Float) {
        opening = true
        logo[0] = x
        logo[1] = y
        logo[2] = size
        logo[3] = ringsOff
        logo[4] = disc
        logo[5] = rings
        logo[6] = playOff
    }

    fun flood(edge: Float, strands: Float) {
        opening = true
        logo[7] = strands
        logo[8] = edge
    }

    internal fun finish(look: LiquidLook, left: Float, top: Float, scale: Float) {
        put(0, left, top, scale, time)
        put(1, reach, spin, shadow * look.colors.shadow, glow * if (look.colors.dark) 1f else 0.75f)
        values[8] = if (look.colors.dark) 0f else 1f
        values[9] = depth()
        values[10] = hot
        colour(3, look.first)
        colour(4, look.second)
        for (i in 0..3) colour(5 + i, look.colors.lava[i])
    }

    /** an edge as deep as the smallest drop allows: any deeper and its middle would pinch to a point */
    private fun depth(): Float {
        var least = 21f
        for (i in 0 until count) {
            val b = (9 + i * 2) * 4
            if (values[b + 5] < 0.5f) least = min(least, (min(values[b + 2], values[b + 3]) * 0.94f).coerceAtLeast(3f))
        }
        return least
    }

    private fun colour(i: Int, c: Color) = put(i, c.red, c.green, c.blue, 0f)
}

/** what colours the liquid is, and the playing cover's, which its clear coat picks up */
class LiquidLook(val colors: VyseColors, val first: Color, val second: Color)

/** draws the liquid; one is made for the app's life */
abstract class LiquidPainter {
    /** the shapes run together like one liquid, and the logo can open the app */
    abstract val liquid: Boolean
    var look by mutableStateOf<LiquidLook?>(null)

    /** draws the part of the screen that starts at [at] (in dp), [size] pixels big, at [scale] pixels to a dp */
    abstract fun DrawScope.paint(scene: LiquidScene, at: Offset, size: Size, scale: Float, alpha: Float = 1f)

    companion object {
        /** the liquid itself on Android 13 and newer, plain shapes of the same lava on older phones */
        fun make(context: Context, plain: Boolean = false): LiquidPainter {
            if (!plain && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                try {
                    return RealPainter(context)
                } catch (e: Exception) {
                    // a phone whose graphics driver won't take the shader still gets the app, in plain lava
                    Log.e(TAG, "no liquid here", e)
                }
            }
            return PlainPainter()
        }
    }
}

val LocalLiquidPainter = staticCompositionLocalOf<LiquidPainter> { error("the liquid's painter isn't provided") }

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
private class RealPainter(context: Context) : LiquidPainter() {
    override val liquid = true
    private val drops = RuntimeShader(DROPS_SHADER)
    private val opening = RuntimeShader(OPENING_SHADER).apply {
        // read as plain numbers, not as colours
        setInputBuffer("G", BitmapShader(logoShape(context), Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { filterMode = BitmapShader.FILTER_MODE_LINEAR })
    }
    private val paint = Paint()

    override fun DrawScope.paint(scene: LiquidScene, at: Offset, size: Size, scale: Float, alpha: Float) {
        val look = look ?: return
        if (scene.count == 0 && !scene.opening || alpha <= 0f) return
        scene.finish(look, at.x, at.y, scale)
        val shader = if (scene.opening) opening else drops
        shader.setFloatUniform("u", scene.values)
        if (scene.opening) shader.setFloatUniform("o", scene.logo)
        paint.shader = shader
        paint.alpha = (alpha.coerceAtMost(1f) * 255).toInt()
        drawIntoCanvas { it.nativeCanvas.drawRect(0f, 0f, size.width, size.height, paint) }
    }

    /** the logo's distances, kept as signed 16-bit numbers, as a picture the shader can read */
    private fun logoShape(context: Context): Bitmap {
        val bytes = context.assets.open("logo-shape.bin").use { it.readBytes() }
        require(bytes.size == LOGO_SIDE * LOGO_SIDE * 4) { "logo-shape.bin is ${bytes.size} bytes" }
        val numbers = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        val one = Half.toHalf(1f)
        val pixels = ShortArray(LOGO_SIDE * LOGO_SIDE * 4)
        for (i in 0 until LOGO_SIDE * LOGO_SIDE) {
            pixels[i * 4] = Half.toHalf(numbers[i * 2] / 32767f)
            pixels[i * 4 + 1] = Half.toHalf(numbers[i * 2 + 1] / 32767f)
            pixels[i * 4 + 3] = one
        }
        return Bitmap.createBitmap(LOGO_SIDE, LOGO_SIDE, Bitmap.Config.RGBA_F16).apply { copyPixelsFromBuffer(ShortBuffer.wrap(pixels)) }
    }
}

/** the same shapes in the same places, each on its own */
private class PlainPainter : LiquidPainter() {
    override val liquid = false

    override fun DrawScope.paint(scene: LiquidScene, at: Offset, size: Size, scale: Float, alpha: Float) {
        val look = look ?: return
        for (i in 0 until scene.count) {
            val v = scene.values
            val b = (9 + i * 2) * 4
            val corner = Offset((v[b] - v[b + 2] - at.x) * scale, (v[b + 1] - v[b + 3] - at.y) * scale)
            val whole = Size(v[b + 2] * 2 * scale, v[b + 3] * 2 * scale)
            val water = v[b + 5] > 0.5f
            drawRoundRect(look.colors.molten(corner, whole), corner, whole, CornerRadius(v[b + 4] * scale), alpha = alpha * if (water) 0.25f else 1f)
        }
    }
}

/** room round a piece of lava for its light and its shadow */
private val ROOM = 16.dp

/**
 * Lava under this element, filling it to its [corner]s. It stands still and is painted once. [lit] brings it in, 0 to 1: it
 * swells out of the middle. For what's live, or the main thing to press.
 */
fun Modifier.lava(corner: Dp, glow: Float = 0.35f, hot: Float = 1f, lit: () -> Float = { 1f }): Modifier = composed {
    val painter = LocalLiquidPainter.current
    val scene = remember { LiquidScene() }
    drawBehind {
        val on = lit()
        if (on <= 0.01f) return@drawBehind
        val grown = 0.6f + 0.4f * on
        val w = size.width / density / 2
        val h = size.height / density / 2
        val room = ROOM.value
        scene.clear()
        scene.glow = glow * on.coerceAtMost(1f)
        scene.shadow = 0.2f
        scene.hot = hot
        scene.drop(w + room, h + room, w * grown, h * grown, corner.value * grown)
        val whole = Size(size.width + room * 2 * density, size.height + room * 2 * density)
        translate(-room * density, -room * density) { with(painter) { paint(scene, Offset.Zero, whole, density, on) } }
    }
}
