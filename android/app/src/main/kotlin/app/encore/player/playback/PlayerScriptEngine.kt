package app.encore.player.playback

import android.content.Context
import android.util.Log
import androidx.javascriptengine.IsolateStartupParameters
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import app.encore.player.youtube.NChallenge
import app.encore.player.youtube.PlayerScript
import app.encore.player.youtube.YouTubeException
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import java.io.File
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * YouTube's player script, run for Premium sound (youtube/PlayerScript.kt) in Android's own sandbox for JavaScript: a
 * process apart, with no network and nothing of the app's in it. Reading a new version of the script takes some seconds, so
 * it's done once per version and what it cuts out is kept; the version is checked again every six hours. The sandbox is
 * closed when it hasn't been needed for a while.
 */
class PlayerScriptEngine(context: Context, private val http: OkHttpClient) : NChallenge {
    @Serializable
    private data class Saved(val id: String, val timestamp: Int, val script: String)

    /** what nsig.js answers */
    @Serializable
    private data class Read(val found: Boolean = false, val timestamp: Int = 0, val script: String = "")

    private val app = context.applicationContext
    private val file = File(app.filesDir, "account/player-script.json")
    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** one script at a time is made ready, and one question asked */
    private val loading = Mutex()
    private val asking = Mutex()
    @Volatile private var ready: Saved? = null
    @Volatile private var checkedAt = 0L
    private var checking: Job? = null

    private var sandbox: JavaScriptSandbox? = null
    private var solver: JavaScriptIsolate? = null
    /** the version of the script [solver] holds */
    private var solves: String? = null
    private var closing: Job? = null

    /** has the script at hand before the first song needs it */
    fun prepare() {
        scope.launch { timestamp() }
    }

    override suspend fun timestamp(): Int? {
        // what was read before will do until the live version has been looked at
        if (ready == null) loading.withLock {
            if (ready == null) ready = withContext(Dispatchers.IO) { runCatching { json.decodeFromString(Saved.serializer(), file.readText()) }.getOrNull() }
        }
        val check = check()
        // it goes on by itself when whoever asked can't wait any longer
        if (ready == null) check?.join()
        return ready?.timestamp
    }

    /** looks for a new version when it's time to */
    private fun check(): Job? = synchronized(this) {
        checking?.takeIf { it.isActive } ?: if (System.currentTimeMillis() - checkedAt < RECHECK_MS) null else scope.launch { loading.withLock { load() } }.also { checking = it }
    }

    /** looks which version is live, and reads it when it's a new one */
    private suspend fun load() {
        try {
            val id = PlayerScript.currentId(http)
            if (ready?.id != id) {
                if (!JavaScriptSandbox.isSupported()) throw YouTubeException("this phone's web view has no sandbox")
                val source = PlayerScript.source(http, id)
                val began = System.nanoTime()
                val fresh = read(id, source)
                Log.i(TAG, "read player $id in ${(System.nanoTime() - began) / 1_000_000} ms")
                ready = fresh
                withContext(Dispatchers.IO) {
                    runCatching {
                        file.parentFile?.mkdirs()
                        val part = File(file.path + ".tmp")
                        part.writeText(json.encodeToString(Saved.serializer(), fresh))
                        part.renameTo(file)
                    }
                }
            }
            checkedAt = System.currentTimeMillis()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "player script: ${e.message?.lineSequence()?.firstOrNull()}")
            // try again in five minutes rather than for every song
            checkedAt = System.currentTimeMillis() - RECHECK_MS + RETRY_MS
        }
    }

    /** youtubei.js's reader (nsig.js) on a fresh script: the n function and the timestamp */
    private suspend fun read(id: String, source: String): Saved = asking.withLock {
        val reader = withContext(Dispatchers.IO) { app.assets.open("nsig.js").use { it.readBytes().decodeToString() } }
        // an isolate of its own, let go with everything in it
        val isolate = isolate()
        try {
            isolate.run(reader)
            val answer = json.decodeFromString(Read.serializer(), isolate.run("vyseReadPlayer(${JsonPrimitive(source)})"))
            if (!answer.found || answer.timestamp <= 0) throw YouTubeException("the player script has changed")
            Saved(id, answer.timestamp, answer.script)
        } finally {
            isolate.close()
            closeLater()
        }
    }

    override suspend fun solve(n: String): String {
        val script = ready ?: throw YouTubeException("YouTube's player script isn't ready")
        return asking.withLock {
            try {
                ask(script, n)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // the system can take the sandbox away at any time: once more, in a new one
                close()
                ask(script, n)
            } finally {
                closeLater()
            }
        }
    }

    private suspend fun ask(script: Saved, n: String): String {
        val isolate = solver?.takeIf { solves == script.id } ?: run {
            solver?.close()
            isolate().also {
                it.run(PlayerScript.solverProgram(script.script))
                solver = it
                solves = script.id
            }
        }
        return isolate.run("vyseSolveN(${JsonPrimitive(n)})")
    }

    private suspend fun isolate(): JavaScriptIsolate {
        closing?.cancel()
        val box = sandbox ?: JavaScriptSandbox.createConnectedInstanceAsync(app).answer().also { sandbox = it }
        return box.createIsolate(IsolateStartupParameters().apply { if (box.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_ISOLATE_MAX_HEAP_SIZE)) maxHeapSizeBytes = HEAP_BYTES })
    }

    private suspend fun JavaScriptIsolate.run(code: String): String = evaluateJavaScriptAsync(code).answer()

    private fun closeLater() {
        closing?.cancel()
        closing = scope.launch {
            delay(IDLE_MS)
            asking.withLock { close() }
        }
    }

    private fun close() {
        solver = null
        solves = null
        sandbox?.let { runCatching { it.close() } }
        sandbox = null
    }

    private companion object {
        const val TAG = "VysePremium"
        const val RECHECK_MS = 6 * 60 * 60_000L
        const val RETRY_MS = 5 * 60_000L
        const val IDLE_MS = 3 * 60_000L
        const val HEAP_BYTES = 512L * 1024 * 1024
    }
}

private val atOnce = Executor { it.run() }

private suspend fun <T> ListenableFuture<T>.answer(): T = suspendCancellableCoroutine { continuation ->
    addListener({
        try {
            continuation.resume(get())
        } catch (e: ExecutionException) {
            continuation.resumeWithException(e.cause ?: e)
        } catch (e: Exception) {
            continuation.resumeWithException(e)
        }
    }, atOnce)
}
