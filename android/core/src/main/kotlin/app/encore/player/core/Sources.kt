package app.encore.player.core

import kotlinx.serialization.Serializable

// The free sources beside YouTube Music, and what can be picked on their pages: the desktop app's `shared/sources.ts`.

/** what YouTube Music's songs are asked for at: the most it offers, or about 128 kbps for less data */
enum class YouTubeQuality { Best, Low }

/** a kind of radio station to pick from; [tag] is what the station directory calls it */
enum class StationKind(val title: String, val tag: String? = null) {
    /** the page puts the country's name here */
    Near("Near you"),
    Finest("320 kbps"),
    Hits("Hits", "top 40"),
    Bollywood("Bollywood", "bollywood"),
    Punjabi("Punjabi", "punjabi"),
    HipHop("Hip-hop", "hip hop"),
    Dance("Dance", "dance"),
    Phonk("Phonk", "phonk"),
    LoFi("Lo-fi", "lofi"),
    Rock("Rock", "rock"),
    Jazz("Jazz", "jazz"),
    Classical("Classical", "classical"),
}

/** the genres on Audius to pick from, as Audius spells them */
val AUDIUS_GENRES = listOf("Phonk", "Electronic", "Hip-Hop/Rap", "Lo-Fi", "House", "Trap", "Drum & Bass", "Dubstep", "Techno", "Pop", "R&B/Soul", "Ambient")

/** a radio station from the directory; it plays as a track of its own */
@Serializable
data class Station(
    val track: Track,
    /** "MP3" or "AAC" */
    val codec: String = "",
    /** what it broadcasts at, or 0 when the directory doesn't know */
    val kbps: Int = 0,
    val country: String? = null,
)

/** what a song or a station really plays at */
data class StreamQuality(
    /** "opus", "mp4a.40.2", "mp3"… */
    val codec: String,
    val kbps: Int,
    /** 0 when it isn't known */
    val sampleRate: Int = 0,
) {
    /** "Opus", "AAC" */
    val codecName: String
        get() = when {
            codec.startsWith("opus") -> "Opus"
            codec == "mp4a.40.5" || codec == "mp4a.40.29" -> "HE-AAC"
            codec.startsWith("mp4a") || codec == "aac" -> "AAC"
            else -> codec.uppercase()
        }

    val kiloHertz: String? get() = if (sampleRate <= 0) null else (if (sampleRate % 1000 == 0) "${sampleRate / 1000}" else "%.1f".format(sampleRate / 1000.0)) + " kHz"

    /** "Opus, 141 kbps, 48 kHz" */
    val described: String get() = listOfNotNull(codecName, if (kbps > 0) "$kbps kbps" else null, kiloHertz).joinToString(", ")
}

/** the song the station that's on says it's playing, and what it really broadcasts at */
data class StationNow(
    /** the station's own id, without "station:" */
    val id: String,
    val song: String? = null,
    val quality: StreamQuality? = null,
)

private val ABOUT_THE_RECORDING = Regex("""[(\[](?:from|feat|ft|with|w/)[^)\]]*[)\]]""", RegexOption.IGNORE_CASE)

/** what to look a radio station's song up with: its words, without what's only about the recording */
fun searchFor(song: String): String = song
    .replace(ABOUT_THE_RECORDING, " ")
    .replace(Regex("""\s+-\s+"""), " ")
    .replace(Regex("[\"“”]"), "")
    .replace(Regex("""\s+"""), " ")
    .trim()

/** a station as it's shown while it plays: when it says which song is on, that song, on that station */
fun Track.asHeard(now: StationNow?): Track =
    if (!isLive || now?.id != sourceId || now.song == null) this else copy(title = now.song, artists = listOf(ArtistRef(name = title)))
