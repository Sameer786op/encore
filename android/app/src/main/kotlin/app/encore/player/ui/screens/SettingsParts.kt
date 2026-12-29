package app.encore.player.ui.screens

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.app.ActivityCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import app.encore.player.BuildConfig
import app.encore.player.LakeLevel
import app.encore.player.LyricsSize
import app.encore.player.MainActivity
import app.encore.player.ThemeMode
import app.encore.player.core.Accent
import app.encore.player.core.EDGE_COVER
import app.encore.player.core.EDGE_RAINBOW
import app.encore.player.core.EdgeLightSettings
import app.encore.player.core.Transitions
import app.encore.player.core.YouTubeQuality
import app.encore.player.core.edgePresets
import app.encore.player.core.forGlow
import app.encore.player.core.plural
import app.encore.player.sources.ScrobbleService
import app.encore.player.ui.BigTitle
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Page
import app.encore.player.ui.PillButton
import app.encore.player.ui.Segments
import app.encore.player.ui.SliderRow
import app.encore.player.ui.SoundCard
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.Txt
import app.encore.player.ui.heard
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.SettingsPart
import app.encore.player.ui.player.EdgeLight
import app.encore.player.ui.player.colours
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberCoverLook
import app.encore.player.ui.rememberQuality
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Sora
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.molten
import app.encore.player.ui.theme.vyseColors
import app.encore.player.ui.title

// The parts of Settings, each a page of its own, with the desktop's names, order and words.

@Composable
fun SettingsPartScreen(part: SettingsPart) {
    val ui = LocalAppUi.current
    val policy = if (part == SettingsPart.Privacy || part == SettingsPart.Terms) rememberPolicy(part) else emptyList()
    Page(
        title = part.title, list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } },
        writes = part == SettingsPart.Feedback || part == SettingsPart.Accounts,
    ) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 48.dp)
                BigTitle(part.title)
            }
        }
        when (part) {
            SettingsPart.General -> item(key = "general") { General() }
            SettingsPart.Accounts -> item(key = "accounts") { Accounts() }
            SettingsPart.Appearance -> item(key = "appearance") { Appearance() }
            SettingsPart.Sources -> item(key = "sources") { Sources() }
            SettingsPart.Sound -> soundCards()
            SettingsPart.Playback -> item(key = "playback") { Playback() }
            SettingsPart.Lyrics -> item(key = "lyrics") { Lyrics() }
            SettingsPart.Notifications -> item(key = "notifications") { Notifications() }
            SettingsPart.Feedback -> item(key = "feedback") { Feedback() }
            SettingsPart.Privacy, SettingsPart.Terms -> policy(policy)
            SettingsPart.About -> item(key = "about") { AboutUs() }
            SettingsPart.Contact -> item(key = "contact") { ContactUs() }
        }
    }
}

// ---- General ----

@Composable
private fun General() {
    val ui = LocalAppUi.current
    val settings = ui.settings
    val activity = LocalActivity.current
    val update by ui.graph.updates.state.collectAsState()
    val goOn by settings.continueOnOpen.flow.collectAsState()
    val keep by settings.keepPlaying.flow.collectAsState()
    Column {
        Group("Updates") {
            Column(Modifier.fillMaxWidth().animateContentSize(Motion.vyse()).padding(16.dp)) {
                val newer = update.newer
                Named(
                    if (newer != null) "Vyse Music ${newer.version} is out" else "Version ${BuildConfig.VERSION_NAME}",
                    when {
                        update.checking -> "Checking for updates…"
                        update.problem != null -> update.problem
                        newer != null -> "You have ${BuildConfig.VERSION_NAME}. Your browser downloads the new one; open it to install it over this one. Your library and settings stay."
                        update.latest -> "You have the latest version."
                        else -> "Vyse Music looks for new versions on GitHub once a day while you use it."
                    },
                )
                Spacer(Modifier.height(14.dp))
                if (newer != null) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton("What’s new", { activity?.let { ui.openWeb(it, newer.page) } }, Modifier.weight(1f), quiet = true)
                    PillButton("Download", { activity?.let { ui.openWeb(it, newer.file) } }, Modifier.weight(1f), icon = Icons.Save)
                } else PillButton("Check for updates", ui.graph.updates::check, Modifier.fillMaxWidth(), icon = Icons.Refresh, quiet = true, enabled = !update.checking)
            }
        }
        Group("Opening and closing") {
            SwitchRow("Continue where you left off", "If music was playing when Vyse Music closed, it carries on from the same spot when you open it. If not, the last song waits there, paused.", goOn, settings.continueOnOpen::set)
            Line()
            SwitchRow("Keep playing when you swipe it away", "Clearing Vyse Music from your recent apps leaves the music on. Pause it from the notification to end it.", keep, settings.keepPlaying::set)
        }
        Group("Your data") {
            Named("Where it’s kept", "Your library, history and settings are on this phone and nowhere else. Uninstalling Vyse Music removes them.", Modifier.padding(16.dp))
        }
    }
}

