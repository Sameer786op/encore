package app.encore.player.core

// Playlists by mood, by the desktop's rules (`main/feed/moods.ts`): your own songs are grouped by how they feel, not by who
// sings them, and each group becomes a playlist with songs of the same mood you haven't heard.

/** longer than this is a full album or an hour-long mix, not a song */
private const val MAX_TRACK_MS = 12 * 60_000L
private val Track.isSong get() = durationMs == 0L || durationMs <= MAX_TRACK_MS

data class MoodSong(val track: Track, /** null when nothing is known about it yet */ val signs: MoodSigns?, /** how much you play it lately */ val score: Double)

data class MoodGroup(
    /** "sad-hindi" */
    val id: String,
    val mood: Mood,
    /** what most of them have in common, such as "Hindi" */
    val flavour: String?,
    val songs: List<MoodSong>,
) {
    val weight get() = songs.sumOf { it.score }
}

/** fewer songs than this say too little for a playlist */
private const val LEAST_SONGS = 3
/** a mood is split by language when each side has this many, and this much of it */
private const val SPLIT_SONGS = 5
private const val SPLIT_SHARE = 0.28
private const val MOSTLY = 0.65
/** a song's second mood counts for less */
private const val SECOND = 0.6
private val NOT_LETTERS = Regex("[^a-z]+")

/** your songs as groups of one mood each, the moods you play most first */
fun groupByMood(songs: List<MoodSong>): List<MoodGroup> {
    val byMood = LinkedHashMap<Mood, MutableList<MoodSong>>()
    for (song in songs) moodsOf(song.signs ?: continue).forEachIndexed { i, mood ->
        byMood.getOrPut(mood) { mutableListOf() } += song.copy(score = song.score * if (i == 0) 1.0 else SECOND)
    }
    val groups = mutableListOf<MoodGroup>()
    fun add(mood: Mood, flavour: String?, list: List<MoodSong>) {
        if (list.size < LEAST_SONGS) return
        groups += MoodGroup(listOfNotNull(mood.key, flavour).joinToString("-").lowercase().replace(NOT_LETTERS, "-"), mood, flavour, list.sortedByDescending { it.score })
    }
    for ((mood, list) in byMood) {
        val flavours = list.groupBy { flavourOf(it.signs!!.tags) }
        val big = flavours.filterValues { it.size >= SPLIT_SONGS && it.size >= list.size * SPLIT_SHARE }
        val most = flavours.entries.maxBy { it.value.size }
        when {
            big.size > 1 -> for ((flavour, some) in big) add(mood, flavour, some)
            most.key != null && most.value.size >= list.size * MOSTLY -> add(mood, most.key, most.value)
            else -> add(mood, null, list)
        }
    }
    return groups.sortedByDescending { it.weight }
}

/** a song that belongs in a group's playlist: the same mood, and the same language when that's what they share */
fun belongs(signs: MoodSigns, mood: Mood, flavour: String?): Boolean = fitsMood(signs, mood) && (flavour == null || flavourOf(signs.tags) == flavour)

fun titleOf(mood: Mood, flavour: String?): String = when (mood) {
    Mood.Chill -> if (flavour == null) "Chill" else "Chill $flavour"
    Mood.Energy -> if (flavour == null) "Energy" else "$flavour energy"
    Mood.Focus -> if (flavour == null) "Focus" else "$flavour focus"
    Mood.Romance -> if (flavour == null) "Romance" else "$flavour romance"
    Mood.FeelGood -> if (flavour == null) "Feel good" else "Feel-good $flavour"
    Mood.Party -> if (flavour == null) "Party" else "$flavour party"
    Mood.Workout -> if (flavour == null) "Workout" else "$flavour workout"
    Mood.Sad -> if (flavour == null) "Sad songs" else "Sad $flavour songs"
    Mood.Sleep -> if (flavour == null) "Sleep" else "$flavour for sleep"
}

private val ASIDE = Regex("\\s*[(\\[].*$")

/** a song's name without the film it's from and such */
fun shortTitle(title: String): String = title.replace(ASIDE, "").trim().ifEmpty { title }

/** "Tum Hi Ho, Channa Mereya and 28 more" */
fun describePlaylist(tracks: List<Track>): String {
    val names = tracks.map { shortTitle(it.title) }.distinct().take(2)
    val more = tracks.size - names.size
    return if (more > 0) "${names.joinToString(", ")} and $more more" else names.joinToString(" and ")
}

/** songs to start a mood's radios from, a few of the most played of its best ones; the same all day */
fun pickSeeds(songs: List<MoodSong>, random: () -> Double, count: Int = 3): List<Track> = songs.take(10).shuffledBy(random).take(count).map { it.track }

/** the radios taken in turns, one song from each: no repeats, no songs in [heard], nothing longer than a song */
fun inTurns(radios: List<List<Track>>, heard: Set<String>): List<Track> {
    val seen = HashSet(heard)
    val out = mutableListOf<Track>()
    for (i in 0 until (radios.maxOfOrNull { it.size } ?: 0)) for (radio in radios) {
        val track = radio.getOrNull(i) ?: continue
        val key = songKeyOf(track)
        if (!track.isSong || track.id in seen || key in seen) continue
        seen += track.id
        seen += key
        out += track
    }
    return out
}

/** yours and new ones by turns, opening with yours: no repeats, and never the same artist twice in a row while there's another */
fun weave(yours: List<Track>, fresh: List<Track>, random: () -> Double, length: Int = 30): List<Track> {
    val mine = yours.filter { it.isSong }.shuffledBy(random).toMutableList()
    val new = fresh.toMutableList()
    val seen = HashSet<String>()
    val out = mutableListOf<Track>()
    fun take(list: MutableList<Track>, anyone: Boolean = false): Boolean {
        list.removeAll { it.id in seen || songKeyOf(it) in seen }
        val previous = out.lastOrNull()?.artists?.firstOrNull()?.name
        val index = if (anyone) 0 else list.indexOfFirst { it.artists.firstOrNull()?.name != previous || out.isEmpty() }
        if (index !in list.indices) return false
        val track = list.removeAt(index)
        seen += track.id
        seen += songKeyOf(track)
        out += track
        return true
    }
    while (out.size < length) {
        val (first, second) = if (out.size % 2 == 0) mine to new else new to mine
        if (!take(first) && !take(second) && !take(first, anyone = true) && !take(second, anyone = true)) break
    }
    return out
}
