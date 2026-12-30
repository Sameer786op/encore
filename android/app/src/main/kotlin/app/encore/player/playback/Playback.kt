package app.encore.player.playback

import android.os.SystemClock
import android.webkit.WebView
import androidx.core.net.toUri
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.ShuffleOrder
import androidx.media3.session.MediaSession
import app.encore.player.Settings
import app.encore.player.core.FadeAhead
import app.encore.player.core.PlayContext
import app.encore.player.core.PlaylistStep
import app.encore.player.core.QueueItem
import app.encore.player.core.QueueState
import app.encore.player.core.RepeatMode
import app.encore.player.core.SILENCE_DB
import app.encore.player.core.StationNow
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.YouTubeQuality
import app.encore.player.core.addToQueue
import app.encore.player.core.asHeard
import app.encore.player.core.clearUpcoming
import app.encore.player.core.cycleRepeat
import app.encore.player.core.fadeBetween
import app.encore.player.core.loadQueue
import app.encore.player.core.mayTouch
import app.encore.player.core.nextIndex
import app.encore.player.core.planPlaylistSync
import app.encore.player.core.playNext
import app.encore.player.core.previousIndex
import app.encore.player.core.removeItem
import app.encore.player.core.reorderUpcoming
import app.encore.player.core.setShuffle
import app.encore.player.core.sizedArtwork
import app.encore.player.core.uniqueBy
import app.encore.player.core.withLength
import app.encore.player.data.Library
import app.encore.player.data.LocalFiles
import app.encore.player.sources.Audius
import app.encore.player.sources.Stations
import app.encore.player.youtube.Catalog
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.IOException

/** a short message for the bottom of the screen */
data class Notice(val text: String, val isError: Boolean = false)

/** what the player is doing, for the screens; the song's position is read separately, every frame it's on screen */
data class PlayerStatus(
    /** play was pressed: the button shows pause, even while the song is still loading */
    val wantsToPlay: Boolean = false,
    /** sound is coming out */
    val playing: Boolean = false,
    val buffering: Boolean = false,
    /** buffering with no connection: it carries on by itself once the phone is back online */
    val waitingForNetwork: Boolean = false,
    val durationMs: Long = 0,
    /** looking for similar songs to keep going */
    val radioLoading: Boolean = false,
)

/**
 * The queue and the rules for moving through it, the same as the desktop app's player store.
 * Screens, the notification, the lock screen and headphones all go through here. The queue is
 * what counts; the phone's player holds a copy of it, brought in line after every change.
 * Everything here runs on the main thread.
 */