// ---- Accounts ----

@Composable
private fun Accounts() {
    val ui = LocalAppUi.current
    val account by ui.graph.youtube.status.collectAsState()
    Column {
        Group("Connected accounts") {
            SettingRow("YouTube Music", account.line(), { ui.open(Route.Accounts) }) { Chevron() }
            Line()
            SettingRow("Spotify, Apple Music and others", "Bring your playlists over with a link or a data export.", { ui.open(Route.Imports) }) { Chevron() }
        }
        Scrobbling()
    }
}

/** keeping a record of what you play on ListenBrainz or Last.fm */
@Composable
private fun Scrobbling() {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val activity = LocalActivity.current
    val scrobbler = ui.graph.scrobbler
    val status by scrobbler.status.collectAsState()
    Group("Scrobbling") {
        ServiceRow(
            ScrobbleService.ListenBrainz, status.listenBrainz.user, status.listenBrainz.connecting, status.listenBrainz.problem,
            connected = "Every song you play for long enough is added to your ListenBrainz history.",
            waiting = "Asking ListenBrainz…",
            before = "Free and open source. Copy your user token from its settings page and paste it here.",
            page = "Get your token" to "https://listenbrainz.org/settings/",
        ) { done ->
            var token by remember { mutableStateOf("") }
            LaunchedEffect(status.listenBrainz.user) { if (status.listenBrainz.user != null) done() }
            Secret(token, { token = it }, "User token", "ListenBrainz user token") { if (token.isNotBlank()) scrobbler.connectListenBrainz(token) }
            PillButton("Connect", { scrobbler.connectListenBrainz(token) }, Modifier.fillMaxWidth(), enabled = token.isNotBlank() && !status.listenBrainz.connecting)
        }
        Line()
        ServiceRow(
            ScrobbleService.Lastfm, status.lastfm.user, status.lastfm.connecting, status.lastfm.problem,
            connected = "Your plays show up on your Last.fm profile, along with what’s playing right now.",
            waiting = "Allow Vyse Music on Last.fm’s page, and this connects by itself.",
            before = "Last.fm asks for a free API account of your own. Make one on its page (any name and description will do), then paste the API key and shared secret it gives you.",
            page = "Make an API account" to "https://www.last.fm/api/account/create",
            onCancel = scrobbler::cancelLastfm,
        ) { done ->
            var key by remember { mutableStateOf("") }
            var secret by remember { mutableStateOf("") }
            LaunchedEffect(status.lastfm.user) { if (status.lastfm.user != null) done() }
            fun connect() {
                val here = activity ?: return
                if (key.isBlank() || secret.isBlank()) return
                scrobbler.connectLastfm(
                    key, secret,
                    open = { page -> here.runOnUiThread { ui.openWeb(here, page) } },
                    back = { here.runOnUiThread { here.startActivity(Intent(here, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)) } },
                )
            }
            Secret(key, { key = it }, "API key", "Last.fm API key")
            Secret(secret, { secret = it }, "Shared secret", "Last.fm shared secret", ::connect)
            PillButton("Connect", ::connect, Modifier.fillMaxWidth(), enabled = key.isNotBlank() && secret.isNotBlank() && !status.lastfm.connecting)
        }
        if (status.anyConnected) {
            Line()
            Txt(
                "A song counts once you’ve heard half of it or four minutes, whichever comes first." +
                    if (status.waiting > 0) " ${plural(status.waiting, "play")} ${if (status.waiting == 1) "is" else "are"} waiting to be sent." else "",
                Vyse.type.caption, Modifier.padding(16.dp), color = colors.ink2,
            )
        }
    }
}

