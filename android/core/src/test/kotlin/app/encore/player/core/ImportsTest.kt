package app.encore.player.core

import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

// Playlist links and data exports: the desktop's links.test.ts and exports.test.ts cases.

class LinksTest {
    private fun spotify(kind: SpotifyKind, id: String) = ParsedLink.Spotify(kind, id)
    private fun youtube(kind: YouTubeKind, id: String) = ParsedLink.YouTube(kind, id)

    @Test fun `Spotify links and URIs`() {
        assertEquals(spotify(SpotifyKind.Playlist, "37i9dQZF1DXcBWIGoYBM5M"), parseLink("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc"))
        assertEquals(spotify(SpotifyKind.Album, "4yP0hdKOZPNshxUOjY0cZj"), parseLink("open.spotify.com/intl-de/album/4yP0hdKOZPNshxUOjY0cZj"))
        assertEquals(spotify(SpotifyKind.Track, "0DiWol3AO6WpXZgp0goxAV"), parseLink("spotify:track:0DiWol3AO6WpXZgp0goxAV"))
        assertNull(parseLink("https://open.spotify.com/artist/4tZwfgrHOc3mvqYlEYSvVi"))
    }

    @Test fun `Apple Music links`() {
        assertEquals(AppleKind.Playlist, assertIs<ParsedLink.Apple>(parseLink("https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb")).kind)
        assertEquals("1499378617", assertIs<ParsedLink.Apple>(parseLink("https://music.apple.com/in/album/after-hours/1499378108?i=1499378617")).songId)
    }

    @Test fun `YouTube links, with mixes and liked songs told apart`() {
        assertEquals(youtube(YouTubeKind.Playlist, "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i"), parseLink("https://music.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i"))
        assertEquals(youtube(YouTubeKind.Playlist, "PLabc"), parseLink("https://www.youtube.com/watch?v=J7p4bzqLvCw&list=PLabc"))
        assertEquals(youtube(YouTubeKind.Video, "J7p4bzqLvCw"), parseLink("https://www.youtube.com/watch?v=J7p4bzqLvCw&list=RDJ7p4bzqLvCw"))
        assertEquals(youtube(YouTubeKind.Album, "MPREb_4U7yfKKFZLv"), parseLink("https://music.youtube.com/browse/MPREb_4U7yfKKFZLv"))
        assertEquals(youtube(YouTubeKind.Video, "J7p4bzqLvCw"), parseLink("https://youtu.be/J7p4bzqLvCw"))
        assertEquals(youtube(YouTubeKind.Mix, "RDTMAK5uy_x"), parseLink("https://music.youtube.com/playlist?list=RDTMAK5uy_x"))
        assertEquals(youtube(YouTubeKind.Liked, "LM"), parseLink("https://music.youtube.com/playlist?list=LM"))
        assertEquals(youtube(YouTubeKind.Playlist, "OLAK5uy_l4"), parseLink("https://music.youtube.com/playlist?list=OLAK5uy_l4&si=x"))
    }

    @Test fun `the link is found in a whole shared message`() {
        assertEquals("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1", findLink("Check out this playlist on Spotify! https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1"))
        assertEquals("https://youtu.be/J7p4bzqLvCw", findLink("listen (https://youtu.be/J7p4bzqLvCw)."))
        assertEquals(spotify(SpotifyKind.Album, "4yP0hdKOZPNshxUOjY0cZj"), parseLink("my mix spotify:album:4yP0hdKOZPNshxUOjY0cZj"))
    }

    @Test fun `everything else is turned away`() {
        for (text in listOf("hello", "", "two words", "https://soundcloud.com/someone/sets/mix", "https://example.com/playlist?list=PL1")) assertNull(parseLink(text), text)
        assertTrue(isShortLink("https://spotify.link/abcdef"))
        assertFalse(isShortLink("https://open.spotify.com/album/4yP0hdKOZPNshxUOjY0cZj"))
        assertEquals("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", fullLinkIn("""<a href="https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=1">"""))
    }

    private fun embed(entity: String) = """<html><script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"state":{"data":{"entity":$entity}}}}}</script></html>"""

