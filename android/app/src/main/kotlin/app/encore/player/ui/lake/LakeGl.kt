package app.encore.player.ui.lake

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.opengl.GLES30.*
import android.opengl.GLUtils
import androidx.compose.ui.graphics.Color
import androidx.core.content.res.ResourcesCompat
import app.encore.player.R
import app.encore.player.core.LakeScene
import app.encore.player.ui.theme.VyseColors
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** a button of clear water over the lake, in dp: it bends what's behind it. [there] is how much of it shows, 0 to 1 */
data class WaterPane(val left: Float, val top: Float, val width: Float, val height: Float, val corner: Float, val there: Float = 1f)

internal const val MOST_PANES = 5

/**
 * Draws the lake with OpenGL ES 3, on a thread of its own ([LakeView]). Each frame: what stands on the lake, mirrored and small;
 * the lava with that in it, drawn at a fraction of the screen's sharpness because it's soft anyway; then both on the screen, the
 * covers as sharp as the screen is.
 */
internal class LakeGl(private val context: Context) {
    private class Program(vertex: String, fragment: String) {
        val id: Int = glCreateProgram()
        private val places = HashMap<String, Int>()

        init {
            val shaders = listOf(GL_VERTEX_SHADER to vertex, GL_FRAGMENT_SHADER to fragment).map { (kind, source) ->
                glCreateShader(kind).also {
                    glShaderSource(it, source)
                    glCompileShader(it)
                    glAttachShader(id, it)
                }
            }
            glLinkProgram(id)
            val linked = IntArray(1)
            glGetProgramiv(id, GL_LINK_STATUS, linked, 0)
            if (linked[0] == 0) error("a shader didn't compile: " + shaders.joinToString(" ") { glGetShaderInfoLog(it) } + glGetProgramInfoLog(id))
            shaders.forEach { glDeleteShader(it) }
        }

        fun at(name: String): Int = places.getOrPut(name) { glGetUniformLocation(id, name) }
    }

    /** a picture that's drawn into, and read from after */
    private class Target {
        val texture = IntArray(1)
        val frame = IntArray(1)
        var width = 0
        var height = 0

