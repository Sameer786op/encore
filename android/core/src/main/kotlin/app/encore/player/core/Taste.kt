package app.encore.player.core

import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// What you've been listening to, with recent plays counting most, after the desktop's `main/feed/taste.ts`. A play from two
// months ago counts half as much as one today, and a liked song like three plays today.

private const val DAY_MS = 86_400_000.0
private const val HALF_LIFE_DAYS = 60.0
private const val LIKE_WEIGHT = 3.0

data class SongTaste(val key: String, val track: Track, val score: Double, val plays: Int, val lastPlayedAt: Long)

fun recencyWeight(at: Long, now: Long): Double = 0.5.pow(max(0L, now - at) / (HALF_LIFE_DAYS * DAY_MS))

fun songKeyOf(track: Track): String = songKey(track.artists.firstOrNull()?.name.orEmpty(), track.title)

/** your songs, strongest first; stations are never among them */
fun tasteOf(plays: List<PlayRecord>, liked: List<Track>, now: Long): List<SongTaste> {
    val songs = LinkedHashMap<String, SongTaste>()
    fun add(track: Track, weight: Double, played: Long?) {
        if (track.isLive) return
        val key = songKeyOf(track)
        val before = songs[key] ?: SongTaste(key, track, 0.0, 0, 0)
        songs[key] = before.copy(
            score = before.score + weight,
            plays = before.plays + if (played != null) 1 else 0,
            lastPlayedAt = max(before.lastPlayedAt, played ?: 0),
        )
    }
    for (play in plays) if (play.counts) add(play.track, recencyWeight(play.at, now), play.at)
    for (track in liked) add(track, LIKE_WEIGHT, null)
    return songs.values.sortedByDescending { it.score }
}

/** old favourites: played a lot in all, not at all for a few months */
fun forgottenFavourites(taste: List<SongTaste>, now: Long, limit: Int = 16): List<Track> {
    val cutoff = now - (90 * DAY_MS).toLong()
    return taste.filter { it.plays >= 4 && it.lastPlayedAt in 1 until cutoff }.sortedByDescending { it.plays }.take(limit).map { it.track }
}

/** a small, repeatable random generator, so a day's playlists stay the same all day; the desktop's numbers for the same seed */
fun seededRandom(seed: String): () -> Double {
    var h = 1779033703 xor seed.length
    for (c in seed) {
        h = (h xor c.code) * 3432918353L.toInt()
        h = h.rotateLeft(13)
    }
    var state = h
    return {
        state += 0x6d2b79f5
        var t = state
        t = (t xor (t ushr 15)) * (t or 1)
        t = t xor (t + (t xor (t ushr 7)) * (t or 61))
        (t xor (t ushr 14)).toUInt().toDouble() / 4294967296.0
    }
}

fun <T> List<T>.shuffledBy(random: () -> Double): List<T> {
    val out = toMutableList()
    for (i in out.indices.reversed()) {
        if (i == 0) break
        val j = min(i, floor(random() * (i + 1)).toInt())
        out[i] = out[j].also { out[j] = out[i] }
    }
    return out
}
