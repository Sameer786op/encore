package app.encore.player.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.draw.dropShadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RadialGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawOutline
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.shadow.Shadow
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import app.encore.player.ui.lake.bendsLake
import app.encore.player.ui.liquid.lava
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.waterLight

// What everything is made of, besides lava: stone for the page, its tiles, the dock and the sheets, and clear water for the
// small things to press beside the main one. All of it is solid, so nothing behind it has to be blurred while a page moves.

/** light falling on something from under its foot: a round glow, squashed to an ellipse */
private class Glow(private val colour: Color, private val x: Float, private val y: Float, private val wide: Float, private val high: Float) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val rx = (size.width * wide).coerceAtLeast(1f)
        val ry = (size.height * high).coerceAtLeast(1f)
        return RadialGradientShader(Offset.Zero, rx, listOf(colour, colour.copy(alpha = colour.alpha * 0.42f), colour.copy(alpha = 0f)), listOf(0f, 0.42f, 0.76f)).apply {
            setLocalMatrix(android.graphics.Matrix().apply {
                setScale(1f, ry / rx)
                postTranslate(size.width * x, size.height * y)
            })
        }
    }
}

/** the page: plain stone, but for the light of the lava under it */
fun VyseColors.groundGlow(): Brush = Glow(lava[1].copy(alpha = spill), 0.5f, 1.1f, 1.25f, 0.5f)

/** the light of the lava under the player's controls */
fun VyseColors.footGlow(): Brush = Glow(lava[2].copy(alpha = if (dark) 0.34f else 0.26f), 0.5f, 1.08f, 1.05f, 0.32f)

/** the dock's ground: a deep pool, warm along its floor, with a hairline of light on its rim */
@Composable
fun Modifier.dockGround(): Modifier {
    val colors = Vyse.colors
    return drawWithCache {
        val stone = Brush.verticalGradient(listOf(colors.pane, lerp(colors.pane, colors.bg, 0.4f)))
        val glow = Glow(colors.lava[2].copy(alpha = colors.spill * 1.6f), 0.5f, 1.6f, 0.9f, 1.2f)
        val line = 1.dp.toPx()
        onDrawBehind {
            drawRect(stone)
            drawRect(glow)
            drawRect(colors.rim, size = Size(size.width, line))
        }
    }
}

/** the tile things sit on */
@Composable
fun Modifier.tile(shape: Shape): Modifier = this.clip(shape).background(Vyse.colors.tile).border(1.dp, Vyse.colors.rim, shape)

/** sheets, menus and notes, which float over everything */
@Composable
fun Modifier.menu(shape: Shape, shadow: Boolean = true): Modifier {
    val colors = Vyse.colors
    val base = if (shadow) dropShadow(shape, Shadow(radius = 34.dp, color = Color.Black, spread = (-8).dp, offset = DpOffset(0.dp, 12.dp), alpha = 0.6f * colors.shadow)) else this
    return base.clip(shape).background(colors.menu).border(1.dp, colors.rim, shape)
}

/**
 * Clear water: bright along the top, the lava's light in its foot. [onLake] water lies on the lake itself, which bends behind it;
 * elsewhere it lies on stone of its own.
 */
@Composable
fun Modifier.water(shape: Shape, onLake: Boolean = false, corner: Dp = 23.dp, there: () -> Float = { 1f }, shift: () -> Float = { 0f }): Modifier {
    val colors = Vyse.colors
    return bendsLake(corner, onLake, there, shift).clip(shape).drawWithCache {
        val light = colors.waterLight()
        val edge = Brush.verticalGradient(0f to colors.waterTop, 0.3f to colors.waterRim, 0.7f to colors.waterRim, 1f to colors.lava[3].copy(alpha = 0.42f))
        val line = 1.dp.toPx()
        val outline = shape.createOutline(size, layoutDirection, this)
        onDrawBehind {
            if (!onLake) drawRect(colors.control)
            drawRect(light, alpha = if (onLake) 0.55f else 1f)
            // half of it falls outside, where it's cut off
            drawOutline(outline, edge, style = Stroke(line * 2))
        }
    }
}

/** words over the lake: a little dark round them keeps them readable over its brighter spots */
@Composable
fun TextStyle.overLake(): TextStyle {
    val around = Vyse.colors.bg.copy(alpha = 0.62f)
    return copy(shadow = androidx.compose.ui.graphics.Shadow(around, Offset(0f, 1.5f), 14f))
}

// ---- things to press ----

/** the main thing to do on a page, in lava */
@Composable
fun LavaButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, enabled: Boolean = true, height: Dp = 46.dp) {
    val colors = Vyse.colors
    PillFace(text, icon, colors.onLava, modifier.height(height).pressable(onClick, enabled = enabled, label = text).lava(height / 2))
}

/** something else to do, in clear water beside it */
@Composable
fun WaterButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, enabled: Boolean = true, height: Dp = 46.dp, onLake: Boolean = false, there: () -> Float = { 1f },
) {
    PillFace(text, icon, Vyse.colors.ink, modifier.height(height).pressable(onClick, enabled = enabled, label = text).water(CircleShape, onLake, height / 2, there))
}

@Composable
private fun PillFace(text: String, icon: ImageVector?, tint: Color, modifier: Modifier) {
    Row(modifier.padding(horizontal = 19.dp), Arrangement.Center, Alignment.CenterVertically) {
        if (icon != null) {
            Icon(icon, null, tint = tint, size = 18.dp)
            Spacer(Modifier.width(8.dp))
        }
        Txt(text, Vyse.type.button, color = tint, maxLines = 1, autoSize = wholeWord(Vyse.type.button))
    }
}

/** a round button of water with a target of 48 dp; [on] fills it with lava. [there] is how much of it shows over the lake */
@Composable
fun RoundButton(
    icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, on: Boolean = false, onLake: Boolean = false, size: Dp = 40.dp,
    there: () -> Float = { 1f }, inPlayer: Boolean = false,
) {
    val colors = Vyse.colors
    val player = LocalAppUi.current.player
    val density = LocalDensity.current.density
    Box(modifier.size(maxOf(48.dp, size)).pressable(onClick, pressedScale = 0.9f, label = label), contentAlignment = Alignment.Center) {
        Box(Modifier.size(size).then(if (on) Modifier.lava(size / 2) else Modifier.water(CircleShape, onLake, size / 2, there) { if (inPlayer) player.pull / density else 0f }), contentAlignment = Alignment.Center) {
            Icon(icon, label, tint = if (on) colors.onLava else colors.ink, size = size * 0.48f)
        }
    }
}

/** a choice among a few, side by side; the one picked is lava */
@Composable
fun Chip(text: String, on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, height: Dp = 38.dp, role: Role = Role.Tab) {
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val lit by animateFloatAsState(if (on) 1f else 0f, Motion.vyse(), label = "chip")
    val press = {
        if (!on) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
        onClick()
    }
    Box(modifier.height(height).pressable(press, pressedScale = 0.94f, label = text, role = role).semantics { selected = on }, contentAlignment = Alignment.Center) {
        Box(Modifier.matchParentSize().water(CircleShape))
        Box(Modifier.matchParentSize().lava(height / 2) { lit })
        Txt(text, Vyse.type.callout, Modifier.padding(horizontal = 16.dp), color = lerpColor(colors.ink, colors.onLava, lit), maxLines = 1, autoSize = wholeWord(Vyse.type.callout))
    }
}

/** a hairline between rows */
@Composable
fun Hairline(modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    Box(modifier.height(1.dp).drawBehind { drawRect(colors.line) })
}
