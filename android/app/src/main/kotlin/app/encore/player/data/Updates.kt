package app.encore.player.data

import android.content.Context
import androidx.core.content.edit
import app.encore.player.BuildConfig
import app.encore.player.core.AppRelease
import app.encore.player.core.isNewer
import app.encore.player.core.newestRelease
import app.encore.player.playback.Connectivity
import app.encore.player.youtube.await
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request

/** whether GitHub has a newer version of the app: asked once a day while it's used, and from Settings. Downloading it is the person's own tap */
class Updates(context: Context, private val http: OkHttpClient, private val connectivity: Connectivity) {
    data class State(/** a newer version than this one */ val newer: AppRelease? = null, val checking: Boolean = false, /** just looked: this is the newest */ val latest: Boolean = false, val problem: String? = null)

    private val scope = MainScope()
    private val prefs = context.getSharedPreferences("updates", Context.MODE_PRIVATE)
    private var job: Job? = null

    private val _state = MutableStateFlow(State(kept()))
    val state: StateFlow<State> = _state.asStateFlow()

    /** what was found last time, unless it has been installed since */
    private fun kept(): AppRelease? {
        val version = prefs.getString("version", null)?.takeIf { isNewer(it, BuildConfig.VERSION_NAME) } ?: return null
        return AppRelease(version, prefs.getString("file", null) ?: return null, prefs.getString("page", null) ?: return null)
    }

    fun checkIfDue() {
        if (System.currentTimeMillis() - prefs.getLong("at", 0) in 0..DAY || !connectivity.isOnline) return
        look(quietly = true)
    }

    fun check() = look(quietly = false)

    private fun look(quietly: Boolean) {
        if (job?.isActive == true) return
        job = scope.launch {
            // opening the app comes first
            if (quietly) delay(8_000) else _state.value = State(_state.value.newer, checking = true)
            try {
                val found = withContext(Dispatchers.IO) {
                    http.newCall(Request.Builder().url(LIST).header("Accept", "application/vnd.github+json").build()).await().use { response ->
                        if (!response.isSuccessful) throw IllegalStateException("GitHub answered ${response.code}")
                        newestRelease(response.body.string())
                    }
                }
                prefs.edit {
                    putLong("at", System.currentTimeMillis())
                    if (found != null) putString("version", found.version).putString("file", found.file).putString("page", found.page)
                }
                val newer = found?.takeIf { isNewer(it.version, BuildConfig.VERSION_NAME) }
                _state.value = State(newer, latest = newer == null && !quietly)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (!quietly) _state.value = State(_state.value.newer, problem = if (connectivity.isOnline) "Couldn’t reach GitHub. Try again in a moment." else "You’re offline. Try again once you’re connected.")
            }
        }
    }

    private companion object {
        const val LIST = "https://api.github.com/repos/Sameer786op/encore/releases?per_page=10"
        const val DAY = 24L * 60 * 60 * 1000
    }
}
