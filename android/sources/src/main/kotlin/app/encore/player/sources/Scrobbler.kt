package app.encore.player.sources

import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

// Sends what you listen to to ListenBrainz and Last.fm, as the desktop does (`main/scrobble/scrobbler.ts`). Plays wait in a
// file, so nothing is lost without a connection, and what couldn't be sent is tried again later.

enum class ScrobbleService(val title: String) { ListenBrainz("ListenBrainz"), Lastfm("Last.fm") }

data class ServiceStatus(
    /** whose account it is, once connected */
    val user: String? = null,
    /** asking the service, or waiting for the person to allow it on its page */
    val connecting: Boolean = false,
    val problem: String? = null,
)

data class ScrobbleStatus(val listenBrainz: ServiceStatus = ServiceStatus(), val lastfm: ServiceStatus = ServiceStatus(), /** plays not sent yet */ val waiting: Int = 0) {
    operator fun get(service: ScrobbleService) = if (service == ScrobbleService.Lastfm) lastfm else listenBrainz
    val anyConnected get() = listenBrainz.user != null || lastfm.user != null
}

/** how long a song has to be heard to count: half of it, or four minutes; null for one too short to count at all */
fun scrobbleAfter(durationMs: Long): Long? = if (durationMs in 1..30_000) null else if (durationMs <= 0) FOUR_MINUTES else minOf(durationMs / 2, FOUR_MINUTES)
private const val FOUR_MINUTES = 4 * 60_000L

/** where the sign-ins are kept, encrypted */
interface ScrobbleVault {
    fun read(): String?
    fun write(value: String?)
}

