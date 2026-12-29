package app.encore.player.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import app.encore.player.core.BROWSER_USER_AGENT
import app.encore.player.core.ExportFile
import app.encore.player.core.ImportDestination
import app.encore.player.core.ImportJob
import app.encore.player.core.ImportOrigin
import app.encore.player.core.ImportStatus
import app.encore.player.core.LinkContents
import app.encore.player.core.LinkException
import app.encore.player.core.MOST_COPIED
import app.encore.player.core.SourceTrack
import app.encore.player.core.SpotifyKind
import app.encore.player.core.copiedSongs
import app.encore.player.core.songsFromCopies
import app.encore.player.core.spotifyFromEmbed
import app.encore.player.core.MatchCandidate
import app.encore.player.core.ParsedExport
import app.encore.player.core.ParsedLink
import app.encore.player.core.Track
import app.encore.player.core.UnrecognizedExport
import app.encore.player.core.YouTubeKind
import app.encore.player.core.asSource
import app.encore.player.core.exportFiles
import app.encore.player.core.findLink
import app.encore.player.core.fullLinkIn
import app.encore.player.core.isShortLink
import app.encore.player.core.pageAddress
import app.encore.player.core.parseLink
import app.encore.player.core.plural
import app.encore.player.core.readExport
import app.encore.player.core.readPage
import app.encore.player.playback.Connectivity
import app.encore.player.youtube.Catalog
import app.encore.player.youtube.MatchCacheEntry
import app.encore.player.youtube.Matcher
import app.encore.player.youtube.SearchPace
import app.encore.player.youtube.YouTubeException
import app.encore.player.youtube.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.util.zip.ZipFile

/**
 * Bring your music: playlist links and data exports from Spotify, Apple Music and YouTube, matched to
 * YouTube Music three songs at a time, checked by you on the review page, then added to a playlist or to
 * Liked Songs (the desktop's `imports/manager.ts`). Jobs and what was found are kept, so an import goes
 * on after the app was closed and a second one never searches twice for the same song.
 */
class Imports(context: Context, private val http: OkHttpClient, private val catalog: Catalog, private val library: Library, private val connectivity: Connectivity) {
    private val app = context.applicationContext
    private val folder = File(app.filesDir, "imports")
    private val scope = MainScope()
    private val json = Json { ignoreUnknownKeys = true }
    private val ready = CompletableDeferred<Unit>()
    private lateinit var matcher: Matcher
    private val pace = SearchPace()
    private var savedChanges = 0
    private var saving: Job? = null
    private val running = HashMap<String, Job>()

    private val _jobs = MutableStateFlow<List<ImportJob>>(emptyList())
    /** newest first */
    val jobs: StateFlow<List<ImportJob>> = _jobs.asStateFlow()

    private val _busy = MutableStateFlow(false)
    /** reading a link or an export */
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    /** when matching goes on, while YouTube wants a break */
    val pausedUntil: StateFlow<Long?> = pace.pausedUntil

    /** how many minutes everything still to match takes, once it's long enough to say so */
    fun minutesLeft(): Int? = (pace.timeFor(_jobs.value.sumOf { if (it.status == ImportStatus.Matching) it.pending.size else 0 }) / 60_000).toInt().takeIf { it >= 2 }

    private val jobList = ListSerializer(ImportJob.serializer())
    private val matches = MapSerializer(String.serializer(), MatchCacheEntry.serializer())

    init {
        scope.launch {
            val (saved, cache) = withContext(Dispatchers.IO) { (load("jobs.json", jobList) ?: emptyList()) to (load("matches.json", matches) ?: emptyMap()) }
            matcher = Matcher(catalog, cache, pace = pace)
            // YouTube remembers for a while, so the app does too
            val refused = File(folder, "refused")
            if (System.currentTimeMillis() - withContext(Dispatchers.IO) { refused.lastModified() } < REFUSED_MS) pace.startSlowly()
            scope.launch { pace.pausedUntil.collect { if (it != null) withContext(Dispatchers.IO) { runCatching { folder.mkdirs(); refused.writeText("") } } } }
            _jobs.value += saved
            ready.complete(Unit)
            // matching picks up where it stopped
            for (job in saved) if (job.status == ImportStatus.Matching) run(job.id)
        }
    }

    fun job(id: String): ImportJob? = _jobs.value.firstOrNull { it.id == id }

    private suspend fun <T> reading(work: suspend () -> T): T {
        _busy.value = true
        try {
            return work()
        } finally {
            _busy.value = false
        }
    }

    // ---- playlist links ----