    @Test fun `a Spotify page is read, with a word at its limit`() {
        val rows = (0 until 100).joinToString(",") { """{"title":"Song $it","subtitle":"Daft Punk, Pharrell Williams","duration":200000,"uri":"spotify:track:$it"}""" }
        val list = spotifyFromEmbed(embed("""{"name":"Big playlist","trackList":[$rows]}"""), SpotifyKind.Playlist)
        assertEquals("Big playlist", list.name)
        assertEquals(SourceTrack("Song 0", listOf("Daft Punk", "Pharrell Williams"), durationMs = 200_000, externalId = "spotify:track:0"), list.tracks[0])
        assertTrue("first 100 songs" in list.note!!)
        val song = spotifyFromEmbed(embed("""{"name":"Blinding Lights","artists":[{"name":"The Weeknd"}],"duration":200040,"uri":"spotify:track:0V"}"""), SpotifyKind.Track)
        assertEquals(listOf(SourceTrack("Blinding Lights", listOf("The Weeknd"), durationMs = 200_040, externalId = "spotify:track:0V")), song.tracks)
        assertFailsWith<LinkException> { spotifyFromEmbed("<html></html>", SpotifyKind.Playlist) }
    }

    @Test fun `why a Spotify playlist shows nothing is said, with what to do`() {
        fun said(html: String, kind: SpotifyKind = SpotifyKind.Playlist) = assertFailsWith<LinkException> { spotifyFromEmbed(html, kind) }.message!!
        // what Spotify answered on 2026-12-29 for private and deleted playlists, and for someone's Your Top Songs
        val gone = """<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"status":404,"title":"Page not found"}}}</script>"""
        assertTrue("private" in said(gone) && "Make public" in said(gone))
        assertTrue("doesn’t have that one" in said(gone, SpotifyKind.Album))
        val own = said(embed("""{"name":"Your Top Songs 2026","uri":"spotify:playlist:37i9dQZEVXgvuLLK4005a0","trackList":[]}"""))
        assertTrue("“Your Top Songs 2026” for one listener" in own && "new playlist" in own)
        assertEquals("“New” has no songs in it yet.", said(embed("""{"name":"New","uri":"spotify:playlist:3cEYpjA9oz9GiPac4AsH4n","trackList":[]}""")))
        assertTrue("Try again" in said("<html></html>"))
    }

    @Test fun `songs copied out of the Spotify app are a list`() {
        val (a, b, c) = listOf("4rzfv0JLZfVhOhbSQ8o5jZ", "0VjIjW4GlUZAMYd2vXMi3b", "4cOdK2wGLETKBW3PvgPWqT")
        val lines = "https://open.spotify.com/track/$a\nhttps://open.spotify.com/track/$b?si=1\r\nspotify:track:$c\nhttps://open.spotify.com/intl-de/track/$a"
        assertEquals(listOf(a, b, c), copiedSongs(lines))
        // a field of one line drops the line ends
        assertEquals(listOf(a, b, c), copiedSongs(lines.replace(Regex("\\s+"), "")))
        assertTrue(copiedSongs("https://open.spotify.com/track/$a").isEmpty() && copiedSongs("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M").isEmpty())
        val song = SourceTrack("One", listOf("X"))
        assertEquals(LinkContents("Songs from Spotify", listOf(song)), songsFromCopies(listOf(song), 1))
        assertEquals("1 of the 2 songs couldn’t be read. Only the first 2 songs were taken. Paste the rest separately.", songsFromCopies(listOf(song, null), 5).note)
    }

    @Test fun `an Apple Music page is read, and a cut-off list noticed`() {
        val page = """<script type="application/json" id="serialized-server-data">{"data":[{"intent":{},"data":{"sections":[
            {"itemKind":"containerDetailHeaderLockup","items":[{"title":"Today's Hits"}]},
            {"itemKind":"trackLockup","items":[{"title":"Housewife","artistName":"Tate McRae","duration":208810,"tertiaryLinks":[{"title":"Housewife - Single"}],"contentDescriptor":{"identifiers":{"storeAdamID":"1"}}}]},
            {"itemKind":"containerDetailTracklistFooterLockup","items":[{"description":"1,250 songs, 70 hours"}]}]}}]}</script>"""
        val list = appleFromPage(page, AppleKind.Playlist)
        assertEquals("Today's Hits", list.name)
        assertEquals(listOf(SourceTrack("Housewife", listOf("Tate McRae"), "Housewife - Single", 208_810, externalId = "1")), list.tracks)
        assertTrue("1 of 1250" in list.note!!)
    }
}

