package app.encore.player.core

import kotlinx.serialization.json.Json
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Matching songs from other services to YouTube Music, and the rules of an import: the desktop's
// matching.test.ts and manager.test.ts cases.

private var made = 0
private fun yt(title: String, artists: List<String>, seconds: Int) = youtubeTrack("vid${made++}", title, artists.map { ArtistRef(name = it) }, durationMs = seconds * 1000L)
private fun src(title: String, artists: List<String>, seconds: Int? = null) = SourceTrack(title, artists, durationMs = seconds?.let { it * 1000L })
private fun best(source: SourceTrack, vararg tracks: Track) = rankCandidates(source, tracks.toList()).firstOrNull()

class SongMatchTest {
    @Test fun `version tags are spotted and neutral ones ignored`() {
        assertEquals(setOf("live"), versionTags("Yellow (Live in Buenos Aires)"))
        assertEquals(setOf("sped up"), versionTags("Heat Waves (Sped Up)"))
        assertEquals(emptySet(), versionTags("Bohemian Rhapsody - Remastered 2011"))
        assertEquals(emptySet(), versionTags("Mixtape Intro"))
        assertEquals(setOf("edit"), versionTags("Song (Radio Edit)"))
    }

    @Test fun `the same song from different services has the same key`() {
        assertEquals(songKey("The Weeknd", "Save Your Tears"), songKey("The Weeknd - Topic", "Save Your Tears"))
        assertEquals(songKey("The Kid LAROI, Justin Bieber", "STAY (with Justin Bieber)"), songKey("The Kid LAROI", "Stay"))
        assertNotEquals(songKey("Coldplay", "Yellow"), songKey("Coldplay", "Yellow (Live)"))
    }

    @Test fun `exact matches are taken without asking, features or not`() {
        val lights = src("Blinding Lights", listOf("The Weeknd"), 200)
        assertEquals(MatchStatus.Matched, classify(lights, best(lights, yt("Blinding Lights", listOf("The Weeknd"), 202))))
        val stay = src("STAY (with Justin Bieber)", listOf("The Kid LAROI", "Justin Bieber"), 141)
        assertEquals(MatchStatus.Matched, classify(stay, best(stay, yt("Stay", listOf("The Kid LAROI", "Justin Bieber"), 142))))
        val love = src("Crazy In Love (feat. Jay-Z)", listOf("Beyoncé", "JAY-Z"), 236)
        assertEquals(MatchStatus.Matched, classify(love, best(love, yt("Crazy In Love (feat. JAY Z)", listOf("Beyonce - Topic"), 236))))
    }

    @Test fun `the studio version, the right artist and the full length win`() {
        val yellow = src("Yellow", listOf("Coldplay"), 266)
        val live = yt("Yellow (Live in Buenos Aires)", listOf("Coldplay"), 290)
        val studio = yt("Yellow", listOf("Coldplay"), 267)
        assertEquals(studio, best(yellow, live, studio)?.track)
        assertEquals(live, best(src("Yellow - Live", listOf("Coldplay"), 290), studio, live)?.track)
        val hello = src("Hello", listOf("Adele"), 295)
        val richie = yt("Hello", listOf("Lionel Richie"), 249)
        val adele = yt("Hello", listOf("Adele"), 296)
        assertEquals(adele, best(hello, richie, adele)?.track)
        assertNotEquals(MatchStatus.Matched, classify(hello, MatchCandidate(richie, 0.0)))
        val strobe = src("Strobe", listOf("deadmau5"), 637)
        val radio = yt("Strobe (Radio Edit)", listOf("deadmau5"), 213)
        val full = yt("Strobe", listOf("deadmau5"), 636)
        assertNotEquals(MatchStatus.Matched, classify(strobe, best(strobe, radio)))
        assertNotEquals(MatchStatus.Matched, classify(strobe, best(strobe, yt("Strobe", listOf("deadmau5"), 213))))
        assertEquals(full, best(strobe, radio, full)?.track)
    }

    @Test fun `a sped up version isn't taken for the song, and nothing close is not found`() {
        val heat = src("Heat Waves", listOf("Glass Animals"), 238)
        assertNotEquals(MatchStatus.Matched, classify(heat, best(heat, yt("Heat Waves (Sped Up)", listOf("Glass Animals"), 190))))
        val demo = src("Some Obscure Demo", listOf("Unknown Band"), 200)
        assertEquals(MatchStatus.Missing, classify(demo, best(demo, yt("Completely Different", listOf("Someone Else"), 180))))
        assertEquals(MatchStatus.Missing, classify(demo, null))
    }

    @Test fun `any artist in common counts, but not a cover`() {
        val film = src("Saiyaara (From \"Saiyaara\")", listOf("Tanishk Bagchi", "Faheem Abdullah", "Arslan Nizami", "Irshad Kamil"), 371)
        assertEquals(MatchStatus.Matched, classify(film, best(film, yt("Saiyaara (Movie: Saiyaara)", listOf("Faheem Abdullah", "Arslan Nizami", "Irshad Kamil"), 371))))
        val kuduro = src("Danza Kuduro", listOf("Don Omar", "Lucenzo"), 199)
        assertEquals(MatchStatus.Matched, classify(kuduro, best(kuduro, yt("Danza Kuduro (feat. Don Omar)", listOf("Lucenzo"), 197))))
        assertNotEquals(MatchStatus.Matched, classify(kuduro, best(kuduro, yt("Danza Kuduro", listOf("Party Band"), 199))))
    }

