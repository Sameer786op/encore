package app.encore.player.ui

import android.os.SystemClock
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.GenericShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.RoundRect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ClipOp
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.clipPath
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import app.encore.player.AppGraph
import app.encore.player.LakeLevel
import app.encore.player.ThemeMode
import app.encore.player.core.Track
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.lake.Lake
import app.encore.player.ui.lake.LakeCovers
import app.encore.player.ui.lake.LocalLake
import app.encore.player.ui.lake.lakeWish
import app.encore.player.ui.lake.room
import app.encore.player.ui.liquid.Liquid
import app.encore.player.ui.liquid.LiquidLayer
import app.encore.player.ui.liquid.LiquidLook
import app.encore.player.ui.liquid.LiquidPainter
import app.encore.player.ui.liquid.LocalLiquid
import app.encore.player.ui.liquid.LocalLiquidPainter
import app.encore.player.ui.nav.Entry
import app.encore.player.ui.nav.NavHost
import app.encore.player.ui.nav.Navigator
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.nav.UNDER
import app.encore.player.ui.player.NowPlaying
import app.encore.player.ui.player.playerWindow
import app.encore.player.ui.player.screenCorner
import app.encore.player.ui.screens.AccountsScreen
import app.encore.player.ui.screens.AlbumScreen
import app.encore.player.ui.screens.ArtistScreen
import app.encore.player.ui.screens.AudiusScreen
import app.encore.player.ui.screens.HomeScreen
import app.encore.player.ui.screens.ImportScreen
import app.encore.player.ui.screens.LibraryScreen
import app.encore.player.ui.screens.LikedScreen
import app.encore.player.ui.screens.ListeningScreen
import app.encore.player.ui.screens.FilesScreen
import app.encore.player.ui.screens.MadeScreen
import app.encore.player.ui.screens.MineScreen
import app.encore.player.ui.screens.MoodSongsScreen
import app.encore.player.ui.screens.MoodsScreen
import app.encore.player.ui.screens.PlaylistScreen
import app.encore.player.ui.screens.RadioScreen
import app.encore.player.ui.screens.RecentScreen
import app.encore.player.ui.screens.ReleasesScreen
import app.encore.player.ui.screens.ReviewScreen
import app.encore.player.ui.screens.SearchScreen
import app.encore.player.ui.screens.SettingsPartScreen
import app.encore.player.ui.screens.SettingsScreen
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.VyseTheme
import kotlin.math.roundToInt

// The shell, from the back to the front: the lava lake, on a surface of its own behind everything here; the pages, which lie on
// stone except where Home leaves the lake in sight; the dock's stone; the player, in a window that grows out of the mini player
// and is cut out of the pages, so the lake shows through it; the lava over all of it; what lies on the lava; notes and sheets.

/** [openPlayer] counts requests to open the full player, such as a tap on the notification */
@Composable
fun VyseRoot(graph: AppGraph, lake: Lake, openPlayer: State<Int>, /** a page to open, from a notification */ opened: MutableState<Route?>, plain: Boolean, onLook: (VyseColors) -> Unit) {
    val theme by graph.settings.theme.collectAsState()
    val accent by graph.settings.accent.collectAsState()
    val dark = when (theme) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Dark -> true
        ThemeMode.Light -> false
    }
    VyseTheme(dark, accent) {
        val colors = Vyse.colors
        LaunchedEffect(colors) { onLook(colors) }
        Shell(graph, lake, openPlayer, opened, plain)
    }
}

@Composable
private fun Screen(entry: Entry) {
    when (val route = entry.route) {
        Route.Home -> HomeScreen()
        Route.Search -> SearchScreen()
        Route.Library -> LibraryScreen()
        Route.Recent -> RecentScreen()
        Route.Settings -> SettingsScreen()
        Route.Liked -> LikedScreen()
        Route.Listening -> ListeningScreen()
        Route.Radio -> RadioScreen()
        Route.Audius -> AudiusScreen()
        Route.Accounts -> AccountsScreen()
        Route.Releases -> ReleasesScreen()
        is Route.Part -> SettingsPartScreen(route.part)
        Route.Imports -> ImportScreen()
        is Route.Review -> ReviewScreen(route.id)
        is Route.Mine -> MineScreen(route.id)
        is Route.Made -> MadeScreen(route.id)
        Route.Moods -> MoodsScreen()
        Route.Files -> FilesScreen()
        is Route.MoodSongs -> MoodSongsScreen(route.mood)
        is Route.Album -> AlbumScreen(route.id)
        is Route.Artist -> ArtistScreen(route.id)
        is Route.Playlist -> PlaylistScreen(route.id)
    }
}

