package app.encore.player

import android.app.Application
import android.content.Context
import android.os.StrictMode
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.content.edit
import androidx.media3.common.util.UnstableApi
import app.encore.player.account.AccountPhase
import app.encore.player.account.GoogleLogin
import app.encore.player.account.Secrets
import app.encore.player.account.YouTubeAccount
import app.encore.player.core.TrackSource
import app.encore.player.data.Imports
import app.encore.player.data.Library
import app.encore.player.data.LocalFiles
import app.encore.player.data.LyricsStore
import app.encore.player.data.MadeForYou
import app.encore.player.data.NewReleases
import app.encore.player.data.PageStore
import app.encore.player.data.SavedStations
import app.encore.player.data.SearchModel
import app.encore.player.data.SongMoods
import app.encore.player.data.SourceCovers
import app.encore.player.data.Updates
import app.encore.player.playback.AudioDataSourceFactory
import app.encore.player.playback.Connectivity
import app.encore.player.playback.Playback
import app.encore.player.playback.PlayerScriptEngine
import app.encore.player.playback.QueueStore
import app.encore.player.playback.Sound
import app.encore.player.sources.Audius
import app.encore.player.sources.Lastfm
import app.encore.player.sources.ListenBrainz
import app.encore.player.sources.ScrobbleVault
import app.encore.player.sources.Scrobbler
import app.encore.player.sources.Stations
import app.encore.player.youtube.AccountAudio
import app.encore.player.youtube.Catalog
import app.encore.player.youtube.InnerTube
import app.encore.player.youtube.LyricsFinder
import app.encore.player.youtube.Streams
import app.encore.player.youtube.TvSignIn
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath
import java.io.File
import java.util.Locale
import java.util.concurrent.TimeUnit

/** everything the app shares, made once */
@UnstableApi
class AppGraph(context: Context) {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    val settings = Settings(context)
    val connectivity = Connectivity(context)
    val innerTube = InnerTube(http, fallbackCountry = { phoneCountry(context) })
    val catalog = Catalog(innerTube)
    private val premiumKept = PremiumKept(context)
    /** whether the connected YouTube Music account has Premium; null until it's known */
    val premium: StateFlow<Boolean?> = premiumKept.known
    private val playerScript = PlayerScriptEngine(context, http)
    private val accountAudio: AccountAudio = AccountAudio(innerTube, http, playerScript, premium.value, token = { youtube.token() }, verdict = premiumKept::keep, note = { Log.i("VysePremium", it) })
    val streams = Streams(innerTube, http, accountAudio)
    val files = LocalFiles(context)
    val audius = Audius(http)
    val stations = Stations(http, country = { phoneCountry(context) })
    val savedStations by lazy { SavedStations(File(context.filesDir, "stations.json")) }
    val audioSources = AudioDataSourceFactory(context, streams, accountAudio, audius, stations, files, connectivity, http)
    val library = Library(File(context.filesDir, "library"))
    val sound = Sound(context, streams, audius, stations, files)
    private val lyricsFinder = LyricsFinder(http, catalog::lyrics, catalog::searchSongs, File(context.filesDir, "lyrics"))
    val lyrics = LyricsStore(context, lyricsFinder)
    private val songMoods = SongMoods(File(context.filesDir, "feed/moods.jsonl"), tags = {
        when (it.source) {
            TrackSource.YouTube -> catalog.songTags(it.sourceId)
            TrackSource.Local -> catalog.sameSong(it)?.let { same -> catalog.songTags(same.sourceId) }.orEmpty()
            else -> emptyList()
        }
    }, words = lyricsFinder::wordCounts)
    val made = MadeForYou(File(context.filesDir, "feed/made.json"), library, songMoods, catalog, connectivity)
    val playback = Playback(QueueStore(File(context.filesDir, "queue.json")), catalog, settings, connectivity, library, audius, stations, files, sound, hasPremium = { streams.hasPremium }) {
        when (it.source) {
            TrackSource.YouTube -> streams.resolve(it.sourceId, settings.youtubeQuality.value)
            TrackSource.Audius -> audius.file(it.sourceId)
            else -> Unit
        }
    }

    init {
        // the player pauses by itself when headphones come out, and YouTube's has to be told
        MainScope().launch { sound.headphones.drop(1).collect { on -> if (!on && playback.official.track != null && settings.pauseOnUnplug.value) playback.pause() } }
    }

    private val secrets = Secrets(context)
    val google = GoogleLogin(context, secrets)

