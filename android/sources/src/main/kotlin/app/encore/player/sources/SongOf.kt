package app.encore.player.sources

// The song a radio station says is on. Stations send whatever their player has for a name: file names with the bitrate and the
// website it came from, track numbers, everything in capitals, adverts. This makes a name out of it that reads like one.

private val ENTITIES = mapOf("amp" to "&", "quot" to "\"", "apos" to "'", "lt" to "<", "gt" to ">", "nbsp" to " ")
private val ENTITY = Regex("""&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});""", RegexOption.IGNORE_CASE)

private fun unescape(text: String) = ENTITY.replace(text) { match ->
    val name = match.groupValues[1]
    if (name[0] != '#') return@replace ENTITIES[name.lowercase()] ?: match.value
    val code = if (name[1] == 'x' || name[1] == 'X') name.substring(2).toInt(16) else name.substring(1).toInt()
    if (code in 32..0x10FFFF) String(Character.toChars(code)) else " "
}

/** "(Songsite.com)", "www.hitfm.ua", "on Songworld.org" */
private val SITE = Regex(
    """(?:\b(?:on|at|from|via)\s+)?[(\[]?\b(?:https?://)?(?:www\.)?[\p{L}\d][\p{L}\d-]*\.(?:com|net|org|info|in|co|me|fm|blog|top|site|online|xyz|biz|tv|pk|ua|ru|to|cc|ws|mobi|live|club)\b(?:/\S*)?[)\]]?""",
    RegexOption.IGNORE_CASE,
)
private val FILE = Regex("""\.(?:mp3|m4a|aac|wav|flac|ogg|wma)\b""", RegexOption.IGNORE_CASE)
private val BITRATE = Regex("""[(\[]?\b(?:48|64|96|128|160|190|192|256|320)\s?k(?:bps|b/s)?\b[)\]]?""", RegexOption.IGNORE_CASE)
private val ADVERT = Regex("""\b(?:spot ?block|advert(?:isement)?s?|commercial break|ad ?break|station id|jingle|unknown|untitled)\b""", RegexOption.IGNORE_CASE)
/** the bitrate a file was saved at, left at the end of its name */
private val LEFTOVER = Regex("""[\s_-](?:128|192|320)(?=\s*(?:$|[(\[-]))""")
private val COPY = Regex("""[(\[](?:new|copy|official|\d{1,2})[)\]]""", RegexOption.IGNORE_CASE)
private val EMPTY = Regex("""[(\[]\s*[)\]]""")
/** "041 Dheere Dheere", "03 - Yellow" */
private val NUMBER = Regex("""^\s*(?:0\d{1,2}[\s.)-]+|\d{1,3}\s*[.)-]\s+)(?=\D)""")
/** American stations send a whole record: … - text="Animal" song_spot="M" … */
private val RECORD = Regex("^(.*?)-?\\s*text=\"([^\"]*)\"")
private val BETWEEN = Regex("""\s+[-–—|]+(?:\s+[-–—|]+)*\s+|\s+[-–—|]+\s*$|^\s*[-–—|]+\s+""")
private val EDGES = Regex("""^[\s\-–—|,;:.]+|[\s\-–—|,;:]+$""")
private val CONTROL = Regex("[\\u0000-\\u001f\\u007f\\ufffd]+")
private val SPACES = Regex("""\s+""")
private val WORDS = Regex("""\p{L}{2}""")
private val WORD_START = Regex("""(^|[^\p{L}\p{N}'’])(\p{L})""")

private fun fold(text: String) = text.lowercase().filter { it.isLetterOrDigit() }

/** "JAB BHI KOI KANGANA" as "Jab Bhi Koi Kangana"; short ones may be names, and stay */
private fun calm(text: String): String {
    val letters = text.filter { it.isUpperCase() || it.isLowerCase() }
    if (letters.length < 9 || letters.count { it.isUpperCase() } < letters.length * 0.9) return text
    return WORD_START.replace(text.lowercase()) { it.groupValues[1] + it.groupValues[2].uppercase() }
}

/** the song's name out of what station [station] sent, or null when it isn't one */
fun songOf(sent: String, station: String = ""): String? {
    var text = CONTROL.replace(unescape(sent), " ").trim()
    RECORD.find(text)?.let { text = listOf(it.groupValues[1].trim().removeSuffix("-").trim(), it.groupValues[2]).filter(String::isNotEmpty).joinToString(" - ") }
    if (text.none { it.isWhitespace() } && '+' in text) text = text.replace('+', ' ')
    if (text.none { it.isWhitespace() } || Regex("""_\S*_""").containsMatchIn(text)) text = text.replace('_', ' ')
    if (ADVERT.containsMatchIn(text)) return null
    for (part in listOf(FILE, SITE, BITRATE, LEFTOVER, COPY, EMPTY)) text = part.replace(text, " ")
    text = SPACES.replace(NUMBER.replace(text.replace('_', ' '), ""), " ")
    val mine = fold(station)
    val seen = HashSet<String>()
    val parts = BETWEEN.split(text).map { EDGES.replace(it, "") }.filter { part ->
        val key = fold(part)
        // the station's own name, and the same words twice, say nothing about the song
        key.isNotEmpty() && !(mine.isNotEmpty() && (key == mine || key.length > 5 && key in mine)) && seen.add(key)
    }
    val song = parts.joinToString(" - ", transform = ::calm)
    return if (WORDS.containsMatchIn(song)) song.take(160) else null
}
