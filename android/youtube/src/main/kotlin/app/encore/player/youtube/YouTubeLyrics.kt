package app.encore.player.youtube

import app.encore.player.core.INTERLUDE
import app.encore.player.core.LyricLine
import app.encore.player.core.Lyrics
import kotlinx.serialization.json.JsonElement

// YouTube Music's own lyrics (from LyricFind or Musixmatch). A song's "Lyrics" tab is a page of
// its own; asked for as YouTube Music on iPhone, the page has each line with when it starts and
// ends, the way the app shows them in time. Music videos and some songs only have the words.

/** the browse id of the "Lyrics" tab in the answer to `next` */
internal fun lyricsPageId(next: JsonElement): String? =
    next.findAll("browseEndpoint").firstNotNullOfOrNull { it.at("browseId").str()?.takeIf { id -> id.startsWith("MPLYt") } }

internal fun parseLyricsPage(page: JsonElement): Lyrics? {
    val rows = page.find("timedLyricsData").list()
    if (rows.isNotEmpty()) {
        val provider = lyricsCredit(page.find("sourceMessage").str())
        val texts = rows.map { it.at("lyricLine").str()?.trim() ?: "" }
        val plain = texts.filter { it != INTERLUDE }.joinToString("\n").trim().ifEmpty { null }
        val synced = rows.mapIndexedNotNull { i, row ->
            row.at("cueRange", "startTimeMilliseconds").num()?.let { start ->
                LyricLine(start / 1000, texts[i].ifEmpty { INTERLUDE }, row.at("cueRange", "endTimeMilliseconds").num()?.let { it / 1000 })
            }
        }
        if (synced.size == rows.size && synced.any { it.text != INTERLUDE }) return Lyrics("youtube", synced.sortedBy { it.time }, plain, provider)
        return plain?.let { Lyrics("youtube", null, it, provider) }
    }
    // the page as YouTube Music on the web has it: the words and where they're from
    val shelf = page.find("musicDescriptionShelfRenderer") ?: return null
    val plain = textOf(shelf.at("description")).trim()
    return if (plain.isEmpty()) null else Lyrics("youtube", null, plain, lyricsCredit(textOf(shelf.at("footer"))))
}

/** "Source: LyricFind" -> "LyricFind" */
private fun lyricsCredit(message: String?): String? = message?.replace(Regex("^\\s*source:\\s*", RegexOption.IGNORE_CASE), "")?.trim()?.ifEmpty { null }
