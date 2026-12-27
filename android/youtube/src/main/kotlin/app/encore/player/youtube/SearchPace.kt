package app.encore.player.youtube

import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit

/**
 * How fast imports may ask YouTube Music, whatever the number of lists being matched: a playlist's worth
 * at once, then slowly. YouTube stops answering a connection that searches hundreds of times in a few
 * minutes, for everything on that network, and for a good while after that it allows only a handful in a
 * row. When it refuses, everything waits, then goes on one by one and slowly.
 */
class SearchPace(
    /** requests that may go out back to back, and how long it takes to earn one back */
    private val burst: Int = 100,
    private val earnMs: Long = 2000,
    private val breaks: List<Long> = listOf(30, 120, 300, 600, 1200, 1800).map { it * 1000L },
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val slots = Semaphore(AT_ONCE)
    private val turns = Mutex()
    private val first = Mutex()
    private var earned = burst.toDouble()
    private var countedAt = clock()
    @Volatile private var refusals = 0
    @Volatile private var refusedAt = 0L
    private var answersSince = 0

    private val _pausedUntil = MutableStateFlow<Long?>(null)
    /** when asking goes on, while YouTube wants a break */
    val pausedUntil: StateFlow<Long?> = _pausedUntil.asStateFlow()

    /** runs [work] when it's its turn, again after a break when YouTube asks for one */
    suspend fun <T> ask(work: suspend () -> T): T = slots.withPermit {
        var answer: Answer<T>? = null
        while (answer == null) answer = if (refusals > 0) first.withLock { attempt(work) } else attempt(work)
        answer.value
    }

    /** nothing saved up: for an app opened again soon after YouTube refused */
    fun startSlowly() {
        earned = 1.0
        countedAt = clock()
    }

    /** how long [requests] more will take because of the pace alone */
    fun timeFor(requests: Int): Long = ((requests - earnedBy(clock())).coerceAtLeast(0.0) * earnMs).toLong()

    private class Answer<T>(val value: T)

    /** null when YouTube wants a break */
    private suspend fun <T> attempt(work: suspend () -> T): Answer<T>? {
        while (true) {
            // the phone may sleep through a delay, so the clock decides
            val left = (_pausedUntil.value ?: break) - clock()
            if (left <= 0) {
                _pausedUntil.value = null
                break
            }
            delay(left.coerceAtMost(CHECK_MS))
        }
        turn()
        val began = clock()
        return try {
            Answer(work()).also { answered() }
        } catch (e: YouTubeException) {
            if (!e.wantsBreak) throw e
            refused(began)
            null
        }
    }

    private fun earnedBy(now: Long) = (earned + (now - countedAt).coerceAtLeast(0) / earnMs.toDouble()).coerceAtMost(burst.toDouble())

    private suspend fun turn() = turns.withLock {
        while (true) {
            val now = clock()
            earned = earnedBy(now)
            countedAt = now
            if (earned >= 1) break
            delay(((1 - earned) * earnMs).toLong().coerceAtLeast(1))
        }
        earned -= 1
    }

    /** one answer isn't peace yet: the next break is only short again after a few dozen */
    private fun answered() = synchronized(this) {
        if (refusals > 0 && ++answersSince >= PEACE) refusals = 0
    }

    private suspend fun refused(began: Long) = turns.withLock {
        // others already on their way when the first one was refused don't make the break longer
        if (refusals > 0 && began <= refusedAt) return@withLock
        refusedAt = clock()
        val until = refusedAt + breaks[refusals.coerceAtMost(breaks.lastIndex)]
        _pausedUntil.value = until
        // what was saved up is gone: after the break it's one at a time
        earned = 1.0
        countedAt = until
        answersSince = 0
        refusals++
    }

    private companion object {
        const val AT_ONCE = 3
        const val PEACE = 30
        const val CHECK_MS = 15_000L
    }
}
