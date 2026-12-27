package app.encore.player.core

import java.text.Normalizer
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

// Telling whether two song descriptions are the same song: the desktop app's `matching/text.ts` and
// the iPhone's Text.swift, rule for rule, so a song is matched the same way on every device.

private const val APOSTROPHES = "'‘’ʼ`´"

private fun isWordPart(point: Int): Boolean = Character.isAlphabetic(point) || when (Character.getType(point).toByte()) {
    Character.DECIMAL_DIGIT_NUMBER, Character.LETTER_NUMBER, Character.OTHER_NUMBER -> true
    else -> false
}

/** lowercase, no accents, no punctuation, single spaces */
fun fold(value: String): String {
    val text = Normalizer.normalize(value, Normalizer.Form.NFKD).lowercase(Locale.ROOT)
    val out = StringBuilder(text.length)
    var i = 0
    while (i < text.length) {
        val point = text.codePointAt(i)
        i += Character.charCount(point)
        when (Character.getType(point).toByte()) {
            Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> continue
        }
        when {
            point == '&'.code -> out.append(" and ")
            point < 0x10000 && point.toChar() in APOSTROPHES -> Unit
            isWordPart(point) -> out.appendCodePoint(point)
            else -> out.append(' ')
        }
    }
    return out.toString().words()
}

private val SPACES = Regex("\\s+")

/** single spaces, none at the ends */
private fun String.words(): String = trim().replace(SPACES, " ")

private val FEATURE_BRACKETS = Regex("[(\\[]\\s*(?:feat\\.?|ft\\.?|featuring|with)\\s[^)\\]]*[)\\]]", RegexOption.IGNORE_CASE)
private val FEATURE_TRAILING = Regex("\\s(?:feat\\.?|ft\\.?|featuring)\\s.*$", RegexOption.IGNORE_CASE)
private val FEATURE_WORD = Regex("^\\s*(?:feat\\.?|ft\\.?|featuring|with)\\s+", RegexOption.IGNORE_CASE)

/** "(feat. X)", "[ft X]", "(with X)" and a trailing " feat. X" left out */
fun stripFeatures(title: String): String = title.replace(FEATURE_BRACKETS, " ").replace(FEATURE_TRAILING, " ").words()

/** the artists a title credits: "Danza Kuduro (feat. Don Omar)" -> ["Don Omar"] */
fun featuredIn(title: String): List<String> {
    val credits = FEATURE_BRACKETS.findAll(title).map { it.value.drop(1).dropLast(1) }.toMutableList()
    FEATURE_TRAILING.find(title.replace(FEATURE_BRACKETS, " "))?.let { credits += it.value }
    return credits.flatMap { splitArtists(it.replace(FEATURE_WORD, "")) }
}

/**
 * what video titles add round the song's name: "(Official Video)", "[Lyrics]", "(Audio)"; only
 * brackets of nothing but these words go, so "(8D Audio)" or "(Slowed + Reverb)" still say what it is
 */
private val VIDEO_NOISE = Regex(
    "\\s*[(\\[]\\s*(?:(?:official|music|lyrics?|lyrical|video|audio|visuali[sz]er|hd|hq|4k|full|song|mv|m/v)[\\s:,-]*)+[)\\]]",
    RegexOption.IGNORE_CASE,
)
private val AFTER_BAR = Regex("\\s[|｜].*$")
private val DASHED = Regex("^(.+?)\\s[-–—]\\s(.+)$")

data class TitleReading(val title: String, val artists: List<String>)

/**
 * The ways a music video's title can name its song, best guess first: "Drake - Hotline Bling
 * (Official Audio)" on the "Drake Media" channel is Hotline Bling by Drake, but "Kesariya - Arijit
 * Singh" puts the song first.
 */
fun videoReadings(title: String, channel: List<String>): List<TitleReading> {
    val clean = title.replace(VIDEO_NOISE, " ").replace(AFTER_BAR, "").words().ifEmpty { title }
    val dash = DASHED.find(clean) ?: return listOf(TitleReading(stripFeatures(clean), channel + featuredIn(clean)))
    val (left, right) = dash.destructured
    return listOf(
        TitleReading(stripFeatures(right), splitArtists(left) + featuredIn(right)),
        TitleReading(stripFeatures(left), splitArtists(stripFeatures(right)) + featuredIn(right) + featuredIn(left)),
        TitleReading(stripFeatures(clean), channel),
    )
}

private val BRACKETS = Regex("\\s*[(\\[{][^)\\]}]*[)\\]}]")
private val AFTER_DASH = Regex("\\s[-–—]\\s.*$")

/** the name of the song itself, folded: no features, no bracketed or dashed suffixes */
fun coreTitle(title: String): String {
    val withoutFeatures = stripFeatures(title)
    // "Song - Remastered 2011" / "Song - From the movie X"
    return fold(withoutFeatures.replace(BRACKETS, " ").replace(AFTER_DASH, ""))
        .ifEmpty { fold(withoutFeatures) }
        .ifEmpty { fold(title) }
}