/** a service, with what it needs to connect folded away until it's asked for */
@Composable
private fun ServiceRow(
    service: ScrobbleService, user: String?, connecting: Boolean, problem: String?, connected: String, waiting: String, before: String, page: Pair<String, String>,
    onCancel: (() -> Unit)? = null, form: @Composable (done: () -> Unit) -> Unit,
) {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    var open by rememberSaveable { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Named(service.title, if (user != null) "Connected as $user. $connected" else if (connecting && onCancel != null) waiting else before, Modifier.weight(1f))
            Spacer(Modifier.width(14.dp))
            when {
                user != null -> PillButton("Disconnect", {
                    ui.graph.scrobbler.disconnect(service)
                    ui.toast("Disconnected ${service.title}")
                }, quiet = true, height = 38.dp)
                connecting && onCancel != null -> PillButton("Cancel", onCancel, quiet = true, height = 38.dp)
                !open -> PillButton("Set up", { open = true }, quiet = true, height = 38.dp)
            }
        }
        AnimatedVisibility(open && user == null && !(connecting && onCancel != null), enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(page.first, { activity?.let { ui.openWeb(it, page.second) } }, Modifier.fillMaxWidth(), icon = Icons.External, quiet = true)
                form { open = false }
            }
        }
        Problem(problem)
    }
}

@Composable
private fun Secret(text: String, onChange: (String) -> Unit, prompt: String, label: String, /** the last one to fill in: the keyboard's Done does this */ onDone: (() -> Unit)? = null) {
    val focus = LocalFocusManager.current
    Field(
        text, { onChange(it.trim()) }, prompt, label, hidden = PasswordVisualTransformation(),
        keyboard = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false, imeAction = if (onDone != null) ImeAction.Done else ImeAction.Next),
        actions = if (onDone == null) KeyboardActions.Default else KeyboardActions(onDone = {
            focus.clearFocus()
            onDone()
        }),
    )
}

// ---- Appearance ----

@Composable
private fun Appearance() {
    val settings = LocalAppUi.current.settings
    val theme by settings.theme.collectAsState()
    val accent by settings.accent.collectAsState()
    val lake by settings.lake.collectAsState()
    Column {
        Group("Colours") {
            ChoiceRow("Theme", if (theme == ThemeMode.System) "Light or dark, as your phone is." else null) {
                Segments(ThemeMode.entries, theme, { if (it == ThemeMode.System) "Automatic" else it.name }, "Theme") { settings.setTheme(it) }
            }
            Line()
            ChoiceRow("Lava colour", accent.title) { Accents(accent) { settings.setAccent(it) } }
        }
        Group("Lake") {
            ChoiceRow(
                "Lava lake",
                when (lake) {
                    LakeLevel.Full -> "Behind Home and the player, as smooth as this phone can."
                    LakeLevel.Light -> "A softer lake that moves less often, for less battery."
                    LakeLevel.Off -> "No lake. Covers stand in a plain frame."
                },
            ) { Segments(LakeLevel.entries, lake, { it.name }, "Lava lake") { settings.setLake(it) } }
        }
    }
}

/** the colours lava comes in, each as a drop of it */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Accents(picked: Accent, onPick: (Accent) -> Unit) {
    val colors = Vyse.colors
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalArrangement = Arrangement.spacedBy(8.dp), maxItemsInEachRow = 6) {
        for (accent in Accent.entries) {
            val lava = remember(accent, colors.dark) { vyseColors(accent, colors.dark).molten() }
            val on = accent == picked
            Box(
                Modifier.size(44.dp).pressable({ onPick(accent) }, pressedScale = 0.86f, label = accent.title, role = Role.RadioButton).semantics { selected = on }
                    .then(if (on) Modifier.border(2.dp, colors.ink, CircleShape) else Modifier),
                contentAlignment = Alignment.Center,
            ) { Box(Modifier.size(34.dp).clip(CircleShape).drawBehind { drawRect(lava) }) }
        }
        // the last row lines up with the ones over it
        repeat((6 - Accent.entries.size % 6) % 6) { Spacer(Modifier.size(44.dp)) }
    }
}

