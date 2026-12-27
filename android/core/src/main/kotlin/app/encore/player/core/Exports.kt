package app.encore.player.core

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import java.io.File
import java.util.zip.ZipFile

// Data exports from other services, read on the phone: the desktop app's `imports/exports/`, rule for
// rule, for the songs and playlists in them. Spotify's "Download your data", Google Takeout's YouTube
// Music playlists, Apple's privacy export, and playlist CSVs from Exportify, TuneMyMusic or Soundiiz.
// Their listening histories aren't read yet: they belong to the monthly highlights.

data class ParsedCollection(val key: String, val name: String, val tracks: List<SourceTrack>, val destination: ImportDestination)

/** what was found in an export, before anything is saved */
data class ParsedExport(val origin: ImportOrigin, val fileName: String, val collections: List<ParsedCollection>, val warnings: List<String> = emptyList())

class UnrecognizedExport(message: String) : Exception(message)

/** one file inside an export; [name] is its path there, always with forward slashes */
class ExportFile(val name: String, private val read: () -> ByteArray) {
    fun text(): String = runCatching { read().decodeToString().removePrefix("\uFEFF") }.getOrDefault("")
    internal fun json(): JsonElement? = runCatching { loose.parseToJsonElement(text()) }.getOrNull()
}

private val INTERESTING = Regex("\\.(json|csv|zip)$", RegexOption.IGNORE_CASE)
private const val MOST_BYTES = 200L * 1024 * 1024
private const val MOST_FILES = 20_000

/**
 * a zip's files worth reading (videos and photos are never opened); zips inside it, which Apple wraps
 * its data in, are unpacked into [temp] and opened too, two deep. Close what [opened] gets once read.
 */
fun exportFiles(zip: File, temp: File, opened: MutableList<ZipFile>, prefix: String = "", depth: Int = 0): List<ExportFile> {
    val archive = ZipFile(zip).also { opened += it }
    val files = ArrayList<ExportFile>()
    for (entry in archive.entries()) {
        if (entry.isDirectory || !INTERESTING.containsMatchIn(entry.name) || entry.size > MOST_BYTES || files.size >= MOST_FILES) continue
        val name = prefix + entry.name.replace('\\', '/')
        if (entry.name.endsWith(".zip", ignoreCase = true)) {
            if (depth >= 2) continue
            val inner = File.createTempFile("inner", ".zip", temp)
            runCatching {
                archive.getInputStream(entry).use { from -> inner.outputStream().use { from.copyTo(it) } }
                files += exportFiles(inner, temp, opened, "$name/", depth + 1)
            }
        } else {
            files += ExportFile(name) { archive.getInputStream(entry).use { it.readBytes() } }
        }
    }
    return files
}

/** whatever export was picked; several services in one zip are merged */
fun readExport(files: List<ExportFile>, fileName: String): ParsedExport {
    val parts = listOfNotNull(parseSpotify(files), parseTakeout(files), parseApple(files)).ifEmpty {
        files.filter { it.name.endsWith(".csv", ignoreCase = true) }.mapNotNull(::parseGenericCsv)
    }
    if (parts.isEmpty()) throw UnrecognizedExport("“$fileName” doesn’t look like a Spotify, Google Takeout or Apple Music export, or a playlist CSV.")
    return ParsedExport(parts[0].origin, fileName, parts.flatMap { it.collections }, parts.flatMap { it.warnings })
}

private class Part(val origin: ImportOrigin, val collections: List<ParsedCollection>, val warnings: List<String> = emptyList())

private fun named(pattern: String) = Regex("(?:^|/)$pattern$", RegexOption.IGNORE_CASE)
private fun baseName(path: String) = path.substringAfterLast('/')

// ---- CSV ----

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes */
fun parseCsv(text: String): List<List<String>> {
    val rows = ArrayList<List<String>>()
    var row = ArrayList<String>()
    val field = StringBuilder()
    var quoted = false
    var i = if (text.startsWith('\uFEFF')) 1 else 0
    fun endField() {
        row.add(field.toString())
        field.clear()
    }
    fun endRow() {
        endField()
        rows += row
        row = ArrayList()
    }
    while (i < text.length) {
        val c = text[i]
        when {
            quoted && c == '"' -> if (text.getOrNull(i + 1) == '"') {
                field.append('"')
                i++
            } else quoted = false
            quoted -> field.append(c)
            c == '"' -> quoted = true
            c == ',' -> endField()
            c == '\n' || c == '\r' -> {
                if (c == '\r' && text.getOrNull(i + 1) == '\n') i++
                endRow()
            }
            else -> field.append(c)
        }
        i++
    }
    if (field.isNotEmpty() || row.isNotEmpty()) endRow()
    return rows.filter { cells -> cells.any { it.isNotBlank() } }
}

