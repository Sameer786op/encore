package app.encore.player.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.log10
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// The sound settings and their maths, after the iPhone app's Sound.swift and the desktop's audio/eq.ts,
// audio/response.ts and player/engine.ts: the 10-band equalizer, speed and reverb, karaoke, volume
// levelling and Pure sound. What the settings do to the music is in SoundChain.kt.

// ---- the equalizer ----

val eqFrequencies: List<Double> = listOf(32.0, 64.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0)
const val EQ_MAX_DB = 12.0
/** about an octave wide, so neighbouring bands blend smoothly */
const val EQ_BAND_Q = 1.1

data class EqPreset(val name: String, val bands: List<Double>)

private fun preset(name: String, vararg bands: Int) = EqPreset(name, bands.map { it.toDouble() })

val eqPresets: List<EqPreset> = listOf(
    preset("Flat", 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
    preset("Bass boost", 6, 5, 4, 2, 0, 0, 0, 0, 0, 0),
    preset("Bass cut", -6, -5, -4, -2, 0, 0, 0, 0, 0, 0),
    preset("Treble boost", 0, 0, 0, 0, 0, 1, 2, 4, 5, 6),
    preset("Vocal", -3, -2, -1, 1, 3, 4, 3, 2, 0, -1),
    preset("Rock", 4, 3, 2, 0, -1, -1, 1, 2, 3, 4),
    preset("Pop", -1, 1, 3, 4, 3, 1, -1, -1, 0, 1),
    preset("Electronic", 5, 4, 1, 0, -2, 1, 0, 1, 4, 5),
    preset("Hip-hop", 5, 4, 2, 3, -1, -1, 1, 0, 2, 3),
    preset("Acoustic", 3, 3, 2, 1, 1, 1, 2, 3, 2, 1),
    preset("Late night", 3, 2, 1, 0, -1, -1, 0, 1, 1, 0),
)

@Serializable
data class EqSettings(
    val enabled: Boolean = false,
    /** a preset's name, or "Custom" once a band is moved by hand */
    val preset: String = "Flat",
    /** gain before the bands, to make room for boosts */
    val preamp: Double = 0.0,
    /** one gain in dB per frequency in eqFrequencies */
    val bands: List<Double> = eqPresets[0].bands,
) {
    /** one band moved by hand */
    fun setting(band: Int, db: Double): EqSettings =
        if (band !in bands.indices) this
        else copy(bands = bands.toMutableList().also { it[band] = clampDb(db) }, preset = "Custom")

    companion object {
        val Flat = EqSettings()

        /** a preset, switched on, its preamp lowered by its biggest boost */
        fun of(preset: EqPreset) = EqSettings(true, preset.name, suggestedPreamp(preset.bands), preset.bands)
    }
}

/** keep any boost from clipping: lower the preamp by the biggest boost */
fun suggestedPreamp(bands: List<Double>): Double = -max(0.0, bands.maxOrNull() ?: 0.0) + 0.0

/** within ±12 dB, in half-dB steps */
fun clampDb(value: Double): Double = (Math.round(value * 2) / 2.0).coerceIn(-EQ_MAX_DB, EQ_MAX_DB)

enum class FilterKind { Peaking, LowShelf, HighShelf, LowPass, HighPass }

/** the lowest band is a shelf under it, the highest a shelf over it, the rest are bells */
fun bandKind(index: Int): FilterKind = when (index) {
    0 -> FilterKind.LowShelf
    eqFrequencies.size - 1 -> FilterKind.HighShelf
    else -> FilterKind.Peaking
}

/** Q for a flat (Butterworth) low or high pass: Web Audio's −3.0103 dB */
val flatQ = 1 / sqrt(2.0)

/**
 * One filter's coefficients, divided through by a0: the Audio EQ Cookbook formulas Web Audio uses,
 * shelves with its fixed slope of 1, so the phone sounds like the desktop.
 */
data class Biquad(val b0: Double, val b1: Double, val b2: Double, val a1: Double, val a2: Double) {
    /** how much the filter lifts or cuts a frequency, in dB */
    fun response(frequency: Double, sampleRate: Double): Double {
        val w = 2 * PI * frequency / sampleRate
        val numRe = b0 + b1 * cos(w) + b2 * cos(2 * w)
        val numIm = -(b1 * sin(w) + b2 * sin(2 * w))
        val denRe = 1 + a1 * cos(w) + a2 * cos(2 * w)
        val denIm = -(a1 * sin(w) + a2 * sin(2 * w))
        return 10 * log10((numRe * numRe + numIm * numIm) / (denRe * denRe + denIm * denIm))
    }

    companion object {
        val Identity = Biquad(1.0, 0.0, 0.0, 0.0, 0.0)

        fun of(kind: FilterKind, frequency: Double, gainDb: Double = 0.0, q: Double, sampleRate: Double): Biquad {
            // a bell or shelf at 0 dB does nothing, exactly
            if (gainDb == 0.0 && kind != FilterKind.LowPass && kind != FilterKind.HighPass) return Identity
            val w0 = 2 * PI * min(frequency, sampleRate * 0.49) / sampleRate
            val cosw = cos(w0)
            val sinw = sin(w0)
            val a = 10.0.pow(gainDb / 40)
            val b0: Double
            val b1: Double
            val b2: Double
            val a0: Double
            val a1: Double
            val a2: Double
            when (kind) {
                FilterKind.Peaking -> {
                    val alpha = sinw / (2 * q)
                    b0 = 1 + alpha * a; b1 = -2 * cosw; b2 = 1 - alpha * a
                    a0 = 1 + alpha / a; a1 = -2 * cosw; a2 = 1 - alpha / a
                }
                FilterKind.LowShelf -> {
                    val sq = 2 * sqrt(a) * (sinw / 2 * sqrt(2.0))
                    b0 = a * (a + 1 - (a - 1) * cosw + sq)
                    b1 = 2 * a * (a - 1 - (a + 1) * cosw)
                    b2 = a * (a + 1 - (a - 1) * cosw - sq)
                    a0 = a + 1 + (a - 1) * cosw + sq
                    a1 = -2 * (a - 1 + (a + 1) * cosw)
                    a2 = a + 1 + (a - 1) * cosw - sq
                }
                FilterKind.HighShelf -> {
                    val sq = 2 * sqrt(a) * (sinw / 2 * sqrt(2.0))
                    b0 = a * (a + 1 + (a - 1) * cosw + sq)
                    b1 = -2 * a * (a - 1 + (a + 1) * cosw)
                    b2 = a * (a + 1 + (a - 1) * cosw - sq)
                    a0 = a + 1 - (a - 1) * cosw + sq
                    a1 = 2 * (a - 1 - (a + 1) * cosw)
                    a2 = a + 1 - (a - 1) * cosw - sq
                }
                FilterKind.LowPass, FilterKind.HighPass -> {
                    val alpha = sinw / (2 * q)
                    val low = kind == FilterKind.LowPass
                    val edge = if (low) 1 - cosw else 1 + cosw
                    b0 = edge / 2; b1 = if (low) edge else -edge; b2 = edge / 2
                    a0 = 1 + alpha; a1 = -2 * cosw; a2 = 1 - alpha
                }
            }
            return Biquad(b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0)
        }
    }
}

/** the equalizer's band filters for a set of gains */
fun eqFilters(bands: List<Double>, sampleRate: Double): List<Biquad> = eqFrequencies.mapIndexed { i, hz ->
    Biquad.of(bandKind(i), hz, bands.getOrElse(i) { 0.0 }, EQ_BAND_Q, sampleRate)
}

/** the whole equalizer's gain in dB at each frequency, for drawing its curve */
fun eqResponse(bands: List<Double>, preamp: Double, frequencies: List<Double>, sampleRate: Double = 48_000.0): List<Double> {
    val filters = eqFilters(bands, sampleRate).filter { it != Biquad.Identity }
    return frequencies.map { f -> preamp + filters.sumOf { it.response(f, sampleRate) } }
}

/** frequencies spaced evenly on a log scale, 20 Hz to 20 kHz */
fun logFrequencies(count: Int): List<Double> = List(count) { 20 * 1000.0.pow(it / max(1, count - 1).toDouble()) }

// ---- levelling ----

/**
 * How many dB to move a song by so everything plays at about the same loudness. YouTube says how
 * much louder than its target a song is: loud songs come down fully, quiet ones up only a little.
 */
fun levellingDb(youtubeLoudnessDb: Double?): Double {
    if (youtubeLoudnessDb == null) return 0.0
    val db = if (youtubeLoudnessDb > 0) -youtubeLoudnessDb else min(-youtubeLoudnessDb, 4.0)
    return (Math.round(db * 10) / 10.0).coerceIn(-15.0, 6.0)
}

fun dbToGain(db: Double): Double = 10.0.pow(db / 20)

// ---- speed, reverb and the rest ----

/**
 * Karaoke's voice: none (a trace, so it doesn't sound hollow), a faint guide to sing along to, or
 * left in full, which is karaoke off.
 */
enum class KaraokeVoice(val title: String, /** how much of the middle of the mix is left */ internal val bleed: Double) {
    None("No voice", 0.06),
    Guide("Guide", 0.3),
    Full("Full voice", 0.06),
}

/** the popular edits people make of songs */
data class SoundPreset(val id: String, val name: String, val speed: Double, val reverb: Double)

val soundPresets: List<SoundPreset> = listOf(
    SoundPreset("normal", "Normal", 1.0, 0.0),
    SoundPreset("slowed", "Slowed + reverb", 0.8, 0.4),
    SoundPreset("spedup", "Sped up", 1.25, 0.0),
    SoundPreset("nightcore", "Nightcore", 1.35, 0.0),
)

val speedRange: ClosedFloatingPointRange<Double> = 0.5..2.0
const val SPEED_STEP = 0.05

/** "1.25×" */
fun formatSpeed(speed: Double): String =
    "%.2f".format(java.util.Locale.ROOT, speed).trimEnd('0').trimEnd('.') + "×"

enum class SpaceMode(val key: String, /** on the choices */ val title: String) {
    Off("off", "Off"),
    Spatial("spatial", "Spatial"),
    Orbit("8d", "8D"),
    Both("both", "Both");

    /** 8D turns, alone or with Spatial Audio, so its speed is a choice */
    val turns get() = this == Orbit || this == Both
}

enum class OrbitSpeed(val key: String, /** for one full turn round the head */ val seconds: Double) {
    Slow("slow", 16.0),
    Medium("medium", 10.0),
    Fast("fast", 6.0);

    val title get() = name
}

data class SpaceSettings(val mode: SpaceMode = SpaceMode.Off, /** how fast 8D goes round */ val speed: OrbitSpeed = OrbitSpeed.Medium) {
    /** "Off", "Spatial Audio", "8D, medium" or "8D + Spatial, medium" */
    val label: String
        get() = when (mode) {
            SpaceMode.Off -> "Off"
            SpaceMode.Spatial -> "Spatial Audio"
            SpaceMode.Orbit -> "8D, ${speed.key}"
            SpaceMode.Both -> "8D + Spatial, ${speed.key}"
        }

    /** what the choice does, for under the choices */
    val note: String
        get() = when (mode) {
            SpaceMode.Off -> "For headphones: songs as if from speakers in a room, going round your head, or both. Each plays as loud as the song itself."
            SpaceMode.Spatial -> "As if from a pair of speakers in a room, instead of inside your head."
            SpaceMode.Orbit -> "The voice and lead go round your head, once every ${speed.seconds.toInt()} seconds."
            SpaceMode.Both -> "The voice and lead go round your head once every ${speed.seconds.toInt()} seconds, in a room of speakers."
        }
}

/** Everything in the sound settings, saved between launches. */
data class SoundSettings(
    val eq: EqSettings = EqSettings.Flat,
    /** playback speed; 1 is normal */
    val speed: Double = 1.0,
    /** the key stays put when the speed changes, instead of rising and falling like a record */
    val keepPitch: Boolean = false,
    /** 0 is dry, 1 is drenched */
    val reverb: Double = 0.0,
    /** play every song at about the same loudness */
    val levelling: Boolean = true,
    /** play songs exactly as they come: the EQ, levelling, speed and reverb step aside (and keep their settings) */
    val pure: Boolean = false,
    /** Spatial Audio and 8D, which stay on with Pure sound */
    val space: SpaceSettings = SpaceSettings(),
) {
    /** speed and reverb left as they come */
    val isNormalSound get() = speed == 1.0 && reverb == 0.0
    /** the speed songs actually play at */
    val playbackSpeed get() = if (pure) 1.0 else speed
    /** which of the edits the speed and reverb make, if any */
    val soundPreset get() = soundPresets.firstOrNull { abs(it.speed - speed) < 0.001 && abs(it.reverb - reverb) < 0.001 }
    /** anything that changes how songs sound, for a lit button */
    val isShaped get() = space.mode != SpaceMode.Off || (!pure && (eq.enabled || !isNormalSound))

    /** in a line: "Equalizer: Rock · 8D, medium", or "As recorded" */
    val summary: String
        get() {
            val parts = ArrayList<String>()
            if (pure) parts += "Pure sound"
            if (space.mode != SpaceMode.Off) parts += space.label
            if (!pure) {
                if (eq.enabled) parts += "Equalizer: ${eq.preset}"
                if (!isNormalSound) parts += soundPreset?.name ?: (if (speed != 1.0) formatSpeed(speed) else "Reverb")
            }
            return parts.joinToString(" · ").ifEmpty { "As recorded" }
        }

    fun toJson(): String = Json.encodeToString(Saved.serializer(), Saved(eq, speed, keepPitch, reverb, levelling, pure, Saved.Space(space.mode.key, space.speed.key)))

    companion object {
        /** settings saved by an older version keep what they had; anything new, unknown or broken starts at its default */
        fun fromJson(text: String?): SoundSettings {
            val base = SoundSettings()
            val o = text?.let { runCatching { Json.parseToJsonElement(it) as? JsonObject }.getOrNull() } ?: return base
            fun number(key: String): Double? = (o[key] as? JsonPrimitive)?.takeIf { !it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
            fun flag(key: String): Boolean? = (o[key] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull
            fun word(from: JsonElement?, key: String): String? = ((from as? JsonObject)?.get(key) as? JsonPrimitive)?.content
            val eq = o["eq"]?.let { runCatching { lenient.decodeFromJsonElement(EqSettings.serializer(), it) }.getOrNull() }
                ?.takeIf { it.bands.size == eqFrequencies.size && it.preamp.isFinite() && it.bands.all(Double::isFinite) }
            return SoundSettings(
                eq = eq ?: base.eq,
                speed = number("speed")?.coerceIn(speedRange) ?: base.speed,
                keepPitch = flag("keepPitch") ?: base.keepPitch,
                reverb = number("reverb")?.coerceIn(0.0, 1.0) ?: base.reverb,
                levelling = flag("levelling") ?: base.levelling,
                pure = flag("pure") ?: base.pure,
                space = SpaceSettings(
                    SpaceMode.entries.firstOrNull { it.key == word(o["space"], "mode") } ?: base.space.mode,
                    OrbitSpeed.entries.firstOrNull { it.key == word(o["space"], "speed") } ?: base.space.speed,
                ),
            )
        }

        private val lenient = Json { ignoreUnknownKeys = true }
    }

    /** the desktop's and the iPhone's names for the same settings */
    @Serializable
    private data class Saved(
        val eq: EqSettings,
        val speed: Double,
        val keepPitch: Boolean,
        val reverb: Double,
        val levelling: Boolean,
        val pure: Boolean,
        val space: Space,
    ) {
        @Serializable
        data class Space(@SerialName("mode") val mode: String, @SerialName("speed") val speed: String)
    }
}

// ---- repeatable randomness ----

/**
 * A small, repeatable random generator: numbers from 0 up to 1, the same ones as the desktop's
 * `seededRandom` for the same seed.
 */
class SeededRandom(seed: String) {
    private var state: Int

    init {
        var h = 1_779_033_703 xor seed.length
        for (unit in seed) {
            h = (h xor unit.code) * 3_432_918_353L.toInt()
            h = (h shl 13) or (h ushr 19)
        }
        state = h
    }

    fun next(): Double {
        state += 0x6D2B79F5
        var t = state
        t = (t xor (t ushr 15)) * (t or 1)
        t = t xor (t + ((t xor (t ushr 7)) * (t or 61)))
        return (t xor (t ushr 14)).toUInt().toDouble() / 4_294_967_296.0
    }
}