class Scrobbler(
    private val file: File,
    private val vault: ScrobbleVault,
    private val listenBrainz: ListenBrainz,
    private val lastfm: Lastfm,
    /** one thing at a time, away from the screen */
    dispatcher: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1),
    private val pollMs: Long = 3_000,
    private val now: () -> Long = System::currentTimeMillis,
) {
    @Serializable
    private data class Kept(val listenBrainz: Token? = null, val lastfm: Session? = null)

    @Serializable
    private data class Token(val token: String, val user: String)

    @Serializable
    private data class Session(val keys: LastfmKeys, val user: String, val key: String)

    @Serializable
    private data class Waiting(val service: ScrobbleService, val play: Scrobble)

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private var kept = Kept()
    private var waiting: List<Waiting> = emptyList()
    private val failures = HashMap<ScrobbleService, Int>()
    private val notBefore = HashMap<ScrobbleService, Long>()
    private var approving: Job? = null
    private var sending: Job? = null
    private var later: Job? = null

    private val _status = MutableStateFlow(ScrobbleStatus())
    val status: StateFlow<ScrobbleStatus> = _status.asStateFlow()

    private val loaded = scope.launch {
        kept = vault.read()?.let { runCatching { loose.decodeFromString(Kept.serializer(), it) }.getOrNull() } ?: Kept()
        waiting = runCatching { loose.decodeFromString(ListSerializer(Waiting.serializer()), file.readText()) }.getOrDefault(emptyList())
        show()
        send()
    }

    private fun user(service: ScrobbleService) = if (service == ScrobbleService.Lastfm) kept.lastfm?.user else kept.listenBrainz?.user

    private fun show(service: ScrobbleService? = null, edit: (ServiceStatus) -> ServiceStatus = { it }) {
        fun of(which: ScrobbleService) = _status.value[which].copy(user = user(which)).let { if (which == service) edit(it) else it }
        _status.value = ScrobbleStatus(of(ScrobbleService.ListenBrainz), of(ScrobbleService.Lastfm), waiting.size)
    }

    private fun run(work: suspend () -> Unit) = scope.launch {
        loaded.join()
        work()
    }

    private fun keep(next: Kept) {
        kept = next
        vault.write(if (next == Kept()) null else loose.encodeToString(Kept.serializer(), next))
    }

    private fun saveWaiting() {
        runCatching {
            file.parentFile?.mkdirs()
            val part = File(file.path + ".part")
            part.writeText(loose.encodeToString(ListSerializer(Waiting.serializer()), waiting))
            Files.move(part.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
    }

    // ---- connecting ----

    fun connectListenBrainz(token: String) = run {
        show(ScrobbleService.ListenBrainz) { it.copy(connecting = true, problem = null) }
        try {
            val user = listenBrainz.whoseToken(token.trim())
            keep(kept.copy(listenBrainz = Token(token.trim(), user)))
            fresh(ScrobbleService.ListenBrainz)
            show(ScrobbleService.ListenBrainz) { it.copy(connecting = false) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            show(ScrobbleService.ListenBrainz) { it.copy(connecting = false, problem = why(e, "ListenBrainz")) }
        }
    }

    /** [open] shows Last.fm's page, where the person lets the app in; [back] returns to the app once they have */
    fun connectLastfm(apiKey: String, secret: String, open: (String) -> Unit, back: () -> Unit) {
        approving?.cancel()
        approving = run {
            show(ScrobbleService.Lastfm) { it.copy(connecting = true, problem = null) }
            try {
                val keys = LastfmKeys(apiKey.trim(), secret.trim())
                val token = lastfm.token(keys)
                open(lastfm.approvalPage(keys, token))
                val until = now() + APPROVAL_MS
                while (true) {
                    delay(pollMs)
                    try {
                        val (user, key) = lastfm.session(keys, token)
                        keep(kept.copy(lastfm = Session(keys, user, key)))
                        fresh(ScrobbleService.Lastfm)
                        show(ScrobbleService.Lastfm) { it.copy(connecting = false) }
                        back()
                        return@run
                    } catch (e: ScrobbleRefused) {
                        // not let in yet: anything else ends it
                        if (e.code != Lastfm.NOT_YET) throw e
                    } catch (e: IOException) {
                        // the phone's connection comes and goes while its browser is in front
                    }
                    if (now() > until) throw ScrobbleRefused("Vyse Music wasn’t approved on Last.fm in time. Try connecting again.")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                show(ScrobbleService.Lastfm) { it.copy(connecting = false, problem = why(e, "Last.fm")) }
            }
        }
    }

    private fun why(e: Exception, name: String) = if (e is IOException) "Couldn’t reach $name. Check your connection and try again." else e.message ?: "$name said no"

    fun cancelLastfm() {
        approving?.cancel()
        approving = null
        run { show(ScrobbleService.Lastfm) { it.copy(connecting = false) } }
    }

    fun disconnect(service: ScrobbleService) = run {
        keep(if (service == ScrobbleService.Lastfm) kept.copy(lastfm = null) else kept.copy(listenBrainz = null))
        waiting = waiting.filter { it.service != service }
        saveWaiting()
        fresh(service)
        show(service) { ServiceStatus() }
    }

    private fun fresh(service: ScrobbleService) {
        failures.remove(service)
        notBefore.remove(service)
    }

    // ---- listening ----

    /** a song started: best effort, never kept for later */
    fun nowPlaying(track: Track) = run {
        if (track.source == TrackSource.Station) return@run
        val play = scrobbleOf(track, now())
        kept.listenBrainz?.let { attempt(ScrobbleService.ListenBrainz) { listenBrainz.submit(it.token, ListenBrainz.NOW, listOf(play)) } }
        kept.lastfm?.let { attempt(ScrobbleService.Lastfm) { lastfm.nowPlaying(it.keys, it.key, play) } }
    }

    private suspend fun attempt(service: ScrobbleService, work: suspend () -> Unit) {
        try {
            work()
        } catch (e: CancellationException) {
            throw e
        } catch (e: ScrobbleRefused) {
            show(service) { it.copy(problem = e.message) }
        } catch (e: Exception) {
            // the play itself is sent later
        }
    }

    /** a song was heard long enough to count */
    fun played(track: Track, startedAt: Long) = run {
        if (track.source == TrackSource.Station) return@run
        val services = ScrobbleService.entries.filter { user(it) != null }
        if (services.isEmpty()) return@run
        val play = scrobbleOf(track, startedAt)
        waiting = (waiting + services.map { Waiting(it, play) }).takeLast(MOST_WAITING)
        saveWaiting()
        show()
        send()
    }

    /** sends whatever is waiting, now that there may be a connection */
    fun tryAgain() = run {
        if (waiting.isEmpty()) return@run
        notBefore.clear()
        send()
    }

    private fun send() {
        if (sending?.isActive == true || waiting.isEmpty()) return
        sending = scope.launch {
            for (service in ScrobbleService.entries) while (sendSome(service)) Unit
            show()
            val next = waiting.map { it.service }.distinct().mapNotNull(notBefore::get).minOrNull() ?: return@launch
            later?.cancel()
            later = scope.launch {
                delay((next - now()).coerceAtLeast(1_000))
                send()
            }
        }
    }

    /** a batch: true when there may be more to send */
    private suspend fun sendSome(service: ScrobbleService): Boolean {
        val batch = waiting.filter { it.service == service }.take(BATCH)
        if (batch.isEmpty() || _status.value[service].problem != null || now() < (notBefore[service] ?: 0)) return false
        val plays = batch.map { it.play }
        try {
            when (service) {
                ScrobbleService.ListenBrainz -> listenBrainz.submit(kept.listenBrainz?.token ?: return false, if (plays.size > 1) "import" else "single", plays)
                ScrobbleService.Lastfm -> kept.lastfm.let { lastfm.scrobble(it?.keys ?: return false, it.key, plays) }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: ScrobbleRefused) {
            // they stay until the person connects again
            show(service) { it.copy(problem = e.message) }
            return false
        } catch (e: Exception) {
            if (e is IOException || e is ScrobbleBusy) {
                val tries = failures.merge(service, 1, Int::plus)!!
                notBefore[service] = now() + RETRY_MINUTES[(tries - 1).coerceAtMost(RETRY_MINUTES.lastIndex)] * 60_000L
                return false
            }
            // the service won't have these plays at all: they're let go of rather than sent forever
        }
        fresh(service)
        waiting = waiting - batch.toSet()
        saveWaiting()
        return true
    }

    private companion object {
        const val BATCH = 50
        /** without a connection for a very long time, the oldest go */
        const val MOST_WAITING = 4000
        const val APPROVAL_MS = 5 * 60_000L
        val RETRY_MINUTES = listOf(1, 5, 30, 120, 360)
    }
}
