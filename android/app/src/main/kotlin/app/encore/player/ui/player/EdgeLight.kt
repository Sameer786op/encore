package app.encore.player.ui.player

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import app.encore.player.core.EdgeLightSettings
import app.encore.player.core.EdgeMotion
import app.encore.player.core.edgeLook
import app.encore.player.ui.CoverLook
import app.encore.player.ui.theme.Vyse
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin

// A line of light round the edge of the screen: a thin bright tube with a soft glow falling inward, following the phone's
// own corners. Its colours travel round the edge, bright streaks chase each other, and the bass makes it swell and flash on
// the beat. When it appears, the light runs out both ways from the top and meets at the bottom. The desktop's shader
// (`visuals/EdgeLight.tsx`) in Android's own shader language; phones before Android 13 draw it with plain gradients.

/** the cover's colours, for the light that matches them */
fun CoverLook.colours(): List<Int> = if (this == CoverLook.None) emptyList() else listOf(tint, second).map { it.toArgb() and 0xFFFFFF }

private const val SHADER = """
uniform float2 size;
uniform float scale;
uniform float corner;
uniform float width;
uniform float reach;
uniform float phase;
uniform float energy;
uniform float kick;
uniform float glow;
uniform float level;
uniform float shown;
uniform float rainbow;
uniform float3 c0;
uniform float3 c1;
uniform float3 c2;

const float TAU = 6.2831853;

float roundedBox(float2 p, float2 extent, float r) {
  float2 q = abs(p) - extent + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, float2(0.0))) - r;
}

float3 hue(float h) {
  return clamp(abs(mod(h * 6.0 + float3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
}

float3 colours(float t) {
  t = fract(t) * 3.0;
  float f = smoothstep(0.0, 1.0, fract(t));
  if (t < 1.0) return mix(c0, c1, f);
  if (t < 2.0) return mix(c1, c2, f);
  return mix(c2, c0, f);
}

half4 main(float2 at) {
  float2 whole = size / scale;
  float2 p = at / scale - 0.5 * whole;
  p.y = -p.y;
  float d = abs(roundedBox(p, 0.5 * whole - 1.0, corner));
  if (d > reach) return half4(0.0);
  float s = atan(p.y, p.x) / TAU;
  float fromTop = abs(fract(s + 0.25) - 0.5) * 2.0;
  float front = shown * 1.08;
  float there = 1.0 - smoothstep(front - 0.08, front, fromTop);
  float head = exp(-abs(fromTop - front) * 22.0) * (1.0 - shown);
  float streaks = pow(0.5 + 0.5 * sin(TAU * (2.0 * s - 2.0 * phase)), 4.0) + 0.6 * pow(0.5 + 0.5 * sin(TAU * (3.0 * s + 1.3 * phase) + 1.7), 8.0);
  float flow = 0.55 + 0.45 * streaks + 1.4 * head;
  float3 col = mix(colours(s - phase), hue(fract(s - phase)) * 0.85 + 0.15, rainbow);
  float core = exp(-d / (0.7 + 0.8 * glow));
  float halo = exp(-d / width) * flow;
  float haze = exp(-d / (width * 2.4)) * flow;
  float a = (core * 0.9 + halo * 0.55 + haze * 0.14) * (0.9 + 0.15 * energy + 0.4 * kick) * (1.0 - smoothstep(reach * 0.45, reach, d));
  a = clamp(a * level * there, 0.0, 1.0);
  float3 c = mix(col, float3(1.0), core * 0.4);
  return half4(half3(c * a), half(a));
}
"""

/** one frame's look: how wide the tube's glow is and how far it falls, in dp */
private class Spread(motion: EdgeMotion, least: Float, small: Boolean) {
    // a small preview gets a smaller glow
    private val fit = (least * 1.6f / 800f).coerceIn(if (small) 0.2f else 0.5f, 1f)
    val width = ((9 + 35 * motion.glow) * fit * (1 + 0.35 * motion.energy + 0.55 * motion.kick)).toFloat()
    val reach = width * 3.6f
}

/** [bass] is what's heard right now, 0 to 1; [awake] is whether music plays, which it follows; [corner] is in pixels */
@Composable
fun EdgeLight(settings: EdgeLightSettings, cover: List<Int>, bass: () -> Double, awake: Boolean, corner: Float, modifier: Modifier = Modifier, small: Boolean = false) {
    val still = Vyse.reduceMotion
    val look = remember(settings.colours, cover) { edgeLook(settings, cover) }
    val motion = remember { EdgeMotion(look, settings.glow, still) }
    val now by rememberUpdatedState(settings)
    val wanted by rememberUpdatedState(look)
    val on by rememberUpdatedState(awake)
    val frame = remember { mutableIntStateOf(0) }
    LaunchedEffect(still) {
        var last = 0L
        while (true) withFrameNanos { time ->
            // sixty a second is as smooth as this gets, on a phone that shows twice that
            if (time - last < 15_000_000L) return@withFrameNanos
            motion.step(if (last == 0L) 0.0 else (time - last) / 1e9, wanted, now, bass(), on, still)
            last = time
            frame.intValue++
        }
    }
    val shader = remember { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) Light() else null }
    Box(
        modifier.graphicsLayer { }.drawBehind {
            frame.intValue
            if (size.minDimension < 1) return@drawBehind
            val spread = Spread(motion, size.minDimension / density, small)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && shader != null) shader.draw(this, motion, spread, corner) else plain(motion, spread, corner)
        },
    )
}

