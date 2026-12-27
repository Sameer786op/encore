package app.encore.player.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.LinearGradientShader
import androidx.compose.ui.graphics.Shader
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.lerp
import app.encore.player.core.Accent
import app.encore.player.core.LAVA_INK
import app.encore.player.core.Rgb
import app.encore.player.core.accentShades

// Lava with a touch of water, the Windows app's look (styles.css and ui/colors.ts). Lava is what's live or the main thing to
// press; clear water is everything beside it. By night the app is dark basalt lit from below, by day a pale warm stone.

@Immutable
data class VyseColors(
    val dark: Boolean,
    val bg: Color,
    val ink: Color,
    val ink2: Color,
    val ink3: Color,
    /** the tiles things sit on */
    val tile: Color,
    /** what the dock and the bars are made of */
    val pane: Color,
    /** small things to press: round buttons, chips, fields */
    val control: Color,
    /** quiet fills on a page or a tile: tracks, placeholders */
    val surface: Color,
    /** sheets, menus and notes */
    val menu: Color,
    val line: Color,
    /** the edge of a tile or a pane */
    val rim: Color,
    /** what's on, picked or tappable, as text and small icons */
    val accent: Color,
    /** the same as a fill */
    val fill: Color,
    /** lava by its heat: its cool skin, its body, where it glows, its core */
    val lava: List<Color>,
    /** words and icons on lava */
    val onLava: Color,
    /** switches, whose white knob has to show */
    val steel: Color,
    val good: Color,
    val warn: Color,
    val bad: Color,
    /** clear water: the light along its top, through its body, and round its edge */
    val waterTop: Color,
    val water1: Color,
    val water2: Color,
    val waterRim: Color,
    /** how much of the lava's light falls into water, and on the page */
    val foot: Float,
    val spill: Float,
    /** big titles, lit from below */
    val lit: Color,
    /** how strong shadows are */
    val shadow: Float,
)

fun Rgb.color(alpha: Float = 1f): Color = Color(0xFF000000 or hex.toLong()).copy(alpha = alpha)

private fun night(accent: Accent): VyseColors {
    val shades = accentShades(accent, dark = true)
    val lava = shades.lava.map { it.color() }
    return VyseColors(
        dark = true,
        bg = shades.page.color(),
        ink = Color(0xFFFFF8F4),
        ink2 = Color(0xFFFFF0E9).copy(alpha = 0.72f),
        ink3 = Color(0xFFFFECE4).copy(alpha = 0.55f),
        tile = shades.tile.color(),
        pane = shades.pane.color(),
        control = shades.control.color(),
        surface = lerp(shades.control.color(), Color.White, 0.04f),
        menu = shades.menu.color(),
        line = Color(0xFFFFD6CA).copy(alpha = 0.1f),
        rim = Color(0xFFFFD0C0).copy(alpha = 0.11f),
        accent = shades.ink.color(),
        fill = shades.accent.color(),
        lava = lava,
        onLava = LAVA_INK.color(),
        steel = shades.steel.color(),
        good = Color(0xFF63E6A0),
        warn = Color(0xFFFFC46B),
        bad = Color(0xFFFF8A9B),
        waterTop = Color.White.copy(alpha = 0.5f),
        water1 = Color(0xFFFFF6F2).copy(alpha = 0.17f),
        water2 = Color(0xFFFFF6F2).copy(alpha = 0.04f),
        waterRim = Color(0xFFFFF0EA).copy(alpha = 0.1f),
        foot = 0.24f,
        spill = 0.3f,
        lit = lerp(lava[2], lava[3], 0.72f),
        shadow = 1f,
    )
}

private fun day(accent: Accent): VyseColors {
    val shades = accentShades(accent, dark = false)
    val lava = shades.lava.map { it.color() }
    val ink = Color(0xFF240C09)
    return VyseColors(
        dark = false,
        bg = shades.page.color(),
        ink = ink,
        ink2 = ink.copy(alpha = 0.76f),
        ink3 = ink.copy(alpha = 0.64f),
        tile = shades.tile.color(),
        pane = shades.pane.color(),
        control = shades.control.color(),
        surface = Color.White,
        menu = shades.menu.color(),
        line = Color(0xFF300E0A).copy(alpha = 0.11f),
        rim = Color(0xFF3C120C).copy(alpha = 0.09f),
        accent = shades.ink.color(),
        fill = shades.accent.color(),
        lava = lava,
        onLava = LAVA_INK.color(),
        steel = shades.steel.color(),
        good = Color(0xFF2F7D12),
        warn = Color(0xFFA35F00),
        bad = Color(0xFFD1123A),
        waterTop = Color.White,
        water1 = Color.White.copy(alpha = 0.95f),
        water2 = Color.White.copy(alpha = 0.4f),
        waterRim = Color(0xFF5A1A10).copy(alpha = 0.12f),
        foot = 0.16f,
        spill = 0.16f,
        lit = lerp(ink, lava[1], 0.78f),
        shadow = 0.32f,
    )
}

private val made = HashMap<Pair<Accent, Boolean>, VyseColors>()

/** the app's colours for an accent, by night or by day */
fun vyseColors(accent: Accent, dark: Boolean): VyseColors = made.getOrPut(accent to dark) { if (dark) night(accent) else day(accent) }

private fun Color.at(alpha: Float) = copy(alpha = alpha)

/** a gradient straight down (or up) whatever it's put on, or a box somewhere inside a bigger drawing */
private class Fall(private val stops: List<Pair<Float, Color>>, private val at: Offset? = null, private val box: Size? = null) : ShaderBrush() {
    override fun createShader(size: Size): Shader {
        val top = at?.y ?: 0f
        return LinearGradientShader(Offset(0f, top), Offset(0f, top + (box ?: size).height), stops.map { it.second }, stops.map { it.first })
    }
}

private fun VyseColors.moltenStops() = listOf(0f to lerp(lava[2], Color.White, 0.2f), 0.3f to lava[2], 0.55f to lerp(lava[2], lava[3], 0.12f), 1f to lerp(lava[2], lava[3], 0.78f))

/** plain lava, for small things, charts, and phones that can't draw the real one */
fun VyseColors.molten(at: Offset? = null, box: Size? = null): Brush = Fall(moltenStops(), at, box)

/** clear water's own light, over whatever it lies on */
fun VyseColors.waterLight(): Brush = Fall(listOf(0f to water1, 0.46f to water2, 0.62f to water2, 1f to lava[2].at(foot)))

/** a big title with the lava's light on its lower half */
fun VyseColors.litText(): Brush = Fall(listOf(0f to ink, 0.38f to ink, 0.96f to lit, 1f to lit))

/** lava running along something, cool where it has been and hot at its head */
fun VyseColors.stream(from: Float, to: Float): Brush = Brush.horizontalGradient(0f to lava[1], 0.6f to lava[2], 1f to lava[3], startX = from, endX = to)

/** what stands in for a cover where there is none: a pool of lava, dark at the top */
fun VyseColors.pool(): Brush = Fall(listOf(0f to lerp(lava[0], Color.Black, 0.12f), 0.46f to lerp(lava[0], lava[1], 0.62f), 0.86f to lerp(lava[1], lava[2], 0.62f), 1f to lava[2]))
