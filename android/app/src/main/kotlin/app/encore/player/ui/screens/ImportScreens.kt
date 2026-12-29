package app.encore.player.ui.screens

import android.net.Uri
import android.text.format.DateFormat
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.encore.player.account.AccountPhase
import app.encore.player.core.ImportItem
import app.encore.player.core.ImportJob
import app.encore.player.core.ImportOrigin
import app.encore.player.core.ImportStatus
import app.encore.player.core.ImportTab
import app.encore.player.core.LinkException
import app.encore.player.core.copiedSongs
import app.encore.player.core.MatchStatus
import app.encore.player.core.UnrecognizedExport
import app.encore.player.core.plural
import app.encore.player.ui.Artwork
import app.encore.player.ui.BigTitle
import app.encore.player.ui.ChipRow
import app.encore.player.ui.Hairline
import app.encore.player.ui.Icon
import app.encore.player.ui.IconButton
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.LocalChrome
import app.encore.player.ui.MenuItem
import app.encore.player.ui.Note
import app.encore.player.ui.Message
import app.encore.player.ui.Page
import app.encore.player.ui.PillButton
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Spinner
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.TitledCard
import app.encore.player.ui.Txt
import app.encore.player.ui.menu
import app.encore.player.ui.nav.Route
import app.encore.player.ui.pressable
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.stream
import app.encore.player.ui.tile
import app.encore.player.ui.water
import java.util.Date
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

// Bring your music: paste a playlist link or open a data export. Songs are matched to YouTube Music and
// you check them before anything is added; your imports are listed below.

private val CARD = RoundedCornerShape(22.dp)

val ImportOrigin.color: Color
    get() = when (this) {
        ImportOrigin.Spotify -> Color(0xFF1ED760)
        ImportOrigin.Apple -> Color(0xFFFA586A)
        ImportOrigin.YouTube -> Color(0xFFFF4E45)
        ImportOrigin.Csv -> Color(0xFFA1A1AA)
    }

private val ImportOrigin.icon: ImageVector
    get() = when (this) {
        ImportOrigin.Spotify -> Icons.Radio
        ImportOrigin.Apple -> Icons.Music
        ImportOrigin.YouTube -> Icons.Play
        ImportOrigin.Csv -> Icons.File
    }

@Composable
fun OriginMark(origin: ImportOrigin, size: Dp = 44.dp) {
    Box(Modifier.size(size).clip(RoundedCornerShape(size * 0.3f)).background(origin.color), contentAlignment = Alignment.Center) {
        Icon(origin.icon, origin.label, tint = Color.Black.copy(alpha = 0.82f), size = size * 0.45f)
    }
}

@Composable
fun ImportScreen() {
    val ui = LocalAppUi.current
    val imports = ui.graph.imports
    val jobs by imports.jobs.collectAsState()
    Page(title = "Bring your music", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 52.dp)
                BigTitle("Bring your music")
            }
        }
        item(key = "link") { Box(Modifier.padding(horizontal = 20.dp).padding(top = 8.dp)) { LinkCard() } }
        item(key = "export") { Box(Modifier.padding(horizontal = 20.dp).padding(top = 12.dp)) { ExportCard() } }
        if (jobs.isNotEmpty()) {
            item(key = "jobs-title") { SectionTitle("Your imports", Modifier.padding(top = 28.dp, bottom = 6.dp)) }
            items(jobs, key = { it.id }) { job -> JobRow(job, Modifier.animateItem()) }
        }
        item(key = "youtube") {
            val account by ui.graph.youtube.status.collectAsState()
            val connected = account.phase == AccountPhase.Connected
            val title = if (connected) "YouTube Music" else "Connect YouTube Music"
            Row(
                Modifier.padding(horizontal = 20.dp).padding(top = if (jobs.isEmpty()) 12.dp else 24.dp).fillMaxWidth().pressable({ ui.open(Route.Accounts) }, label = title).tile(CARD).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OriginMark(ImportOrigin.YouTube)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Txt(title, Vyse.type.title3, maxLines = 1)
                    Txt(if (connected) account.line() else "Your playlists and Liked Music, kept up to date by themselves", Vyse.type.caption, color = Vyse.colors.ink2)
                }
                Icon(Icons.ChevronRight, null, Modifier.padding(start = 10.dp), tint = Vyse.colors.ink3, size = 18.dp)
            }
        }
        item(key = "guides") {
            Column(Modifier.padding(top = 28.dp)) {
                SectionTitle("How to get your data export")
                Spacer(Modifier.height(10.dp))
                Guides(Modifier.padding(horizontal = 20.dp))
            }
        }
    }
}

