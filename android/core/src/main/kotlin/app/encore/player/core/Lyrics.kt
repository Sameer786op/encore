package app.encore.player.core

import kotlinx.serialization.Serializable
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

// Time-synced lyrics, the same shapes and LRC rules as the desktop app's `lyrics/lrc.ts`:
// "[01:23.45] a line of lyrics". A line may carry several timestamps (repeated choruses), an
// "[offset:+250]" tag shifts everything, and enhanced LRC's "<01:23.80>" marks time single words.

/** where in a line a timed word starts, and when it's sung */
@Serializable
data class WordTime(/** seconds from the start of the song */ val time: Double, /** characters into the line's text */ val offset: Int)

@Serializable
data class LyricLine(
    /** seconds from the start of the song */
    val time: Double,
    val text: String,
    /** when the line stops being sung, when the source says */
    val end: Double? = null,
    /** word timings, when the source has them */
    val words: List<WordTime>? = null,
)

@Serializable
data class Lyrics(
    /** "youtube" or "lrclib" */
    val source: String,
    val synced: List<LyricLine>? = null,
    val plain: String? = null,
    /** who wrote them down for the source, e.g. "LyricFind" or "Musixmatch" */
    val provider: String? = null,
    /** for a slowed or sped-up edit: the original song these times were stretched from */
    val original: String? = null,
) {
    /** "YouTube Music · LyricFind", for the line under the lyrics */
    val credit: String
        get() {
            val name = when (source) {
                "youtube" -> "YouTube Music"
                "lrclib" -> "LRCLIB"
                else -> source
            }
            return listOfNotNull(name, provider, original?.let { "timed from $it" }).joinToString(" · ")
        }

    /** nothing is sung */
    val instrumental get() = synced?.let(::isInstrumental) == true
}

/** a line that only marks a pause in the singing */
const val INTERLUDE = "♪"

private val LINE_STAMP = Regex("\\[(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?]")
private val WORD_STAMP = Regex("<(\\d{1,3}):(\\d{1,2})(?:[.:](\\d{1,3}))?>")
private val OFFSET = Regex("^\\[offset:\\s*([+-]?\\d+)\\s*]", setOf(RegexOption.IGNORE_CASE, RegexOption.MULTILINE))
private val ONLY_INSTRUMENTAL = Regex("\\(?instrumental\\)?", RegexOption.IGNORE_CASE)

private fun MatchResult.seconds(): Double {
    val (minutes, seconds, fraction) = destructured
    return minutes.toInt() * 60 + seconds.toInt() + (if (fraction.isEmpty()) 0.0 else fraction.toInt() / 10.0.pow(fraction.length))
}

private fun rounded(value: Double): Double = Math.round(max(0.0, value) * 1000) / 1000.0

/**
 * a line's words without their "<mm:ss>" marks, where each timed word starts, and the time of a
 * last mark with nothing after it (when the line ends)
 */
private class SplitLine(body: String) {
    val text: String
    val marks: List<WordTime>
    val end: Double?

    init {
        val stamps = WORD_STAMP.findAll(body).toList()
        val all = StringBuilder(if (stamps.isEmpty()) body else body.substring(0, stamps[0].range.first))
        val found = ArrayList<WordTime>()
        var last: Double? = null
        stamps.forEachIndexed { i, stamp ->
            val piece = body.substring(stamp.range.last + 1, stamps.getOrNull(i + 1)?.range?.first ?: body.length)
            if (piece.isBlank()) {
                if (i == stamps.size - 1) last = stamp.seconds()
            } else {
                found += WordTime(stamp.seconds(), all.length + piece.indexOfFirst { !it.isWhitespace() })
            }
            all.append(piece)
        }
        val front = all.length - all.trimStart().length
        text = all.trim().toString()
        marks = found.map { it.copy(offset = max(0, it.offset - front)) }
        end = last
    }
}

