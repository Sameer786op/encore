package app.encore.player.playback

import androidx.media3.common.ForwardingSimpleBasePlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import app.encore.player.core.RepeatMode
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * The player as the notification, lock screen, headphones and cars see it: the real player,
 * except that next, previous, shuffle and repeat follow the app's own rules. Next and previous
 * always work while something is queued: at the end of the queue next finds similar songs (with
 * autoplay on) or rewinds, as on the desktop. Changes to the queue itself only come from the app.
 * A song that YouTube's own player has is shown the way it goes there.
 */
@UnstableApi
class SessionPlayer(exo: ExoPlayer, private val playback: Playback) : ForwardingSimpleBasePlayer(exo) {
    /** something about YouTube's player changed */
    fun refresh() = invalidateState()

    override fun getState(): State {
        val state = super.getState()
        if (state.timeline.isEmpty) return state
        val official = playback.official.takeIf { it.track != null }
        val commands = state.availableCommands.buildUpon()
            .addAll(
                Player.COMMAND_SEEK_TO_NEXT,
                Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                Player.COMMAND_SEEK_TO_PREVIOUS,
                Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
            )
            .addIf(Player.COMMAND_PLAY_PAUSE, official != null)
            .addIf(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, official != null)
            .build()
        val shown = state.buildUpon().setAvailableCommands(commands)
        if (official != null) {
            val at = official.positionMs
            val position = if (official.playing) PositionSupplier.getExtrapolating(at, 1f) else PositionSupplier.getConstant(at)
            shown.setPlayerError(null)
                .setPlaybackState(if (official.buffering) Player.STATE_BUFFERING else Player.STATE_READY)
                .setPlayWhenReady(official.wantsToPlay && !official.away, Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST)
                .setPlaybackParameters(PlaybackParameters.DEFAULT)
                .setIsLoading(false)
                .setContentPositionMs(position)
                .setContentBufferedPositionMs(position)
                .setTotalBufferedDurationMs(PositionSupplier.ZERO)
        }
        return shown.build()
    }

    override fun handleSeek(mediaItemIndex: Int, positionMs: Long, seekCommand: Int): ListenableFuture<*> {
        when (seekCommand) {
            Player.COMMAND_SEEK_TO_NEXT, Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM -> playback.next()
            Player.COMMAND_SEEK_TO_PREVIOUS, Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> playback.previous()
            Player.COMMAND_SEEK_TO_MEDIA_ITEM -> playback.jumpToIndex(mediaItemIndex, positionMs)
            Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM -> playback.seekTo(positionMs.coerceAtLeast(0))
            else -> return super.handleSeek(mediaItemIndex, positionMs, seekCommand)
        }
        return Futures.immediateVoidFuture()
    }

    override fun handleSetShuffleModeEnabled(shuffleModeEnabled: Boolean): ListenableFuture<*> {
        playback.setShuffle(shuffleModeEnabled)
        return Futures.immediateVoidFuture()
    }

    override fun handleSetRepeatMode(repeatMode: Int): ListenableFuture<*> {
        playback.setRepeat(
            when (repeatMode) {
                Player.REPEAT_MODE_ONE -> RepeatMode.One
                Player.REPEAT_MODE_ALL -> RepeatMode.All
                else -> RepeatMode.Off
            },
        )
        return Futures.immediateVoidFuture()
    }

    override fun handleSetPlayWhenReady(playWhenReady: Boolean): ListenableFuture<*> {
        if (playWhenReady) playback.resume() else playback.pause()
        return Futures.immediateVoidFuture()
    }

    override fun handleSetMediaItems(mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long): ListenableFuture<*> {
        playback.takeExternalItems(mediaItems, startIndex, startPositionMs)
        return Futures.immediateVoidFuture()
    }

    // the queue only changes from inside the app; anything else asking is politely ignored
    override fun handleAddMediaItems(index: Int, mediaItems: MutableList<MediaItem>): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleRemoveMediaItems(fromIndex: Int, toIndex: Int): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleMoveMediaItems(fromIndex: Int, toIndex: Int, newIndex: Int): ListenableFuture<*> = Futures.immediateVoidFuture()

    override fun handleReplaceMediaItems(fromIndex: Int, toIndex: Int, mediaItems: MutableList<MediaItem>): ListenableFuture<*> = Futures.immediateVoidFuture()
}
