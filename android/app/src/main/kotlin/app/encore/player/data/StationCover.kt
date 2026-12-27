package app.encore.player.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import androidx.core.content.res.ResourcesCompat
import androidx.core.graphics.createBitmap
import app.encore.player.R
import kotlin.math.min

// A station's cover. Half of them have no logo, or one the size of a stamp, so those get a cover made here: the station's name
// over a pool of lava (or water, or whichever its name falls on), with its waves going out. A good logo is shown as it is.

private const val SIDE = 512
/** a logo smaller than this looks worse than none */
private const val SMALL = 110

/** each pool's stone, body, glow and heart */
private val POOLS = listOf(
    listOf(0xFF1C0906, 0xFF8A1F0D, 0xFFFF5A1F, 0xFFFFD9A0),
    listOf(0xFF170F05, 0xFF7D4A08, 0xFFFFAE1F, 0xFFFFF0B8),
    listOf(0xFF1A0610, 0xFF84133F, 0xFFFF4679, 0xFFFFCDD3),
    listOf(0xFF04131A, 0xFF0C506C, 0xFF2FBBE9, 0xFFCDF6FF),
    listOf(0xFF100819, 0xFF4A1C90, 0xFFA865FF, 0xFFECD6FF),
    listOf(0xFF05150D, 0xFF10603B, 0xFF3AD486, 0xFFD8FFE4),
).map { pool -> pool.map { it.toInt() } }

private fun poolFor(name: String): List<Int> {
    var h = 7
    name.codePoints().forEach { h = h * 31 + it }
    return POOLS[Integer.remainderUnsigned(h, POOLS.size)]
}

/** the name in lines that fit the cover, and how big they can be */
internal fun setName(name: String): Pair<List<String>, Float> {
    val words = name.split(Regex("""\s+""")).filter { word -> word.any { it.isLetterOrDigit() || it == '&' || it == '+' } }
    fun fill(wide: Float, words: List<String>): List<String> = words.fold(ArrayList()) { lines, word ->
        val last = lines.lastOrNull()
        if (last != null && last.length + 1 + word.length <= wide) lines[lines.lastIndex] = "$last $word" else lines += word
        lines
    }
    for ((size, wide, most) in listOf(Triple(92f, 8f, 2), Triple(78f, 9.5f, 3), Triple(64f, 11.5f, 4), Triple(52f, 14.5f, 5), Triple(42f, 18f, 6))) {
        val lines = fill(wide, words)
        if (lines.size <= most && lines.all { it.length <= wide }) return lines to size
    }
    return fill(18f, words.map { if (it.length > 18) it.take(17) + "…" else it }).take(6) to 42f
}

/** the cover as a picture; [logo] is the station's own, if it has one */
internal fun stationCover(context: Context, name: String, logo: ByteArray?): Bitmap {
    val picture = createBitmap(SIDE, SIDE)
    val canvas = Canvas(picture)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    val own = logo?.let { bytes ->
        val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
        if (min(size.outWidth, size.outHeight) < SMALL) null else BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply {
            inSampleSize = (min(size.outWidth, size.outHeight) / SIDE).coerceAtLeast(1)
        })
    }
    val shape = own?.let { it.width.toFloat() / it.height } ?: 0f
    if (own != null && shape > 0.86f && shape < 1.16f) {
        // near enough square, it fills the cover, on white where it's see-through
        canvas.drawColor(Color.WHITE)
        val side = min(own.width, own.height)
        canvas.drawBitmap(own, Rect((own.width - side) / 2, (own.height - side) / 2, (own.width + side) / 2, (own.height + side) / 2), Rect(0, 0, SIDE, SIDE), paint)
        return picture
    }
    val (stone, body, glow, heart) = poolFor(name)
    canvas.drawColor(stone)
    paint.shader = RadialGradient(424f, 560f, 560f, intArrayOf(heart, glow, body, body and 0xFFFFFF), floatArrayOf(0f, 0.2f, 0.56f, 1f), Shader.TileMode.CLAMP)
    canvas.drawPaint(paint)
    paint.shader = null
    paint.style = Paint.Style.STROKE
    listOf(96f, 168f, 246f, 330f, 420f, 516f).forEachIndexed { i, r ->
        paint.color = Color.argb(0.42f - i * 0.065f, 1f, 1f, 1f)
        paint.strokeWidth = 3.4f - i * 0.36f
        canvas.drawCircle(424f, 548f, r, paint)
    }
    paint.style = Paint.Style.FILL
    if (own != null) {
        // a wide one stands on a white card, as most are made for white
        paint.color = Color.WHITE
        canvas.drawRoundRect(RectF(62f, 122f, 450f, 390f), 44f, 44f, paint)
        val scale = min(328f / own.width, 220f / own.height)
        val w = own.width * scale / 2
        val h = own.height * scale / 2
        canvas.drawBitmap(own, null, RectF(256 - w, 256 - h, 256 + w, 256 + h), paint)
        return picture
    }
    paint.shader = RadialGradient(102f, 0f, 358f, 0x29FFFFFF, 0x00FFFFFF, Shader.TileMode.CLAMP)
    canvas.drawPaint(paint)
    paint.shader = null
    val (lines, size) = setName(name)
    paint.color = 0xFFFFF7F1.toInt()
    paint.typeface = ResourcesCompat.getFont(context, R.font.sora)
    paint.fontVariationSettings = "'wght' 700"
    paint.letterSpacing = -0.035f
    // Sora is wider than the letters the sizes were chosen for
    paint.textSize = size * 0.9f
    val widest = lines.maxOfOrNull(paint::measureText) ?: 0f
    if (widest > SIDE - 84) paint.textSize *= (SIDE - 84) / widest
    lines.forEachIndexed { i, line -> canvas.drawText(line, 44f, 58 + paint.textSize * (0.76f + i * 1.08f), paint) }
    return picture
}