class ExportsTest {
    @get:Rule val temporary = TemporaryFolder()

    private fun zipOf(vararg files: Pair<String, ByteArray>): ByteArray = ByteArrayOutputStream().also { out ->
        ZipOutputStream(out).use { zip -> for ((name, content) in files) { zip.putNextEntry(ZipEntry(name)); zip.write(content); zip.closeEntry() } }
    }.toByteArray()

    private fun read(zip: ByteArray, name: String = "export.zip"): ParsedExport {
        val opened = ArrayList<ZipFile>()
        try {
            return readExport(exportFiles(File(temporary.root, "it.zip").apply { writeBytes(zip) }, temporary.root, opened), name)
        } finally {
            opened.forEach { it.close() }
        }
    }

    private fun file(name: String, text: String) = ExportFile(name) { text.toByteArray() }

    @Test fun `CSV with quotes, commas, newlines and a byte order mark`() {
        val rows = parseCsv("\uFEFFTrack Name,Artist Name(s)\r\n\"Hello, World\",\"A \"\"quoted\"\" artist\"\n\"Two\nlines\",B\n")
        assertEquals(listOf(listOf("Track Name", "Artist Name(s)"), listOf("Hello, World", "A \"quoted\" artist"), listOf("Two\nlines", "B")), rows)
        assertEquals(mapOf("track name" to "Hello, World", "artist name(s)" to "A \"quoted\" artist"), csvObjects(rows)[0])
    }

    @Test fun `Spotify's liked songs and playlists`() {
        val library = """{"tracks":[{"artist":"Daft Punk","album":"Discovery","track":"One More Time","uri":"spotify:track:0D"},{"artist":"Tame Impala","album":"Currents","track":"The Less I Know The Better","uri":"spotify:track:6K"}],"albums":[]}"""
        val playlists = """{"playlists":[{"name":"Road Trip","items":[{"track":{"trackName":"Mr. Brightside","artistName":"The Killers","albumName":"Hot Fuss","trackUri":"spotify:track:00"},"episode":null},{"track":null,"episode":{"episodeName":"A podcast"}}]},{"name":"Empty","items":[]}]}"""
        val parsed = read(zipOf("Spotify Account Data/YourLibrary.json" to library.toByteArray(), "Spotify Account Data/Playlist1.json" to playlists.toByteArray(), "Spotify Account Data/Read Me First.pdf" to ByteArray(3)))
        assertEquals(ImportOrigin.Spotify, parsed.origin)
        assertEquals(listOf("Liked Songs", "Road Trip"), parsed.collections.map { it.name })
        assertEquals(ImportDestination.Liked, parsed.collections[0].destination)
        assertEquals(listOf("One More Time", "The Less I Know The Better"), parsed.collections[0].tracks.map { it.title })
        assertEquals(listOf(SourceTrack("Mr. Brightside", listOf("The Killers"), "Hot Fuss", externalId = "spotify:track:00")), parsed.collections[1].tracks)
    }

    @Test fun `an export with only a history is known but holds nothing yet`() {
        assertEquals(emptyList(), read(zipOf("Streaming_History_Audio_2021_0.json" to "[]".toByteArray())).collections)
    }