// ---- paste a link ----

@Composable
private fun LinkCard() {
    val ui = LocalAppUi.current
    val imports = ui.graph.imports
    val busy by imports.busy.collectAsState()
    val colors = Vyse.colors
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val clipboard = LocalClipboard.current
    // a long paste is too much for Android to keep along with the screen
    var link by rememberSaveable(stateSaver = Saver({ it.take(4000) }, { it })) { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    /** how many songs copied out of Spotify are being read */
    var songs by remember { mutableStateOf(0) }
    fun go(text: String) {
        if (text.isBlank() || busy) return
        focus.clearFocus()
        problem = null
        songs = copiedSongs(text).size
        scope.launch {
            try {
                val id = imports.importLink(text)
                link = ""
                ui.open(Route.Review(id))
            } catch (e: CancellationException) {
                throw e
            } catch (e: LinkException) {
                problem = e.message
            } catch (e: Exception) {
                problem = "Couldn’t read that link. Try again in a minute."
            }
        }
    }
    TitledCard("Paste a playlist link", Icons.Link) {
        Txt("Playlists and albums from Spotify, Apple Music or YouTube.", Vyse.type.caption, color = colors.ink2)
        Row(
            Modifier.fillMaxWidth().height(50.dp).water(CircleShape).padding(start = 18.dp, end = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BasicTextField(
                link, { link = it }, Modifier.weight(1f),
                textStyle = Vyse.type.body.copy(color = colors.ink), singleLine = true, cursorBrush = SolidColor(colors.accent),
                keyboardOptions = KeyboardOptions(KeyboardCapitalization.None, autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { go(link) }),
                decorationBox = { field ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (link.isEmpty()) Txt("https://…", Vyse.type.body, color = colors.ink3, maxLines = 1)
                        field()
                    }
                },
            )
            Spacer(Modifier.width(8.dp))
            when {
                busy -> Box(Modifier.size(width = 64.dp, height = 42.dp), contentAlignment = Alignment.Center) { Spinner(size = 20.dp) }
                link.isEmpty() -> PillButton("Paste", {
                    scope.launch {
                        val data = clipboard.getClipEntry()?.clipData
                        val text = data?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString()?.trim().orEmpty()
                        if (text.isEmpty()) problem = "There’s no link to paste. Copy one from the other app first." else {
                            link = text.take(LONGEST_PASTE)
                            go(link)
                        }
                    }
                }, height = 42.dp)
                else -> PillButton("Bring over", { go(link) }, height = 42.dp)
            }
        }
        if (problem != null) Problem(problem)
        Note(if (busy && songs > 1) "Reading $songs songs…" else "A Spotify playlist has to be public, and shares its first 100 songs this way. For more, use your data export.")
    }
}

/** about as much as a thousand songs' links take */
private const val LONGEST_PASTE = 100_000

// ---- open an export ----

@Composable
private fun ExportCard() {
    val ui = LocalAppUi.current
    val imports = ui.graph.imports
    val scope = rememberCoroutineScope()
    var problem by remember { mutableStateOf<String?>(null) }
    var reading by remember { mutableStateOf(false) }
    val pick = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        reading = true
        scope.launch {
            try {
                val export = imports.open(uri)
                if (export.collections.isEmpty()) {
                    problem = "This ${export.origin.label} export has no playlists or liked songs in it, only your listening history. Ask for the one with your playlists."
                } else {
                    ui.sheets.show(SheetSpec.Export(export))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: UnrecognizedExport) {
                problem = e.message
            } catch (e: Exception) {
                problem = "Couldn’t read that file. Check that it finished downloading, then try again."
            } finally {
                reading = false
            }
        }
    }
    TitledCard("Open a data export", Icons.Archive) {
        Txt("Every playlist and all your liked songs at once, from Spotify, Apple Music or Google Takeout. Playlist CSV files work too.", Vyse.type.caption, color = Vyse.colors.ink2)
        PillButton(if (reading) "Reading…" else "Choose the file", {
            problem = null
            pick.launch(arrayOf("*/*"))
        }, Modifier.fillMaxWidth(), quiet = true, enabled = !reading)
        if (problem != null) Problem(problem)
    }
}

// ---- guides ----

private class Guide(val origin: ImportOrigin, val title: String, val link: String, val site: String, vararg val steps: String)

private val GUIDES = listOf(
    Guide(
        ImportOrigin.Spotify, "Spotify", "https://www.spotify.com/account/privacy/", "spotify.com",
        "Open Spotify’s privacy page and sign in.",
        "Under Download your data, tick Account data and ask for it.",
        "Confirm with the email Spotify sends. The file takes a few days.",
        "Save the zip from Spotify’s second email, then open it above.",
    ),
    Guide(
        ImportOrigin.Apple, "Apple Music", "https://privacy.apple.com", "privacy.apple.com",
        "Open Apple’s privacy page and sign in.",
        "Choose Request a copy of your data and tick Apple Media Services information.",
        "Apple emails you when it’s ready, usually within a week.",
        "Save the zip, then open it above.",
    ),
    Guide(
        ImportOrigin.YouTube, "YouTube Music (Google Takeout)", "https://takeout.google.com", "takeout.google.com",
        "Open Google Takeout and tap Deselect all.",
        "Tick YouTube and YouTube Music. In its options keep playlists and music library songs.",
        "Choose Export once and .zip, then create the export.",
        "Save the zip from Google’s email, then open it above.",
    ),
)

@Composable
private fun Guides(modifier: Modifier) {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    val colors = Vyse.colors
    var open by rememberSaveable { mutableStateOf<String?>(null) }
    Column(modifier.fillMaxWidth().tile(CARD)) {
        GUIDES.forEachIndexed { i, guide ->
            if (i > 0) Hairline(Modifier.fillMaxWidth().padding(start = 16.dp))
            val shown = open == guide.title
            val turn by animateFloatAsState(if (shown) 180f else 0f, Motion.vyse(), label = "turn")
            Row(
                Modifier.fillMaxWidth().pressable({ open = if (shown) null else guide.title }, pressedScale = 0.99f, label = guide.title).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(10.dp).clip(CircleShape).background(guide.origin.color))
                Spacer(Modifier.width(12.dp))
                Txt(guide.title, Vyse.type.bodyStrong, Modifier.weight(1f), maxLines = 1)
                Icon(Icons.ChevronDown, null, Modifier.graphicsLayer { rotationZ = turn }, tint = colors.ink3, size = 18.dp)
            }
            AnimatedVisibility(shown, enter = fadeIn() + expandVertically(Motion.vyse()), exit = fadeOut() + shrinkVertically(Motion.vyse())) {
                Column(Modifier.padding(start = 16.dp, end = 16.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    guide.steps.forEachIndexed { step, text ->
                        Row {
                            Txt("${step + 1}", Vyse.type.callout, Modifier.width(22.dp), color = colors.ink3)
                            Txt(text, Vyse.type.callout, color = colors.ink2)
                        }
                    }
                    PillButton("Open ${guide.site}", { activity?.let { ui.openWeb(it, guide.link) } }, Modifier.padding(top = 4.dp), icon = Icons.External, quiet = true)
                }
            }
        }
    }
}

// ---- your imports ----

/** why matching stands still or takes long, when it does */
@Composable
private fun matchingNews(): String? {
    val context = LocalContext.current
    val imports = LocalAppUi.current.graph.imports
    imports.pausedUntil.collectAsState().value?.let { until ->
        if (until - System.currentTimeMillis() < 60_000) return "YouTube asked for a short break. Matching goes on in a moment."
        return "YouTube asked for a break, so matching goes on at ${DateFormat.getTimeFormat(context).format(Date(until))}. Nothing is lost if you leave."
    }
    return imports.minutesLeft()?.let { "About $it minutes left. Long lists go slowly, so YouTube doesn’t stop them." }
}

/** how far matching has got: lava filling a groove */
@Composable
private fun MatchingBar(job: ImportJob, modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    val part by animateFloatAsState(if (job.total == 0) 1f else 1f - job.pending.size / job.total.toFloat(), Motion.vyse(), label = "matching")
    Box(
        modifier.fillMaxWidth().height(5.dp).drawBehind {
            val round = CornerRadius(size.height / 2)
            drawRoundRect(colors.ink.copy(alpha = 0.12f), cornerRadius = round)
            val filled = Size((size.width * part).coerceAtLeast(size.height), size.height)
            drawRoundRect(colors.stream(0f, filled.width), size = filled, cornerRadius = round)
        },
    )
}

@Composable
private fun JobRow(job: ImportJob, modifier: Modifier) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val paused by ui.graph.imports.pausedUntil.collectAsState()
    val more = {
        ui.sheets.show(SheetSpec.Menu(job.name, "From ${job.origin.label}", listOf(MenuItem(Icons.Trash, "Remove from this list", strong = true) { ui.graph.imports.remove(job.id) })))
    }
    Row(
        modifier.padding(horizontal = 20.dp, vertical = 4.dp).fillMaxWidth().pressable({ ui.open(Route.Review(job.id)) }, onLongClick = more, pressedScale = 0.98f, label = job.name).tile(RoundedCornerShape(20.dp)).padding(start = 12.dp, top = 12.dp, bottom = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OriginMark(job.origin)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(job.name, Vyse.type.title3, maxLines = 1)
            val toCheck = job.count(MatchStatus.Review)
            Txt(
                when (job.status) {
                    ImportStatus.Matching -> "Matching ${job.total - job.pending.size} of ${job.total}" + if (paused == null) "…" else ", taking a break"
                    ImportStatus.Review -> if (toCheck > 0) "${job.found} found, $toCheck to check" else "${plural(job.found, "song")} found, ready to add"
                    ImportStatus.Done -> "${plural(job.tracksToAdd.size, "song")} added"
                },
                Vyse.type.caption, color = colors.ink2, maxLines = 1,
            )
            if (job.status == ImportStatus.Matching) MatchingBar(job, Modifier.padding(top = 7.dp))
        }
        IconButton(Icons.MoreVertical, "More for ${job.name}", more, tint = colors.ink2, size = 20.dp)
    }
}