        fun size(w: Int, h: Int, fine: Boolean) {
            if (w == width && h == height) return
            width = w
            height = h
            if (texture[0] == 0) {
                glGenTextures(1, texture, 0)
                glGenFramebuffers(1, frame, 0)
            }
            glBindTexture(GL_TEXTURE_2D, texture[0])
            if (fine) glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA16F, w, h, 0, GL_RGBA, GL_HALF_FLOAT, null)
            else glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, null)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
            glBindFramebuffer(GL_FRAMEBUFFER, frame[0])
            glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture[0], 0)
        }
    }

    private val covers = Program(COVER_VERTEX, COVER_FRAGMENT)
    private val floor = Program(SCREEN_VERTEX, FLOOR_FRAGMENT)
    private val show = Program(SCREEN_VERTEX, SHOW_FRAGMENT)
    private val letters by lazy { Program(WORDS_VERTEX, WORDS_FRAGMENT) }
    private val square: Int
    private val triangle: Int
    private val noise: Int
    private val mirror = Target()
    private val lava = Target()
    /** the lava can be kept finer than 256 steps, so its dark parts melt into each other */
    private val fine: Boolean

    private class Picture(val texture: Int, val side: Int)

    private val pictures = LinkedHashMap<String, Picture>()
    private val words = HashMap<String, Int>()

    private val m = FloatArray(16)
    private val three = FloatArray(12)
    private val eight = FloatArray(MOST_PANES * 4)

    init {
        val can = glGetString(GL_EXTENSIONS).orEmpty()
        fine = "GL_EXT_color_buffer_half_float" in can || "GL_EXT_color_buffer_float" in can
        square = corners(floatArrayOf(-0.5f, -0.5f, 0.5f, -0.5f, -0.5f, 0.5f, 0.5f, 0.5f))
        triangle = corners(floatArrayOf(-1f, -1f, 3f, -1f, -1f, 3f))
        noise = drawNoise()
        glDisable(GL_DEPTH_TEST)
        glDisable(GL_DITHER)
    }

    private fun corners(points: FloatArray): Int {
        val array = IntArray(1)
        val buffer = IntArray(1)
        glGenVertexArrays(1, array, 0)
        glGenBuffers(1, buffer, 0)
        glBindVertexArray(array[0])
        glBindBuffer(GL_ARRAY_BUFFER, buffer[0])
        val data = ByteBuffer.allocateDirect(points.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().put(points)
        data.position(0)
        glBufferData(GL_ARRAY_BUFFER, points.size * 4, data, GL_STATIC_DRAW)
        glEnableVertexAttribArray(0)
        glVertexAttribPointer(0, 2, GL_FLOAT, false, 0, 0)
        return array[0]
    }

    private fun drawNoise(): Int {
        val texture = IntArray(1)
        glGenTextures(1, texture, 0)
        glBindTexture(GL_TEXTURE_2D, texture[0])
        // the lava's slopes are worked out from this, and with only 256 steps to it its reflections would come out in steps too
        glTexStorage2D(GL_TEXTURE_2D, 10, if (fine) GL_RGBA16F else GL_RGBA8, NOISE_SIDE, NOISE_SIDE)
        val frame = IntArray(1)
        glGenFramebuffers(1, frame, 0)
        glBindFramebuffer(GL_FRAMEBUFFER, frame[0])
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture[0], 0)
        glViewport(0, 0, NOISE_SIDE, NOISE_SIDE)
        glDisable(GL_BLEND)
        val maker = Program(SCREEN_VERTEX, NOISE_FRAGMENT)
        glUseProgram(maker.id)
        glBindVertexArray(triangle)
        glDrawArrays(GL_TRIANGLES, 0, 3)
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        glDeleteFramebuffers(1, frame, 0)
        glDeleteProgram(maker.id)
        glGenerateMipmap(GL_TEXTURE_2D)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
        // looked at along the surface it would blur sideways too, without this
        if ("GL_EXT_texture_filter_anisotropic" in glGetString(GL_EXTENSIONS).orEmpty()) glTexParameterf(GL_TEXTURE_2D, 0x84FE, 4f)
        return texture[0]
    }

    // ---- pictures ----

    fun has(key: String): Boolean = key in pictures

    fun take(key: String, picture: Bitmap) {
        pictures.remove(key)?.let { glDeleteTextures(1, intArrayOf(it.texture), 0) }
        val texture = IntArray(1)
        glGenTextures(1, texture, 0)
        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, texture[0])
        GLUtils.texImage2D(GL_TEXTURE_2D, 0, picture, 0)
        smooth()
        pictures[key] = Picture(texture[0], max(picture.width, picture.height))
        while (pictures.size > KEPT) {
            val (oldest, old) = pictures.entries.first()
            glDeleteTextures(1, intArrayOf(old.texture), 0)
            pictures.remove(oldest)
        }
    }

    private fun smooth() {
        glGenerateMipmap(GL_TEXTURE_2D)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE)
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE)
    }

    /** words as a picture: the letters in red, and the same letters softened in green, which rounds them */
    private fun wordsOf(text: String): Int = words.getOrPut(text) {
        val picture = Bitmap.createBitmap(WORDS_W, WORDS_H, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(picture)
        canvas.drawColor(android.graphics.Color.BLACK)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = ResourcesCompat.getFont(context, R.font.sora)
            fontVariationSettings = "'wght' 800"
            textAlign = Paint.Align.CENTER
            textSize = 400f
            letterSpacing = 0.02f
            xfermode = PorterDuffXfermode(PorterDuff.Mode.ADD)
        }
        paint.textSize = min(400f, 400f * (WORDS_W - 80) / paint.measureText(text))
        val foot = WORDS_H * 0.78f
        paint.color = android.graphics.Color.RED
        canvas.drawText(text, WORDS_W / 2f, foot, paint)
        paint.color = android.graphics.Color.GREEN
        paint.maskFilter = BlurMaskFilter(paint.textSize * 0.06f, BlurMaskFilter.Blur.NORMAL)
        canvas.drawText(text, WORDS_W / 2f, foot, paint)
        val texture = IntArray(1)
        glGenTextures(1, texture, 0)
        glActiveTexture(GL_TEXTURE0)
        glBindTexture(GL_TEXTURE_2D, texture[0])
        GLUtils.texImage2D(GL_TEXTURE_2D, 0, picture, 0)
        smooth()
        picture.recycle()
        texture[0]
    }

    // ---- drawing ----

    private fun Program.colour(name: String, c: Color) = glUniform3f(at(name), c.red, c.green, c.blue)

    private fun Program.shared(scene: LakeScene, colors: VyseColors) {
        glUseProgram(id)
        for (i in 0..3) {
            three[i * 3] = colors.lava[i].red
            three[i * 3 + 1] = colors.lava[i].green
            three[i * 3 + 2] = colors.lava[i].blue
        }
        glUniform3fv(at("L"), 4, three, 0)
        glUniform3f(at("cA"), scene.roomAt(0), scene.roomAt(1), scene.roomAt(2))
        glUniform3f(at("cB"), scene.roomAt(3), scene.roomAt(4), scene.roomAt(5))
        // the clock starts over now and then, or its sums would run out of digits
        glUniform1f(at("T"), (scene.time % 3600).toFloat())
        glUniform1f(at("lit"), if (colors.dark) 0f else 1f)
    }

    private fun Program.matrix(name: String, from: DoubleArray) {
        for (i in 0 until 16) m[i] = from[i].toFloat()
        glUniformMatrix4fv(at(name), 1, false, m, 0)
    }

    private fun texture(unit: Int, id: Int) {
        glActiveTexture(GL_TEXTURE0 + unit)
        glBindTexture(GL_TEXTURE_2D, id)
    }

    /** only the top part of the picture that's in sight */
    private fun top(width: Int, height: Int, part: Float) {
        val h = ceil(height * part).toInt().coerceIn(1, height)
        glViewport(0, 0, width, height)
        glEnable(GL_SCISSOR_TEST)
        glScissor(0, height - h, width, h)
    }

    /**
     * [width] by [height] pixels, [px] of them to a dp; the lava is drawn at [soft] pixels to a dp. The lake lies in [part] of the
     * height, from the top, and [cut] of it is in sight.
     */
    fun draw(scene: LakeScene, colors: VyseColors, width: Int, height: Int, px: Float, soft: Float, part: Float, cut: Float, panes: List<WaterPane>) {
        val swell = scene.swell.toFloat()
        glEnable(GL_BLEND)
        glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA)
        // what stands on it, upside down and small
        mirror.size(max(2, (width / px * MIRROR).roundToInt()), max(2, (height / px * MIRROR).roundToInt()), fine = false)
        glBindFramebuffer(GL_FRAMEBUFFER, mirror.frame[0])
        glDisable(GL_SCISSOR_TEST)
        glViewport(0, 0, mirror.width, mirror.height)
        glClearColor(0f, 0f, 0f, 0f)
        glClear(GL_COLOR_BUFFER_BIT)
        standing(scene, colors, mirrored = true)
        texture(0, mirror.texture[0])
        glGenerateMipmap(GL_TEXTURE_2D)

        // the lava
        lava.size(max(2, (width / px * soft).roundToInt()), max(2, (height / px * soft).roundToInt()), fine)
        glBindFramebuffer(GL_FRAMEBUFFER, lava.frame[0])
        top(lava.width, lava.height, min(1f, cut + 0.02f))
        glDisable(GL_BLEND)
        floor.shared(scene, colors)
        glBindVertexArray(triangle)
        texture(1, noise)
        texture(0, mirror.texture[0])
        glUniform1i(floor.at("R"), 0)
        glUniform1i(floor.at("S"), 1)
        floor.matrix("IVP", scene.inverse)
        glUniform3f(floor.at("eye"), scene.eye[0].toFloat(), scene.eye[1].toFloat(), scene.eye[2].toFloat())
        glUniform1f(floor.at("bass"), swell)
        // the lake runs hot round the cover's foot
        glUniform3f(floor.at("foot"), scene.front?.x?.toFloat() ?: 0f, LakeScene.DEEP.toFloat(), scene.hearth.toFloat())
        glUniform4fv(floor.at("ring"), LakeScene.RINGS, scene.rings, 0)
        floor.colour("back", colors.bg)
        glUniform2f(floor.at("glow"), scene.glowAt.toFloat(), 1f - part * 0.72f)
        glDrawArrays(GL_TRIANGLES, 0, 3)
        texture(0, lava.texture[0])
        val water = panes.any { it.there > 0.01f }
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, if (water) GL_LINEAR_MIPMAP_LINEAR else GL_LINEAR)
        if (water) glGenerateMipmap(GL_TEXTURE_2D)

        // both on the screen
        glBindFramebuffer(GL_FRAMEBUFFER, 0)
        top(width, height, cut)
        glUseProgram(show.id)
        glUniform1i(show.at("F"), 0)
        glUniform3fv(show.at("L"), 4, three, 0)
        show.colour("stone", colors.control)
        glUniform2f(show.at("screen"), width.toFloat(), height.toFloat())
        glUniform1f(show.at("T"), (scene.time % 3600).toFloat())
        glUniform1f(show.at("lit"), if (colors.dark) 0f else 1f)
        glUniform1f(show.at("px"), px)
        eight.fill(0f)
        panes.take(MOST_PANES).forEachIndexed { i, p ->
            eight[i * 4] = p.left
            eight[i * 4 + 1] = p.top
            eight[i * 4 + 2] = p.width
            eight[i * 4 + 3] = p.height
        }
        glUniform4fv(show.at("pane"), MOST_PANES, eight, 0)
        eight.fill(0f)
        panes.take(MOST_PANES).forEachIndexed { i, p ->
            eight[i * 2] = p.corner
            eight[i * 2 + 1] = p.there
        }
        glUniform2fv(show.at("how"), MOST_PANES, eight, 0)
        glDrawArrays(GL_TRIANGLES, 0, 3)
        glEnable(GL_BLEND)
        standing(scene, colors, mirrored = false)
        glDisable(GL_SCISSOR_TEST)
    }

    /** the letters behind, then the covers and the drops; [mirrored] draws them upside down under the surface */
    private fun standing(scene: LakeScene, colors: VyseColors, mirrored: Boolean) {
        val flip = if (mirrored) 1f else 0f
        glBindVertexArray(square)
        for (w in scene.letters) if (w.alpha > 0.01) {
            texture(0, wordsOf(w.text))
            letters.shared(scene, colors)
            letters.matrix("VP", scene.view)
            glUniform1i(letters.at("X"), 0)
            glUniform1f(letters.at("flip"), flip)
            glUniform1f(letters.at("z"), LakeScene.WORDS_DEEP.toFloat())
            glUniform4f(letters.at("box"), 0f, (WORDS_SIZE * (0.5 - 0.22) + w.rise).toFloat(), WORDS_SIZE * WORDS_W / WORDS_H, WORDS_SIZE)
            glUniform1f(letters.at("alpha"), w.alpha.toFloat() * 0.95f)
            glDrawArrays(GL_TRIANGLE_STRIP, 0, 4)
        }
        covers.shared(scene, colors)
        covers.matrix("VP", scene.view)
        glUniform1i(covers.at("C"), 0)
        glUniform1f(covers.at("flip"), flip)
        glUniform1f(covers.at("bass"), scene.swell.toFloat())
        covers.colour("fog", if (colors.dark) Color.Black else colors.bg)
        val at = covers.at("at")
        val how = covers.at("how")
        val kind = covers.at("kind")
        for (p in scene.shown) {
            if (p.alpha <= 0.01 || p.y + p.size * 0.62 <= 0) continue
            val picture = pictures[p.key]
            if (picture != null) {
                texture(0, picture.texture)
                glUniform1f(covers.at("PX"), picture.side.toFloat())
            }
            glUniform4f(at, p.x.toFloat(), p.y.toFloat(), LakeScene.DEEP.toFloat(), p.yaw.toFloat())
            glUniform4f(how, max(0.01, p.size).toFloat(), max(0.0, p.light).toFloat(), p.alpha.coerceIn(0.0, 1.0).toFloat(), max(0.0, p.rim).toFloat())
            glUniform2f(kind, 0f, if (picture == null) 0f else p.picture.coerceIn(0.0, 1.0).toFloat())
            glDrawArrays(GL_TRIANGLE_STRIP, 0, 4)
        }
        for (d in scene.drops) if (d.r > 0) {
            glUniform4f(at, d.x.toFloat(), d.y.toFloat(), d.z.toFloat(), 0f)
            glUniform4f(how, d.r.toFloat() * 2, 1f, 1f, 0f)
            glUniform2f(kind, if (d.water) 2f else 1f, 0f)
            glDrawArrays(GL_TRIANGLE_STRIP, 0, 4)
        }
    }

    private companion object {
        /** covers kept: the one that's playing, the last few on their way down, and the next */
        const val KEPT = 5
        /** pixels to a dp for what's mirrored in the lava */
        const val MIRROR = 0.8f
        const val WORDS_W = 1024
        const val WORDS_H = 320
        /** how high the letters' picture stands, in the lake's own measure */
        const val WORDS_SIZE = 0.92f
    }
}