    /** reads a shared link and starts matching its songs; the new import's id, or a [LinkException] to show */
    suspend fun importLink(raw: String): String = reading {
        ready.await()
        val songs = copiedSongs(raw)
        if (songs.isNotEmpty()) {
            val contents = copied(songs)
            return@reading start(ImportJob.of(contents.name, ImportOrigin.Spotify, ImportDestination(contents.name), contents.tracks, contents.note, System.currentTimeMillis()))
        }
        var link = findLink(raw)
        if (parseLink(link) == null && isShortLink(link)) link = fullLinkIn(page(link))
        val parsed = parseLink(link) ?: throw LinkException("Paste a link to a Spotify, Apple Music or YouTube playlist or album.")
        val contents = when (parsed) {
            is ParsedLink.YouTube -> youTubeContents(parsed)
            else -> page(pageAddress(parsed)!!).let { html -> withContext(Dispatchers.Default) { readPage(html, parsed) } }
        }
        val youtube = parsed is ParsedLink.YouTube
        if (contents.tracks.isEmpty()) {
            throw LinkException(
                if (youtube) "That playlist looks empty, or it’s private. Set it to Public or Unlisted on YouTube, or connect YouTube Music to bring over your own playlists."
                else "That playlist looks empty, or it isn’t public.",
            )
        }
        val origin = if (youtube) ImportOrigin.YouTube else if (parsed is ParsedLink.Spotify) ImportOrigin.Spotify else ImportOrigin.Apple
        start(ImportJob.of(contents.name, origin, ImportDestination(contents.name), contents.tracks, contents.note, System.currentTimeMillis()))
    }

    /** the songs of a pasted list, a page for each, a few at a time */
    private suspend fun copied(ids: List<String>): LinkContents {
        val wanted = ids.take(MOST_COPIED)
        val found = arrayOfNulls<SourceTrack>(wanted.size)
        val left = ArrayDeque(wanted.indices.toList())
        var refused: LinkException? = null
        coroutineScope {
            repeat(PAGES_AT_ONCE) {
                launch {
                    while (true) {
                        val at = left.removeFirstOrNull() ?: break
                        val address = pageAddress(ParsedLink.Spotify(SpotifyKind.Track, wanted[at]))!!
                        suspend fun read() = page(address).let { withContext(Dispatchers.Default) { spotifyFromEmbed(it, SpotifyKind.Track) } }.tracks.firstOrNull()
                        found[at] = try {
                            read()
                        } catch (e: LinkException) {
                            // one that doesn't come gets a second go
                            delay(1500)
                            try {
                                read()
                            } catch (e: LinkException) {
                                refused = e
                                null
                            }
                        }
                    }
                }
            }
        }
        if (found.all { it == null }) throw refused ?: LinkException("Couldn’t read those songs. Check your connection and try again.")
        return songsFromCopies(found.toList(), ids.size)
    }