private val GAPS = Regex("\\s+")
private fun header(name: String) = name.trim().lowercase().replace(GAPS, " ")

/** rows by lowercased column name; a repeated column keeps its last value, as the desktop does */
fun csvObjects(rows: List<List<String>>): List<Map<String, String>> {
    val names = rows.firstOrNull()?.map(::header) ?: return emptyList()
    return rows.drop(1).map { row -> names.withIndex().associate { (i, name) -> name to (row.getOrNull(i)?.trim() ?: "") } }
}

/** the first value among several possible column names */
private fun Map<String, String>.pick(names: List<String>): String? = names.firstNotNullOfOrNull { this[header(it)]?.ifEmpty { null } }
private fun List<Map<String, String>>.has(names: List<String>): Boolean = firstOrNull()?.let { row -> names.any { header(it) in row } } ?: false

// ---- Spotify: "Download your data" › Account data has YourLibrary.json and PlaylistN.json ----

private val SPOTIFY_LIBRARY = named("YourLibrary\\.json")
private val SPOTIFY_PLAYLISTS = named("Playlist\\d*\\.json")
private val SPOTIFY_HISTORY = named("(?:StreamingHistory(?:_music)?_?\\d*|Streaming_History_Audio_[^/]*)\\.json")

private fun parseSpotify(files: List<ExportFile>): Part? {
    val lists = files.filter { SPOTIFY_PLAYLISTS.containsMatchIn(it.name) }
    val library = files.firstOrNull { SPOTIFY_LIBRARY.containsMatchIn(it.name) }
    if (lists.isEmpty() && library == null && files.none { SPOTIFY_HISTORY.containsMatchIn(it.name) }) return null
    val out = ArrayList<ParsedCollection>()
    val liked = library?.json().dig("tracks").list().mapNotNull { song ->
        val title = song.dig("track").words()
        val artist = song.dig("artist").words()
        if (title == null || artist == null) null else SourceTrack(title, listOf(artist), song.dig("album").words(), externalId = song.dig("uri").words())
    }
    if (liked.isNotEmpty()) out += ParsedCollection("spotify:liked", "Liked Songs", liked, ImportDestination.Liked)
    for (file in lists) file.json().dig("playlists").list().forEachIndexed { i, list ->
        val tracks = list.dig("items").list().mapNotNull { item ->
            val title = item.dig("track", "trackName").words()
            val artist = item.dig("track", "artistName").words()
            // podcast episodes have no track
            if (title == null || artist == null) null else SourceTrack(title, listOf(artist), item.dig("track", "albumName").words(), externalId = item.dig("track", "trackUri").words())
        }
        val name = list.dig("name").words() ?: "Spotify playlist ${i + 1}"
        if (tracks.isNotEmpty()) out += ParsedCollection("spotify:playlist:${file.name}:$i", name, tracks, ImportDestination(name))
    }
    return Part(ImportOrigin.Spotify, out)
}

// ---- Google Takeout: "YouTube and YouTube Music" › playlists/<name>-videos.csv, one video id per row ----

private val TAKEOUT_PLAYLIST = named("playlists/[^/]+\\.csv")
private val TAKEOUT_INDEX = named("playlists/playlists\\.csv")
private val TAKEOUT_LIBRARY = Regex("music[ -]library[ -]songs\\.csv$", RegexOption.IGNORE_CASE)
private val TAKEOUT_HISTORY = named("watch-history\\.(?:json|html?)")
private val VIDEO_ID_HEADER = Regex("video ?id", RegexOption.IGNORE_CASE)
private val PLAYLIST_ENDING = Regex("(?:-videos)?\\.csv$", RegexOption.IGNORE_CASE)

/** a playlist file lists video ids; older exports put a few lines of details above the list */
fun videoIdsFromCsv(text: String): List<String> {
    val rows = parseCsv(text)
    val at = rows.indexOfFirst { VIDEO_ID_HEADER.matches(it.first().trim()) }
    return if (at < 0) emptyList() else rows.drop(at + 1).map { it.first().trim() }.filter { VIDEO_ID.matches(it) }
}

