package app.encore.player.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsTopHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyHorizontalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.pulltorefresh.PullToRefreshState
import androidx.compose.material3.pulltorefresh.rememberPullToRefreshState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.encore.player.R
import app.encore.player.core.HomeSection
import app.encore.player.core.PlayContext
import app.encore.player.core.Playlist
import app.encore.player.core.PlaylistSort
import app.encore.player.core.Track
import app.encore.player.core.findPlaylists
import app.encore.player.core.forNow
import app.encore.player.core.onRepeat
import app.encore.player.data.Load
import app.encore.player.playback.OfficialShape
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.AlbumCard
import app.encore.player.ui.ArtistCard
import app.encore.player.ui.CardPlaceholders
import app.encore.player.ui.Carousel
import app.encore.player.ui.CarouselPlaceholder
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.Icons
import app.encore.player.ui.LavaButton
import app.encore.player.ui.LikedCard
import app.encore.player.ui.LitText
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.LocalChrome
import app.encore.player.ui.Message
import app.encore.player.ui.MadeCard
import app.encore.player.ui.MineCard
import app.encore.player.ui.OFFICIAL_EDGE
import app.encore.player.ui.OFFICIAL_LEAST
import app.encore.player.ui.OfficialDrag
import app.encore.player.ui.OfficialPlace
import app.encore.player.ui.PlaylistCard
import app.encore.player.ui.ProblemMessage
import app.encore.player.ui.RoundButton
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.Spinner
import app.encore.player.ui.TrackCard
import app.encore.player.ui.TrackRow
import app.encore.player.ui.Txt
import app.encore.player.ui.WaterButton
import app.encore.player.ui.WholeWords
import app.encore.player.ui.heard
import app.encore.player.ui.lake.LocalLake
import app.encore.player.ui.liquid.lava
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.officialFilm
import app.encore.player.ui.overLake
import app.encore.player.ui.pageLeft
import app.encore.player.ui.pageWidth
import app.encore.player.ui.player.FramedCover
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberCoverLook
import app.encore.player.ui.rememberIsNew
import app.encore.player.ui.rememberOfficialShape
import app.encore.player.ui.theme.Vyse
import java.time.LocalDateTime
import java.time.LocalTime
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// Home: the song that's playing standing over the lava lake, then what you've been playing, your playlists, and YouTube
// Music's own shelves. The top stays where it is while the rows slide up over it, and the cover sinks as they come. Pull down
// to ask YouTube Music for its newest songs.

/** the bottom of a root page's big title, from the top of its list */
@Composable
fun rootTitleBottom(): () -> Float {
    val density = LocalDensity.current
    val status = WindowInsets.statusBars.getTop(density)
    // the status bar, BigTitle's top padding and one line of the hero style
    val line = Vyse.type.hero.lineHeight
    return remember(density, status, line) { { status + with(density) { 12.dp.toPx() + line.toPx() } } }
}