// ---- Songs and quality ----

@Composable
private fun Sources() {
    val ui = LocalAppUi.current
    val settings = ui.settings
    val quality by settings.youtubeQuality.collectAsState()
    val audius by settings.audius.collectAsState()
    val radio by settings.radio.collectAsState()
    val premium by ui.graph.premium.collectAsState()
    val files by ui.graph.files.files.collectAsState()
    Group("Where songs come from") {
        PlayingNow()
        ChoiceRow("YouTube Music", if (premium == true) "Nearly every song there is. With your Premium it sends about 256 kbps, the most it has. 128 kbps uses less data." else "Nearly every song there is. It sends 130 to 160 kbps, and about 256 with a Premium account connected. 128 kbps uses less data.") {
            Segments(YouTubeQuality.entries, quality, { it.title }, "YouTube Music quality") { settings.setYouTubeQuality(it) }
        }
        Line()
        SwitchRow("Audius", "Songs their artists share for free: electronic, hip-hop, phonk, remixes and more. Every one plays at 320 kbps. Turned off, it stays out of Search.", audius) { settings.setAudius(it) }
        Line()
        SwitchRow("Live radio", "Stations from around the world, for free. Each one shows what it broadcasts at: most of them 128 kbps, the best 320. Turned off, it stays out of Search.", radio) { settings.setRadio(it) }
        Line()
        SettingRow("Your own files", "The one source with lossless and hi-res sound: FLAC, Apple Lossless, WAV and AIFF play exactly as they are.", { ui.open(Route.Files) }) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                files?.takeIf { it.isNotEmpty() }?.let {
                    Txt(plural(it.size, "song"), Vyse.type.caption, color = Vyse.colors.ink2)
                    Spacer(Modifier.width(8.dp))
                }
                Chevron()
            }
        }
    }
}

/** what's playing right now, and what it really plays at */
@Composable
private fun PlayingNow() {
    val ui = LocalAppUi.current
    val queue by ui.playback.queue.collectAsState()
    val status by ui.playback.status.collectAsState()
    val track = queue.current?.track ?: return
    val quality = rememberQuality(track, status) ?: return
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Named("Playing now", heard(track).title, Modifier.weight(1f))
        Spacer(Modifier.width(14.dp))
        Txt(quality.described, Vyse.type.caption, color = Vyse.colors.ink)
    }
    Line()
}

// ---- Sound ----

/** the cards of the Sound sheet, volume and clarity first, as on the desktop */
private fun LazyListScope.soundCards() = items(listOf(SoundCard.Pure, SoundCard.Levelling, SoundCard.Space, SoundCard.Equalizer, SoundCard.Edits, SoundCard.Karaoke), key = { it.name }) { card ->
    Box(Modifier.padding(horizontal = 20.dp).padding(top = 12.dp)) { SoundCard(card) }
}

// ---- Playback ----