@Composable
private fun Shell(graph: AppGraph, lake: Lake, openPlayer: State<Int>, opened: MutableState<Route?>, plain: Boolean) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current.applicationContext
    val density = LocalDensity.current.density
    val colors = Vyse.colors
    val still = Vyse.reduceMotion
    val nav = rememberSaveable(saver = Navigator.saver(scope)) { Navigator(scope) }
    val painter = remember { LiquidPainter.make(context, plain) }
    val liquid = remember {
        val playback = graph.playback
        Liquid(
            still = still,
            real = painter.liquid,
            songPart = {
                // a station is always heard as it is right now, at the end of the stream
                if (playback.queue.value.current?.track?.isLive == true) return@Liquid 1.0
                val length = playback.status.value.durationMs
                if (length > 0) (playback.positionMs().toDouble() / length).coerceIn(0.0, 1.0) else 0.0
            },
            isPlaying = { playback.status.value.playing },
            wantsToPlay = { playback.status.value.wantsToPlay },
            hasSong = { playback.queue.value.current != null },
            bass = { graph.heardBass() },
        )
    }
    val player = remember { PlayerSheet(scope, liquid, density) }
    val sheets = remember { Sheets(scope) }
    val ui = remember { AppUi(graph, graph.pages, graph.search, nav, player, sheets, context) }
    val queue by graph.playback.queue.collectAsState()
    val status by graph.playback.status.collectAsState()
    val current = queue.current?.track
    val nowPlaying = rememberUpdatedState(current?.id)
    val isPlaying = rememberUpdatedState(status.playing)
    val look = rememberCoverLook(current?.artwork)
    val level by graph.settings.lake.collectAsState()
    val drawn = lake.works && level != LakeLevel.Off

    SideEffect {
        painter.look = LiquidLook(colors, look.tint, look.second)
        lake.view.visibility = if (drawn) View.VISIBLE else View.GONE
    }
    // covers that couldn't be loaded without a connection come once it's back
    LaunchedEffect(Unit) { keepAskingForPictures(graph.connectivity.online) }
    LaunchedEffect(nav.tab) { liquid.go(nav.tab.ordinal) }
    LaunchedEffect(status.wantsToPlay, status.playing, current == null) { liquid.wake() }
    LaunchedEffect(queue.current?.uid) { if (current != null) liquid.songChanged(SystemClock.uptimeMillis()) }
    if (drawn) {
        LakeCovers(lake, current, queue.items.getOrNull(queue.index + 1)?.track)
        // the lake moves with the bass
        LaunchedEffect(status.playing) {
            while (status.playing) {
                nextTick()
                lake.hear(graph.heardBass())
            }
        }
    }

    LaunchedEffect(openPlayer.value) {
        if (openPlayer.value > 0) {
            liquid.finishOpening()
            graph.playback.awaitRestored()
            if (graph.playback.queue.value.current != null) player.show()
        }
    }

    LaunchedEffect(opened.value) {
        val route = opened.value ?: return@LaunchedEffect
        opened.value = null
        liquid.finishOpening()
        ui.open(route)
    }

    // back: a page slides away with the gesture; on a tab's first page, back goes Home first
    PredictiveBackHandler(enabled = nav.canGoBack) { events -> nav.back(events) }
    BackHandler(enabled = !nav.canGoBack && nav.tab != Tab.Home) { nav.select(Tab.Home) }

    val dock by animateDockHeight(current != null)
    CompositionLocalProvider(
        LocalAppUi provides ui,
        LocalLiquid provides liquid,
        LocalLiquidPainter provides painter,
        LocalLake provides if (drawn) lake else null,
        LocalNowPlaying provides nowPlaying,
        LocalIsPlaying provides isPlaying,
    ) {
        // on pages without a place for YouTube's screen it stands over the dock
        val overDock by rememberOverDock()
        val room by animateDpAsState(if (overDock) officialRoom else 0.dp, label = "room")
        CompositionLocalProvider(LocalChrome provides Chrome(dock, dock + room)) {
            Layers(ui, liquid, if (drawn) lake else null, look, current, status)
        }
    }
}