@UnstableApi
class Playback(
    private val store: QueueStore,
    private val catalog: Catalog,
    private val settings: Settings,
    private val connectivity: Connectivity,
    private val library: Library,
    private val audius: Audius,
    private val stations: Stations,
    /** finds a song's audio ahead of its being played */
    private val files: LocalFiles,
    private val sound: Sound,
    /** whether a connected YouTube Music account has Premium */
    private val hasPremium: () -> Boolean,
    private val lookUp: suspend (Track) -> Unit,
) : OfficialPlayer.Events {
    private val scope = MainScope()

    /** YouTube's own player, for songs YouTube won't hand to this one */
    val official = OfficialPlayer(this)
    /** the app is on screen: YouTube's player only plays where it can be seen */
    @Volatile var onScreen = false
        private set
    /** a song that needs YouTube's player came up while the app wasn't on screen */
    private var waitsForScreen = false

    private val _queue = MutableStateFlow(QueueState())
    val queue: StateFlow<QueueState> = _queue.asStateFlow()

    private val _status = MutableStateFlow(PlayerStatus())
    val status: StateFlow<PlayerStatus> = _status.asStateFlow()

    private val _notices = MutableSharedFlow<Notice>(extraBufferCapacity = 8, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val notices: SharedFlow<Notice> = _notices.asSharedFlow()

    private var player: ExoPlayer? = null
    /** while the queue is being copied into the player, its own reports of what changed are ours and are ignored */
    private var applying = false
    /** where the song is while there's no player to ask */
    private var restingPositionMs = 0L
    /** the song that was last started again from where it broke, how often, and when */
    private var restarts = Restarts("", 0, 0L)
    /** play was pressed before the player was ready */
    private var playWhenAttached = false
    /** the queue was changed before the saved one was read, so the saved one is dropped */
    private var touched = false
    private val restored = CompletableDeferred<Unit>()

    private var failuresInARow = 0
    private var goneInARow = 0
    /** the queue ran out, and the music goes on as soon as there are similar songs: until then it shows as loading */
    private var waitsForMore = false
    /** bumped whenever a new queue replaces the old one, so a late radio answer doesn't land in it */
    private var generation = 0
    private var radio: Deferred<Int>? = null
    private var radioGeneration = -1
    private var radioAskedFor: String? = null
    private var ticker: Job? = null
    private var saveJob: Job? = null
    private var lastSave = 0L
    /** a paused station was let go of: it's tuned in to again to play on */
    private var rested = false
    /** the queue entry whose listening is being counted, and since when; 0 while nothing sounds */
    private var heardUid: String? = null
    private var heardSince = 0L

    init {
        scope.launch {
            val saved = store.load()
            if (saved != null && !touched) {
                _queue.value = saved.queue
                restingPositionMs = saved.positionMs
                syncPlayer(saved.positionMs)
                refreshStatus()
            }
            restored.complete(Unit)
        }
        scope.launch { connectivity.online.drop(1).collect { refreshStatus() } }
        scope.launch { settings.transitions.flow.drop(1).collect { planFade() } }
        // another quality is for the songs after this one: a playing song never changes under itself
        scope.launch { settings.youtubeQuality.drop(1).collect { freshen { it != _queue.value.index } } }
        // the notification says which song a station is playing
        scope.launch { stations.now.collect { now -> freshen { at -> _queue.value.items.getOrNull(at)?.track?.let { it.isLive && it.sourceId == now?.id } == true } } }
    }

    /** makes the player's copy of these entries again, where anything about them has changed */
    private fun freshen(which: (Int) -> Boolean) {
        val exo = player ?: return
        val state = _queue.value
        if (exo.mediaItemCount != state.items.size) return
        applying = true
        try {
            state.items.forEachIndexed { i, item ->
                if (!which(i)) return@forEachIndexed
                val next = mediaItem(item)
                if (exo.getMediaItemAt(i) != next) exo.replaceMediaItem(i, next)
            }
        } finally {
            applying = false
        }
    }

    private fun mediaItem(item: QueueItem) = item.toMediaItem(settings.youtubeQuality.value, stations.now.value)

    // ---- the player service hands its player over while it runs

    fun attach(exo: ExoPlayer) {
        player = exo
        exo.setShuffleOrder(ShuffleOrder.UnshuffledShuffleOrder(exo.mediaItemCount))
        exo.addListener(listener)
        syncPlayer(restingPositionMs)
        if (playWhenAttached) {
            playWhenAttached = false
            start()
        }
        refreshStatus()
        // the app was opened: the song it was left on is looked up now, so play starts it sooner
        scope.launch {
            restored.await()
            _queue.value.current?.let { runCatching { lookUp(it.track) } }
        }
    }

    // ---- songs YouTube only plays in its own player

    /** the app came on screen, or left it */
    fun shown(on: Boolean) {
        onScreen = on
        official.hide("off screen", !on)
        if (on && waitsForScreen) {
            waitsForScreen = false
            _queue.value.current?.let { playOnYouTube(it.track) }
        }
    }

    private fun playOnYouTube(track: Track) {
        // a phone whose web view is turned off can't show YouTube's page
        if (WebView.getCurrentWebViewPackage() == null) return giveUpOn(track, null)
        val from = if (player?.currentMediaItem?.mediaId == _queue.value.current?.uid) positionMs() else 0
        player?.pause()
        if (!onScreen) {
            waitsForScreen = true
            notice("YouTube plays “${track.title}” only while Vyse Music is open")
            refreshStatus()
            return
        }
        official.play(track, from)
        startTicking()
    }

    private val onYouTube: Boolean get() = official.track != null

    /** the app's own player has the next go */
    private fun leaveYouTube() {
        waitsForScreen = false
        if (onYouTube) official.stop()
    }

    /** the system's controls show YouTube's player too */
    var onOfficial: () -> Unit = {}

    override fun onOfficialChanged() {
        val uid = _queue.value.current?.uid
        if (official.track != null) hear(uid, official.playing)
        refreshStatus()
        onOfficial()
    }

    override fun onOfficialEnded() {
        failuresInARow = 0
        val state = _queue.value
        val target = nextIndex(state, auto = true)
        if (target != null) goTo(target, play = true) else {
            official.stop()
            continueWithRadioOrStop(auto = true)
        }
    }

    override fun onOfficialFailed(track: Track, why: Int?) {
        refreshStatus()
        giveUpOn(track, if (why == null) "YouTube isn’t answering" else if (why == 101 || why == 150) "its owner doesn’t let other apps play it" else null)
    }

    fun detach() {
        val exo = player ?: return
        if (exo.mediaItemCount > 0) restingPositionMs = exo.currentPosition
        exo.removeListener(listener)
        hear(null, sounding = false)
        player = null
        stopTicking()
        saveNow()
        refreshStatus()
    }

    suspend fun awaitRestored() = restored.await()

    /** music was on when the app closed, or was swiped away: it carries on when the app is opened */
    private var carriesOn = settings.wasPlaying.value
    private var leaving = false

    fun carryOn() {
        val on = carriesOn && settings.continueOnOpen.value
        carriesOn = false
        leaving = false
        if (on) scope.launch {
            restored.await()
            if (!_status.value.wantsToPlay) start()
        }
    }

    /** the app is swiped away: pausing for that isn't the person's own doing */
    fun leave() {
        carriesOn = _status.value.wantsToPlay
        leaving = true
    }

    /** the queue as the system wants it to carry on after the app was closed */
    fun resumption(): MediaSession.MediaItemsWithStartPosition? {
        val state = _queue.value
        if (state.current == null) return null
        return MediaSession.MediaItemsWithStartPosition(state.items.map(::mediaItem), state.index, positionMs())
    }

    // ---- what the screens ask for

    fun play(tracks: List<Track>, startIndex: Int = 0, context: PlayContext? = null) {
        if (tracks.isEmpty()) return
        newQueue { loadQueue(it, tracks, startIndex, context) }
        start()
    }

    /** a list in random order, shuffle staying on for what's added later */
    fun shufflePlay(tracks: List<Track>, context: PlayContext? = null) {
        if (tracks.isEmpty()) return
        newQueue { loadQueue(it.copy(shuffle = true), tracks, (Math.random() * tracks.size).toInt(), context) }
        start()
    }

    fun togglePlay() {
        if (_queue.value.current == null) return
        if (onYouTube) return if (official.wantsToPlay) official.pause() else official.resume()
        if (waitsForMore) return pause()
        val exo = player
        if (exo == null) {
            playWhenAttached = !playWhenAttached
            refreshStatus()
            return
        }
        val active = exo.playWhenReady && exo.playbackState != Player.STATE_IDLE && exo.playbackState != Player.STATE_ENDED
        if (active) pause() else start()
    }

    fun resume() = start()

    fun pause() {
        waitsForScreen = false
        waitsForMore = false
        if (onYouTube) return official.pause()
        playWhenAttached = false
        player?.pause()
        refreshStatus()
    }

    fun next() {
        val state = _queue.value
        if (state.items.isEmpty()) return
        // past the last station comes the first
        val target = nextIndex(state, auto = false) ?: if (state.current?.track?.isLive == true && state.items.size > 1) 0 else null
        if (target != null) return goTo(target, play = true)
        continueWithRadioOrStop(auto = false)
    }

    fun previous() {
        val state = _queue.value
        if (state.index < 0) return
        // a few seconds in, previous starts the song again, as on the desktop
        val live = state.current?.track?.isLive == true
        if (live && state.index <= 0) return
        if (!live && (positionMs() > RESTART_AFTER_MS || (state.index <= 0 && state.repeat == RepeatMode.Off))) return seekTo(0)
        goTo(previousIndex(state), play = true)
    }

    fun seekTo(positionMs: Long) {
        // a station can only be heard as it is right now
        if (_queue.value.current?.track?.isLive == true) return
        val target = positionMs.coerceAtLeast(0)
        if (onYouTube) return official.seekTo(target)
        val exo = player
        if (exo == null || exo.mediaItemCount == 0) {
            restingPositionMs = target
            scheduleSave()
            return
        }
        exo.seekTo(target)
    }

    fun positionMs(): Long {
        if (onYouTube) return official.positionMs
        val exo = player ?: return restingPositionMs
        if (exo.mediaItemCount == 0) return restingPositionMs
        if (!sound.hurrying) lastPositionMs = exo.currentPosition
        return lastPositionMs
    }

    private var lastPositionMs = 0L

    fun bufferedPositionMs(): Long = player?.takeIf { it.mediaItemCount > 0 }?.bufferedPosition ?: 0

    fun jumpTo(uid: String) {
        val index = _queue.value.items.indexOfFirst { it.uid == uid }
        if (index >= 0) goTo(index, play = true)
    }

    fun playNext(tracks: List<Track>) {
        if (tracks.isEmpty()) return
        val wasEmpty = _queue.value.current == null
        change { playNext(it, tracks) }
        if (wasEmpty) start()
    }

    fun addToQueue(tracks: List<Track>) {
        if (tracks.isEmpty()) return
        val wasEmpty = _queue.value.current == null
        change { addToQueue(it, tracks) }
        if (wasEmpty) start()
    }

    fun remove(uid: String) {
        val removal = removeItem(_queue.value, uid)
        change { removal.state }
    }

    fun reorderUpcoming(uids: List<String>) = change { reorderUpcoming(it, uids) }

    fun clearUpcoming() = change { clearUpcoming(it) }

    fun setShuffle(on: Boolean) = change { setShuffle(it, on) }

    fun toggleShuffle() = setShuffle(!_queue.value.shuffle)

    fun setRepeat(mode: RepeatMode) = change { it.copy(repeat = mode) }

    fun cycleRepeat() = setRepeat(cycleRepeat(_queue.value.repeat))

    /** play a song and keep going with songs like it */
    fun startRadio(track: Track) {
        newQueue { loadQueue(it.copy(shuffle = false, unshuffled = null), listOf(track), 0, PlayContext("radio", "${track.title} Radio", track.id)) }
        start()
        scope.launch {
            if (extendWithRadio().await() <= 0) notice("Couldn’t find similar songs right now", error = true)
        }
    }

    // ---- what the notification and other controllers ask for, through the session

    /** another app asked to play from a position in the queue */
    fun jumpToIndex(index: Int, positionMs: Long) {
        if (index in _queue.value.items.indices) goTo(index, play = true, positionMs = positionMs.takeIf { it != C.TIME_UNSET && it > 0 } ?: 0)
    }

    /** the system handing back the queue it was given for resuming: only lists from this app are taken */
    fun takeExternalItems(items: List<MediaItem>, startIndex: Int, startPositionMs: Long) {
        val state = _queue.value
        if (items.map { it.mediaId } != state.items.map { it.uid }) return
        if (startIndex in state.items.indices && startIndex != state.index) {
            goTo(startIndex, play = false, positionMs = startPositionMs.takeIf { it != C.TIME_UNSET && it > 0 } ?: 0)
        }
    }

    // ---- inside

    private fun notice(text: String, error: Boolean = false) {
        _notices.tryEmit(Notice(text, error))
    }

    /** a whole new queue: radio answers for the old one are dropped */
    private fun newQueue(transform: (QueueState) -> QueueState) {
        generation++
        radio?.cancel()
        radio = null
        radioAskedFor = null
        failuresInARow = 0
        change(transform = transform)
    }

    private fun change(startPositionMs: Long = 0, transform: (QueueState) -> QueueState) {
        touched = true
        val before = _queue.value
        val after = transform(before)
        if (after == before) return
        if (after.current?.uid != before.current?.uid) leaveYouTube()
        _queue.value = after
        if (player == null && before.current?.uid != after.current?.uid) restingPositionMs = startPositionMs
        syncPlayer(startPositionMs)
        refreshStatus()
        scheduleSave()
    }

    /** bring the player's copy of the queue in line, keeping the playing song playing */
    private fun syncPlayer(startPositionMs: Long) {
        val exo = player ?: return
        val state = _queue.value
        val current = state.current
        applying = true
        try {
            if (current == null) {
                if (exo.mediaItemCount > 0) exo.clearMediaItems()
            } else {
                val uids = state.items.map { it.uid }
                val playing = exo.currentMediaItem?.mediaId
                if (exo.mediaItemCount == 0 || playing == null || playing !in uids) {
                    exo.setMediaItems(state.items.map(::mediaItem), state.index, startPositionMs)
                } else {
                    val old = List(exo.mediaItemCount) { exo.getMediaItemAt(it).mediaId }
                    val byUid = state.items.associateBy { it.uid }
                    for (step in planPlaylistSync(old, uids, playing)) {
                        when (step) {
                            is PlaylistStep.Remove -> exo.removeMediaItems(step.from, step.to)
                            is PlaylistStep.Insert -> exo.addMediaItems(step.at, step.uids.map { mediaItem(byUid.getValue(it)) })
                            is PlaylistStep.Move -> exo.moveMediaItem(step.from, step.to)
                        }
                    }
                    if (exo.currentMediaItem?.mediaId != current.uid) exo.seekTo(state.index, startPositionMs)
                }
            }
            val repeat = when (state.repeat) {
                RepeatMode.Off -> Player.REPEAT_MODE_OFF
                RepeatMode.All -> Player.REPEAT_MODE_ALL
                RepeatMode.One -> Player.REPEAT_MODE_ONE
            }
            if (exo.repeatMode != repeat) exo.repeatMode = repeat
            // the queue is already in shuffled order; the player's shuffle order is the identity, so this only tells controllers
            if (exo.shuffleModeEnabled != state.shuffle) exo.shuffleModeEnabled = state.shuffle
        } finally {
            applying = false
        }
    }

    private fun start() {
        waitsForMore = false
        carriesOn = false
        leaving = false
        if (onYouTube) return official.resume()
        val exo = player
        if (exo == null) {
            if (_queue.value.current != null) playWhenAttached = true
            refreshStatus()
            return
        }
        if (exo.mediaItemCount == 0) return
        when (exo.playbackState) {
            Player.STATE_IDLE -> exo.prepare()
            Player.STATE_ENDED -> exo.seekTo(exo.currentMediaItemIndex, 0)
            // on again as it is now, not where it was paused
            else -> if (rested) exo.seekTo(exo.currentMediaItemIndex, 0)
        }
        rested = false
        exo.play()
    }

    private fun goTo(index: Int, play: Boolean, positionMs: Long = 0) {
        val state = _queue.value
        if (index !in state.items.indices) return
        if (index == state.index) {
            if (onYouTube && play) {
                // the same song again
                official.seekTo(positionMs)
                return official.resume()
            }
            val exo = player
            if (exo != null && exo.mediaItemCount > 0) exo.seekTo(index, positionMs) else restingPositionMs = positionMs
        } else {
            change(positionMs) { it.copy(index = index) }
        }
        if (play) start()
        topUpRadio()
    }

    private fun rewindAndPause() {
        if (onYouTube) official.stop()
        playWhenAttached = false
        val exo = player
        if (exo == null || exo.mediaItemCount == 0) {
            restingPositionMs = 0
        } else {
            exo.pause()
            exo.seekTo(exo.currentMediaItemIndex, 0)
        }
        refreshStatus()
        scheduleSave()
    }

    /** nothing comes next: find similar songs if autoplay is on, otherwise stop on the last song, rewound */
    private fun continueWithRadioOrStop(auto: Boolean) {
        if (!settings.autoplay.value || _queue.value.items.isEmpty() || _queue.value.items.last().track.isLive) return rewindAndPause()
        val from = _queue.value.current?.uid
        waitsForMore = auto
        refreshStatus()
        scope.launch {
            val giveUpAt = SystemClock.elapsedRealtime() + CONNECTION_WAIT_MS
            var answered = 0
            // when nobody could be asked, there's no connection, or none that gets anything through: the music waits for it instead
            // of ending here
            while (true) {
                val found = extendWithRadio().await()
                if (found > 0 || !auto) break
                if (found != NOT_ASKED) answered++
                if (_queue.value.current?.uid != from || answered >= RADIO_TRIES || SystemClock.elapsedRealtime() > giveUpAt) break
                delay(RADIO_AGAIN_MS)
                // paused, or something else was played meanwhile
                if (_queue.value.current?.uid != from || !waitsForMore) {
                    waitsForMore = false
                    return@launch
                }
            }
            waitsForMore = false
            val state = _queue.value
            if (state.current?.uid != from) return@launch
            val target = nextIndex(state, auto)
            if (target != null && target != state.index) goTo(target, play = true) else rewindAndPause()
        }
    }

    private fun topUpRadio() {
        val state = _queue.value
        if (state.context?.kind == "radio" && state.upcoming.size <= 2) extendWithRadio()
    }

    /** add songs like the last one to the end of the queue; answers how many were added, or [NOT_ASKED] when nobody could be asked */
    private fun extendWithRadio(): Deferred<Int> {
        radio?.let { if (it.isActive && radioGeneration == generation) return it }
        val seed = _queue.value.items.lastOrNull()?.track?.takeIf { !it.isLive } ?: return CompletableDeferred(0)
        val asked = generation
        setRadioLoading(true)
        val job = scope.async {
            try {
                val found = if (seed.source == TrackSource.Audius) audius.similar(seed) else catalog.radio(seed)
                if (asked != generation) return@async 0
                val known = _queue.value.items.takeLast(300).mapTo(HashSet()) { it.track.id }
                val more = found.filter { it.id !in known }.uniqueBy { it.id }
                if (more.isNotEmpty()) change { addToQueue(it, more) }
                more.size
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                NOT_ASKED
            } catch (e: Exception) {
                0
            } finally {
                if (radio?.isActive != true || asked == generation) setRadioLoading(false)
            }
        }
        radio = job
        radioGeneration = asked
        return job
    }

    private fun setRadioLoading(on: Boolean) {
        if (_status.value.radioLoading != on) _status.value = _status.value.copy(radioLoading = on)
    }

    private fun onQueueEnded() {
        val from = _queue.value.current?.uid
        scope.launch {
            if (player?.playbackState != Player.STATE_ENDED || _queue.value.current?.uid != from) return@launch
            continueWithRadioOrStop(auto = true)
        }
    }

    private fun onFailed(error: PlaybackException) {
        val item = _queue.value.current ?: return
        val unavailable = error.causes().firstNotNullOfOrNull { it as? SongUnavailableException }
        // with Premium, songs come through the account, and never in YouTube's own player
        if ((unavailable?.refused == true || unavailable?.moment == true) && !hasPremium()) return playOnYouTube(item.track)
        // whatever broke (the sound became another file, the headphones changed, a decoder gave up), the song goes on from where it
        // was; only one that can't be had, or that keeps breaking, is passed over
        val worthIt = unavailable?.unplayable != true || (item.track.isLive && (player?.currentPosition ?: 0) > STEADY_MS)
        if (worthIt && playAgain(item.uid)) return
        val why = when (item.track.source) {
            TrackSource.Local -> error.causes().firstNotNullOfOrNull { (it as? SongUnavailableException)?.message } ?: "this phone can’t read the file"
            TrackSource.Audius -> audius.problemWith(item.track.sourceId)
            TrackSource.Station -> stations.problemWith(item.track.sourceId) ?: "it isn’t answering right now"
            else -> null
        }
        giveUpOn(item.track, why, gone = unavailable?.unplayable == true && item.track.source == TrackSource.YouTube)
    }

    private class Restarts(val uid: String, val count: Int, val at: Long)

    /** starts the song again from where it broke, a moment later each time; false when it has broken too often lately */
    private fun playAgain(uid: String): Boolean {
        val now = SystemClock.elapsedRealtime()
        val count = restarts.takeIf { it.uid == uid && now - it.at < STEADY_MS }?.count ?: 0
        if (count >= MAX_RESTARTS) return false
        restarts = Restarts(uid, count + 1, now)
        scope.launch {
            delay(count * 1_500L)
            val exo = player ?: return@launch
            if (_queue.value.current?.uid == uid && exo.playbackState == Player.STATE_IDLE) exo.prepare()
        }
        return true
    }

    /** goes on to the next song, unless several in a row have failed; one that's [gone] from YouTube says nothing about the next */
    private fun giveUpOn(track: Track, why: String?, gone: Boolean = false) {
        if (gone) goneInARow++ else failuresInARow++
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW || goneInARow >= MAX_GONE_IN_A_ROW) {
            failuresInARow = 0
            goneInARow = 0
            playWhenAttached = false
            player?.pause()
            notice("Playback stopped: several songs in a row wouldn’t load. Check your connection.", error = true)
            return
        }
        notice(if (why != null) "Couldn’t play “${track.title}”: $why" else "Couldn’t play “${track.title}”, skipping", error = true)
        // a station is chosen for itself: another one isn't put in its place
        if (track.isLive) return pause()
        val target = nextIndex(_queue.value, auto = true)
        if (target != null) goTo(target, play = true) else continueWithRadioOrStop(auto = true)
    }

    /**
     * Counts listening towards the library's history. [uid] is the entry sounding now; the same song
     * coming round again on repeat is a new play, picking a paused one up again isn't.
     */
    private fun hear(uid: String?, sounding: Boolean, again: Boolean = false) {
        val now = SystemClock.elapsedRealtime()
        if (heardSince > 0) library.listened((now - heardSince) / 1000.0)
        val track = _queue.value.items.firstOrNull { it.uid == uid }?.track
        // a station isn't a song, so it's never part of the history
        if (sounding && uid != null && track?.isLive != true) {
            if (uid != heardUid || again) {
                track?.let(library::started)
                heardUid = uid
            }
            heardSince = now
        } else {
            library.flush()
            heardSince = 0
        }
    }

    private val listener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            player?.let { hear(mediaItem?.mediaId, it.isPlaying, again = reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT) }
            if (applying) return
            val uid = mediaItem?.mediaId ?: return
            val state = _queue.value
            val index = state.items.indexOfFirst { it.uid == uid }
            if (index >= 0 && index != state.index) {
                _queue.value = state.copy(index = index)
                scheduleSave()
            }
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) topUpRadio()
        }

        override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
            // whoever pauses it, a station goes on without us: it's let go of, and tuned in to again
            if (!playWhenReady && _queue.value.current?.track?.isLive == true) {
                rested = true
                stations.rest()
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (playbackState == Player.STATE_ENDED && !applying) onQueueEnded()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            hear(player?.currentMediaItem?.mediaId, isPlaying)
            if (isPlaying) {
                failuresInARow = 0
                goneInARow = 0
                val track = _queue.value.current?.track
                val format = player?.audioFormat
                if (track?.source == TrackSource.Local && format != null) files.learned(track.sourceId, format.sampleMimeType, format.sampleRate, format.bitrate, player?.duration ?: 0)
                startTicking()
            } else if (!onYouTube) {
                stopTicking()
                saveNow()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            // handled after the player finishes reporting, not in the middle of it
            scope.launch { onFailed(error) }
        }

        override fun onEvents(player: Player, events: Player.Events) {
            refreshStatus()
        }
    }

    /** tells the sound whether this song fades into the next, and whether the next one is there yet */
    private fun planFade() {
        val exo = player
        val song = _queue.value.current?.track
        val next = nextToFollow()
        sound.fade = if (exo == null || song == null || next == null) null else {
            val transitions = settings.transitions.value
            val duration = exo.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: song.durationMs
            val seconds = transitions.fadeBetween(song, next, duration)
            val ahead = exo.totalBufferedDuration - (duration - exo.currentPosition)
            if (seconds <= 0) null else FadeAhead(song.sourceId, seconds, transitions.smart, ready = ahead >= READY_MS)
        }
    }

    /** the other song that comes after this one by itself, when there is one */
    private fun nextToFollow(): Track? {
        val state = _queue.value
        if (onYouTube) return null
        return nextIndex(state, auto = true)?.takeIf { it != state.index }?.let { state.items[it].track }
    }

    /** since when, in the song, there's been nothing to hear; below 0 while there is */
    private var quietSince = -1L

    /** without a crossfade, smart transitions go on once a song's end has been silent for two seconds; answers whether it's watching for that */
    private fun watchForSilence(exo: ExoPlayer, song: Track, duration: Long): Boolean {
        val transitions = settings.transitions.value
        val position = exo.currentPosition
        val remaining = duration - position
        if (!transitions.smart || transitions.seconds > 0 || !exo.isPlaying || duration <= 0 || remaining !in 1_000..OUTRO_MS) {
            quietSince = -1
            return false
        }
        val next = nextToFollow()
        if (next == null || !transitions.mayTouch(song, next)) return false
        val db = sound.loudnessNow(song, position)
        if (db == null || db >= SILENCE_DB) quietSince = -1
        else if (quietSince < 0 || quietSince > position) quietSince = position
        else if (position - quietSince >= SILENT_MS) {
            quietSince = -1
            nextIndex(_queue.value, auto = true)?.let { goTo(it, play = true) }
        }
        return true
    }

    private fun refreshStatus() {
        showStatus()
        planFade()
        if (!leaving && player != null) settings.wasPlaying.set(_status.value.wantsToPlay)
    }

    private fun showStatus() {
        val exo = player
        val current = _queue.value.current
        val fallbackDuration = current?.track?.durationMs ?: 0
        val radioLoading = _status.value.radioLoading
        if (onYouTube) {
            _status.value = PlayerStatus(
                wantsToPlay = official.wantsToPlay, playing = official.playing, buffering = official.buffering,
                waitingForNetwork = official.buffering && !connectivity.isOnline,
                durationMs = official.durationMs.takeIf { it > 0 } ?: fallbackDuration, radioLoading = radioLoading,
            )
            return
        }
        _status.value = if (exo == null || exo.mediaItemCount == 0) {
            PlayerStatus(wantsToPlay = playWhenAttached, durationMs = fallbackDuration, radioLoading = radioLoading)
        } else {
            val state = exo.playbackState
            val wants = waitsForMore || exo.playWhenReady && state != Player.STATE_IDLE && state != Player.STATE_ENDED
            val buffering = waitsForMore || wants && state == Player.STATE_BUFFERING
            PlayerStatus(
                wantsToPlay = wants,
                playing = exo.isPlaying,
                buffering = buffering,
                waitingForNetwork = buffering && !connectivity.isOnline,
                durationMs = if (current?.track?.isLive == true) 0 else exo.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: fallbackDuration,
                radioLoading = radioLoading,
            )
        }
    }

    private fun startTicking() {
        if (ticker?.isActive == true) return
        ticker = scope.launch {
            while (isActive) {
                // the end of a song is listened to closely
                delay(if (tick()) 100 else 1_000)
            }
        }
    }

    private fun stopTicking() {
        ticker?.cancel()
        ticker = null
    }

    /** answers whether to look again soon */
    private fun tick(): Boolean {
        val exo = player ?: return false
        val state = _queue.value
        val current = state.current ?: return false
        planFade()
        if (onYouTube) {
            hear(current.uid, official.playing)
            if (System.currentTimeMillis() - lastSave >= SAVE_EVERY_MS) saveNow()
            return false
        }
        hear(exo.currentMediaItem?.mediaId, exo.isPlaying)
        if (current.track.isLive) return false
        val duration = exo.duration.takeIf { it != C.TIME_UNSET && it > 0 } ?: current.track.durationMs
        if (current.track.durationMs <= 0 && duration > 0) {
            library.learned(current.track.id, duration)
            _queue.value = state.copy(items = state.items.map { if (it.track.id == current.track.id) it.copy(track = it.track.withLength(it.track.id, duration)) else it })
        }
        // in real time: a sped-up song reaches its end sooner
        val remaining = ((duration - exo.currentPosition) / exo.playbackParameters.speed).toLong()
        // the queue is about to run out: find similar songs early so the next one is ready in time
        if (settings.autoplay.value && nextIndex(state, auto = true) == null && remaining in 1..PRELOAD_MS + settings.transitions.value.seconds * 3_000L && radioAskedFor != current.uid) {
            radioAskedFor = current.uid
            // the connection may be gone just now: there's time to ask once more
            scope.launch {
                if (extendWithRadio().await() > 0) return@launch
                delay(RADIO_AGAIN_MS)
                if (radioAskedFor == current.uid) radioAskedFor = null
            }
        }
        if (System.currentTimeMillis() - lastSave >= SAVE_EVERY_MS) saveNow()
        return watchForSilence(exo, current.track, duration)
    }

    private fun scheduleSave() {
        saveJob?.cancel()
        saveJob = scope.launch {
            delay(800)
            saveNow()
        }
    }

    private fun saveNow() {
        saveJob?.cancel()
        saveJob = null
        lastSave = System.currentTimeMillis()
        store.save(_queue.value, positionMs())
    }

    private companion object {
        const val RESTART_AFTER_MS = 3_000L
        const val MAX_FAILURES_IN_A_ROW = 3
        const val MAX_GONE_IN_A_ROW = 25
        /** how often a song that breaks is started again from there, and how long it has to play for that to be forgotten */
        const val MAX_RESTARTS = 3
        const val STEADY_MS = 30_000L
        /** nothing to go on with: how long before asking again, how often YouTube may have nothing, and how long a connection is waited for */
        const val RADIO_AGAIN_MS = 3_000L
        const val RADIO_TRIES = 3
        const val NOT_ASKED = -1
        const val CONNECTION_WAIT_MS = 10 * 60_000L
        /** how long before the end to look for similar songs, as on the desktop */
        const val PRELOAD_MS = 30_000L
        const val SAVE_EVERY_MS = 5_000L
        /** this much of the next song has to be there for a crossfade into it */
        const val READY_MS = 2_000L
        /** only the end of a song is watched for silence */
        const val OUTRO_MS = 25_000L
        const val SILENT_MS = 2_000L
    }
}

/** the player's copy of a queue item: the song's address and what the notification shows, which for a station is the song it's playing */
fun QueueItem.toMediaItem(quality: YouTubeQuality = YouTubeQuality.Best, now: StationNow? = null): MediaItem = MediaItem.Builder()
    .setMediaId(uid)
    .setUri(track.playUri(quality))
    .setMediaMetadata(
        MediaMetadata.Builder()
            .setTitle(track.asHeard(now).title)
            .setArtist(track.asHeard(now).artistNames.ifEmpty { null })
            .setAlbumTitle(track.album?.title)
            .setArtworkUri(sizedArtwork(track.artwork, 544)?.toUri())
            .setDurationMs(track.durationMs.takeIf { it > 0 })
            .setIsPlayable(true)
            .setIsBrowsable(false)
            .setMediaType(if (track.isLive) MediaMetadata.MEDIA_TYPE_RADIO_STATION else MediaMetadata.MEDIA_TYPE_MUSIC)
            .build(),
    )
    .build()