    @Test fun `a music video's title is read as its song`() {
        val dance = src("One Dance", listOf("Drake", "Wizkid", "Kyla"), 174)
        val video = videoAsSong(dance, yt("Drake - One Dance (Lyrics) ft. Wizkid & Kyla", listOf("Billion Stars"), 175))
        assertEquals("One Dance" to listOf("Drake", "Wizkid", "Kyla"), video.title to video.artists.map { it.name })
        assertEquals(MatchStatus.Matched, classify(dance, best(dance, video)))
        assertEquals("Kesariya", videoAsSong(src("Kesariya", listOf("Arijit Singh"), 268), yt("Kesariya - Arijit Singh | Brahmastra", listOf("Sony Music India"), 268)).title)
        // an edit keeps saying it's an edit
        val turned = videoAsSong(dance, yt("Drake - One Dance (8D Audio)", listOf("8D Tunes"), 174))
        assertNotEquals(MatchStatus.Matched, classify(dance, best(dance, turned)))
    }

    @Test fun `a precise search and a looser one`() {
        assertEquals(listOf("Levitating Dua Lipa", "Levitating"), searchQueries(src("Levitating (feat. DaBaby)", listOf("Dua Lipa"))))
        assertEquals(listOf("Untitled"), searchQueries(src("Untitled", emptyList())))
    }
}

class ImportJobTest {
    private val blinding = src("Blinding Lights", listOf("The Weeknd"), 200)
    private val heat = src("Heat Waves", listOf("Glass Animals"), 238)
    private val lights = yt("Blinding Lights", listOf("The Weeknd"), 201)

    private fun job(vararg sources: SourceTrack, to: ImportDestination = ImportDestination("Mix")) = ImportJob.of("Mix", ImportOrigin.Spotify, to, sources.toList(), now = 1)

    @Test fun `doubtful songs are asked about and the right ones added`() {
        val fast = yt("Heat Waves (Sped Up)", listOf("Glass Animals"), 190)
        var job = job(blinding, heat, src("Gone", listOf("Nobody")))
        assertEquals(ImportStatus.Matching to listOf(0, 1, 2), job.status to job.pending)
        job = job.settle(0, rankCandidates(blinding, listOf(lights))).settle(1, rankCandidates(heat, listOf(fast))).settle(2, null)
        assertEquals(ImportStatus.Review, job.status)
        assertEquals(listOf(MatchStatus.Matched, MatchStatus.Review, MatchStatus.Missing), job.items.map { it.status })
        assertEquals(listOf(lights), job.tracksToAdd)
        assertEquals(listOf(lights, fast), job.acceptSuggestions().tracksToAdd)
    }

    @Test fun `another song can be picked, or one left out`() {
        val other = yt("Heat Waves", listOf("Glass Animals"), 238)
        val job = job(blinding, heat).settle(0, rankCandidates(blinding, listOf(lights))).settle(1, emptyList()).choose(1, other).choose(0, null)
        assertEquals(listOf(MatchStatus.Skipped, MatchStatus.Accepted), job.items.map { it.status })
        assertEquals(listOf(other), job.tracksToAdd)
    }

    @Test fun `ready-made songs need no search, and video ids get their names`() {
        val job = job(lights.asSource(), SourceTrack("", videoId = "J7p4bzqLvCw"))
        assertEquals(listOf(1), job.pending)
        val done = job.settle(1, listOf(MatchCandidate(yt("Found Title", listOf("Found Artist"), 200), 1.0)))
        assertEquals("Found Title" to listOf("Found Artist"), done.items[1].source.title to done.items[1].source.artists)
        assertEquals(MatchStatus.Matched, done.items[1].status)
        // a video that's gone is not found
        assertEquals(MatchStatus.Missing, job.settle(1, null).items[1].status)
        assertEquals(ImportStatus.Review, job(lights.asSource()).status)
    }

    @Test fun `jobs survive saving`() {
        val job = job(blinding, to = ImportDestination.Liked).settle(0, rankCandidates(blinding, listOf(lights)))
        assertEquals(job, Json.decodeFromString(ImportJob.serializer(), Json.encodeToString(ImportJob.serializer(), job)))
    }
}

class MirrorTest {
    private val a = yt("A", listOf("x"), 100)
    private val b = yt("B", listOf("x"), 100)
    private val c = yt("C", listOf("x"), 100)

    @Test fun `an account's copy follows its playlist and keeps when songs were added`() {
        val (first, id) = Collections().mirrorPlaylist(null, "Gym", listOf(a, b), "YouTube Music", 1000)
        val entry = first.playlist(id)!!.items[1]
        val (second, same) = first.mirrorPlaylist(id, "Gym 2", listOf(b.copy(durationMs = 0), c), "YouTube Music", 2000)
        assertEquals(id, same)
        val list = second.playlist(id)!!
        assertEquals("Gym 2" to listOf("B", "C"), list.name to list.tracks.map { it.title })
        // the same entry, its length still known
        assertEquals(entry, list.items[0])
        assertEquals(2000, list.items[1].addedAt)
        // nothing new changes nothing
        assertTrue(second === second.mirrorPlaylist(id, "Gym 2", listOf(b, c), "YouTube Music", 3000).first)
        assertNull(second.detachPlaylist(id).playlist(id)!!.synced)
    }

    @Test fun `a copy that was deleted is made again`() {
        val (made, id) = Collections().mirrorPlaylist("gone", "Gym", listOf(a), "YouTube Music", 1000)
        assertNotEquals("gone", id)
        assertEquals("YouTube Music", made.playlist(id)?.synced)
    }
}
