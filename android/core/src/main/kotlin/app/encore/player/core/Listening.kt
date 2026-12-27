package app.encore.player.core

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.min
import kotlin.math.roundToInt

// The numbers worked out from your own plays, by the desktop app's rules (`lib/listeningStats.ts`).
// Days and months are local time, as you'd count them; times are epoch milliseconds.

/** a song started on this phone and how long it was listened to */
@Serializable
data class PlayRecord(val track: Track, val at: Long, val seconds: Double) {
    /** a play that counts: half a minute, or most of a short song */
    val counts: Boolean get() = seconds >= 30 || (track.durationMs > 0 && seconds >= track.durationMs / 1000.0 * 0.5)
}

data class TrackCount(val track: Track, val plays: Int)

fun startOfMonth(now: Long, zone: ZoneId = ZoneId.systemDefault()): Long =
    Instant.ofEpochMilli(now).atZone(zone).toLocalDate().withDayOfMonth(1).atStartOfDay(zone).toInstant().toEpochMilli()

/** what you've heard this month so far */
data class MonthListening(
    val minutes: Int = 0,
    val plays: Int = 0,
    val differentSongs: Int = 0,
    val top: List<TrackCount> = emptyList(),
    /** minutes in each hour of the day */
    val hours: List<Double> = List(24) { 0.0 },
)

fun monthListening(plays: List<PlayRecord>, now: Long, zone: ZoneId = ZoneId.systemDefault(), limit: Int = 5): MonthListening {
    val from = startOfMonth(now, zone)
    val month = plays.filter { it.at in from..now }
    if (month.isEmpty()) return MonthListening()
    val counted = month.filter { it.counts }
    val hours = DoubleArray(24)
    for (play in month) hours[Instant.ofEpochMilli(play.at).atZone(zone).hour] += play.seconds / 60
    return MonthListening(
        minutes = (month.sumOf { it.seconds } / 60).roundToInt(),
        plays = counted.size,
        differentSongs = counted.distinctBy { it.track.id }.size,
        top = countTracks(counted).take(limit),
        hours = hours.toList(),
    )
}

/** songs by how often they were played, the most first; the newest play's details are kept */
private fun countTracks(plays: List<PlayRecord>): List<TrackCount> = plays.groupBy { it.track.id }.values
    .map { TrackCount(it.last().track, it.size) }
    .sortedWith(compareByDescending<TrackCount> { it.plays }.thenBy { it.track.title })

/** the songs you've played more than once in the last 30 days, the most played first */
fun onRepeat(plays: List<PlayRecord>, now: Long, limit: Int = 20): List<Track> {
    val from = now - 30L * 24 * 60 * 60 * 1000
    return countTracks(plays.filter { it.at in from..now && it.counts }).filter { it.plays > 1 }.take(limit).map { it.track }
}

/** heard to the end, near enough: 85% of the song, or all but its last 20 seconds */
fun heardToEnd(seconds: Double, duration: Double): Boolean = duration > 0 && seconds >= min(duration * 0.85, duration - 20)

/** how often a song was heard to the end */
data class FinishRate(val plays: Int, val finished: Int) {
    val rate get() = finished.toDouble() / plays
}

/** from how long each play of a song lasted; null when it was never played */
fun finishRate(seconds: List<Double>, duration: Double): FinishRate? =
    if (seconds.isEmpty() || duration <= 0) null else FinishRate(seconds.size, seconds.count { heardToEnd(it, duration) })

/** calendar days where you are, not 24-hour spans: last night at 11 PM is "Yesterday" this morning */
fun dayLabel(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault(), locale: Locale = Locale.getDefault()): String {
    val day: LocalDate = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
    val days = ChronoUnit.DAYS.between(day, Instant.ofEpochMilli(now).atZone(zone).toLocalDate())
    return when {
        days <= 0 -> "Today"
        days == 1L -> "Yesterday"
        days < 7 -> "$days days ago"
        else -> day.format(DateTimeFormatter.ofPattern("d MMM yyyy", locale))
    }
}

/** plays under the day they were on, in the order given */
fun groupedByDay(plays: List<PlayRecord>, now: Long, zone: ZoneId = ZoneId.systemDefault()): List<Pair<String, List<PlayRecord>>> {
    val groups = mutableListOf<Pair<String, MutableList<PlayRecord>>>()
    for (play in plays) {
        val label = dayLabel(play.at, now, zone)
        if (groups.lastOrNull()?.first == label) groups.last().second += play else groups += label to mutableListOf(play)
    }
    return groups
}

fun plural(count: Int, one: String, many: String = one + "s"): String = "${"%,d".format(count)} ${if (count == 1) one else many}"
