package app.encore.player.core

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

// The colours of the lava, for any accent, and of the stone it lies in: the desktop app's `ui/colors.ts`. Lava is given by
// its heat: its cool skin, its body, where it glows, and its core.

/** a colour's red, green and blue, 0 to 255 */
data class Rgb(val r: Double, val g: Double, val b: Double) {
    fun mix(other: Rgb, amount: Double) = Rgb(r + (other.r - r) * amount, g + (other.g - g) * amount, b + (other.b - b) * amount)

    /** as Android and the graphics card want it: 0xRRGGBB */
    val hex: Int get() = (part(r) shl 16) or (part(g) shl 8) or part(b)

    private fun part(v: Double) = v.roundToInt().coerceIn(0, 255)

    companion object {
        fun of(hex: Int) = Rgb((hex shr 16 and 0xFF).toDouble(), (hex shr 8 and 0xFF).toDouble(), (hex and 0xFF).toDouble())
    }
}

private val WHITE = Rgb(255.0, 255.0, 255.0)
private val BLACK = Rgb(0.0, 0.0, 0.0)

/** the words and icons on lava */
val LAVA_INK = Rgb(28.0, 5.0, 4.0)

/** an accent to pick: its colour, and lava mixed by hand for it where there is any */
enum class Accent(val title: String, val color: Int, internal val heat: List<Int>? = null) {
    Lava("Lava", 0xFF6A3D, listOf(0x42050D, 0xC7121F, 0xFF662B, 0xFFD69E)),
    Ruby("Ruby", 0xFA2D48),
    Sunset("Sunset", 0xFF7A1A),
    Amber("Amber", 0xFFB800),
    Forest("Forest", 0x34C759),
    Mint("Mint", 0x00C7BE),
    Ocean("Ocean", 0x0A84FF),
    Indigo("Indigo", 0x5E5CE6),
    Violet("Violet", 0xAF52DE),
    Berry("Berry", 0xFF2D87),
    Silver("Silver", 0xEEF1F7, listOf(0x23262F, 0x79839A, 0xD3D9E5, 0xFFFFFF));

    companion object {
        fun of(name: String?) = entries.firstOrNull { it.name == name } ?: Lava
    }
}

/** everything an accent decides */
class AccentShades(
    /** what's on, picked or tappable */
    val accent: Rgb,
    /** the same as text: deepened by day, lifted by night, until it reads */
    val ink: Rgb,
    /** its skin, its body, where it glows, its core */
    val lava: List<Rgb>,
    /** switches, whose white knob has to show against them */
    val steel: Rgb,
    /** the page and what lies on it: dark (or pale) stone with a little of the lava's light in it */
    val page: Rgb,
    val pane: Rgb,
    val control: Rgb,
    val tile: Rgb,
    val menu: Rgb,
)

private fun luminance(c: Rgb): Double {
    fun lin(v: Double) = (v / 255).let { if (it <= 0.03928) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4) }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b)
}

fun contrast(a: Rgb, b: Rgb): Double {
    val x = luminance(a)
    val y = luminance(b)
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

/** nudges a colour towards black or white until it stands out from the background */
private fun readable(color: Rgb, background: Rgb, minimum: Double): Rgb {
    val toward = if (luminance(background) > 0.5) BLACK else WHITE
    var out = color
    var step = 1
    while (step <= 10 && contrast(out, background) < minimum) out = color.mix(toward, step++ * 0.06)
    return out
}

/** hue, saturation and lightness, each 0 to 1 */
private fun toHsl(c: Rgb): Triple<Double, Double, Double> {
    val r = c.r / 255
    val g = c.g / 255
    val b = c.b / 255
    val top = max(r, max(g, b))
    val low = min(r, min(g, b))
    val l = (top + low) / 2
    val d = top - low
    if (d == 0.0) return Triple(0.0, 0.0, l)
    val h = if (top == r) (g - b) / d + (if (g < b) 6 else 0) else if (top == g) (b - r) / d + 2 else (r - g) / d + 4
    return Triple(h / 6, d / (1 - abs(2 * l - 1)), l)
}

private fun fromHsl(h: Double, s: Double, l: Double): Rgb {
    fun channel(n: Int): Double {
        val k = (n + (h % 1 + 1) % 1 * 12) % 12
        return 255 * (l - s * min(l, 1 - l) * max(-1.0, min(min(k - 3, 9 - k), 1.0)))
    }
    return Rgb(channel(0), channel(8), channel(4))
}

/** lava in any colour: hotter is lighter, and leans towards yellow the way fire does */
private fun lavaOf(base: Rgb): List<Rgb> {
    val (h, s, l) = toHsl(base)
    // the short way round to yellow
    val lean = if (s < 0.08) 0.0 else (1 / 6.0 - h + 1.5) % 1 - 0.5
    fun at(turn: Double, light: Double) = fromHsl(h + (lean * 6).coerceIn(-1.0, 1.0) * turn, s, light)
    return listOf(at(-0.02, 0.12), at(-0.01, (l * 0.74).coerceIn(0.32, 0.46)), readable(at(0.02, l.coerceIn(0.56, 0.76)), LAVA_INK, 5.0), at(0.045, 0.88))
}

/** how light each layer of stone is by itself, and how much of the lava shows in it (or, by day, how much is taken away) */
private fun stone(body: Rgb, dark: Boolean, own: Double, share: Double): Rgb {
    fun layer(c: Double) = if (dark) own + c * share else own - (255 - c) * share
    return Rgb(layer(body.r), layer(body.g), layer(body.b))
}

fun accentShades(accent: Accent, dark: Boolean): AccentShades {
    val base = Rgb.of(accent.color)
    val surface = if (dark) Rgb(30.0, 14.0, 14.0) else Rgb(253.0, 248.0, 246.0)
    val lava = accent.heat?.map(Rgb::of) ?: lavaOf(base)
    val body = lava[1]
    val shown = readable(base, surface, 2.6)
    val silver = accent == Accent.Silver
    return AccentShades(
        accent = shown,
        ink = readable(base, surface, if (dark) 4.5 else 5.6),
        lava = lava,
        steel = if (silver) Rgb.of(if (dark) 0x76819B else 0x3C4250) else shown,
        page = if (dark) stone(body, true, 4.0, 0.04) else stone(body, false, 245.0, 0.045),
        pane = if (dark) stone(body, true, 9.0, 0.075) else stone(body, false, 254.0, 0.025),
        control = if (dark) stone(body, true, 21.0, 0.135) else WHITE,
        tile = if (dark) stone(body, true, 12.5, 0.092) else WHITE,
        menu = if (dark) stone(body, true, 15.5, 0.102) else stone(body, false, 255.0, 0.012),
    )
}
