package app.encore.player.account

import android.util.Log
import app.encore.player.data.Library
import app.encore.player.youtube.AccountLibrary
import app.encore.player.youtube.Catalog
import app.encore.player.youtube.DeviceAnswer
import app.encore.player.youtube.InnerTube
import app.encore.player.youtube.SignedOutException
import app.encore.player.youtube.TvClient
import app.encore.player.youtube.TvSignIn
import app.encore.player.youtube.TvTokens
import app.encore.player.youtube.YouTubeException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

// YouTube Music, connected the way the desktop and the iPhone do it: Google's TV sign-in, approved on
// Google's own page, then your playlists and Liked Music are kept as copies in your library, read again
// every 15 minutes and when you come back to the app. The sign-in stays on this phone, encrypted;
// disconnecting only forgets it here.

/** one of the account's playlists, with whether it's copied into the library */
@Serializable
data class AccountListing(val remoteId: String, val name: String, val liked: Boolean, val on: Boolean = true)

sealed interface AccountPhase {
    data object SignedOut : AccountPhase
    /** getting a code from Google */
    data object Starting : AccountPhase
    /** waiting for you to allow it on Google's page, whose link carries the code */
    data class Waiting(val code: String, val link: String) : AccountPhase
    data object Connected : AccountPhase
}

data class AccountStatus(
    val phase: AccountPhase = AccountPhase.SignedOut,
    val name: String? = null,
    val syncing: Boolean = false,
    val lastSync: Long? = null,
    val problem: String? = null,
    val playlists: List<AccountListing> = emptyList(),
)

/** keeps the access token fresh; Google gives one for an hour */
private class TokenKeeper(private val secrets: Secrets, private val signIn: TvSignIn) {
    private val lock = Mutex()
    private var tokens: TvTokens? = null
    private var loaded = false

    suspend fun set(fresh: TvTokens?) = lock.withLock { keep(fresh) }

    private suspend fun keep(fresh: TvTokens?) {
        tokens = fresh
        loaded = true
        withContext(Dispatchers.IO) { secrets.write(NAME, fresh?.let { Json.encodeToString(TvTokens.serializer(), it) }) }
    }

    suspend fun token(): String = lock.withLock {
        if (!loaded) {
            tokens = withContext(Dispatchers.IO) { secrets.read(NAME)?.let { runCatching { Json.decodeFromString(TvTokens.serializer(), it) }.getOrNull() } }
            loaded = true
        }
        val current = tokens ?: throw SignedOutException("not connected")
        if (current.expiresAt - System.currentTimeMillis() > 60_000) return current.accessToken
        return signIn.refresh(current).also { keep(it) }.accessToken
    }

    private companion object {
        const val NAME = "youtube-tv"
    }
}

