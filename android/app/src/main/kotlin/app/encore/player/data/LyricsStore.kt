package app.encore.player.data

import android.content.Context
import androidx.core.content.edit
import app.encore.player.core.Lyrics
import app.encore.player.core.Track
import app.encore.player.youtube.LyricsFinder
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlin.math.abs

/** the lyrics of the song the player shows */
data class SongLyrics(
    val trackId: String? = null,
    val lyrics: Lyrics? = null,
    val loading: Boolean = false,
    /** the lyrics services couldn't be reached for this song */
    val unreachable: Boolean = false,
    /** this song's timing nudge in seconds; positive shows lines later */
    val offset: Double = 0.0,
)

/** looks up lyrics for the player, and remembers how each song's timing was nudged */
class LyricsStore(context: Context, private val finder: LyricsFinder) {
    private val scope = MainScope()
    private val offsets = context.getSharedPreferences("lyricsOffsets", Context.MODE_PRIVATE)
    private val _now = MutableStateFlow(SongLyrics())
    val now: StateFlow<SongLyrics> = _now.asStateFlow()
    private var job: Job? = null

    /** the player is open on this song */
    fun show(track: Track, again: Boolean = false) {
        val current = _now.value
        if (current.trackId == track.id && !again && !current.unreachable) return
        job?.cancel()
        val offset = offsets.getFloat(track.id, 0f).toDouble()
        val known = if (again) null else finder.known(track)
        _now.value = SongLyrics(track.id, known?.lyrics, loading = known == null, offset = offset)
        if (known != null) return
        job = scope.launch {
            if (again) finder.forget(track)
            val found = finder.lookup(track)
            _now.value = _now.value.copy(lyrics = found.lyrics, loading = false, unreachable = !found.reachable)
        }
    }

    /** a song that's coming up, so its lyrics are there when it starts */
    fun prepare(track: Track) {
        scope.launch { finder.lookup(track) }
    }

    fun setOffset(seconds: Double) {
        val current = _now.value
        val id = current.trackId ?: return
        // back to nothing when it's as good as nothing
        val value = Math.round(seconds * 10) / 10.0
        _now.value = current.copy(offset = value)
        offsets.edit { if (abs(value) < 0.05) remove(id) else putFloat(id, value.toFloat()) }
    }
}