fun parseLrc(text: String): List<LyricLine> {
    val offset = (OFFSET.find(text)?.groupValues?.get(1)?.toDoubleOrNull() ?: 0.0) / 1000
    val lines = ArrayList<LyricLine>()
    for (raw in text.lineSequence()) {
        val stamps = LINE_STAMP.findAll(raw).toList()
        if (stamps.isEmpty()) continue
        val line = SplitLine(raw.replace(LINE_STAMP, ""))
        val first = stamps[0].seconds()
        for (stamp in stamps) {
            // a positive offset means the lyrics come early, so lines move earlier; the word marks
            // are written for the first time the line is sung and move along with each repeat
            val time = stamp.seconds()
            val shift = time - first - offset
            lines += LyricLine(
                time = rounded(time - offset),
                text = line.text.ifEmpty { INTERLUDE },
                end = line.end?.let { rounded(it + shift) },
                words = if (line.marks.isEmpty() || line.text.isEmpty()) null else line.marks.map { WordTime(rounded(it.time + shift), it.offset) },
            )
        }
    }
    lines.sortBy { it.time }
    // drop doubled interlude markers and a leading one at 0:00
    return lines.filterIndexed { i, line -> !(line.text == INTERLUDE && (if (i == 0) line.time == 0.0 else lines[i - 1].text == INTERLUDE)) }
}

/** true when lyrics are only "instrumental" placeholders */
fun isInstrumental(lines: List<LyricLine>): Boolean =
    lines.isNotEmpty() && lines.all { it.text == INTERLUDE || ONLY_INSTRUMENTAL.matches(it.text) }

/** the original's timed lines, each moved to where it falls in an edit [ratio] times as long */
fun stretch(lines: List<LyricLine>, ratio: Double): List<LyricLine> = lines.map { line ->
    LyricLine(rounded(line.time * ratio), line.text, line.end?.let { rounded(it * ratio) }, line.words?.map { WordTime(rounded(it.time * ratio), it.offset) })
}

/**
 * What the lyrics screen shows at each moment. Sources give when each line starts; this works out
 * when its singing ends and where the singing is inside it, so the line can fill in word by word:
 * - with word marks (enhanced LRC) the words light up exactly when they're sung;
 * - otherwise each word gets a share of the line's time by its length, and the line's time is how
 *   long such a line takes to sing, so a line followed by a long break doesn't crawl through it;
 * - breaks get three dots that light up one by one: the source's own "♪" marks, a count-in before
 *   a song that takes a while to start, and any long silence between two lines.
 */
class LyricsTimeline(given: List<LyricLine>, duration: Double = 0.0) {
    /** one word of a line, by its place in the line's characters */
    data class Word(val text: String, val from: Int, val to: Int)

    /** by `time`, this many of the line's characters have been sung */
    internal data class Knot(val time: Double, val chars: Double)

    class Entry internal constructor(
        val id: Int,
        /** the words, or "" for a break */
        val text: String,
        val start: Double,
        /** when the singing of the line, or the break, is over */
        val end: Double,
        val isBreak: Boolean,
        val words: List<Word> = emptyList(),
        /** rising, from (start, 0) to (end, all of them) */
        private val knots: List<Knot> = emptyList(),
    ) {
        /** how far through the line or break [time] is, 0…1 */
        fun progress(time: Double): Double = when {
            end > start -> ((time - start) / (end - start)).coerceIn(0.0, 1.0)
            time >= start -> 1.0
            else -> 0.0
        }

        /** how many of the line's characters have been sung at [time], with fractions */
        fun sung(time: Double): Double {
            if (knots.isEmpty()) return 0.0
            if (time <= knots.first().time) return knots.first().chars
            if (time >= knots.last().time) return knots.last().chars
            var low = 0
            var high = knots.size - 1
            while (high - low > 1) {
                val mid = (low + high) / 2
                if (knots[mid].time <= time) low = mid else high = mid
            }
            val a = knots[low]
            val b = knots[high]
            return if (b.time > a.time) a.chars + (b.chars - a.chars) * (time - a.time) / (b.time - a.time) else b.chars
        }

        /** how much of [word] is sung once [sung] characters are, 0…1 */
        fun fill(word: Word, sung: Double): Double = ((sung - word.from) / max(1, word.to - word.from)).coerceIn(0.0, 1.0)
    }

    val entries: List<Entry>

