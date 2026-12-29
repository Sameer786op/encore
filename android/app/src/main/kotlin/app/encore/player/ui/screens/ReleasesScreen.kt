package app.encore.player.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.encore.player.core.ReleaseItem
import app.encore.player.ui.AlbumCard
import app.encore.player.ui.BigTitle
import app.encore.player.ui.CardPlaceholders
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Message
import app.encore.player.ui.Page
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.StatusBarSpace

/** what your artists put out: the new ones first, then this year's */
@Composable
fun ReleasesScreen() {
    val ui = LocalAppUi.current
    val releases = ui.graph.releases
    val shown by releases.shown.collectAsState()
    val busy by releases.busy.collectAsState()
    val columns = columns()
    val (new, year) = shown.partition { it.isNew }
    fun LazyListScope.shelf(title: String, items: List<ReleaseItem>) {
        if (items.isEmpty()) return
        item(key = title) {
            Column(Modifier.padding(top = 14.dp, bottom = 2.dp)) { SectionTitle(title) }
        }
        cards(items, columns, { it.album.id }) { item, width -> AlbumCard(item.album, width = width, subtitle = listOfNotNull(item.album.kind, item.artist.name).joinToString(" · ")) }
    }
    Page(title = "New releases", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 48.dp)
                BigTitle("New releases")
            }
        }
        shelf("New from your artists", new)
        shelf("Out this year", year)
        if (shown.isEmpty()) item(key = "none") {
            if (busy) Column {
                Spacer(Modifier.height(14.dp))
                CardPlaceholders()
            } else Message(Icons.Bell, "Nothing yet", "Follow an artist, or play a few songs. What they put out shows up here.")
        }
    }
}