/** where the top of Home puts things, in dp */
private class HeroPlaces(width: Dp, screen: Dp, status: Dp, playing: Boolean, fresh: Boolean, /** YouTube's own screen stands in for the cover */ val official: OfficialShape?) {
    /** a phone on its side */
    private val short = screen < 480.dp
    /** the logo and who's signed in */
    val row = status + 5.dp
    // with the water round it, YouTube's screen can't be smaller
    private val size = if (official != null) (OFFICIAL_LEAST + 2 * OFFICIAL_EDGE).dp else if (short) 118.dp else (width * 0.385f).coerceIn(132.dp, if (width > 600.dp) 220.dp else 160.dp)
    val cover = Rect(20f, (row + 52.dp).value, 20f + size.value, (row + 52.dp + size).value)
    /** a film's screen */
    private val film = officialFilm(width, screen).let { Rect(Offset(if (short) 24f else (width.value - it.width) / 2, (row + 58.dp).value), it) }
    /** the song's name goes under a film's screen, and under a cover that leaves no room beside it on a narrow phone */
    val under = !short && (official == OfficialShape.Film || official != null && width < 390.dp)
    val tv = if (official == OfficialShape.Film) film else cover.deflate(OFFICIAL_EDGE)
    /** what's under the logo when nothing plays */
    val greeting = row + if (short) 46.dp else 184.dp
    /** and where the giant letters stand over it */
    val letters = if (playing || short) 0.dp else greeting - 14.dp
    val height = when {
        under -> tv.bottom.dp + 176.dp
        official == OfficialShape.Film -> tv.bottom.dp + 54.dp
        playing -> row + 52.dp + size + 66.dp
        short -> row + 226.dp
        fresh -> row + 446.dp
        else -> row + 372.dp
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen() {
    val ui = LocalAppUi.current
    val lake = LocalLake.current
    val home = ui.pages.home
    val library = ui.library
    val state by home.state.collectAsState()
    val refreshing by home.refreshing.collectAsState()
    val recent by library.recent.collectAsState()
    val liked by library.liked.collectAsState()
    val kept by library.collections.collectAsState()
    val plays by library.plays.collectAsState()
    val queue by ui.playback.queue.collectAsState()
    val current = queue.current?.track
    val fresh = rememberIsNew()
    LaunchedEffect(Unit) { home.refreshIfStale() }

    val repeated by produceState(emptyList(), plays.size) {
        value = withContext(Dispatchers.Default) { onRepeat(plays, System.currentTimeMillis()) }
    }
    val playlists = remember(kept.playlists) { findPlaylists(kept.playlists, "", PlaylistSort.Recent) }

    val allMade by ui.graph.made.playlists.collectAsState()
    val making by ui.graph.made.making.collectAsState()
    val rediscover by ui.graph.made.rediscover.collectAsState()
    // the ones that suit the time of day come first
    val made = remember(allMade) { forNow(allMade, LocalDateTime.now()) }

    var pulled by remember { mutableStateOf(false) }
    LaunchedEffect(refreshing) {
        if (pulled && !refreshing) {
            pulled = false
            if (home.failed) ui.toast("Couldn’t reach YouTube Music. Check your connection.", error = true)
            else ui.toast("Home has the newest songs from YouTube Music", icon = Icons.Refresh)
        }
    }
    val list = rememberLazyListState()
    val taps = ui.nav.reselected[Tab.Home] ?: 0
    LaunchedEffect(taps) { if (taps > 0) list.animateScrollToItem(0) }
    val pull = rememberPullToRefreshState()

    val density = LocalDensity.current
    val config = LocalConfiguration.current
    val status = with(density) { WindowInsets.statusBars.getTop(density).toDp() }
    val official = rememberOfficialShape().takeIf { current != null }
    val width = pageWidth()
    val left = pageLeft().value
    val at = remember(width, config.screenHeightDp, status, current != null, fresh, official) { HeroPlaces(width, config.screenHeightDp.dp, status, current != null, fresh, official) }
    DisposableEffect(lake, at, left, current != null) {
        lake?.shore = { if (list.firstVisibleItemIndex > 0) 0f else (at.height.value - list.firstVisibleItemScrollOffset / density.density).coerceAtLeast(0f) }
        lake?.foot = at.letters.value
        lake?.onHome = if (current != null && official != OfficialShape.Film) at.cover.translate(left, 0f) else null
        // the rows mustn't slide over YouTube's screen: it makes way as they come up to it
        val place = OfficialPlace(at.tv.translate(left, 0f), if (at.official == OfficialShape.Film) 1f else 0f)
        ui.officialAtHome = { if (at.official == null || list.firstVisibleItemIndex > 0 || list.firstVisibleItemScrollOffset / density.density > 24) null else place }
        ui.officialDragAtHome = OfficialDrag({ list.dispatchRawDelta(-it.y) })
        onDispose {
            ui.officialAtHome = { null }
            ui.officialDragAtHome = null
            lake?.shore = { 0f }
            lake?.onHome = null
        }
    }

    PullToRefreshBox(
        isRefreshing = pulled && refreshing,
        onRefresh = {
            pulled = true
            home.refresh()
            ui.graph.made.again()
        },
        state = pull,
        indicator = { PullDrop(pull, pulled && refreshing) },
    ) {
        LazyColumn(Modifier.fillMaxSize(), list, contentPadding = PaddingValues(bottom = LocalChrome.current.bottom + 24.dp)) {
            item(key = "hero", contentType = "hero") { Hero(list, at) { if (current != null) Playing(current, at) else Start(fresh, at) } }
            if (recent.size > 2) {
                item(key = "recent") {
                    Carousel("Jump back in", recent.take(16), key = { it.id }, Modifier.padding(top = 10.dp)) { track ->
                        TrackCard(track, { ui.play(recent, recent.indexOfFirst { it.id == track.id }, PlayContext("history", "Recently played")) })
                    }
                }
            }
            if (made.isNotEmpty()) {
                item(key = "made") {
                    Carousel("Made for you", made, key = { it.id }, Modifier.padding(top = if (recent.size > 2) ROWS else 10.dp)) { MadeCard(it) }
                }
            } else if (making) {
                item(key = "making") {
                    Column(Modifier.padding(top = ROWS)) {
                        SectionTitle("Made for you")
                        Spacer(Modifier.height(12.dp))
                        CardPlaceholders()
                    }
                }
            }
            if (repeated.size > 2) {
                item(key = "repeat") {
                    Carousel("On repeat", repeated, key = { it.id }, Modifier.padding(top = ROWS)) { track ->
                        TrackCard(track, { ui.play(repeated, repeated.indexOfFirst { it.id == track.id }, PlayContext("home", "On repeat")) })
                    }
                }
            }
            if (rediscover.size > 2) {
                item(key = "rediscover") {
                    Carousel("Forgotten favourites", rediscover, key = { it.id }, Modifier.padding(top = ROWS)) { track ->
                        TrackCard(track, { ui.play(rediscover, rediscover.indexOfFirst { it.id == track.id }, PlayContext("home", "Forgotten favourites")) })
                    }
                }
            }
            if (playlists.isNotEmpty() || liked.isNotEmpty()) {
                item(key = "playlists") {
                    // null is Liked Songs, which comes first
                    val shown: List<Playlist?> = if (liked.isNotEmpty()) listOf(null) + playlists else playlists
                    Carousel("Your playlists", shown, key = { it?.id ?: "liked" }, Modifier.padding(top = ROWS)) { playlist ->
                        if (playlist == null) LikedCard(liked.size) else MineCard(playlist)
                    }
                }
            }
            val gap = if (recent.size > 2 || playlists.isNotEmpty() || liked.isNotEmpty()) ROWS else 10.dp
            when (val load = state) {
                is Load.Loading -> item(key = "loading", contentType = "loading") {
                    Column(Modifier.padding(top = gap)) {
                        CarouselPlaceholder()
                        Spacer(Modifier.height(ROWS))
                        CarouselPlaceholder()
                    }
                }
                is Load.Failed -> item(key = "failed", contentType = "failed") { ProblemMessage(load.problem, onRetry = { home.refresh() }) }
                is Load.Ready -> {
                    if (load.value.isEmpty()) {
                        item(key = "empty") {
                            Message(Icons.Sparkles, "Nothing here yet", "YouTube Music had nothing to suggest. Try again in a moment.", action = "Try again", onAction = { home.refresh() })
                        }
                    }
                    for ((index, section) in load.value.withIndex()) {
                        item(key = "section:$index:${section.title}", contentType = "section") { HomeSectionView(section, Modifier.padding(top = if (index == 0) gap else ROWS)) }
                    }
                }
            }
        }
        StatusFade { if (list.firstVisibleItemIndex > 0) 1f else 1f - ((at.height - status).toPx() - list.firstVisibleItemScrollOffset) / 60.dp.toPx() }
    }
}

/** the room between two rows */
private val ROWS = 28.dp

/** the page fades out under the status bar once its rows are there, so the clock can always be read */
@Composable
private fun BoxScope.StatusFade(shown: androidx.compose.ui.unit.Density.() -> Float) {
    val colors = Vyse.colors
    Box(
        Modifier.align(Alignment.TopCenter).fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).graphicsLayer { alpha = shown().coerceIn(0f, 1f) }.drawBehind {
            drawRect(Brush.verticalGradient(0f to colors.bg.copy(alpha = 0.92f), 0.6f to colors.bg.copy(alpha = 0.66f), 1f to Color.Transparent))
        },
    )
}

/** a drop of lava that comes down with the page, and holds the wait */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BoxScope.PullDrop(state: PullToRefreshState, waiting: Boolean) {
    val top = WindowInsets.statusBars.getTop(LocalDensity.current)
    Box(
        Modifier
            .align(Alignment.TopCenter)
            .graphicsLayer {
                val part = state.distanceFraction
                translationY = top + part.coerceAtMost(1.4f) * 62.dp.toPx() - size.height
                alpha = if (part > 0.02f) 1f else 0f
                // it stretches as it's pulled, then rounds off
                scaleX = 0.4f + 0.6f * part.coerceAtMost(1f)
                scaleY = scaleX * (1f + 0.35f * (part - 1f).coerceIn(0f, 0.6f))
            }
            .size(42.dp)
            .lava(21.dp),
        contentAlignment = Alignment.Center,
    ) { if (waiting) Spinner(size = 22.dp, color = Vyse.colors.onLava, stroke = 2.5.dp) }
}

// ---- the top ----

/** the top of Home: it stays where it is while its place scrolls away */
@Composable
private fun Hero(list: LazyListState, at: HeroPlaces, content: @Composable BoxScope.() -> Unit) {
    val lake = LocalLake.current
    // the rows come up over it, and it's gone before they get there. With no lake to melt into them, the cover's own light does
    val moved = { lake == null || list.firstVisibleItemIndex == 0 && list.firstVisibleItemScrollOffset > 0 }
    Box(
        Modifier.fillMaxWidth().height(at.height).clipToBounds().graphicsLayer { compositingStrategy = if (moved()) CompositingStrategy.Offscreen else CompositingStrategy.Auto }.drawWithContent {
            drawContent()
            val fade = 58.dp.toPx()
            if (moved()) drawRect(
                Brush.verticalGradient(0f to Color.Black, 1f to Color.Transparent, startY = size.height - fade, endY = size.height - fade * 0.15f),
                Offset(0f, size.height - fade), Size(size.width, fade), blendMode = BlendMode.DstIn,
            )
        }.pointerInput(lake) {
            // a finger on the lake sends a ring over it
            detectTapGestures { lake?.touch(it.x / density, it.y / density - list.firstVisibleItemScrollOffset / density) }
        },
    ) {
        Box(Modifier.fillMaxSize().offset { IntOffset(0, if (list.firstVisibleItemIndex == 0) list.firstVisibleItemScrollOffset else 0) }) {
            content()
            Row(Modifier.fillMaxWidth().padding(top = at.row).height(48.dp).padding(start = 20.dp, end = 16.dp), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                Image(painterResource(R.drawable.app_icon), "Vyse Music", Modifier.size(34.dp).clip(RoundedCornerShape(10.dp)))
                AccountChip()
            }
        }
    }
}

/** the song that's playing, and what you can do with it */
@Composable
private fun BoxScope.Playing(track: Track, at: HeroPlaces) {
    val ui = LocalAppUi.current
    val status by ui.playback.status.collectAsState()
    val shown = heard(track)
    if (at.under) return Named(track, status, Modifier.padding(top = at.tv.bottom.dp + 16.dp).padding(horizontal = 20.dp).fillMaxWidth())
    if (at.official == OfficialShape.Film) return Named(track, status, Modifier.padding(start = at.tv.right.dp + 24.dp, end = 20.dp, top = at.tv.top.dp + 34.dp).fillMaxWidth())
    val open = Modifier.offset(at.cover.left.dp, at.cover.top.dp).size(at.cover.width.dp).pressable({ ui.player.show() }, pressedScale = 1f, label = "Open the player")
    if (LocalLake.current != null) Box(open) else FramedCover(track, rememberCoverLook(track.artwork), at.cover.width.dp, open)
    Column(Modifier.padding(start = at.cover.right.dp + 20.dp, end = 14.dp).offset(y = at.cover.top.dp - 6.dp).height(at.cover.height.dp + 6.dp).fillMaxWidth()) {
        Column(Modifier.weight(1f)) {
            LitText(shown.title, Vyse.type.hero.copy(fontSize = 29.sp, lineHeight = 1.15.em), Modifier.weight(1f, fill = false), maxLines = if (shown.title.length > 34) 3 else 2, autoSize = WholeWords(17, 29), onLake = true)
            val artist = shown.artists.firstOrNull { it.id != null }
            Txt(
                shown.artistNames, Vyse.type.bodyStrong.overLake(), if (artist != null) Modifier.pressable({ ui.openArtist(artist.id!!) }, pressedScale = 0.98f, label = "Open ${artist.name}").padding(vertical = 3.dp) else Modifier.padding(vertical = 3.dp),
                color = Vyse.colors.ink.copy(alpha = 0.86f), maxLines = 1,
            )
        }
        // a small phone, or one with big letters, has less room beside the cover
        val room = pageWidth().value - at.cover.right - 34
        val letters = LocalDensity.current.fontScale
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            val icon = if (status.wantsToPlay) FilledIcons.Pause else FilledIcons.Play
            LavaButton(if (status.wantsToPlay) "Pause" else "Play", { ui.playback.togglePlay() }, Modifier.weight(1f, fill = false).widthIn(min = 96.dp), icon = icon.takeIf { room >= 121 + 45 * letters })
            // it goes with the player's window, which has its own
            val there = { (1f - ui.player.expand * 4f).coerceIn(0f, 1f) }
            if (track.isLive) {
                if (shown.title != track.title) RoundButton(Icons.Search, "Find this song", { ui.findSong(shown.title) }, onLake = true, size = 46.dp, there = there)
            } else if (room >= 111 + 87 * letters) WaterButton("Lyrics", { ui.player.showLyrics() }, onLake = true, there = there)
            else RoundButton(Icons.Artist, "Lyrics", { ui.player.showLyrics() }, onLake = true, size = 46.dp, there = there)
        }
    }
}