// ---- the review page ----

/**
 * each song from the other service next to what YouTube Music has, with how sure the match is. Doubtful
 * ones wait under To check; tap any song to pick another version, search for it, or leave it out
 */
@Composable
fun ReviewScreen(id: String) {
    val ui = LocalAppUi.current
    val imports = ui.graph.imports
    val jobs by imports.jobs.collectAsState()
    val job = jobs.firstOrNull { it.id == id }
    if (job == null) {
        Page(title = "", onBack = { ui.nav.pop() }) {
            item { StatusBarSpace(extra = 60.dp) }
            item { Message(Icons.Archive, "This import is gone", "It was removed from your imports.") }
        }
        return
    }
    var picked by rememberSaveable { mutableStateOf<ImportTab?>(null) }
    // nothing to check: it opens on what was found
    val tab = picked ?: if (job.count(MatchStatus.Review) > 0) ImportTab.Review else if (job.status == ImportStatus.Matching) ImportTab.All else ImportTab.Found
    val shown = remember(job.items, tab) { job.items.withIndex().filter { tab.holds(it.value.status) } }
    val colors = Vyse.colors
    fun label(tab: ImportTab) = if (tab == ImportTab.All) tab.label else "${tab.label} ${job.items.count { tab.holds(it.status) }}"
    Page(
        title = job.name, list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } },
        overlay = { Actions(job, Modifier.align(Alignment.BottomCenter)) },
    ) {
        item(key = "top") {
            Column(Modifier.padding(horizontal = 20.dp)) {
                StatusBarSpace(extra = 62.dp)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    OriginMark(job.origin, 24.dp)
                    Spacer(Modifier.width(9.dp))
                    Txt("From ${job.origin.label} to ${if (job.destination.playlist == null) "Liked Songs" else "a new playlist"}", Vyse.type.callout, color = colors.ink2, maxLines = 1)
                }
                Spacer(Modifier.height(8.dp))
                Txt(job.name, Vyse.type.hero, maxLines = 2)
                Spacer(Modifier.height(6.dp))
                val missing = job.count(MatchStatus.Missing)
                Txt(
                    when (job.status) {
                        ImportStatus.Matching -> "Matching ${job.total - job.pending.size} of ${plural(job.total, "song")} with YouTube Music…"
                        ImportStatus.Review -> "${plural(job.found, "song")} found" + (if (job.count(MatchStatus.Review) > 0) ", ${job.count(MatchStatus.Review)} to check" else "") + if (missing > 0) ", $missing not found" else ""
                        ImportStatus.Done -> "${plural(job.tracksToAdd.size, "song")} added"
                    },
                    Vyse.type.body, color = colors.ink2,
                )
                if (job.status == ImportStatus.Matching) {
                    MatchingBar(job, Modifier.padding(top = 12.dp))
                    matchingNews()?.let { Txt(it, Vyse.type.caption, Modifier.padding(top = 10.dp), color = colors.ink2) }
                }
                job.note?.let { Txt(it, Vyse.type.caption, Modifier.padding(top = 10.dp), color = colors.ink3) }
                Spacer(Modifier.height(16.dp))
                ChipRow(ImportTab.entries.map(::label), label(tab), edge = 20.dp) { name -> picked = ImportTab.entries.first { label(it) == name } }
                Spacer(Modifier.height(8.dp))
            }
        }
        if (shown.isEmpty()) item(key = "empty") {
            Txt(
                when (tab) {
                    ImportTab.Review -> if (job.status == ImportStatus.Matching) "Songs that need a look show up here." else "Nothing to check. Every song was found or left out."
                    ImportTab.Found -> "No songs found yet."
                    ImportTab.Missing -> "Every song was found."
                    ImportTab.Skipped -> "You haven’t left any song out."
                    ImportTab.All -> "This import has no songs."
                },
                Vyse.type.callout, color = colors.ink3, align = TextAlign.Center, modifier = Modifier.fillMaxWidth().padding(horizontal = 30.dp, vertical = 48.dp),
            )
        }
        items(shown, key = { it.index }) { (index, item) ->
            ItemRow(item, Modifier.animateItem(), enabled = item.status != MatchStatus.Pending && job.status != ImportStatus.Done) { ui.sheets.show(SheetSpec.PickSong(id, index)) }
        }
        item(key = "end") { Spacer(Modifier.height(76.dp)) }
    }
}