@Composable
private fun Layers(ui: AppUi, liquid: Liquid, lake: Lake?, look: CoverLook, current: Track?, status: PlayerStatus) {
    Box(
        Modifier
            .fillMaxSize()
            .onSizeChanged { ui.player.travel = it.height.toFloat().coerceAtLeast(1f) }
            // where a finger comes down, so a song can fly from there; the touch goes on as it was
            .pointerInput(liquid) {
                awaitPointerEventScope {
                    while (true) {
                        val changes = awaitPointerEvent(PointerEventPass.Initial).changes
                        // Home is already there under the logo: a tap mustn't play a song nobody sees
                        if (!liquid.revealed) {
                            changes.forEach { it.consume() }
                            continue
                        }
                        val change = changes.firstOrNull { it.changedToDownIgnoreConsumed() } ?: continue
                        liquid.touched(change.position / density, SystemClock.uptimeMillis())
                    }
                }
            },
    ) {
        Pages(ui, liquid, lake, look, current, status, LocalChrome.current.dock.value)
        DockGround()
        NowPlaying(look)
        LiquidLayer(liquid)
        FlyingCover(current)
        DockFace(current, status)
        PlaySign(status)
        OfficialScreen()
        NoteHost(Modifier.align(Alignment.TopCenter))
        SheetHost()
    }
}

/** how high up the lake starts to melt into the rows */
private const val MELT = 70f

/** the pages, and the stone they lie on. Home leaves the top of the screen to the lake */
@Composable
private fun Pages(ui: AppUi, liquid: Liquid, lake: Lake?, look: CoverLook, current: Track?, status: PlayerStatus, dock: Float) {
    val colors = Vyse.colors
    val nav = ui.nav
    val player = ui.player
    val corner = screenCorner()
    val level by ui.settings.lake.collectAsState()
    // the logo opens on empty stone
    val cover = animateFloatAsState(if (liquid.revealed) 0f else 1f, tween(500), label = "cover")
    val veil = animateFloatAsState(if (nav.showsHome) 0f else 1f, tween(240), label = "veil")
    val glow = remember(colors) { colors.groundGlow() }
    val density = LocalDensity.current.density
    val melt = remember(colors, density) { Brush.verticalGradient(0f to colors.bg.copy(alpha = 0f), 0.55f to colors.bg.copy(alpha = 0.55f), 1f to colors.bg, startY = 0f, endY = MELT * density) }
    val window = remember { Path() }
    val room = remember(look) { look.room() }
    Box(
        Modifier.fillMaxSize().drawWithContent {
            // how far down the lake is in sight, in pixels
            val shore = if (lake == null || veil.value >= 1f) 0f else (lake.shore() * density).coerceIn(0f, size.height)
            lake?.show(
                lakeWish(lake, player, shore / density, veil.value, size.height / density, density).copy(
                    colors = colors,
                    song = current?.id,
                    words = if (current == null && lake.foot > 0f) "VYSE" else "",
                    foot = if (current == null) lake.foot.toDouble() else 0.0,
                    room = room,
                    playing = status.playing,
                    open = liquid.revealed,
                    light = level == LakeLevel.Light,
                    // Home moves aside under a page that slides in, and the lake with it
                    right = if (nav.sliding) (-UNDER * nav.slide * size.width / density).toDouble() else 0.0,
                ),
            )
            val open = player.expand
            if (open >= 1f && player.pull <= 0f) return@drawWithContent
            fun all() {
                clipRect(top = shore) {
                    drawRect(colors.bg)
                    drawRect(glow)
                }
                // the lake melts into the rows, from one edge of the screen to the other
                if (shore > 0) {
                    val from = shore - MELT * density
                    translate(top = from) { drawRect(melt, size = Size(size.width, MELT * density)) }
                    // the ground's glow comes up with it, where the lake reaches down that far
                    val step = MELT * density / 7
                    if (shore > size.height * 0.55f) for (i in 0 until 7) clipRect(top = from + i * step, bottom = from + (i + 1) * step) { drawRect(glow, alpha = (i + 1) / 8f) }
                }
                val shut = maxOf(veil.value, cover.value)
                if (shore > 0 && shut > 0f) clipRect(bottom = shore) { drawRect(colors.bg, alpha = shut) }
                if (cover.value < 1f) drawContent()
                if (cover.value > 0f) clipRect(top = shore) { drawRect(colors.bg, alpha = cover.value) }
            }
            if (open <= 0f) {
                // the dock is stone: nothing shows through it, once it's there
                clipRect(bottom = if (cover.value > 0f) size.height else size.height - dock * density) { all() }
            } else {
                window.rewind()
                window.addRoundRect(playerWindow(size, liquid.miniPlace, density, open, player.pull, corner))
                clipPath(window, ClipOp.Difference) { all() }
            }
        },
    ) { NavHost(nav, Modifier.windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))) { entry -> Screen(entry) } }
}