/** with YouTube's screen: the song's name, and what you can do with it */
@Composable
private fun Named(track: Track, status: PlayerStatus, modifier: Modifier) {
    val ui = LocalAppUi.current
    val there = { (1f - ui.player.expand * 4f).coerceIn(0f, 1f) }
    Column(modifier) {
        LitText(track.title, Vyse.type.hero.copy(fontSize = 24.sp, lineHeight = 29.sp), maxLines = 1, onLake = true)
        Txt(track.artistNames, Vyse.type.bodyStrong.overLake(), Modifier.padding(vertical = 3.dp), color = Vyse.colors.ink.copy(alpha = 0.86f), maxLines = 1)
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(9.dp)) {
            LavaButton(if (status.wantsToPlay) "Pause" else "Play", { ui.playback.togglePlay() }, Modifier.widthIn(min = 110.dp), icon = if (status.wantsToPlay) FilledIcons.Pause else FilledIcons.Play)
            WaterButton("Lyrics", { ui.player.showLyrics() }, onLake = true, there = there)
        }
    }
}

/** nothing is playing yet: what to do first */
@Composable
private fun BoxScope.Start(fresh: Boolean, at: HeroPlaces) {
    val ui = LocalAppUi.current
    val name by ui.graph.google.status.collectAsState()
    val hello = when (LocalTime.now().hour) {
        in 5..11 -> "Good morning"
        in 12..16 -> "Good afternoon"
        else -> "Good evening"
    }
    Column(Modifier.padding(top = at.greeting).padding(horizontal = 20.dp).widthIn(max = 520.dp)) {
        LitText(if (fresh) "What do you want to hear?" else hello + (name.profile?.let { ", ${it.firstName}" } ?: ""), Vyse.type.hero.copy(fontSize = 34.sp, lineHeight = 39.sp), maxLines = 2, onLake = true)
        Spacer(Modifier.height(8.dp))
        Txt(
            if (fresh) "Search for any song and press play. Or bring in your playlists from Spotify, YouTube Music and Apple Music." else "Pick a song below, or search for one.",
            Vyse.type.body.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold).overLake(), color = Vyse.colors.ink.copy(alpha = 0.88f),
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LavaButton("Search", { ui.goTo(Tab.Search) }, icon = Icons.Search)
            if (fresh) WaterButton("Bring in your music", { ui.open(Route.Imports) }, onLake = true)
        }
    }
}