    private suspend fun youTubeContents(link: ParsedLink.YouTube): LinkContents {
        fun of(name: String, tracks: List<Track>) = LinkContents(name, tracks.map { it.asSource() })
        return when (link.kind) {
            YouTubeKind.Mix -> throw LinkException("That’s a mix YouTube Music makes as you listen, so it has no fixed list of songs. Save the songs you want to a playlist, then bring that over.")
            YouTubeKind.Liked -> throw LinkException("Liked songs only show to you. Connect YouTube Music and they come over by themselves.")
            else -> try {
                when (link.kind) {
                    YouTubeKind.Album -> catalog.album(link.id).let { of(it.title, it.tracks) }
                    YouTubeKind.Video -> catalog.trackById(link.id).let { of(it.title, listOf(it)) }
                    else -> catalog.playlist(link.id).let { (name, tracks) -> of(name, tracks) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                throw LinkException("YouTube Music couldn’t open that link. Check it’s copied whole, then try again.")
            }
        }
    }

    /** a public web page, read the way a browser asks for it */
    private suspend fun page(address: String): String = try {
        val request = Request.Builder().url(address).header("user-agent", BROWSER_USER_AGENT).header("accept-language", "en-US,en;q=0.9").build()
        http.newCall(request).await().use { response ->
            if (response.code == 404) throw LinkException("That link doesn’t exist anymore, or it’s private.")
            if (!response.isSuccessful) throw LinkException("The page answered with an error (${response.code}). Try again in a minute.")
            withContext(Dispatchers.IO) { response.body.string() }
        }
    } catch (e: IOException) {
        throw LinkException("Couldn’t open that link. Check your connection and try again.")
    } catch (e: IllegalArgumentException) {
        throw LinkException("Paste a link to a Spotify, Apple Music or YouTube playlist or album.")
    }

    // ---- data exports ----

    /** reads an export picked from the phone's files: a zip, or a single file; [UnrecognizedExport] says what's wrong */
    suspend fun open(uri: Uri): ParsedExport = reading {
        withContext(Dispatchers.IO) {
            val name = app.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "That file"
            val room = File(app.cacheDir, "export").apply { deleteRecursively(); mkdirs() }
            val opened = ArrayList<ZipFile>()
            try {
                val file = File(room, "picked")
                (app.contentResolver.openInputStream(uri) ?: throw IOException("nothing there")).use { from -> file.outputStream().use { from.copyTo(it) } }
                val zipped = file.inputStream().use { it.read() == 'P'.code && it.read() == 'K'.code }
                readExport(if (zipped) exportFiles(file, room, opened) else listOf(ExportFile(name) { file.readBytes() }), name)
            } finally {
                opened.forEach { runCatching { it.close() } }
                room.deleteRecursively()
            }
        }
    }

    /** starts an import for each list picked from an export; how many */
    fun bringOver(export: ParsedExport, keys: Set<String>): Int {
        val picked = export.collections.filter { it.key in keys }
        for (list in picked.asReversed()) start(ImportJob.of(list.name, export.origin, list.destination, list.tracks, now = System.currentTimeMillis()))
        return picked.size
    }

    // ---- matching ----

    private fun start(job: ImportJob): String {
        _jobs.value = listOf(job) + _jobs.value
        saveSoon()
        if (job.status == ImportStatus.Matching) run(job.id)
        return job.id
    }

    private fun edit(id: String, change: (ImportJob) -> ImportJob) {
        _jobs.value = _jobs.value.map { if (it.id == id) change(it) else it }
        saveSoon()
    }

    /** matches what's still waiting, three songs at a time; without a connection it waits for one */
    private fun run(id: String) {
        if (running[id]?.isActive == true) return
        running[id] = scope.launch {
            while (true) {
                val todo = ArrayDeque(job(id)?.pending ?: return@launch)
                if (todo.isEmpty()) return@launch
                var offline = false
                coroutineScope {
                    repeat(AT_ONCE) {
                        launch {
                            while (!offline) {
                                val index = todo.removeFirstOrNull() ?: break
                                val source = job(id)?.items?.getOrNull(index)?.source ?: break
                                val found: List<MatchCandidate>? = try {
                                    withContext(Dispatchers.Default) { matcher.candidates(source) }
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (e: YouTubeException) {
                                    null
                                } catch (e: IOException) {
                                    offline = true
                                    break
                                }
                                edit(id) { it.settle(index, found) }
                                delay(PAUSE_MS)
                            }
                        }
                    }
                }
                if (offline) {
                    delay(3000)
                    connectivity.online.first { it }
                }
            }
        }
    }

    // ---- the review page ----

    /** another song for an item, or null to leave it out */
    fun choose(id: String, index: Int, track: Track?) = edit(id) { it.choose(index, track) }

    fun acceptSuggestions(id: String) = edit(id) { it.acceptSuggestions() }

    /** adds the found and checked songs; what was done, for the note */
    fun finish(id: String): String? {
        val job = job(id)?.takeIf { it.status == ImportStatus.Review } ?: return null
        val tracks = job.tracksToAdd
        val name = job.destination.playlist
        if (name == null) {
            library.likeMany(tracks)
            edit(id) { it.copy(status = ImportStatus.Done) }
            return "Added ${plural(tracks.size, "song")} to Liked Songs"
        }
        library.createPlaylist(name, tracks) { made -> edit(id) { it.copy(status = ImportStatus.Done, resultPlaylistId = made.id) } }
        return "Created “$name” with ${plural(tracks.size, "song")}"
    }

    /** stops an import and forgets it */
    fun remove(id: String) {
        running.remove(id)?.cancel()
        _jobs.value = _jobs.value.filter { it.id != id }
        saveSoon()
    }

    // ---- saving ----

    private fun <T> load(name: String, shape: KSerializer<T>): T? {
        val file = File(folder, name)
        return if (!file.exists()) null else runCatching { json.decodeFromString(shape, file.readText()) }.onFailure { Log.e(TAG, "couldn't read $name", it) }.getOrNull()
    }

    private fun <T> write(name: String, shape: KSerializer<T>, value: T) {
        runCatching {
            folder.mkdirs()
            val part = File(folder, "$name.tmp")
            part.writeText(json.encodeToString(shape, value))
            part.renameTo(File(folder, name))
        }.onFailure { Log.e(TAG, "couldn't save $name", it) }
    }

    /** a busy import changes many times a second: write at most every two seconds */
    private fun saveSoon() {
        if (saving?.isActive == true) return
        saving = scope.launch {
            delay(2000)
            ready.await()
            val jobs = _jobs.value
            val fresh = matcher.changes.takeIf { it != savedChanges }
            withContext(Dispatchers.IO) {
                write("jobs.json", jobList, jobs)
                if (fresh != null) write("matches.json", matches, matcher.cache)
            }
            if (fresh != null) savedChanges = fresh
            saving = null
            // changed again while it was being written
            if (_jobs.value !== jobs) saveSoon()
        }
    }

    private companion object {
        const val TAG = "VyseImports"
        const val AT_ONCE = 3
        const val PAGES_AT_ONCE = 4
        const val REFUSED_MS = 60 * 60_000L
        const val PAUSE_MS = 120L
    }
}
