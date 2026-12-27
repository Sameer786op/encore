package app.encore.player

import android.app.Application
import android.content.Context
import android.os.StrictMode
import android.telephony.TelephonyManager
import androidx.media3.common.util.UnstableApi
import app.encore.player.account.GoogleLogin
import app.encore.player.account.Secrets
import app.encore.player.account.YouTubeAccount
import app.encore.player.core.TrackSource
import app.encore.player.data.Imports
import app.encore.player.data.Library
import app.encore.player.data.LyricsStore
import app.encore.player.data.PageStore
import app.encore.player.data.SavedStations
import app.encore.player.data.SearchModel
import app.encore.player.data.SourceCovers
import app.encore.player.playback.AudioDataSourceFactory
import app.encore.player.playback.Connectivity
import app.encore.player.playback.Playback
import app.encore.player.playback.QueueStore
import app.encore.player.playback.Sound
import app.encore.player.sources.Audius
import app.encore.player.sources.Stations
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
import kotlinx.coroutines.flow.drop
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
    val streams = Streams(innerTube, http)
    val audius = Audius(http)
    val stations = Stations(http, country = { phoneCountry(context) })
    val savedStations by lazy { SavedStations(File(context.filesDir, "stations.json")) }
    val audioSources = AudioDataSourceFactory(context, streams, audius, stations, connectivity, http)
    val library = Library(File(context.filesDir, "library"))
    val sound = Sound(context, streams, audius, stations)
    val lyrics = LyricsStore(context, LyricsFinder(http, catalog::lyrics, catalog::searchSongs, File(context.filesDir, "lyrics")))
    val playback = Playback(QueueStore(File(context.filesDir, "queue.json")), catalog, settings, connectivity, library, audius, stations) {
        when (it.source) {
            TrackSource.YouTube -> streams.resolve(it.sourceId, settings.youtubeQuality.value)
            TrackSource.Audius -> audius.file(it.sourceId)
            else -> Unit
        }
    }

    init {
        // the player pauses by itself when headphones come out, and YouTube's has to be told
        MainScope().launch { sound.headphones.drop(1).collect { on -> if (!on && playback.official.track != null) playback.pause() } }
    }

    private val secrets = Secrets(context)
    val google = GoogleLogin(context, secrets)
    val youtube = YouTubeAccount(File(context.filesDir, "account"), secrets, TvSignIn(http), innerTube, catalog, library)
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
