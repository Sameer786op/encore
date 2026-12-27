package app.encore.player.sources

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.onTimeout
import kotlinx.coroutines.selects.select
import java.io.IOException

/** every way was tried, and [reasons] says why each didn't work */
class NoneWorked(val reasons: List<Throwable>) : IOException(reasons.lastOrNull()?.message ?: "There was no way to try", reasons.lastOrNull())

/**
 * The first of [ways] that works. Each sets out [apartMs] after the one before it, or at once when that one fails, so a good
 * first way is usually the only one tried; the others are called off as soon as one has worked.
 */
@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
suspend fun <W, T> firstToWork(ways: List<W>, apartMs: Long, go: suspend (W) -> T): T = coroutineScope {
    val answers = Channel<Result<T>>(Channel.UNLIMITED)
    val out = ArrayList<Job>()
    val reasons = ArrayList<Throwable>()
    fun next() {
        val way = ways.getOrNull(out.size) ?: return
        out += launch {
            answers.send(
                try {
                    Result.success(go(way))
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Result.failure(e)
                },
            )
        }
    }
    next()
    try {
        while (reasons.size < ways.size) {
            // nothing by then: the next one sets out too
            val answer = select<Result<T>?> {
                answers.onReceive { it }
                if (out.size < ways.size) onTimeout(apartMs) { null }
            }
            if (answer == null) next() else {
                answer.onSuccess { return@coroutineScope it }
                reasons += answer.exceptionOrNull()!!
                next()
            }
        }
        throw NoneWorked(reasons)
    } finally {
        out.forEach { it.cancel() }
    }
}