    @Test fun `Takeout's playlists in the new and the old layout`() {
        assertEquals(listOf("J7p4bzqLvCw", "fJ9rUzIMcZQ"), videoIdsFromCsv("Video ID,Playlist Video Creation Timestamp\nJ7p4bzqLvCw,2024\nfJ9rUzIMcZQ,2024\n"))
        assertEquals(listOf("J7p4bzqLvCw"), videoIdsFromCsv("Playlist Id,Channel Id,Title\nPLxxxx,UCxxxx,Gym\n\nVideo Id,Time Added\nJ7p4bzqLvCw,2024-01-01 00:00:00 UTC\n"))
        val root = "Takeout/YouTube and YouTube Music/playlists"
        val parsed = read(zipOf(
            "$root/playlists.csv" to "Playlist ID,Playlist Title (Original)\nPLx,Gym\n".toByteArray(),
            "$root/Gym-videos.csv" to "Video ID,Playlist Video Creation Timestamp\nJ7p4bzqLvCw,2024\n".toByteArray(),
            "$root/Liked music-videos.csv" to "Video ID,Playlist Video Creation Timestamp\nfJ9rUzIMcZQ,2024\n".toByteArray(),
        ))
        assertEquals(ImportOrigin.YouTube, parsed.origin)
        assertEquals(listOf(ImportDestination("Gym"), ImportDestination.Liked), parsed.collections.map { it.destination })
        assertEquals(listOf("J7p4bzqLvCw", "fJ9rUzIMcZQ"), parsed.collections.flatMap { it.tracks }.map { it.videoId })
    }

    @Test fun `Apple's zips inside zips`() {
        val tracks = """[{"Title":"Blinding Lights","Artist":"The Weeknd","Album":"After Hours","Track Duration":200040,"Track Identifier":111,"Track Like Rating":"LOVE"},{"Title":"Halo","Artist":"Beyoncé","Album":"I Am... Sasha Fierce","Track Duration":261640,"Track Identifier":222}]"""
        val lists = """[{"Title":"Late night","Playlist Item Identifiers":[222,111,999]}]"""
        val inner = zipOf(
            "Apple Media Services/Apple Music Library Tracks.json.zip" to zipOf("Apple Music Library Tracks.json" to tracks.toByteArray()),
            "Apple Media Services/Apple Music Library Playlists.json.zip" to zipOf("Apple Music Library Playlists.json" to lists.toByteArray()),
        )
        val parsed = read(zipOf("Apple_Media_Services.zip" to inner))
        assertEquals(ImportOrigin.Apple, parsed.origin)
        assertEquals(listOf("Loved songs", "Apple Music library", "Late night"), parsed.collections.map { it.name })
        assertEquals(listOf(listOf("Blinding Lights"), listOf("Blinding Lights", "Halo"), listOf("Halo", "Blinding Lights")), parsed.collections.map { list -> list.tracks.map { it.title } })
        assertEquals(200_040, parsed.collections[0].tracks[0].durationMs)
    }

    @Test fun `playlist CSVs from Exportify and TuneMyMusic`() {
        val exportify = "\"Track URI\",\"Track Name\",\"Artist URI(s)\",\"Artist Name(s)\",\"Album Name\",\"Track Duration (ms)\"\n\"spotify:track:1\",\"Levitating (feat. DaBaby)\",\"a,b\",\"Dua Lipa,DaBaby\",\"Future Nostalgia\",\"203064\""
        val one = readExport(listOf(file("Workout.csv", exportify)), "Workout.csv")
        assertEquals(ImportOrigin.Spotify to "Workout", one.origin to one.collections[0].name)
        assertEquals(SourceTrack("Levitating (feat. DaBaby)", listOf("Dua Lipa", "DaBaby"), "Future Nostalgia", 203_064, externalId = "spotify:track:1"), one.collections[0].tracks[0])
        val two = readExport(listOf(file("t.csv", "Track name,Artist name,Album,Playlist name,Type\nHalo,Beyoncé,I Am,Liked Songs,Favorite\nYellow,Coldplay,Parachutes,Chill,Playlist")), "t.csv")
        assertEquals(listOf(ImportDestination.Liked, ImportDestination("Chill")), two.collections.map { it.destination })
        assertEquals(ImportOrigin.Csv, two.origin)
    }

    @Test fun `it says so when a file isn't an export it knows`() {
        assertFailsWith<UnrecognizedExport> { readExport(listOf(file("notes.csv", "a,b\n1,2\n")), "notes.csv") }
        assertFailsWith<UnrecognizedExport> { read(zipOf("photo.json" to "{}".toByteArray())) }
    }
}