@Composable
private fun Playback() {
    val settings = LocalAppUi.current.settings
    val transitions by settings.transitions.flow.collectAsState()
    val autoplay by settings.autoplay.collectAsState()
    val unplug by settings.pauseOnUnplug.flow.collectAsState()
    fun change(edit: (Transitions) -> Transitions) = settings.transitions.set(edit(transitions))
    Column {
        Group("From one song to the next") {
            Column(Modifier.padding(horizontal = 16.dp).padding(top = 14.dp, bottom = 10.dp)) {
                SliderRow("Crossfade", transitions.seconds.toDouble(), 0.0..Transitions.LONGEST.toDouble(), 1.0, "Off", "${Transitions.LONGEST} s", if (transitions.seconds == 0) "Off" else "${transitions.seconds} s", strong = true) { change { t -> t.copy(seconds = it.toInt()) } }
                Txt(
                    if (transitions.seconds == 0) "Each song starts the moment the last one ends, with no gap." else "Songs blend into each other over ${plural(transitions.seconds, "second")}.",
                    Vyse.type.caption, color = Vyse.colors.ink2,
                )
            }
            AnimatedVisibility(transitions.seconds > 0, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
                Column {
                    Line()
                    SwitchRow("Crossfade inside albums", "Off keeps albums gapless, the way live records and DJ mixes are meant to flow.", transitions.albumsToo) { change { t -> t.copy(albumsToo = it) } }
                }
            }
            Line()
            SwitchRow(
                "Smart transitions",
                if (transitions.seconds > 0) "Starts the crossfade as a song fades out or goes quiet, instead of a set time before it ends. Songs that stop dead crossfade as usual."
                else "Skips the silence at the end of a song, so the next one starts when the music stops.",
                transitions.smart,
            ) { change { t -> t.copy(smart = it) } }
            Line()
            SwitchRow("Autoplay", "Keep playing similar songs when your queue ends.", autoplay) { settings.setAutoplay(it) }
        }
        Group("While you listen") {
            SwitchRow("Pause when headphones are unplugged", "Also when Bluetooth headphones or speakers disconnect, so the music doesn’t carry on out loud.", unplug, settings.pauseOnUnplug::set)
        }
    }
}

// ---- Lyrics ----

@Composable
private fun Lyrics() {
    val settings = LocalAppUi.current.settings
    val size by settings.lyricsSize.collectAsState()
    val edge by settings.edgeLight.flow.collectAsState()
    Column {
        Group("In the player") {
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
                Named("Text size", "How big the words are.")
                Spacer(Modifier.height(12.dp))
                Segments(LyricsSize.entries, size, { it.name }, "Lyrics size") { settings.setLyricsSize(it) }
                // the words as they'll be, growing and shrinking to the size picked
                val points by animateFloatAsState(size.points.toFloat(), Motion.vyse(), label = "size")
                Box(Modifier.fillMaxWidth().height(with(LocalDensity.current) { (LyricsSize.Large.points * 1.26f).sp.toDp() } + 22.dp), contentAlignment = Alignment.CenterStart) {
                    Txt("Sing along with me", Vyse.type.title1.copy(fontFamily = Sora, fontWeight = FontWeight.Bold, fontSize = points.sp, lineHeight = (points * 1.26f).sp, letterSpacing = (-0.02).em), maxLines = 1)
                }
            }
        }
        EdgeLightSetting(edge, settings.edgeLight::set)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EdgeLightSetting(edge: EdgeLightSettings, set: (EdgeLightSettings) -> Unit) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val queue by ui.playback.queue.collectAsState()
    val cover = rememberCoverLook(queue.current?.track?.artwork).colours()
    Group("Edge light") {
        SwitchRow("Show it", "A line of light runs round the screen while the player shows lyrics.", edge.on) { set(edge.copy(on = it)) }
        AnimatedVisibility(edge.on, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column {
                Line()
                Box(Modifier.fillMaxWidth().padding(vertical = 20.dp), contentAlignment = Alignment.Center) { EdgePreview(edge, cover) }
                Line()
                ChoiceRow("Colours", if (edge.colours == EDGE_COVER) "The playing cover’s, so they change with each song." else edge.title) {
                    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, maxItemsInEachRow = 8) {
                        val choices = edgePresets.map { Triple(it.id, it.title, it.colours) } + Triple(EDGE_RAINBOW, "Rainbow", listOf(0xff3b30, 0xffcc00, 0x34c759, 0x0a84ff, 0xaf52de)) + Triple(EDGE_COVER, "Match the cover", forGlow(cover, 3))
                        for ((id, title, some) in choices) {
                            val on = edge.colours == id
                            Box(
                                Modifier.size(36.dp).pressable({ set(edge.copy(colours = id)) }, pressedScale = 0.86f, label = title, role = Role.RadioButton).semantics { selected = on }
                                    .then(if (on) Modifier.border(2.dp, colors.ink, CircleShape) else Modifier),
                                contentAlignment = Alignment.Center,
                            ) {
                                Box(Modifier.size(28.dp).clip(CircleShape).background(Brush.linearGradient(some.map { Color(0xFF000000 or it.toLong()) })), contentAlignment = Alignment.Center) {
                                    if (id == EDGE_COVER) Icon(Icons.Music, null, tint = Color.White, size = 13.dp)
                                }
                            }
                        }
                    }
                }
                Line()
                Column(Modifier.padding(horizontal = 16.dp).padding(top = 14.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    SliderRow("Speed", edge.speed.toDouble(), 0.0..100.0, 1.0, "Still", "Fast", if (edge.speed == 0) "Still" else "${edge.speed}%") { set(edge.copy(speed = it.toInt())) }
                    SliderRow("Glow", edge.glow.toDouble(), 0.0..100.0, 1.0, "Thin", "Wide", "${edge.glow}%") { set(edge.copy(glow = it.toInt())) }
                }
                Line()
                SwitchRow("Pulse with the music", "The light swells with the bass and flashes on the beat.", edge.pulse) { set(edge.copy(pulse = it)) }
            }
        }
    }
}

