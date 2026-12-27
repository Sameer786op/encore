package app.encore.player.youtube

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runTest
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

@OptIn(ExperimentalCoroutinesApi::class)
class SearchPaceTest {
    private fun TestScope.pace(burst: Int = 100) = SearchPace(burst = burst, clock = { currentTime })

    @Test fun `a playlist's worth goes at once, the rest one every two seconds`() = runTest {
        val pace = pace(burst = 10)
        val at = (1..15).map { async { pace.ask { currentTime } } }.awaitAll()
        assertEquals(List(10) { 0L } + listOf(2000L, 4000L, 6000L, 8000L, 10_000L), at)
        // resting earns it back, never more than a playlist's worth
        testScheduler.advanceTimeBy(1_000_000)
        assertEquals(0, pace.timeFor(10))
        assertEquals(10_000, pace.timeFor(15))
        pace.startSlowly()
        assertEquals(8000, pace.timeFor(5))
    }

    @Test fun `when YouTube refuses, everything waits, one asks first, and nothing is lost`() = runTest {
        val pace = pace()
        val closedUntil = 2 * 60_000L
        val asked = ArrayList<Long>()
        val answers = (1..6).map { n ->
            async {
                pace.ask {
                    asked += currentTime
                    kotlinx.coroutines.delay(500)
                    if (currentTime < closedUntil) throw YouTubeException("sorry", 403)
                    n
                }
            }
        }
        testScheduler.advanceTimeBy(1000)
        // three were on their way; together they make one break
        assertEquals(3, asked.size)
        assertEquals(30_500L, pace.pausedUntil.value)
        assertEquals((1..6).toList(), answers.awaitAll())
        assertNull(pace.pausedUntil.value)
        // a single try after half a minute, another two minutes later, and then the rest, one every two seconds
        assertEquals(listOf(0L, 0L, 0L, 30_500L) + List(6) { 151_000L + it * 2000 }, asked)
        // a refusal soon after still counts as the same trouble; after thirty answers it's a new one
        suspend fun refusedAgain(): Long {
            val start = currentTime
            val stuck = launch { pace.ask { throw YouTubeException("sorry", 429) } }
            while (pace.pausedUntil.value == null) kotlinx.coroutines.delay(10)
            stuck.cancel()
            return (pace.pausedUntil.value!! - start) / 10_000 * 10_000
        }
        assertEquals(300_000, refusedAgain())
        repeat(30) { pace.ask { } }
        assertEquals(30_000, refusedAgain())
    }

    @Test fun `other failures are the caller's`() = runTest {
        assertFailsWith<YouTubeException> { pace().ask { throw YouTubeException("gone", 404) } }
        assertFailsWith<IOException> { pace().ask { throw IOException("offline") } }
    }
}
