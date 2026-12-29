package app.encore.player.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import java.time.DayOfWeek
import java.time.LocalDateTime

/**
 * The moods songs are grouped by ([moodsOf] says which a song has) and playlists are made of, as on the desktop
 * (`src/shared/moods.ts`). [code] picks YouTube Music's radio for a song tuned to the mood ("RDAT" + code + video id),
 * and [page] is its Moods & moments page, for when there's no history yet.
 */
@Serializable
enum class Mood(val key: String, val title: String, val code: String, val page: String, /** light to deep */ val colors: List<Long>) {
    @SerialName("chill") Chill("chill", "Chill", "mXv", "Chill", listOf(0xFF9FF3E6, 0xFF3FA7D6, 0xFF5B4BB7)),
    @SerialName("energize") Energy("energize", "Energy", "mYv", "Energize", listOf(0xFFFFE27A, 0xFFFF7A3D, 0xFFE5265E)),
    @SerialName("focus") Focus("focus", "Focus", "mav", "Focus", listOf(0xFFC9F7A6, 0xFF38B98A, 0xFF1D5F73)),
    @SerialName("warm") Romance("warm", "Romance", "mdv", "Romance", listOf(0xFFFFD6A0, 0xFFFF8A7A, 0xFFC2416F)),
    @SerialName("feel-good") FeelGood("feel-good", "Feel good", "mbv", "Feel good", listOf(0xFFFFF3A3, 0xFFFFC14D, 0xFFFF6F91)),
    @SerialName("party") Party("party", "Party", "mev", "Party", listOf(0xFFFFA6F0, 0xFFD63BD6, 0xFF5A2BD9)),
    @SerialName("workout") Workout("workout", "Workout", "mZv", "Workout", listOf(0xFFFFCF6B, 0xFFFF4B2B, 0xFF9C1C3C)),
    @SerialName("sad") Sad("sad", "Sad", "mcv", "Sad", listOf(0xFFB9C9E8, 0xFF5A73B0, 0xFF27305E)),
    @SerialName("sleep") Sleep("sleep", "Sleep", "mfv", "Sleep", listOf(0xFFC3B8FF, 0xFF5D5FD6, 0xFF1C1F5C));

    companion object {
        fun of(key: String): Mood? = entries.firstOrNull { it.key == key }
    }
}

/** moods people reach for at this time of day, by how many places they move up */
private fun suited(hour: Int, weekend: Boolean): Map<Mood, Int> = when (hour) {
    in 5..10 -> mapOf(Mood.FeelGood to 3, Mood.Focus to 2, Mood.Workout to 2, Mood.Energy to 1)
    in 11..16 -> mapOf(Mood.Focus to 2, Mood.Energy to 1, Mood.FeelGood to 1)
    in 17..21 -> mapOf(Mood.Party to if (weekend) 4 else 2, Mood.Romance to 2, Mood.Chill to 1)
    else -> mapOf(Mood.Sleep to 4, Mood.Chill to 3, Mood.Sad to 2, Mood.Romance to 1)
}

/** playlists with the ones that suit the time of day further ahead; otherwise in the order they came */
fun forNow(playlists: List<MadePlaylist>, now: LocalDateTime): List<MadePlaylist> {
    val up = suited(now.hour, now.dayOfWeek == DayOfWeek.FRIDAY || now.dayOfWeek == DayOfWeek.SATURDAY)
    return playlists.withIndex().sortedWith(compareBy({ it.index - (it.value.mood?.let(up::get) ?: 0) }, { it.index })).map { it.value }
}

/** a playlist made for you: songs of one mood, or songs new to you */
@Serializable
data class MadePlaylist(
    val id: String,
    val title: String,
    /** "Tum Hi Ho, Channa Mereya and 28 more" */
    val description: String,
    val tracks: List<Track>,
    val mood: Mood? = null,
)