    init {
        val lines = given.sortedBy { it.time }
        val out = ArrayList<Entry>()
        fun add(text: String, start: Double, end: Double, isBreak: Boolean, words: List<Word> = emptyList(), knots: List<Knot> = emptyList()) {
            out += Entry(out.size, text, start, max(start, end), isBreak, words, knots)
        }
        val firstSung = lines.indexOfFirst { it.text != INTERLUDE }
        lines.forEachIndexed { i, line ->
            val nextStart = lines.getOrNull(i + 1)?.time
            if (line.text == INTERLUDE) {
                val until = nextStart ?: max(duration, line.time)
                if (until - line.time >= SHORTEST_BREAK) add("", line.time, until, isBreak = true)
                return@forEachIndexed
            }
            if (i == firstSung && out.isEmpty() && line.time >= SHORTEST_BREAK) add("", 0.0, line.time, isBreak = true)
            val words = wordsOf(line.text)
            val estimate = singingTime(line.text)
            val room = (nextStart ?: if (duration > line.time) duration else line.time + estimate * 1.6) - line.time
            val span = max(0.2, min(line.end?.let { it - line.time } ?: room, room))
            val knots = ArrayList<Knot>()
            val singing: Double
            val marks = line.words
            if (!marks.isNullOrEmpty() && marks.last().time >= line.time) {
                val lastLetters = words.lastOrNull()?.let { letters(it.text) } ?: 1
                singing = min(max(0.2, line.end?.let { it - line.time } ?: (marks.last().time - line.time + max(0.35, 0.09 * lastLetters))), span)
                val end = line.time + singing
                knots += Knot(line.time, 0.0)
                for (mark in marks) {
                    val previous = knots.last()
                    knots += Knot(min(end, max(previous.time, mark.time)), max(previous.chars, mark.offset.toDouble()))
                }
                knots += Knot(end, line.text.length.toDouble())
            } else {
                // as long as such a line takes to sing, more when there's room, never past the next line
                singing = min(span, max(estimate, min(span * 0.6, estimate * 2.2)))
                estimate(words, line.text.length, line.time, singing, knots)
            }
            add(line.text, line.time, line.time + singing, isBreak = false, words, knots)
            if (nextStart != null && lines[i + 1].text != INTERLUDE && nextStart - (line.time + singing) >= LONG_SILENCE) {
                add("", line.time + singing + 0.4, nextStart, isBreak = true)
            }
        }
        entries = out
    }

    /** the entry showing at [time]: the last one to have started, or -1 before the first */
    fun index(time: Double): Int {
        var low = 0
        var high = entries.size - 1
        var found = -1
        while (low <= high) {
            val mid = (low + high) / 2
            if (entries[mid].start <= time) {
                found = mid
                low = mid + 1
            } else {
                high = mid - 1
            }
        }
        return found
    }

    companion object {
        /** breaks shorter than this aren't shown; the line before stays lit through them */
        const val SHORTEST_BREAK = 4.0
        /** a silence this long between two lines gets dots of its own */
        const val LONG_SILENCE = 7.0

        internal fun letters(text: String): Int = max(1, text.codePoints().filter { Character.isAlphabetic(it) || Character.isDigit(it) }.count().toInt())

        /** about how long a line of this length takes to sing, in seconds */
        internal fun singingTime(text: String): Double = (0.9 + 0.075 * letters(text)).coerceIn(1.2, 9.0)

        private val WORD = Regex("\\S+")

        /** the line's words, split at spaces, with their places in its characters */
        internal fun wordsOf(text: String): List<Word> = WORD.findAll(text).map { Word(it.value, it.range.first, it.range.last + 1) }.toList()

        /** each word's share of the line's time by its letters, plus a little for every word */
        private fun estimate(words: List<Word>, total: Int, start: Double, length: Double, knots: MutableList<Knot>) {
            knots += Knot(start, 0.0)
            val sum = words.sumOf { letters(it.text) + 1.2 }
            var before = 0.0
            for (word in words) {
                if (word.from > 0) knots += Knot(start + length * before / sum, word.from.toDouble())
                before += letters(word.text) + 1.2
            }
            knots += Knot(start + length, total.toDouble())
        }
    }
}
