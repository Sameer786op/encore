package app.encore.player.playback

import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import app.encore.player.youtube.isLostConnection

/**
 * When to try a song's audio again. With no connection the player keeps trying, slowly, and
 * carries on by itself once there is one: also when the phone thinks it's online and nothing gets
 * through, as with one bar of signal. A song YouTube won't play fails at once, so the queue moves on.
 */
@UnstableApi
class PlaybackErrorPolicy(private val connectivity: Connectivity, /** the app is on screen, where YouTube's own player can take over */ private val onScreen: () -> Boolean) : DefaultLoadErrorHandlingPolicy() {
    override fun getRetryDelayMsFor(info: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
        val error = info.exception
        val unavailable = error.causes().filterIsInstance<SongUnavailableException>().firstOrNull()
        if (unavailable?.moment == true) {
            // on screen, YouTube's player has the song at once; elsewhere there's nothing for it but to ask again, less and less often
            if (info.errorCount > if (onScreen()) 1 else MOMENTS_MS.size) return C.TIME_UNSET
            return MOMENTS_MS[info.errorCount - 1]
        }
        if (unavailable != null) return if (unavailable.unplayable || unavailable.refused || info.errorCount > 2) C.TIME_UNSET else 1_000L * info.errorCount
        if (error.causes().any { it is SongChangedException }) return C.TIME_UNSET
        if (error.isConnectionProblem()) {
            // offline: wait as long as it takes; online with nothing coming through: for about ten minutes. The next song wouldn't
            // come through either, so skipping to it would only end the music
            if (connectivity.isOnline && info.errorCount > MOST_TRIES) return C.TIME_UNSET
            return minOf(1_000L * info.errorCount, 5_000L)
        }
        if (info.errorCount > 3) return C.TIME_UNSET
        return super.getRetryDelayMsFor(info)
    }

    // the retry delay above decides when to give up, so the player never stops on its own count
    override fun getMinimumLoadableRetryCount(dataType: Int): Int = Int.MAX_VALUE - 1

    private companion object {
        const val MOST_TRIES = 120
        val MOMENTS_MS = longArrayOf(1_600, 4_000, 8_000, 15_000, 30_000, 60_000, 60_000, 120_000, 120_000, 120_000)
    }
}

internal fun Throwable.causes(): Sequence<Throwable> = generateSequence(this) { it.cause.takeIf { cause -> cause !== it } }

// the player wraps these, so the whole chain of causes is checked
internal fun Throwable.isConnectionProblem(): Boolean = isLostConnection()