private fun parseTakeout(files: List<ExportFile>): Part? {
    val lists = files.filter { TAKEOUT_PLAYLIST.containsMatchIn(it.name) && !TAKEOUT_INDEX.containsMatchIn(it.name) }
    val library = files.firstOrNull { TAKEOUT_LIBRARY.containsMatchIn(it.name) }
    if (lists.isEmpty() && library == null && files.none { TAKEOUT_HISTORY.containsMatchIn(it.name) }) return null
    val out = ArrayList<ParsedCollection>()
    for (file in lists) {
        val ids = videoIdsFromCsv(file.text())
        if (ids.isEmpty()) continue
        val name = baseName(file.name).replace(PLAYLIST_ENDING, "").trim().ifEmpty { "YouTube playlist" }
        val destination = if (name.equals("liked music", ignoreCase = true)) ImportDestination.Liked else ImportDestination(name)
        out += ParsedCollection("youtube:playlist:${file.name}", name, ids.map { SourceTrack("", videoId = it) }, destination)
    }
    val songs = library?.let { csvObjects(parseCsv(it.text())) }.orEmpty().mapNotNull { row ->
        val title = row.pick(listOf("Song Title", "Title"))
        val videoId = row.pick(listOf("Video ID", "Video Id"))
        if (title == null && videoId == null) null
        else SourceTrack(title ?: "", listOfNotNull(row.pick(listOf("Artist Name 1", "Artist Names", "Artist"))), row.pick(listOf("Album Title", "Album")), videoId = videoId)
    }
    if (songs.isNotEmpty()) out += ParsedCollection("youtube:library", "YouTube Music library", songs, ImportDestination.Liked)
    return Part(ImportOrigin.YouTube, out)
}

// ---- Apple Music: privacy.apple.com › "Apple Media Services information" ----
// It arrives as zips inside a zip. Names have changed between years, so every field is looked up
// under several of them.

private val APPLE_TRACKS = Regex("Apple Music Library Tracks\\.json$", RegexOption.IGNORE_CASE)
private val APPLE_PLAYLISTS = Regex("Apple Music Library Playlists\\.json$", RegexOption.IGNORE_CASE)
private val APPLE_HISTORY = Regex("(?:Play History Daily Tracks|Apple Music Play Activity)\\.csv$", RegexOption.IGNORE_CASE)

private fun JsonElement?.plain(): String = (this as? JsonPrimitive)?.content?.trim()?.removeSuffix(".0") ?: ""

/** looked up under a few possible names, whatever their case; empty values don't count */
private fun JsonElement.field(vararg names: String): JsonElement? {
    val fields = this as? JsonObject ?: return null
    return names.firstNotNullOfOrNull { name -> fields.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value?.takeIf { it is JsonArray || it.plain().let { text -> text.isNotEmpty() && text != "null" } } }
}

private class AppleSong(val id: String, val source: SourceTrack, val loved: Boolean)

private fun appleSong(row: JsonElement): AppleSong? {
    val title = row.field("Title", "Name", "Song Name").plain().ifEmpty { return null }
    val artist = row.field("Artist", "Artist Name", "Album Artist").plain()
    val rating = row.field("Track Like Rating", "Like Rating", "Rating").plain().lowercase()
    val loved = rating == "love" || rating == "liked" ||
        (row.field("Loved", "Is Loved", "Favorite", "Favourite", "Is Favorite") as? JsonPrimitive)?.booleanOrNull == true
    val length = row.field("Track Duration", "Duration", "Track Duration In Milliseconds").millis()?.takeIf { it > 0 }
    return AppleSong(
        row.field("Track Identifier", "Track ID", "Catalog Identifier", "Identifier").plain(),
        SourceTrack(title, listOfNotNull(artist.ifEmpty { null }), row.field("Album", "Album Name").plain().ifEmpty { null }, length),
        loved,
    )
}

