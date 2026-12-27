package app.encore.player.ui.lake

import android.content.Context
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.Process
import android.util.Log
import android.view.Choreographer
import android.view.Surface
import android.view.SurfaceHolder
import android.view.SurfaceView
import app.encore.player.core.BeatFinder
import app.encore.player.core.LakeScene
import app.encore.player.core.LakeSpot
import app.encore.player.ui.theme.VyseColors
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min
import kotlin.math.roundToInt

private const val TAG = "VyseLake"

/** what the lake is to show; the screens make a new one whenever something about it changes. Lengths are in dp */
internal data class LakeWish(
    /** any of it is in sight */
    val seen: Boolean = false,
    val colors: VyseColors? = null,
    /** the song that's playing, by its id, and where its cover stands, how far out of the lava */
    val song: String? = null,
    val spot: LakeSpot? = null,
    val rise: Double = 1.0,
    /** giant letters, for when there's no cover */
    val words: String = "",
    /** where they stand */
    val foot: Double = 0.0,
    /** the lake lies in this much of the screen's top; 0 for all of it */
    val clip: Double = 0.0,
    /** nothing below this is in sight, so nothing is drawn there; 0 for all of it */
    val cut: Double = 0.0,
    /** how far the whole picture is slid */
    val down: Double = 0.0,
    val right: Double = 0.0,
    val panes: List<WaterPane> = emptyList(),
    /** two colours of the playing cover, 0 to 1 */
    val room: List<Double> = emptyList(),
    val playing: Boolean = false,
    /** the logo has let go of the screen: the cover may come up */
    val open: Boolean = false,
    /** drawn less sharply and half as often, for less battery */
    val light: Boolean = false,
    /** hardly seen behind something: half as often will do */
    val faint: Boolean = false,
)

/**
 * The lake behind the app: a surface of its own under everything else, drawn on a thread of its own. The screens above leave it
 * free where it's to be seen. It draws as often as there's something to see: at the screen's own rate while anything moves, about
 * 60 times a second while music plays, and not at all once the music has stopped and the lava has come to rest.
 */
internal class LakeView(context: Context, private val onFail: () -> Unit) : SurfaceView(context), SurfaceHolder.Callback, Choreographer.FrameCallback {
    private val density = resources.displayMetrics.density
    private val thread = HandlerThread("lake", Process.THREAD_PRIORITY_DISPLAY).apply { start() }
    private val handler = Handler(thread.looper)
    private val main = Handler(Looper.getMainLooper())
    private val called = AtomicBoolean()

    @Volatile var wish = LakeWish()
        private set
    /** the bass of what's being heard, 0 to 1 */
    @Volatile var bass = 0.0

    // ---- the rest belongs to the lake's own thread ----

    private var card: EGLDisplay = EGL14.EGL_NO_DISPLAY
    private var config: EGLConfig? = null
    private var gl: EGLContext = EGL14.EGL_NO_CONTEXT
    private var surface: EGLSurface = EGL14.EGL_NO_SURFACE
    private var painter: LakeGl? = null
    private val scene = LakeScene()
    private val beats = BeatFinder()
    private var across = 0
    private var down = 0
    private var pixels = 1f
    private var running = false
    private var broken = false
    private var last = 0L
    private var drew = 0L
    private var turned = true
    /** pixels to a dp for the lava; it steps down where the phone can't keep up */
    private var soft = SOFT
    private var slow = 0f

