package app.encore.player.core

import kotlinx.serialization.Serializable
import java.text.Normalizer
import kotlin.math.max
import kotlin.math.min

// The mood of a song, worked out from the song itself rather than from who listens to it: YouTube Music's own tags for
// it, and how many sad, loving, dancing and fighting words it has. The tags alone put every Hindi ballad in one heap: a
// heartbreak and a wedding song both come as "Romance, Chill, Upbeat".
//
// The desktop's rules (`src/shared/moodOf.ts` and `moodWords.ts`), checked against the same songs: change them there first,
// then run scripts/make-mood-words.mjs.

/** how many of a song's words are telling ones; the words themselves are never kept */
@Serializable
data class WordCounts(val all: Int, val sad: Int = 0, val love: Int = 0, val party: Int = 0, val fight: Int = 0)

@Serializable
data class MoodSigns(
    /** YouTube Music's tuning chips for the song: "Romance", "Downbeat", "Hindi", "2010s"… */
    val tags: List<String>,
    /** null when its words aren't known, or it has none */
    val words: WordCounts? = null,
)

// ---- words ----

private val MARKS = Regex("[\\u0300-\\u036f\\u093c\\u0a3c\\u200c\\u200d']")
private val TWICE = Regex("([a-z])\\1+")
private val WORD = Regex("[\\p{L}\\p{M}']+")
/** the same word over and over says it once, more or less */
private const val MOST_OF_ONE = 5

/** lower case, no accents or nuktas, and letters said twice written once */
fun plainWord(word: String): String =
    Normalizer.normalize(MARKS.replace(Normalizer.normalize(word.lowercase(), Normalizer.Form.NFD), ""), Normalizer.Form.NFC).replace(TWICE, "$1")

private class WordList(text: String) {
    private val whole = HashSet<String>()
    private val starts = ArrayList<String>()

    init {
        for (entry in text.split(Regex("\\s+")).filter { it.isNotEmpty() }) {
            val word = plainWord(entry.replace("*", ""))
            if (entry.endsWith("*")) starts += word else whole += word
        }
    }

    operator fun contains(word: String) = word in whole || starts.any(word::startsWith)
}

private val SAD by lazy { WordList(WORDS_SAD) }
private val LOVE by lazy { WordList(WORDS_LOVE) }
private val PARTY by lazy { WordList(WORDS_PARTY) }
private val FIGHT by lazy { WordList(WORDS_FIGHT) }

fun countWords(lyrics: String): WordCounts {
    val times = LinkedHashMap<String, Int>()
    var all = 0
    for (match in WORD.findAll(lyrics)) {
        val word = plainWord(match.value)
        if (word.isEmpty()) continue
        all++
        times[word] = (times[word] ?: 0) + 1
    }
    fun count(list: WordList) = times.entries.sumOf { (word, n) -> if (word in list) min(n, MOST_OF_ONE) else 0 }
    return WordCounts(all, count(SAD), count(LOVE), count(PARTY), count(FIGHT))
}

// ---- moods ----

/** fewer words than this say little */
private const val ENOUGH_WORDS = 30
/** a mood counts from here on */
private const val LEAST = 1.5
/** a song is in a second mood too when that's nearly as strong */
private const val NEAR = 0.8
/** and fits among songs of a mood that's at least this near its strongest */
private const val FITS = 0.6