/** a small phone with the light running round it, as it will look */
@Composable
private fun EdgePreview(edge: EdgeLightSettings, cover: List<Int>) {
    val shape = RoundedCornerShape(20.dp)
    val ui = LocalAppUi.current
    Box(Modifier.size(width = 112.dp, height = 226.dp).clip(shape).background(Color(0xFF0D0A0A)), contentAlignment = Alignment.CenterStart) {
        Column(Modifier.padding(start = 18.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            for ((i, width) in listOf(56, 44, 66, 48, 36).withIndex()) Box(Modifier.size(width = width.dp, height = 6.dp).clip(CircleShape).background(Color.White.copy(alpha = if (i == 2) 0.95f else 0.3f)))
        }
        EdgeLight(edge, cover, { ui.graph.heardBass() }, awake = true, corner = with(LocalDensity.current) { 20.dp.toPx() }, Modifier.matchParentSize(), small = true)
    }
}

// ---- Notifications ----

@Composable
private fun Notifications() {
    val ui = LocalAppUi.current
    val releases = ui.graph.releases
    val on by ui.settings.releaseAlerts.flow.collectAsState()
    val shown by releases.shown.collectAsState()
    val busy by releases.busy.collectAsState()
    val activity = LocalActivity.current
    var allowed by remember { mutableStateOf(releases.allowed) }
    val asking = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed = releases.allowed }
    // it can be allowed in the phone's settings too
    LifecycleResumeEffect(Unit) {
        allowed = releases.allowed
        onPauseOrDispose { }
    }
    fun ask() {
        val here = activity ?: return
        // Android asks once or twice; after that it's the phone's settings
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && (!ui.askedToNotify || ActivityCompat.shouldShowRequestPermissionRationale(here, Manifest.permission.POST_NOTIFICATIONS))) {
            ui.askedToNotify = true
            asking.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else here.openNotificationSettings()
    }
    Group("New releases") {
        SwitchRow("Tell me about new releases", "A notification when an artist you listen to or follow puts out a new album or single. Vyse Music checks a few times a day.", on) {
            ui.settings.releaseAlerts.set(it)
            if (it && !allowed) ask()
        }
        AnimatedVisibility(on && !allowed, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column {
                Line()
                Column(Modifier.padding(16.dp)) {
                    Txt("Your phone doesn’t let Vyse Music show notifications yet.", Vyse.type.caption, color = Vyse.colors.ink2)
                    Spacer(Modifier.height(12.dp))
                    PillButton("Allow notifications", ::ask, Modifier.fillMaxWidth(), quiet = true)
                }
            }
        }
        AnimatedVisibility(on, enter = fadeIn() + expandVertically(), exit = fadeOut() + shrinkVertically()) {
            Column {
                Line()
                val new = shown.count { it.isNew }
                SettingRow("From your artists", if (busy && shown.isEmpty()) "Looking at what they have out…" else if (new > 0) "${plural(new, "new release")} lately" else "This year’s albums and singles", { ui.open(Route.Releases) }) { Chevron() }
            }
        }
    }
}

private fun Activity.openNotificationSettings() = startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