    init {
        holder.setFormat(PixelFormat.RGBX_8888)
        holder.addCallback(this)
        // it's only something to look at
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun show(next: LakeWish) {
        if (next == wish) return
        val sharper = next.light != wish.light
        wish = next
        if (sharper) size(getWidth(), getHeight())
        wake()
    }

    fun picture(key: String, bitmap: Bitmap) = handler.post {
        val painter = painter
        if (painter != null && current()) painter.take(key, bitmap) else early[key] = bitmap
        start()
    }

    /** pictures that came before there was anything to draw them with */
    private val early = LinkedHashMap<String, Bitmap>()

    /** a finger on it, in dp: a ring runs out from there */
    fun touch(x: Float, y: Float) = handler.post {
        if (scene.touch(x.toDouble(), y.toDouble())) start()
    }

    fun wake() {
        if (called.compareAndSet(false, true)) handler.post {
            called.set(false)
            start()
        }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        size(w, h)
    }

    /** drawn at three pixels to a dp at most, and spread to the screen's own by the screen */
    private fun size(w: Int, h: Int) {
        if (w == 0 || h == 0) return
        val k = min(1f, (if (wish.light) 2f else 3f) / density)
        holder.setFixedSize((w * k).roundToInt(), (h * k).roundToInt())
    }

    override fun surfaceCreated(holder: SurfaceHolder) = Unit

    override fun surfaceChanged(holder: SurfaceHolder, format: Int, w: Int, h: Int) {
        val wide = getWidth() / density
        val high = getHeight() / density
        val on = holder.surface
        handler.post {
            if (broken || wide <= 0f) return@post
            try {
                open(on, w, h)
                pixels = w / wide
                scene.resize(wide.toDouble(), high.toDouble())
                turned = true
                start()
            } catch (e: Exception) {
                fail(e)
            }
        }
    }

    /** the surface goes as this returns, so nothing may be drawing on it any more */
    override fun surfaceDestroyed(holder: SurfaceHolder) {
        val done = CountDownLatch(1)
        val asked = handler.post {
            stop()
            shut()
            done.countDown()
        }
        if (asked) done.await(1, TimeUnit.SECONDS)
    }

    fun close() {
        handler.post {
            stop()
            shut()
            if (gl != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(card, gl)
            gl = EGL14.EGL_NO_CONTEXT
            painter = null
            thread.quitSafely()
        }
    }

    private fun fail(e: Exception) {
        Log.e(TAG, "no lake on this phone", e)
        broken = true
        stop()
        main.post(onFail)
    }

    // ---- the graphics card ----

    private fun check(what: String, ok: Boolean) {
        if (!ok) throw IllegalStateException("$what failed: 0x${Integer.toHexString(EGL14.eglGetError())}")
    }

    private fun open(on: Surface, w: Int, h: Int) {
        if (card == EGL14.EGL_NO_DISPLAY) {
            card = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
            val version = IntArray(2)
            check("starting EGL", EGL14.eglInitialize(card, version, 0, version, 1))
            val found = arrayOfNulls<EGLConfig>(1)
            val count = IntArray(1)
            val wanted = intArrayOf(
                EGL14.EGL_RENDERABLE_TYPE, EGLExt.EGL_OPENGL_ES3_BIT_KHR, EGL14.EGL_SURFACE_TYPE, EGL14.EGL_WINDOW_BIT,
                EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_NONE,
            )
            check("finding a picture format", EGL14.eglChooseConfig(card, wanted, 0, found, 0, 1, count, 0) && count[0] > 0)
            config = found[0]
        }
        if (gl == EGL14.EGL_NO_CONTEXT) {
            gl = EGL14.eglCreateContext(card, config, EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 3, EGL14.EGL_NONE), 0)
            check("making a context", gl != EGL14.EGL_NO_CONTEXT)
        }
        shut()
        surface = EGL14.eglCreateWindowSurface(card, config, on, intArrayOf(EGL14.EGL_NONE), 0)
        check("making a surface", surface != EGL14.EGL_NO_SURFACE)
        check("taking the surface", current())
        across = w
        down = h
        if (painter == null) painter = LakeGl(context)
        for ((key, bitmap) in early) painter!!.take(key, bitmap)
        early.clear()
    }

    private fun current(): Boolean = surface != EGL14.EGL_NO_SURFACE && EGL14.eglMakeCurrent(card, surface, surface, gl)

    private fun shut() {
        if (surface == EGL14.EGL_NO_SURFACE) return
        EGL14.eglMakeCurrent(card, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        EGL14.eglDestroySurface(card, surface)
        surface = EGL14.EGL_NO_SURFACE
    }

    // ---- the clock ----

    private fun start() {
        if (running || broken || surface == EGL14.EGL_NO_SURFACE || !wish.seen) return
        running = true
        last = 0L
        drew = 0L
        Choreographer.getInstance().postFrameCallback(this)
    }

    private fun stop() {
        if (!running) return
        running = false
        Choreographer.getInstance().removeFrameCallback(this)
    }

    override fun doFrame(now: Long) {
        if (!running) return
        val wish = wish
        val colors = wish.colors
        val painter = painter
        if (!wish.seen || colors == null || painter == null || surface == EGL14.EGL_NO_SURFACE) {
            running = false
            return
        }
        Choreographer.getInstance().postFrameCallback(this)
        val since = if (last == 0L) 0L else now - last
        last = now
        val busy = turned || !scene.calm || !wish.playing
        // a little under the target, so a 60 Hz screen never misses every other frame
        val rate = if (wish.light || wish.faint) 34 else if (busy) 1000 else 66
        if (drew != 0L && now - drew < 1_000_000_000L / rate - 1_500_000L) return
        val dt = if (drew == 0L) 1 / 60.0 else ((now - drew) / 1e9).coerceIn(0.001, 0.05)
        drew = now
        try {
            follow(wish)
            if (wish.playing) {
                beats.feed(bass, dt)
                scene.beat(beats.swell, beats.kick)
            } else scene.beat(0.0, 0.0)
            scene.step(dt, painter::has)
            if (turned) {
                scene.settle()
                turned = false
            }
            scene.look(wish.down, wish.right)
            fun part(of: Double) = if (of <= 0) 1f else (of / scene.height).toFloat().coerceIn(0.02f, 1f)
            painter.draw(scene, colors, across, down, pixels, min(pixels, if (wish.light) soft * 0.7f else soft), part(wish.clip), part(wish.cut), wish.panes)
            if (!EGL14.eglSwapBuffers(card, surface)) check("showing the lake", EGL14.eglGetError() == EGL14.EGL_SUCCESS)
        } catch (e: Exception) {
            return fail(e)
        }
        // only frames meant to come as fast as they can say whether the phone keeps up
        if (busy && since in 1L..200_000_000L) {
            slow = (slow + if (since > 24_000_000L) 1f else -0.35f).coerceAtLeast(0f)
            if (slow > 45 && soft > 0.6f) {
                soft *= 0.8f
                slow = 0f
            }
        }
        if (!wish.playing && scene.still) stop()
    }

    /** brings the scene up to what the screens ask for */
    private fun follow(wish: LakeWish) {
        scene.clip = wish.clip
        scene.foot = wish.foot
        if (wish.open) scene.open()
        scene.play(wish.song)
        scene.stand(wish.spot, wish.rise)
        if (scene.risen) scene.say(wish.words)
        scene.run(wish.playing)
        if (wish.room.size == 6) scene.light(wish.room.toDoubleArray())
    }

    private companion object {
        const val SOFT = 1.35f
    }
}
