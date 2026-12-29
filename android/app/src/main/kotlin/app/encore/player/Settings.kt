package app.encore.player

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import app.encore.player.core.Accent
import app.encore.player.core.EdgeLightSettings
import app.encore.player.core.Transitions
import app.encore.player.core.YouTubeQuality
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json

enum class ThemeMode(val key: String) {
    /** follow the phone */
    System("system"),
    Dark("dark"),
    Light("light");

    companion object {
        fun of(key: String?) = entries.firstOrNull { it.key == key } ?: System
    }
}

/** how the lava lake is drawn: as well as the phone can, with less battery, or not at all */
enum class LakeLevel { Full, Light, Off }

/** how big the lyrics are */
enum class LyricsSize(val points: Int) { Small(23), Medium(27), Large(32) }

/** one setting: read as a flow, changed with [set], which keeps it */
class Kept<T>(first: T, private val prefs: SharedPreferences, private val keep: SharedPreferences.Editor.(T) -> Unit) {
    private val state = MutableStateFlow(first)
    val flow: StateFlow<T> = state
    val value: T get() = state.value

    fun set(value: T) {
        if (value == state.value) return
        state.value = value
        prefs.edit { keep(value) }
    }
}

/**
 * The app's few settings. They're read before the first frame so the app opens in the right
 * colours, which is why they live in plain preferences rather than a file read in the background.
 */
class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)

    private val _theme = MutableStateFlow(ThemeMode.of(prefs.getString(THEME, null)))
    val theme: StateFlow<ThemeMode> = _theme

    /** what colour the lava is */
    private val _accent = MutableStateFlow(Accent.of(prefs.getString(ACCENT, null)))
    val accent: StateFlow<Accent> = _accent

    private val _lake = MutableStateFlow(LakeLevel.entries.firstOrNull { it.name == prefs.getString(LAKE, null) } ?: LakeLevel.Full)
    val lake: StateFlow<LakeLevel> = _lake

    /** what YouTube Music's songs are asked for at */
    private val _youtubeQuality = MutableStateFlow(YouTubeQuality.entries.firstOrNull { it.name == prefs.getString(YOUTUBE_QUALITY, null) } ?: YouTubeQuality.Best)
    val youtubeQuality: StateFlow<YouTubeQuality> = _youtubeQuality

    /** the free sources beside YouTube Music that Search looks in */
    private val _audius = MutableStateFlow(prefs.getBoolean(AUDIUS, true))
    val audius: StateFlow<Boolean> = _audius
    private val _radio = MutableStateFlow(prefs.getBoolean(RADIO, true))
    val radio: StateFlow<Boolean> = _radio

    /** keep playing similar songs when the queue runs out */
    private val _autoplay = MutableStateFlow(prefs.getBoolean(AUTOPLAY, true))
    val autoplay: StateFlow<Boolean> = _autoplay

    private val _lyricsSize = MutableStateFlow(LyricsSize.entries.firstOrNull { it.name == prefs.getString(LYRICS_SIZE, null) } ?: LyricsSize.Medium)
    val lyricsSize: StateFlow<LyricsSize> = _lyricsSize

    /** from one song to the next: crossfade, albums and smart transitions */
    val transitions = json("transitions", Transitions(), Transitions.serializer())
    val edgeLight = json("edgeLight", EdgeLightSettings(), EdgeLightSettings.serializer())
    /** music that was playing when the app closed carries on when it's opened */
    val continueOnOpen = switch("continueOnOpen", true)
    /** whether it was playing, for that */
    val wasPlaying = switch("wasPlaying", false)
    /** swiping the app away leaves the music on */
    val keepPlaying = switch("keepPlaying", true)
    val pauseOnUnplug = switch("pauseOnUnplug", true)
    /** notifications when your artists put out something new; Android asks before it shows any, so it's off until it's wanted */
    val releaseAlerts = switch("releaseAlerts", false)

    private fun switch(key: String, usual: Boolean) = Kept(prefs.getBoolean(key, usual), prefs) { putBoolean(key, it) }

    private fun <T> json(key: String, usual: T, serializer: KSerializer<T>) =
        Kept(prefs.getString(key, null)?.let { text -> runCatching { READER.decodeFromString(serializer, text) }.getOrNull() } ?: usual, prefs) { putString(key, READER.encodeToString(serializer, it)) }

    /** what was searched lately, newest first */
    private val _recentSearches = MutableStateFlow(prefs.getString(RECENT_SEARCHES, null)?.split('\n')?.filter { it.isNotBlank() } ?: emptyList())
    val recentSearches: StateFlow<List<String>> = _recentSearches

    fun setTheme(mode: ThemeMode) {
        _theme.value = mode
        prefs.edit { putString(THEME, mode.key) }
    }

    fun setAccent(accent: Accent) {
        _accent.value = accent
        prefs.edit { putString(ACCENT, accent.name) }
    }

    fun setLake(level: LakeLevel) {
        _lake.value = level
        prefs.edit { putString(LAKE, level.name) }
    }

    fun setYouTubeQuality(quality: YouTubeQuality) {
        _youtubeQuality.value = quality
        prefs.edit { putString(YOUTUBE_QUALITY, quality.name) }
    }

    fun setAudius(on: Boolean) {
        _audius.value = on
        prefs.edit { putBoolean(AUDIUS, on) }
    }

    fun setRadio(on: Boolean) {
        _radio.value = on
        prefs.edit { putBoolean(RADIO, on) }
    }

    fun setAutoplay(on: Boolean) {
        _autoplay.value = on
        prefs.edit { putBoolean(AUTOPLAY, on) }
    }

    fun setLyricsSize(size: LyricsSize) {
        _lyricsSize.value = size
        prefs.edit { putString(LYRICS_SIZE, size.name) }
    }

    /** how each list in the library is sorted, by the list's name */
    fun sort(list: String): String? = prefs.getString("sort.$list", null)

    fun setSort(list: String, value: String) = prefs.edit { putString("sort.$list", value) }

    fun rememberSearch(query: String) {
        val text = query.trim().replace('\n', ' ')
        if (text.isEmpty()) return
        val list = (listOf(text) + _recentSearches.value.filterNot { it.equals(text, ignoreCase = true) }).take(MAX_RECENT)
        _recentSearches.value = list
        prefs.edit { putString(RECENT_SEARCHES, list.joinToString("\n")) }
    }

    fun forgetSearch(query: String) {
        val list = _recentSearches.value.filterNot { it == query }
        _recentSearches.value = list
        prefs.edit { putString(RECENT_SEARCHES, list.joinToString("\n")) }
    }

    fun clearSearches() {
        _recentSearches.value = emptyList()
        prefs.edit { remove(RECENT_SEARCHES) }
    }

    private companion object {
        val READER = Json { ignoreUnknownKeys = true; coerceInputValues = true }
        const val THEME = "theme"
        const val AUTOPLAY = "autoplay"
        const val LYRICS_SIZE = "lyricsSize"
        const val ACCENT = "accent"
        const val LAKE = "lake"
        const val YOUTUBE_QUALITY = "youtubeQuality"
        const val AUDIUS = "audius"
        const val RADIO = "radio"
        const val RECENT_SEARCHES = "recentSearches"
        const val MAX_RECENT = 12
    }
}