@RequiresApi(Build.VERSION_CODES.TIRAMISU)
private class Light {
    private val shader = RuntimeShader(SHADER)
    private val brush = ShaderBrush(shader)

    fun draw(scope: DrawScope, motion: EdgeMotion, spread: Spread, corner: Float) = with(scope) {
        shader.setFloatUniform("size", size.width, size.height)
        shader.setFloatUniform("scale", density)
        shader.setFloatUniform("corner", corner / density)
        shader.setFloatUniform("width", spread.width)
        shader.setFloatUniform("reach", spread.reach)
        shader.setFloatUniform("phase", (motion.phase % 1000).toFloat())
        shader.setFloatUniform("energy", motion.energy.toFloat())
        shader.setFloatUniform("kick", motion.kick.toFloat())
        shader.setFloatUniform("glow", motion.glow.toFloat())
        shader.setFloatUniform("level", motion.level.toFloat())
        shader.setFloatUniform("shown", motion.shown.toFloat())
        shader.setFloatUniform("rainbow", motion.rainbow.toFloat())
        val c = motion.colours
        shader.setFloatUniform("c0", c[0], c[1], c[2])
        shader.setFloatUniform("c1", c[3], c[4], c[5])
        shader.setFloatUniform("c2", c[6], c[7], c[8])
        // only along the edges: nothing of it reaches the middle
        val deep = (spread.reach * density).coerceAtMost(size.minDimension / 2)
        // the corners bend in, so the strips along the top and the bottom are as deep as those
        val high = max(deep, min(corner, size.height / 2))
        drawRect(brush, Offset.Zero, Size(size.width, high))
        drawRect(brush, Offset(0f, size.height - high), Size(size.width, high))
        val rest = Size(deep, size.height - 2 * high)
        if (rest.height > 0) {
            drawRect(brush, Offset(0f, high), rest)
            drawRect(brush, Offset(size.width - deep, high), rest)
        }
    }
}

private const val POINTS = 48

/** the same light in rings of colour, one over the other, for phones without shaders */
private fun DrawScope.plain(motion: EdgeMotion, spread: Spread, corner: Float) {
    val strength = motion.level * (0.9 + 0.15 * motion.energy + 0.4 * motion.kick)
    fun ring(width: Float, alpha: Double, white: Float) {
        val colours = List(POINTS + 1) { motion.at(it / POINTS.toDouble(), alpha * strength, white) }
        val inset = width / 2
        drawRoundRect(
            Brush.sweepGradient(colours, center), Offset(inset, inset), Size(size.width - width, size.height - width),
            CornerRadius((corner - inset).coerceAtLeast(0f)), style = Stroke(width),
        )
    }
    val steps = 7
    for (i in 0 until steps) ring(spread.width * density * 2f * (steps - i) / steps, 0.09, 0f)
    ring((1.5f + motion.glow.toFloat()) * density, 0.95, 0.4f)
}

/** the light so far round, clockwise from the middle of the right-hand edge */
private fun EdgeMotion.at(u: Double, alpha: Double, white: Float): Color {
    fun part(x: Double) = x - floor(x)
    fun smooth(from: Double, to: Double, x: Double) = ((x - from) / (to - from)).coerceIn(0.0, 1.0).let { it * it * (3 - 2 * it) }
    val s = 1 - u
    val fromTop = abs(part(s + 0.25) - 0.5) * 2
    val front = shown * 1.08
    val there = 1 - smooth(front - 0.08, front, fromTop)
    val head = exp(-abs(fromTop - front) * 22) * (1 - shown)
    val streaks = (0.5 + 0.5 * sin(2 * PI * (2 * s - 2 * phase))).pow(4) + 0.6 * (0.5 + 0.5 * sin(2 * PI * (3 * s + 1.3 * phase) + 1.7)).pow(8)
    val flow = if (white > 0) 1.0 else 0.55 + 0.45 * streaks + 1.4 * head
    val t = part(s - phase) * 3
    val from = t.toInt() % 3
    val f = smooth(0.0, 1.0, part(t))
    fun channel(i: Int): Float {
        val plain = colours[from * 3 + i] + (colours[(from + 1) % 3 * 3 + i] - colours[from * 3 + i]) * f
        val h = part(s - phase) * 6 + doubleArrayOf(0.0, 4.0, 2.0)[i]
        val turn = (abs(h - 6 * floor(h / 6) - 3) - 1).coerceIn(0.0, 1.0) * 0.85 + 0.15
        val c = plain + (turn - plain) * rainbow
        return (c + (1 - c) * white).toFloat().coerceIn(0f, 1f)
    }
    return Color(channel(0), channel(1), channel(2), (alpha * there * flow).toFloat().coerceIn(0f, 1f))
}