internal fun moodScores(signs: MoodSigns): Map<Mood, Double> {
    val tags = signs.tags
    val party = "Party" in tags
    val pump = "Pump-up" in tags
    val work = "Workout" in tags
    val upbeat = "Upbeat" in tags
    val lively = party || pump || work
    val soft = !lively && ("Chill" in tags || "Romance" in tags || "Downbeat" in tags || "Sleep" in tags)
    val s = Mood.entries.associateWithTo(LinkedHashMap()) { 0.0 }
    fun add(mood: Mood, n: Double) {
        s[mood] = s.getValue(mood) + n
    }

    if ("Downbeat" in tags) add(Mood.Sad, 2.6)
    if ("Romance" in tags) add(Mood.Romance, if (lively) 0.7 else 2.2)
    if (party) add(Mood.Party, if ("Focus" in tags) 1.0 else 2.6)
    // nearly everything that pumps is tagged for both, and would be in two groups that are the same: tagged for both it's
    // for a workout, tagged Pump-up alone it's energy
    val both = pump && work
    if (pump) add(Mood.Energy, if (both) 1.8 else 2.8)
    if (work) add(Mood.Workout, if (both) 3.6 else 2.0)
    // most dance songs are tagged as pump-up too: the ones that are upbeat are for a party, the others for getting going
    if (party && pump) add(if (upbeat) Mood.Party else if (both) Mood.Workout else Mood.Energy, 0.9)
    // it hangs on nearly every Hindi song, slow ones too, so it only counts on its own
    if (upbeat) add(Mood.FeelGood, if (soft) 0.3 else if (party) 1.6 else 2.4)
    if ("Chill" in tags) add(Mood.Chill, if (lively) 0.9 else 1.9)
    if ("Focus" in tags) add(Mood.Focus, if (lively) 0.4 else 2.4)
    if ("Sleep" in tags) add(Mood.Sleep, if (lively) 0.0 else 2.6)

    val words = signs.words
    if (words != null && words.all >= ENOUGH_WORDS) {
        fun per100(n: Int) = n.toDouble() / words.all * 100
        val sad = per100(words.sad)
        val love = per100(words.love)
        if (!lively) {
            add(Mood.Sad, min(3.0, sad * 1.2))
            add(Mood.Romance, min(2.0, love * 0.6))
            // a love song about losing it isn't a warm one
            if (sad > love && sad >= 1) s[Mood.Romance] = max(0.0, s.getValue(Mood.Romance) - 1.4)
            if (sad >= 1) s[Mood.FeelGood] = s.getValue(Mood.FeelGood) * 0.5
        }
        add(Mood.Party, min(2.0, per100(words.party) * 0.8))
        if (lively || tags.isEmpty()) add(Mood.Energy, min(1.8, per100(words.fight) * 0.9))
    }
    return s
}

/** the moods a song belongs to, strongest first: one, or two when they're close; none when nothing says */
fun moodsOf(signs: MoodSigns): List<Mood> {
    val ranked = moodScores(signs).entries.filter { it.value >= LEAST }.sortedByDescending { it.value }
    return ranked.filter { it.value >= ranked[0].value * NEAR }.take(2).map { it.key }
}

/** looser than the above: whether a song would sit well among others of a mood */
fun fitsMood(signs: MoodSigns, mood: Mood): Boolean {
    val scores = moodScores(signs)
    val score = scores.getValue(mood)
    return score >= LEAST && score >= scores.values.max() * FITS
}

private val LANGUAGES = setOf(
    "Hindi", "Punjabi", "Tamil", "Telugu", "Malayalam", "Kannada", "Marathi", "Gujarati", "Bengali", "Bhojpuri", "Haryanvi", "Urdu", "Odia", "Assamese", "Rajasthani",
    "English", "Spanish", "Portuguese", "French", "German", "Italian", "Turkish", "Arabic", "Persian", "Russian", "Korean", "Japanese", "Mandarin", "Cantonese", "Thai", "Vietnamese", "Indonesian",
)

/** YouTube Music's name for a scene, and what people call it */
private val SCENES = listOf("Desi hip-hop" to "Desi hip-hop", "Funk carioca" to "Brazilian funk", "K-Pop" to "K-pop")

/** what people would call the kind of song it is before its mood: its language, or a scene of its own */
fun flavourOf(tags: List<String>): String? = SCENES.firstOrNull { it.first in tags }?.second ?: tags.firstOrNull { it in LANGUAGES }