/** what to do next, floating over the list */
@Composable
private fun Actions(job: ImportJob, modifier: Modifier) {
    val ui = LocalAppUi.current
    val imports = ui.graph.imports
    if (job.status == ImportStatus.Matching) return
    val adding = job.tracksToAdd.size
    Row(
        modifier.padding(horizontal = 20.dp).padding(bottom = LocalChrome.current.bottom + 8.dp).fillMaxWidth().menu(CircleShape).padding(8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (job.status == ImportStatus.Done) {
            PillButton(if (job.destination.playlist == null) "Open Liked Songs" else "Open the playlist", { ui.open(job.resultPlaylistId?.let(Route::Mine) ?: Route.Liked) }, Modifier.weight(1f), icon = Icons.Playlist)
        } else {
            val waiting = job.items.count { it.status == MatchStatus.Review && it.candidates.isNotEmpty() }
            if (waiting > 0) PillButton(if (waiting == 1) "Take the guess" else "Take all $waiting guesses", { imports.acceptSuggestions(job.id) }, Modifier.weight(1f), quiet = true)
            PillButton("Add ${plural(adding, "song")}", { imports.finish(job.id)?.let { ui.toast(it, icon = Icons.Check) } }, Modifier.weight(1f), enabled = adding > 0)
        }
    }
}

/** a song from the other service, and what it'll be on YouTube Music */
@Composable
private fun ItemRow(item: ImportItem, modifier: Modifier, enabled: Boolean, onClick: () -> Unit) {
    val colors = Vyse.colors
    val track = item.picked.takeIf { item.status != MatchStatus.Missing }
    val left = item.status == MatchStatus.Skipped
    Row(
        modifier.fillMaxWidth().pressable({ if (enabled) onClick() }, pressedScale = if (enabled) 0.985f else 1f, label = "Change what ${item.source.title} is").padding(horizontal = 20.dp, vertical = 9.dp).graphicsLayer { alpha = if (left) 0.5f else 1f },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Artwork(track?.artwork, size = 48.dp, shape = RoundedCornerShape(10.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(item.source.title.ifEmpty { "YouTube video ${item.source.videoId}" }, Vyse.type.bodyStrong, maxLines = 1)
            Txt(item.source.artists.joinToString(", "), Vyse.type.caption, color = colors.ink2, maxLines = 1)
            // what was found, when it isn't plainly the same
            if (track != null && (item.status == MatchStatus.Review || item.chosen != null)) {
                Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.ArrowRight, null, tint = colors.ink3, size = 13.dp)
                    Spacer(Modifier.width(5.dp))
                    Txt("${track.title}, ${track.artistNames}", Vyse.type.caption, color = colors.ink, maxLines = 1)
                }
            }
        }
        Spacer(Modifier.width(10.dp))
        Status(item)
    }
}

@Composable
private fun Status(item: ImportItem) {
    val colors = Vyse.colors
    val sure = "${((item.candidates.firstOrNull()?.score ?: 0.0) * 100).roundToInt()}%"
    val (text, colour) = when (item.status) {
        MatchStatus.Pending -> "Looking…" to colors.ink3
        MatchStatus.Matched -> "Found" to colors.good
        MatchStatus.Accepted -> (if (item.chosen != null) "Your pick" else "Taken") to colors.good
        MatchStatus.Review -> "Check, $sure" to colors.warn
        MatchStatus.Missing -> "Not found" to colors.bad
        MatchStatus.Skipped -> "Left out" to colors.ink3
    }
    Txt(text, Vyse.type.small, Modifier.clip(CircleShape).background(colour.copy(alpha = 0.14f)).padding(horizontal = 9.dp, vertical = 5.dp), color = colour, maxLines = 1)
}