private fun parseApple(files: List<ExportFile>): Part? {
    val tracks = files.firstOrNull { APPLE_TRACKS.containsMatchIn(it.name) }
    val lists = files.firstOrNull { APPLE_PLAYLISTS.containsMatchIn(it.name) }
    if (tracks == null && lists == null && files.none { APPLE_HISTORY.containsMatchIn(it.name) }) return null
    val library = tracks?.json().list().mapNotNull(::appleSong)
    val out = ArrayList<ParsedCollection>()
    val loved = library.filter { it.loved }
    if (loved.isNotEmpty()) out += ParsedCollection("apple:loved", "Loved songs", loved.map { it.source }, ImportDestination.Liked)
    if (library.isNotEmpty()) {
        out += ParsedCollection("apple:library", "Apple Music library", library.map { it.source }, if (loved.isEmpty()) ImportDestination.Liked else ImportDestination("Apple Music library"))
    }
    val byId = library.filter { it.id.isNotEmpty() }.asReversed().associate { it.id to it.source }
    lists?.json().list().forEachIndexed { i, list ->
        val songs = (list.field("Playlist Item Identifiers", "Item Identifiers", "Track Identifiers")).list().mapNotNull { byId[it.plain()] }
        val name = list.field("Title", "Name", "Playlist Name").plain().ifEmpty { "Apple Music playlist ${i + 1}" }
        if (songs.isNotEmpty()) out += ParsedCollection("apple:playlist:$i", name, songs, ImportDestination(name))
    }
    val warnings = if (lists != null && library.isEmpty()) listOf("Apple’s playlist file needs the library file next to it to know which songs are in each playlist.") else emptyList()
    return Part(ImportOrigin.Apple, out, warnings)
}

// ---- playlist CSVs ----
// Saved by Exportify, TuneMyMusic, Soundiiz and similar tools. Any CSV with a title and an artist
// column works; a "playlist name" column splits one file into several playlists.

private val TITLES = listOf("Track Name", "Title", "Song", "Song Name", "Name", "Track")
private val ARTISTS = listOf("Artist Name(s)", "Artist Name", "Artist", "Artists", "Artist(s)")
private val ALBUMS = listOf("Album Name", "Album", "Album Title")
private val LENGTHS = listOf("Track Duration (ms)", "Duration (ms)", "duration_ms", "Duration")
private val LISTS = listOf("Playlist Name", "Playlist")
private val VIDEOS = listOf("Video ID", "VideoId", "YouTube ID")
private val LIKED_NAMES = Regex("liked songs|liked|favorites|favourites|loved", RegexOption.IGNORE_CASE)
private val MINUTES = Regex("(\\d+):(\\d{2})")

private fun csvLength(value: String?): Long? {
    if (value == null) return null
    MINUTES.matchEntire(value)?.let { return (it.groupValues[1].toLong() * 60 + it.groupValues[2].toLong()) * 1000 }
    val n = value.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 } ?: return null
    // plain seconds are short numbers; milliseconds are big ones
    return (if (n < 10_000) n * 1000 else n).toLong()
}

private fun parseGenericCsv(file: ExportFile): Part? {
    val rows = csvObjects(parseCsv(file.text()))
    if (!rows.has(TITLES) || !(rows.has(ARTISTS) || rows.has(VIDEOS))) return null
    val fileName = baseName(file.name).replace(Regex("\\.csv$", RegexOption.IGNORE_CASE), "")
    val groups = LinkedHashMap<String, MutableList<SourceTrack>>()
    for (row in rows) {
        val title = row.pick(TITLES)
        val videoId = row.pick(VIDEOS)
        if (title == null && videoId == null) continue
        val credits = row.pick(ARTISTS) ?: ""
        groups.getOrPut(row.pick(LISTS) ?: fileName) { ArrayList() } += SourceTrack(
            title = title ?: "",
            // Exportify joins several artists with commas inside one field
            artists = if (',' in credits) credits.split(',').map { it.trim() }.filter { it.isNotEmpty() } else splitArtists(credits),
            album = row.pick(ALBUMS),
            durationMs = csvLength(row.pick(LENGTHS)),
            videoId = videoId?.takeIf { VIDEO_ID.matches(it) },
            externalId = row.pick(listOf("Track URI", "Spotify - id", "ISRC")),
        )
    }
    val origin = if (rows.has(listOf("Track URI", "Spotify - id", "Spotify ID"))) ImportOrigin.Spotify else ImportOrigin.Csv
    return Part(origin, groups.map { (name, tracks) -> ParsedCollection("csv:${file.name}:$name", name, tracks, if (LIKED_NAMES.matches(name)) ImportDestination.Liked else ImportDestination(name)) })
}