@Composable
private fun HomeSectionView(section: HomeSection, modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    Column(modifier.fillMaxWidth()) {
        var titled = false
        fun title(): String? = if (titled) null else section.title.also { titled = true }
        if (section.tracks.isNotEmpty()) {
            val heading = title()
            if (heading != null) {
                SectionTitle(heading)
                Spacer(Modifier.height(8.dp))
            }
            // a few rows of songs side by side, flicked through a page at a time
            val rows = section.tracks.size.coerceAtMost(4)
            val width = (pageWidth() * 0.84f).coerceAtMost(420.dp)
            val context = PlayContext("home", section.title)
            LazyHorizontalGrid(
                rows = GridCells.Fixed(rows),
                modifier = Modifier.fillMaxWidth().height((64 * rows).dp),
                contentPadding = PaddingValues(end = 8.dp),
            ) {
                itemsIndexed(section.tracks, key = { i, t -> "$i:${t.id}" }) { i, track ->
                    Box(Modifier.width(width)) {
                        TrackRow(track, onClick = { ui.play(section.tracks, i, context) }, showAlbum = false)
                    }
                }
            }
        }
        if (section.albums.isNotEmpty()) {
            val heading = title()
            if (heading == null) Spacer(Modifier.height(18.dp))
            Carousel(heading ?: "", section.albums, key = { it.id }) { AlbumCard(it) }
        }
        if (section.playlists.isNotEmpty()) {
            val heading = title()
            if (heading == null) Spacer(Modifier.height(18.dp))
            Carousel(heading ?: "", section.playlists, key = { it.id }) { PlaylistCard(it) }
        }
        if (section.artists.isNotEmpty()) {
            val heading = title()
            if (heading == null) Spacer(Modifier.height(18.dp))
            Carousel(heading ?: "", section.artists, key = { it.id }) { ArtistCard(it) }
        }
    }
}
