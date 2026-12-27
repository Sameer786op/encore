package app.encore.player.core

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertSame
import kotlin.test.assertTrue

class CollectionsTest {
    private fun song(id: String, title: String = id, artist: String = "Artist", album: String? = null, ms: Long = 200_000) =
        youtubeTrack(id, title, listOf(ArtistRef(name = artist)), album?.let { AlbumRef(title = it) }, ms, artwork = "cover-$id")

    @Test fun `playlists are made, filled, renamed, rearranged and deleted`() {
        var c = Collections().createPlaylist("  ", listOf(song("a")), now = 1)
        val id = c.playlists.single().id
        assertEquals("New playlist", c.playlists.single().name)
        c = c.renamePlaylist(id, " Night drive ", now = 2).renamePlaylist(id, "   ", now = 3)
        assertEquals("Night drive", c.playlist(id)!!.name)
        assertEquals(2, c.playlist(id)!!.updatedAt)
        c = c.addToPlaylist(id, listOf(song("b"), song("a")), now = 4)
        assertEquals(listOf("a", "b", "a"), c.playlist(id)!!.tracks.map { it.sourceId })
        val items = c.playlist(id)!!.items
        c = c.reorderPlaylist(id, listOf(items[2].itemId, "gone", items[0].itemId), now = 5)
        assertEquals(listOf(items[2], items[0], items[1]), c.playlist(id)!!.items)
        c = c.removeFromPlaylist(id, items[0].itemId, now = 6)
        assertEquals(listOf(items[2], items[1]), c.playlist(id)!!.items)
        assertSame(c, c.removeFromPlaylist(id, "gone", now = 7))
        assertTrue(c.deletePlaylist(id).playlists.isEmpty())
    }

    @Test fun `a length learned while playing goes to every copy that lacks one`() {
        val c = Collections().createPlaylist("A", listOf(song("a", ms = 0), song("b", ms = 5), song("a", ms = 7)), now = 1)
        assertEquals(listOf(9L, 5L, 7L), c.withLength("youtube:a", 9).playlists.single().tracks.map { it.durationMs })
        assertSame(c, c.withLength("youtube:b", 9))
    }

    @Test fun `saving an album again keeps when it was first saved`() {
        val album = AlbumSummary("x", "Old title")
        var c = Collections().setSaved(album, true, now = 1).setSaved(AlbumSummary("y", "Other"), true, now = 2)
        c = c.setSaved(album.copy(title = "New title"), true, now = 3)
        assertEquals(SavedAlbum(album.copy(title = "New title"), 1), c.albums.last())
        assertFalse(c.setSaved(album, false, now = 4).isSaved("x"))
        val artist = ArtistSummary("p", "Someone")
        assertTrue(Collections().setFollowing(artist, true, now = 1).isFollowing("p"))
    }

    @Test fun `finding ignores case and accents and takes words in any order`() {
        assertTrue(matchesFind("beyonce halo", "Halo", "Beyoncé"))
        assertTrue(matchesFind("  ", "anything"))
        assertFalse(matchesFind("halo adele", "Halo", "Beyoncé"))
    }

    @Test fun `names sort the way people count`() {
        assertEquals(listOf("Track 1", "track 2", "Track 10"), listOf("Track 10", "Track 1", "track 2").sortedWith { a, b -> compareText(a, b) })
        assertEquals(0, compareText("Émile", "emile"))
    }

    @Test fun `songs are found and sorted, keeping their place in the list`() {
        val songs = listOf(song("1", "Zebra", "B", ms = 3), song("2", "apple", "A", ms = 9), song("3", "Mango", "A", ms = 1))
        assertEquals(listOf(1, 2, 0), findTracks(songs, "", TrackSort.Title).map { it.index })
        assertEquals(listOf(1, 2, 0), findTracks(songs, "", TrackSort.Artist).map { it.index })
        assertEquals(listOf(2, 0, 1), findTracks(songs, "", TrackSort.Duration).map { it.index })
        assertEquals(listOf(0), findTracks(songs, "zeb", TrackSort.Custom).map { it.index })
    }

    @Test fun `a playlist's cover is four songs or one`() {
        assertEquals(4, mosaicArtwork((1..6).map { song("$it") }).size)
        assertEquals(listOf("cover-1"), mosaicArtwork(listOf(song("1"), song("2"))))
    }
}
