package app.encore.player.core

import kotlinx.serialization.Serializable
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// The edge light: a line of light that runs round the screen while the player shows lyrics. Its colours and its motion are
// the desktop's (`visuals/edgeColors.ts`, `EdgeLight.tsx`) and the iPhone's (`EdgeLight.swift`), rule for rule.

class EdgePreset(val id: String, val title: String, val colours: List<Int>)

val edgePresets = listOf(
    EdgePreset("neon", "Neon", listOf(0xff2fd0, 0x8f3bff, 0xff5c9d)),
    EdgePreset("aurora", "Aurora", listOf(0x00f5c4, 0x00a3ff, 0x8b5cff)),
    EdgePreset("sunset", "Sunset", listOf(0xff8a00, 0xff2d6f, 0xffd23f)),
    EdgePreset("ocean", "Ocean", listOf(0x00d4ff, 0x3a5bff, 0x00ffc8)),
    EdgePreset("ember", "Ember", listOf(0xff4000, 0xff0a54, 0xffb300)),
    EdgePreset("ice", "Ice", listOf(0xe8f6ff, 0x7cc8ff, 0xb9a8ff)),
)

const val EDGE_RAINBOW = "rainbow"
/** the playing cover's colours */
const val EDGE_COVER = "artwork"

@Serializable
data class EdgeLightSettings(
    val on: Boolean = true,
    /** a preset's id, [EDGE_RAINBOW] or [EDGE_COVER] */
    val colours: String = "neon",
    /** 0 to 100; 0 holds still */
    val speed: Int = 50,
    /** 0 to 100 */
    val glow: Int = 50,
    /** swells and flashes with the bass */
    val pulse: Boolean = true,
) {
    val title: String
        get() = when (colours) {
            EDGE_RAINBOW -> "Rainbow"
            EDGE_COVER -> "Match the cover"
            else -> preset.title
        }
    val preset: EdgePreset get() = edgePresets.firstOrNull { it.id == colours } ?: edgePresets.first()
}

/** three colours as nine numbers from 0 to 1, spread round the edge and back to the first, or every colour in turn */
class EdgeLook(val colours: FloatArray, val rainbow: Boolean)

/** [cover] is the playing song's palette, as 0xRRGGBB */
fun edgeLook(settings: EdgeLightSettings, cover: List<Int>): EdgeLook {
    val three = if (settings.colours == EDGE_COVER) forGlow(cover, 3) else settings.preset.colours
    return EdgeLook(FloatArray(9) { (three[it / 3] shr (16 - it % 3 * 8) and 0xff) / 255f }, settings.colours == EDGE_RAINBOW)
}

private val NO_COVER = listOf(0x4c1d95, 0xbe185d, 0x1e3a8a)

/** bright and saturated, for light that glows; a grey cover gives a soft white */
fun forGlow(palette: List<Int>, count: Int): List<Int> {
    val from = palette.ifEmpty { NO_COVER }
    return List(count) { i ->
        val (h, s, _) = toHsl(from[i % from.size])
        if (s < 0.08) fromHsl(h, s, 0.86) else fromHsl(h, max(0.8, s), 0.6)
    }
}

private fun toHsl(colour: Int): Triple<Double, Double, Double> {
    val r = (colour shr 16 and 0xff) / 255.0
    val g = (colour shr 8 and 0xff) / 255.0
    val b = (colour and 0xff) / 255.0
    val high = maxOf(r, g, b)
    val low = minOf(r, g, b)
    val l = (high + low) / 2
    if (high == low) return Triple(0.0, 0.0, l)
    val d = high - low
    val s = if (l > 0.5) d / (2 - high - low) else d / (high + low)
    val h = when (high) {
        r -> (g - b) / d + if (g < b) 6 else 0
        g -> (b - r) / d + 2
        else -> (r - g) / d + 4
    }
    return Triple(h / 6, s, l)
}

private fun fromHsl(h: Double, s: Double, l: Double): Int {
    val q = if (l < 0.5) l * (1 + s) else l + s - l * s
    val p = 2 * l - q
    fun channel(at: Double): Int {
        val t = if (at < 0) at + 1 else if (at > 1) at - 1 else at
        val v = when {
            t < 1.0 / 6 -> p + (q - p) * 6 * t
            t < 1.0 / 2 -> q
            t < 2.0 / 3 -> p + (q - p) * (2.0 / 3 - t) * 6
            else -> p
        }
        return Math.round(v * 255).toInt().coerceIn(0, 255)
    }
    return (channel(h + 1.0 / 3) shl 16) or (channel(h) shl 8) or channel(h - 1.0 / 3)
}

/** its motion, frame by frame: colours glide to new settings, the bass makes it swell, a jump above the recent average is a beat */
class EdgeMotion(look: EdgeLook, glow: Int, still: Boolean) {
    val colours = look.colours.copyOf()
    var glow = glow / 100.0
        private set
    var rainbow = if (look.rainbow) 1.0 else 0.0
        private set
    var level = 1.0
        private set
    var energy = 0.0
        private set
    var kick = 0.0
        private set
    var phase = 0.0
        private set
    /** 0 to 1 as the light first runs out both ways from the top */
    private var reveal = if (still) 1.0 else 0.0
    private var average = 0.0

    /** how far it has run, eased */
    val shown: Double get() = 1 - (1 - reveal).pow(3)

    /** [bass] is 0 to 1; [awake] is whether music is playing. The rates are the desktop's, which draws 60 frames a second */
    fun step(seconds: Double, look: EdgeLook, settings: EdgeLightSettings, bass: Double, awake: Boolean, still: Boolean) {
        val dt = seconds.coerceIn(0.0, 0.05)
        val frames = dt * 60
        fun ease(rate: Double) = 1 - (1 - rate).pow(frames)
        val blend = ease(0.06).toFloat()
        for (i in colours.indices) colours[i] += (look.colours[i] - colours[i]) * blend
        glow += (settings.glow / 100.0 - glow) * ease(0.1)
        rainbow += ((if (look.rainbow) 1 else 0) - rainbow) * ease(0.06)
        level += ((if (awake) 1.0 else 0.5) - level) * ease(0.04)
        val raw = if (settings.pulse && !still) bass else 0.0
        energy += (raw - energy) * ease(0.12)
        average += (raw - average) * ease(0.02)
        kick = max(kick * 0.88.pow(frames), ((raw - average - 0.05) * 5).coerceIn(0.0, 1.0))
        // laps a second: 0 holds still, the middle goes round in about ten seconds
        val pace = if (still || settings.speed <= 0) 0.0 else 0.012 + (settings.speed / 100.0).pow(1.6) * 0.3
        phase = (phase + dt * pace * if (awake) 1 + energy * 0.8 else 0.35) % 1000
        reveal = if (still) 1.0 else min(1.0, reveal + dt / REVEAL)
    }

    private companion object {
        const val REVEAL = 1.3
    }
}
