package app.encore.player.data

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.media3.common.util.UnstableApi
import app.encore.player.MainActivity
import app.encore.player.R
import app.encore.player.Settings
import app.encore.player.VyseApp
import app.encore.player.core.ReleaseItem
import app.encore.player.core.SeenRelease
import app.encore.player.core.diffReleases
import app.encore.player.core.mostPlayedArtists
import app.encore.player.core.releaseNotice
import app.encore.player.core.releasesToShow
import app.encore.player.core.sizedArtwork
import app.encore.player.core.uniqueBy
import app.encore.player.playback.Connectivity
import app.encore.player.ui.nav.Route
import app.encore.player.youtube.Catalog
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.io.File
import java.time.LocalDate

private const val TAG = "VyseReleases"
private const val CHANNEL = "releases"

/**
 * New albums and singles from the artists you follow and play most, as on the desktop: YouTube Music's page for each is
 * looked at a few times a day, and what wasn't there before is new. Only while the notifications for it are switched on.
 */
@UnstableApi
class NewReleases(
    private val context: Context, private val file: File, private val library: Library, private val catalog: Catalog, private val settings: Settings, private val connectivity: Connectivity,
) {
    private val scope = MainScope()
    private val json = Json { ignoreUnknownKeys = true }
    private val prefs = context.getSharedPreferences("releases", Context.MODE_PRIVATE)
    private val serializer = ListSerializer(SeenRelease.serializer())
    private var seen: List<SeenRelease> = emptyList()
    private val looking = Mutex()
    private var watching: Job? = null

    private val _shown = MutableStateFlow<List<ReleaseItem>>(emptyList())
    /** what's new first, then this year's from your artists */
    val shown: StateFlow<List<ReleaseItem>> = _shown.asStateFlow()
    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    private val loaded = CompletableDeferred<Unit>()

    init {
        scope.launch {
            if (settings.releaseAlerts.value) load()
            settings.releaseAlerts.flow.collect { on -> if (on) switchedOn() else schedule(false) }
        }
    }

    private suspend fun load() {
        if (loaded.isCompleted) return
        library.awaitLoaded()
        seen = withContext(Dispatchers.IO) { runCatching { json.decodeFromString(serializer, file.readText()) }.getOrDefault(emptyList()) }
        show()
        loaded.complete(Unit)
    }

    private suspend fun switchedOn() {
        load()
        schedule(true)
        // what's out already is learned at once, so the next new thing stands out
        if (seen.isEmpty()) scope.launch { check() }
    }

    // ---- looking ----

    fun appShown() {
        watching?.cancel()
        watching = scope.launch {
            delay(20_000)
            while (true) {
                checkIfDue(HOUR)
                delay(15 * 60_000)
            }
        }
    }

    fun appHidden() {
        watching?.cancel()
        watching = null
    }

    suspend fun checkIfDue(gap: Long) {
        // paid by the megabyte, once a day has to do
        val wait = if (connectivity.unmetered.value) gap else maxOf(gap, 20 * HOUR)
        if (settings.releaseAlerts.value && System.currentTimeMillis() - prefs.getLong("at", 0) !in 0..<wait) check()
    }

    private fun artists() = (library.collections.value.artists.map { it.artist } + mostPlayedArtists(library.plays.value, System.currentTimeMillis(), MOST_PLAYED))
        .filter { it.id.startsWith("UC") }.uniqueBy { it.id }.take(MOST)

    /** looks at each artist's page, one after another, and tells about what wasn't there before */
    suspend fun check() = looking.withLock {
        loaded.await()
        if (!connectivity.isOnline) return@withLock
        _busy.value = true
        val now = System.currentTimeMillis()
        prefs.edit { putLong("at", now) }
        val fresh = ArrayList<SeenRelease>()
        try {
            var missed = 0
            for (artist in artists()) {
                val page = try {
                    catalog.artist(artist.id)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // a few that don't answer are left for next time; when none does, so is the rest
                    if (++missed >= 3) break
                    continue
                }
                missed = 0
                val known = seen.filter { it.artist.id == artist.id }.mapTo(HashSet()) { it.album.id }
                val who = artist.copy(name = page.name.ifEmpty { artist.name }, artwork = page.artwork ?: artist.artwork)
                val found = diffReleases(who, page.albums + page.singles, known, firstLook = known.isEmpty(), now)
                seen = seen + found
                fresh += found.filter { !it.baseline }
                delay(150)
            }
        } finally {
            _busy.value = false
            show()
            save()
        }
        Log.i(TAG, "looked: ${seen.size} releases known, ${fresh.size} new")
        // one that two of your artists made together is told once
        tell(fresh.uniqueBy { it.album.id })
    }

    private fun show() {
        val today = LocalDate.now()
        val rank = artists().withIndex().associate { it.value.id to it.index }
        _shown.value = releasesToShow(seen.filter { it.artist.id in rank }, rank, System.currentTimeMillis(), today.year, today.monthValue)
    }

    private suspend fun save() {
        val text = json.encodeToString(serializer, seen)
        withContext(Dispatchers.IO) {
            runCatching {
                file.parentFile?.mkdirs()
                val part = File(file.path + ".part")
                part.writeText(text)
                if (!part.renameTo(file)) part.delete()
            }.onFailure { Log.w(TAG, "couldn't save", it) }
        }
    }

    // ---- telling ----

    /** Android 13 and later ask before an app may show any */
    val allowed: Boolean
        get() = (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
            context.getSystemService(NotificationManager::class.java).let { it.areNotificationsEnabled() && it.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE }

    private suspend fun tell(items: List<SeenRelease>) {
        val (title, body) = releaseNotice(items) ?: return
        if (!allowed) return
        val first = items.first()
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "New releases", NotificationManager.IMPORTANCE_DEFAULT).apply { description = "New albums and singles from your artists" })
        // one opens the release, several open the list of them
        val page = if (items.size == 1) Route.Album(first.album.id) else Route.Releases
        val open = Intent(context, MainActivity::class.java).setAction(MainActivity.ACTION_OPEN_PAGE).putExtra(MainActivity.PAGE, page.encode()).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notification = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(body)
            .setLargeIcon(cover(first.album.artwork ?: first.artist.artwork))
            .setContentIntent(PendingIntent.getActivity(context, first.album.id.hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .build()
        runCatching { manager.notify(first.album.id.hashCode(), notification) }.onFailure { Log.w(TAG, "couldn't notify", it) }
    }

    private suspend fun cover(url: String?): Bitmap? {
        val request = ImageRequest.Builder(context).data(sizedArtwork(url ?: return null, 300)).allowHardware(false).build()
        return (SingletonImageLoader.get(context).execute(request) as? SuccessResult)?.image?.toBitmap()
    }

    /** Android wakes the app for a look while it isn't open */
    private fun schedule(on: Boolean) {
        val jobs = context.getSystemService(JobScheduler::class.java)
        if (!on) return jobs.cancel(JOB)
        if (jobs.getPendingJob(JOB) != null) return
        jobs.schedule(
            JobInfo.Builder(JOB, ComponentName(context, ReleaseJob::class.java)).setPeriodic(6 * HOUR).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true)
                .setRequiresBatteryNotLow(true).build(),
        )
    }

    companion object {
        const val HOUR = 60L * 60 * 1000
        private const val JOB = 7
        private const val MOST_PLAYED = 20
        /** artists looked at in one go */
        private const val MOST = 60
    }
}

@UnstableApi
class ReleaseJob : JobService() {
    private val scope = MainScope()

    override fun onStartJob(parameters: JobParameters): Boolean {
        scope.launch {
            runCatching { (application as VyseApp).graph.releases.checkIfDue(3 * NewReleases.HOUR) }.onFailure { if (it is CancellationException) throw it }
            jobFinished(parameters, false)
        }
        return true
    }

    override fun onStopJob(parameters: JobParameters): Boolean {
        scope.cancel()
        return false
    }
}