private val TOPIC = Regex("\\s*-\\s*topic$", RegexOption.IGNORE_CASE)
private val VEVO = Regex("vevo$", RegexOption.IGNORE_CASE)
private val OFFICIAL = Regex("\\s+official$", RegexOption.IGNORE_CASE)

/** YouTube channels named "Artist - Topic" or "ArtistVEVO" are the artist */
fun cleanArtistName(name: String): String = name.replace(TOPIC, "").replace(VEVO, "").replace(OFFICIAL, "").trim()

private val BETWEEN_ARTISTS = Regex(
    "\\s*(?:,|;|\\s&\\s|\\sand\\s|\\sx\\s|\\s×\\s|\\sfeat\\.?\\s|\\sft\\.?\\s|\\sfeaturing\\s|\\svs\\.?\\s|\\swith\\s)\\s*",
    RegexOption.IGNORE_CASE,
)

/** "A, B & C" / "A feat. B" / "A x B" -> ["A", "B", "C"] */
fun splitArtists(value: String): List<String> = value.split(BETWEEN_ARTISTS).map { it.trim() }.filter { it.isNotEmpty() }

/** Sørensen–Dice similarity of character pairs, 0…1 */
fun dice(a: String, b: String): Double {
    if (a == b) return 1.0
    if (a.length < 2 || b.length < 2) return 0.0
    val pairs = HashMap<String, Int>()
    for (i in 0 until a.length - 1) pairs.merge(a.substring(i, i + 2), 1, Int::plus)
    var overlap = 0
    for (i in 0 until b.length - 1) {
        val pair = b.substring(i, i + 2)
        val count = pairs[pair] ?: 0
        if (count > 0) {
            overlap++
            pairs[pair] = count - 1
        }
    }
    return 2.0 * overlap / (a.length - 1 + b.length - 1)
}

/** how much of the smaller word set appears in the larger one, 0…1 */
fun tokenContainment(a: String, b: String): Double {
    val x = a.split(' ').filter { it.isNotEmpty() }.toSet()
    val y = b.split(' ').filter { it.isNotEmpty() }.toSet()
    if (x.isEmpty() || y.isEmpty()) return 0.0
    val (small, large) = if (x.size <= y.size) x to y else y to x
    return small.count { it in large }.toDouble() / small.size
}

/** how alike two folded names are, 0…1 */
fun similarity(a: String, b: String): Double {
    if (a.isEmpty() || b.isEmpty()) return 0.0
    if (a == b) return 1.0
    // containment alone would call "love" and "love story" identical, so damp it by length
    val lengths = min(a.length, b.length).toDouble() / max(a.length, b.length)
    return max(dice(a, b), tokenContainment(a, b) * (0.6 + 0.4 * lengths))
}

// ---- edits: slowed, sped up, nightcore (the desktop's lyrics/lyrics.ts) ----

enum class SongEdit { Slowed, SpedUp }

private val SLOWED = Regex("\\bslowed\\b|\\bdaycore\\b", RegexOption.IGNORE_CASE)
private val SPED_UP = Regex("\\bsped[\\s-]?up\\b|\\bspeed[\\s-]?up\\b|\\bnightcore\\b", RegexOption.IGNORE_CASE)
/** words that describe the edit, not the song */
private val EDIT_WORDS = Regex(
    "\\b(?:ultra|super|extra|very|slowed(?:\\s+down)?|sped[\\s-]?up|speed[\\s-]?up|nightcore|daycore|reverb|bass\\s*boosted|tiktok\\s+version|best\\s+part(?:\\s+only)?(?:\\s+version)?|version|edit|remix)\\b|[+&]",
    RegexOption.IGNORE_CASE,
)
private val DASH_OR_BAR = Regex("\\s[-–—|]\\s")

/** whether the title says the recording is an edit of another, played slower or faster */
fun editOf(title: String): SongEdit? = when {
    SLOWED.containsMatchIn(title) -> SongEdit.Slowed
    SPED_UP.containsMatchIn(title) -> SongEdit.SpedUp
    else -> null
}

/** the original song's name to look for, from an edit's title: the bit after a dash first ("Artist - Song") */
fun originalTitles(title: String): List<String> {
    val plain = stripFeatures(title).replace(BRACKETS, " ").replace(EDIT_WORDS, " ").words()
    val parts = plain.split(DASH_OR_BAR).map { it.trim() }.filter { it.length > 1 }
    return (if (parts.size > 1) listOf(parts.last(), parts.first()) else listOf(plain)).filter { fold(it).length > 1 }.distinct()
}

/** how much longer the edit is than an original of [originalSeconds], if that fits the kind of edit */
fun editRatio(edit: SongEdit, editSeconds: Double, originalSeconds: Double): Double? {
    if (editSeconds <= 0 || originalSeconds <= 0) return null
    val ratio = editSeconds / originalSeconds
    return ratio.takeIf { if (edit == SongEdit.Slowed) it in 1.03..1.75 else it in 0.5..0.97 }
}