/** nothing has been played, liked or kept yet */
@Composable
fun rememberIsNew(): Boolean {
    val library = LocalAppUi.current.library
    val ready by library.ready.collectAsState()
    val recent by library.recent.collectAsState()
    val liked by library.liked.collectAsState()
    val kept by library.collections.collectAsState()
    return ready && recent.isEmpty() && liked.isEmpty() && kept.playlists.isEmpty()
}

/** the cover inside a flying drop */
@Composable
private fun FlyingCover(track: Track?) {
    val liquid = LocalLiquid.current
    if (!liquid.flying || track == null) return
    val size = 58.dp
    // round in the air, and with its own corners once it's in its place
    val shape = remember {
        GenericShape { box, _ ->
            val flight = liquid.flightAt
            val corner = box.width / 2 * if (flight == null) 1f else 0.5f + 0.5f * flight.round
            addRoundRect(RoundRect(0f, 0f, box.width, box.height, CornerRadius(corner)))
        }
    }
    Artwork(
        track.artwork,
        Modifier
            .layout { measurable, _ ->
                val side = size.roundToPx()
                val placeable = measurable.measure(Constraints.fixed(side, side))
                layout(0, 0) {
                    val at = liquid.flightAt?.at ?: Offset.Zero
                    placeable.place((at.x * density).roundToInt() - side / 2, (at.y * density).roundToInt() - side / 2)
                }
            }
            .graphicsLayer {
                val half = liquid.flightAt?.half ?: 0f
                scaleX = half * 2 / size.value
                scaleY = scaleX
                alpha = if (half < 3) 0f else 1f
            }
            .clip(shape),
        shape = androidx.compose.ui.graphics.RectangleShape,
        size = size,
    )
}

/** play and pause, riding on their lava from the mini player to the big button and back */
@Composable
private fun PlaySign(status: PlayerStatus) {
    val liquid = LocalLiquid.current
    val colors = Vyse.colors
    val shown = animateFloatAsState(if (liquid.docked && LocalNowPlaying.current.value != null) 1f else 0f, tween(300), label = "sign")
    Box(
        Modifier
            .graphicsLayer {
                val at = liquid.playAt
                translationX = at.center.x * density - size.width / 2
                translationY = at.center.y * density - size.height / 2
                // 21 dp on the small button, 34 on the big one
                scaleX = ((21 + (at.height - 46) / 30f * 13).coerceIn(14f, 36f)) / 34f
                scaleY = scaleX
                alpha = if (at.width < 20) 0f else shown.value
            }
            .size(34.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (status.wantsToPlay && status.buffering) Spinner(size = 34.dp, color = colors.onLava, stroke = 3.6.dp)
        else PlayPauseIcon(status.wantsToPlay, size = 34.dp, tint = colors.onLava)
    }
}