    /** a record of what's played, on ListenBrainz and Last.fm, when they're connected */
    val scrobbler = Scrobbler(
        File(context.filesDir, "scrobbles.json"),
        object : ScrobbleVault {
            override fun read() = secrets.read("scrobbling")
            override fun write(value: String?) = secrets.write("scrobbling", value)
        },
        ListenBrainz(http, BuildConfig.VERSION_NAME), Lastfm(http),
    )
    val updates = Updates(context, http, connectivity)
    val releases = NewReleases(context, File(context.filesDir, "feed/releases.json"), library, catalog, settings, connectivity)

    init {
        library.onStarted = scrobbler::nowPlaying
        library.onHeard = scrobbler::played
        MainScope().launch { connectivity.online.filter { it }.collect { scrobbler.tryAgain() } }
    }

    val youtube: YouTubeAccount = YouTubeAccount(File(context.filesDir, "account"), secrets, TvSignIn(http), innerTube, catalog, library) {
        premiumKept.keep(null)
        accountAudio.signedInChanged()
        streams.forgetAll()
        playerScript.prepare()
    }

    init {
        // YouTube's player script is at hand before the first song through the account needs it
        MainScope().launch {
            youtube.status.first { it.phase == AccountPhase.Connected }
            if (premium.value != false) playerScript.prepare()
        }
    }

    val imports by lazy { Imports(context, http, catalog, library, connectivity) }
    private val importsFolder = File(context.filesDir, "imports")

    /** the bass of what's being heard right now, 0 to 1 */
    fun heardBass(): Double = playback.queue.value.current?.track?.let { sound.bass(it, playback.positionMs()) } ?: 0.0

    /** wakes the imports when there have been any */
    fun goOnImporting() {
        if (importsFolder.exists()) imports
    }

    // made when the screens first need them, so a headphone button starting the player fetches nothing else
    val pages by lazy { PageStore(catalog, audius, stations, connectivity, context.cacheDir) }
    val search by lazy { SearchModel(catalog, audius, stations, connectivity, settings) }

    private fun phoneCountry(context: Context): String {
        val telephony = context.getSystemService(TelephonyManager::class.java)
        val country = telephony?.networkCountryIso?.takeIf { it.length == 2 } ?: telephony?.simCountryIso?.takeIf { it.length == 2 }
        return (country ?: Locale.getDefault().country).uppercase(Locale.ROOT).ifEmpty { "US" }
    }
}

/** whether the connected account has Premium, found out by playing songs; that it gets nothing is only believed for a day */
private class PremiumKept(context: Context) {
    private val prefs = context.getSharedPreferences("premium", Context.MODE_PRIVATE)

    val known = MutableStateFlow(
        when (prefs.getString("account", null)) {
            "yes" -> true
            "nothing" -> if (System.currentTimeMillis() - prefs.getLong("at", 0) < 24 * 60 * 60_000L) false else null
            else -> null
        },
    )

    fun keep(premium: Boolean?) {
        known.value = premium
        prefs.edit { if (premium == null) clear() else putString("account", if (premium) "yes" else "nothing").putLong("at", System.currentTimeMillis()) }
    }
}

@UnstableApi
class VyseApp : Application(), SingletonImageLoader.Factory {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        if (BuildConfig.DEBUG) {
            // test builds log any disk or network work on the main thread, and leaks
            StrictMode.setThreadPolicy(StrictMode.ThreadPolicy.Builder().detectAll().penaltyLog().build())
            StrictMode.setVmPolicy(
                StrictMode.VmPolicy.Builder()
                    .detectLeakedClosableObjects()
                    .detectLeakedSqlLiteObjects()
                    .detectActivityLeaks()
                    .penaltyLog()
                    .build(),
            )
        }
        graph = AppGraph(this)
    }

    // covers are cached on disk and in memory, fetched over the app's one connection pool
    override fun newImageLoader(context: Context): ImageLoader = ImageLoader.Builder(context)
        .components {
            add(SourceCovers(graph.audius, graph.http))
            add(OkHttpNetworkFetcherFactory(callFactory = { graph.http }))
        }
        .memoryCache { MemoryCache.Builder().maxSizePercent(context, 0.2).build() }
        .diskCache { DiskCache.Builder().directory(File(context.cacheDir, "covers").toOkioPath()).maxSizeBytes(200L * 1024 * 1024).build() }
        .crossfade(180)
        .build()
}