class YouTubeAccount(
    private val folder: File, secrets: Secrets, private val signIn: TvSignIn, api: InnerTube, private val catalog: Catalog, private val library: Library,
    /** another account was connected, or none is any more */
    private val changed: () -> Unit = {},
) {
    /** what's kept between runs, beside the sign-in itself */
    @Serializable
    private data class Kept(
        val connected: Boolean = false,
        val name: String? = null,
        val lastSync: Long? = null,
        val lists: List<AccountListing> = emptyList(),
        /** each account playlist's copy, by its YouTube id */
        val mirrors: Map<String, Mirror> = emptyMap(),
        /** artists already looked up for following, by lower-case name */
        val followSeen: Set<String> = emptySet(),
    )

    @Serializable
    private data class Mirror(val playlistId: String, val version: String)

    private val scope = MainScope()
    private val file = File(folder, "account.json")
    private val json = Json { ignoreUnknownKeys = true }
    private val keeper = TokenKeeper(secrets, signIn)
    private val reader = AccountLibrary(api) { keeper.token() }
    private val ready = CompletableDeferred<Unit>()
    @Volatile private var kept = Kept()

    private val _status = MutableStateFlow(AccountStatus())
    val status: StateFlow<AccountStatus> = _status.asStateFlow()

    private var connecting: Job? = null
    private var syncing: Job? = null
    private var syncAgain = false
    private var watching: Job? = null

    init {
        scope.launch {
            kept = withContext(Dispatchers.IO) { runCatching { json.decodeFromString(Kept.serializer(), file.readText()) }.getOrNull() } ?: Kept()
            show { it.copy(phase = if (kept.connected) AccountPhase.Connected else AccountPhase.SignedOut) }
            ready.complete(Unit)
        }
    }

    /** a fresh access token for playing songs through the account, or null when none is connected; from any thread */
    suspend fun token(): String? {
        ready.await()
        return if (kept.connected) keeper.token() else null
    }

    private val connected get() = _status.value.phase == AccountPhase.Connected

    private fun show(edit: (AccountStatus) -> AccountStatus = { it }) {
        _status.value = edit(_status.value.copy(name = kept.name, lastSync = kept.lastSync, playlists = kept.lists))
    }

    private fun save() {
        val text = json.encodeToString(Kept.serializer(), kept)
        scope.launch(Dispatchers.IO) {
            synchronized(file) {
                val part = File(folder, "account.json.tmp")
                runCatching {
                    folder.mkdirs()
                    part.writeText(text)
                    part.renameTo(file)
                }.onFailure { Log.e(TAG, "couldn't save the account", it) }
            }
        }
    }

    // ---- connecting ----

    /**
     * asks Google for a code, and another when one runs out; [open] shows Google's page the first time, and
     * [back] returns to the app once it's allowed there
     */
    fun connect(open: (String) -> Unit, back: () -> Unit) {
        if (connecting?.isActive == true || connected) return
        show { it.copy(phase = AccountPhase.Starting, problem = null) }
        connecting = scope.launch {
            try {
                val client = signIn.client()
                var first = true
                while (!approved(client, open.takeIf { first }, back)) first = false
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "connecting: ${e.message?.lineSequence()?.firstOrNull()}")
                show { it.copy(phase = AccountPhase.SignedOut, problem = "Couldn’t reach Google. Check your connection and try again.") }
            }
        }
    }

    /** one code: true when it's settled, false when it ran out */
    private suspend fun approved(client: TvClient, open: ((String) -> Unit)?, back: () -> Unit): Boolean {
        val code = signIn.deviceCode(client)
        show { it.copy(phase = AccountPhase.Waiting(code.userCode, code.link)) }
        open?.invoke(code.link)
        val until = System.currentTimeMillis() + code.expiresInMs
        var wait = code.intervalMs
        while (System.currentTimeMillis() < until) {
            delay(wait)
            when (val answer = signIn.poll(client, code)) {
                DeviceAnswer.Pending -> Unit
                DeviceAnswer.SlowDown -> wait += 5000
                DeviceAnswer.Expired -> return false
                DeviceAnswer.Refused -> {
                    show { it.copy(phase = AccountPhase.SignedOut, problem = "The sign-in was turned down. Connect again when you’re ready.") }
                    return true
                }
                is DeviceAnswer.SignedIn -> {
                    keeper.set(answer.tokens)
                    kept = kept.copy(connected = true, name = runCatching { reader.whoAmI() }.getOrNull())
                    save()
                    show { it.copy(phase = AccountPhase.Connected) }
                    changed()
                    back()
                    sync()
                    return true
                }
            }
        }
        return false
    }

    fun cancelConnect() {
        connecting?.cancel()
        connecting = null
        if (!connected) show { it.copy(phase = AccountPhase.SignedOut) }
    }

    /**
     * forgets the sign-in on this phone (Google lists it as a TV until you remove it there); the copies
     * stay as your own playlists, or go
     */
    fun disconnect(keepPlaylists: Boolean) {
        cancelConnect()
        syncing?.cancel()
        syncing = null
        syncAgain = false
        val ids = kept.mirrors.values.map { it.playlistId }
        if (keepPlaylists) library.detachPlaylists(ids) else library.deletePlaylists(ids)
        kept = Kept()
        save()
        _status.value = AccountStatus()
        changed()
        scope.launch { keeper.set(null) }
    }

    // ---- keeping the copies up to date ----

    /** the app came on screen: read again when the last read is old, and every so often while it stays */
    fun appShown() {
        watching?.cancel()
        watching = scope.launch {
            ready.await()
            while (true) {
                if (connected && System.currentTimeMillis() - (kept.lastSync ?: 0) >= SYNC_EVERY_MS) sync()
                delay(60_000)
            }
        }
    }

    fun appHidden() {
        watching?.cancel()
        watching = null
    }

    /** a playlist's copy, on or off; off takes it out of the library */
    fun setPlaylist(remoteId: String, on: Boolean) {
        kept = kept.copy(lists = kept.lists.map { if (it.remoteId == remoteId) it.copy(on = on) else it })
        if (!on) kept.mirrors[remoteId]?.let { copy ->
            library.deletePlaylists(listOf(copy.playlistId))
            kept = kept.copy(mirrors = kept.mirrors - remoteId)
        }
        save()
        show()
        // a playlist switched back on comes over now
        if (on) sync()
    }

    /** whether a playlist in the library is this account's copy, and of which playlist */
    fun remoteIdOf(playlistId: String): String? = kept.mirrors.entries.firstOrNull { it.value.playlistId == playlistId }?.key

    /** one read at a time; asked again while reading, it reads once more after */
    fun sync() {
        if (!connected) return
        if (syncing?.isActive == true) {
            syncAgain = true
            return
        }
        syncing = scope.launch {
            do {
                syncAgain = false
                show { it.copy(syncing = true) }
                val liked = try {
                    read()
                } finally {
                    show { it.copy(syncing = false) }
                }
                // the playlists are in: the artists follow quietly, or wait when there's another read to do
                if (liked.isNotEmpty()) follow(liked)
            } while (syncAgain && connected)
        }
    }

    /** brings the copies up to date; the artists of the liked songs, in lower case, or none when it didn't work */
    private suspend fun read(): Set<String> {
        try {
            library.awaitLoaded()
            val lists = reader.playlists()
            val likedArtists = HashSet<String>()
            // nothing at all is a hiccup, not an empty account: keep the copies
            if (lists.isNotEmpty()) {
                val before = kept.lists.associateBy { it.remoteId }
                // the newest stands first in the library, so they get times that keep YouTube's own order
                val started = System.currentTimeMillis()
                kept = kept.copy(lists = lists.map { AccountListing(it.remoteId, if (it.liked) LIKED_NAME else it.name, it.liked, before[it.remoteId]?.on ?: true) })
                show()
                for ((i, list) in lists.withIndex()) {
                    // switched off, before or while reading
                    if (kept.lists.none { it.remoteId == list.remoteId && it.on }) continue
                    val copy = kept.mirrors[list.remoteId]
                    val here = copy?.let { library.collections.value.playlist(it.playlistId) }
                    val songs = if (here != null && copy.version == list.version) here.tracks else reader.songs(list).also { songs ->
                        if (kept.lists.none { it.remoteId == list.remoteId && it.on }) return@also
                        val id = library.mirrorPlaylist(copy?.playlistId, if (list.liked) LIKED_NAME else list.name, songs, SYNCED_LABEL, at = started - i)
                        kept = kept.copy(mirrors = kept.mirrors + (list.remoteId to Mirror(id, list.version)))
                        save()
                    }
                    if (list.liked) songs.flatMapTo(likedArtists) { song -> song.artists.map { it.name.lowercase() } }
                }
                // playlists deleted on YouTube go here too
                val gone = kept.mirrors.keys - lists.mapTo(HashSet()) { it.remoteId }
                library.deletePlaylists(gone.mapNotNull { kept.mirrors[it]?.playlistId })
                kept = kept.copy(mirrors = kept.mirrors - gone)
            }
            kept = kept.copy(lastSync = System.currentTimeMillis())
            show { it.copy(problem = null) }
            save()
            return likedArtists
        } catch (e: CancellationException) {
            throw e
        } catch (e: SignedOutException) {
            kept = kept.copy(connected = false)
            save()
            keeper.set(null)
            changed()
            show { it.copy(phase = AccountPhase.SignedOut, problem = "Your YouTube Music sign-in has ended. Connect again to keep your playlists up to date.") }
        } catch (e: Exception) {
            Log.w(TAG, "reading the account: ${e.message?.lineSequence()?.firstOrNull()}")
            // try again in five minutes rather than in fifteen
            kept = kept.copy(lastSync = System.currentTimeMillis() - SYNC_EVERY_MS + 5 * 60_000)
            show { it.copy(problem = "Couldn’t reach YouTube Music. Vyse Music tries again in a few minutes.") }
        }
        return emptySet()
    }

    /** follows artists you subscribe to whose songs you like, a few lookups at a time */
    private suspend fun follow(likedArtists: Set<String>) {
        val channels = try {
            reader.channels()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // no answer now: the next read tries again
            return
        }
        val fresh = channels.filter { it.lowercase() in likedArtists && it.lowercase() !in kept.followSeen }.take(FOLLOW_LOOKUPS)
        for (name in fresh) {
            if (syncAgain) break
            // a lookup that failed is tried again with the next read
            val found = try {
                catalog.searchArtists(name)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (e is YouTubeException && e.wantsBreak) break else continue
            }
            val artist = found.firstOrNull { it.name.equals(name, ignoreCase = true) }
            kept = kept.copy(followSeen = kept.followSeen + name.lowercase())
            if (artist != null && !library.collections.value.isFollowing(artist.id)) library.setFollowing(artist, true)
        }
        if (fresh.isNotEmpty()) save()
    }

    companion object {
        const val SYNCED_LABEL = "YouTube Music"
        const val LIKED_NAME = "Liked on YouTube Music"
        private const val TAG = "VyseAccount"
        private const val SYNC_EVERY_MS = 15 * 60_000L
        private const val FOLLOW_LOOKUPS = 30
    }
}
