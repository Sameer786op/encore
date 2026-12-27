package app.encore.player.data

import app.encore.player.core.Station
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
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

/**
 * The radio stations you keep, the last one first. A station isn't a song, so it stays out of Liked Songs, playlists and
 * history; its heart keeps it here instead.
 */
class SavedStations(private val file: File) {
    private val scope = MainScope()
    private val read = CompletableDeferred<Unit>()
    private val writing = Mutex()
    private val json = Json { ignoreUnknownKeys = true }
    private val _list = MutableStateFlow<List<Station>>(emptyList())
    val list: StateFlow<List<Station>> = _list.asStateFlow()

    init {
        scope.launch {
            _list.value = withContext(Dispatchers.IO) { runCatching { json.decodeFromString(ListSerializer(Station.serializer()), file.readText()) }.getOrDefault(emptyList()) }
            read.complete(Unit)
        }
    }

    fun set(station: Station, kept: Boolean) {
        scope.launch {
            read.await()
            val others = _list.value.filter { it.track.id != station.track.id }
            val next = if (kept) (listOf(station) + others).take(MOST) else others
            _list.value = next
            writing.withLock {
                withContext(Dispatchers.IO) {
                    val fresh = File(file.path + ".new")
                    fresh.writeText(json.encodeToString(ListSerializer(Station.serializer()), next))
                    fresh.renameTo(file)
                }
            }
        }
    }

    private companion object { const val MOST = 200 }
}
