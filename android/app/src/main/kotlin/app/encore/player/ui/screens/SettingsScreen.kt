package app.encore.player.ui.screens

import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.encore.player.BuildConfig
import app.encore.player.LakeLevel
import app.encore.player.LyricsSize
import app.encore.player.R
import app.encore.player.ThemeMode
import app.encore.player.core.Accent
import app.encore.player.core.YouTubeQuality
import app.encore.player.ui.BigTitle
import app.encore.player.ui.Hairline
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Page
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.Segments
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.Switch
import app.encore.player.ui.Txt
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberQuality
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.molten
import app.encore.player.ui.theme.vyseColors
import app.encore.player.ui.tile
import app.encore.player.ui.title

// Settings: who's signed in, how the app looks, where songs come from and how good they sound, and how they play.

/** a titled group of settings on a tile */
@Composable
private fun Group(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = 28.dp)) {
        SectionTitle(title)
        Spacer(Modifier.height(10.dp))
        Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth().tile(RoundedCornerShape(22.dp)), content = content)
    }
}

@Composable
private fun Line() = Hairline(Modifier.fillMaxWidth().padding(start = 16.dp))

@Composable
private fun Words(title: String, detail: String?, modifier: Modifier = Modifier) {
    Column(modifier) {
        Txt(title, Vyse.type.bodyStrong)
        if (detail != null) {
            Spacer(Modifier.height(2.dp))
            Txt(detail, Vyse.type.caption, color = Vyse.colors.ink2)
        }
    }
}

@Composable
private fun SettingRow(title: String, detail: String?, onClick: () -> Unit, role: Role = Role.Button, end: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().pressable(onClick, pressedScale = 0.99f, label = title, role = role).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Words(title, detail, Modifier.weight(1f))
        Spacer(Modifier.width(14.dp))
        end()
    }
}

@Composable
private fun SwitchRow(title: String, detail: String, on: Boolean, set: (Boolean) -> Unit) = SettingRow(title, detail, { set(!on) }, Role.Switch) { Switch(on, set, title) }

/** a setting with its choices under it */
@Composable
private fun ChoiceRow(title: String, detail: String?, choices: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        Words(title, detail)
        Spacer(Modifier.height(12.dp))
        choices()
    }
}

@Composable
private fun Chevron() = Icon(Icons.ChevronRight, null, tint = Vyse.colors.ink3, size = 18.dp)

@Composable
fun SettingsScreen() {
    val ui = LocalAppUi.current
    val settings = ui.settings
    val colors = Vyse.colors
    val theme by settings.theme.collectAsState()
    val accent by settings.accent.collectAsState()
    val lake by settings.lake.collectAsState()
    val quality by settings.youtubeQuality.collectAsState()
    val audius by settings.audius.collectAsState()
    val radio by settings.radio.collectAsState()
    val autoplay by settings.autoplay.collectAsState()
    val lyricsSize by settings.lyricsSize.collectAsState()
    val sound by ui.graph.sound.settings.collectAsState()
    val account by ui.graph.youtube.status.collectAsState()
    val premium by ui.graph.premium.collectAsState()
    val list = rememberLazyListState()
    val signsIn = ui.graph.google.available
    // asked for from the sheet that says what the playing song plays at
    LaunchedEffect(ui.showSources) {
        if (ui.showSources > 0) {
            ui.showSources = 0
            list.animateScrollToItem(if (signsIn) 4 else 3)
        }
    }
    Page(title = "Settings", list = list, tab = Tab.Settings, titleBottom = rootTitleBottom()) {
        item(key = "top") {
            Column {
                StatusBarSpace()
                BigTitle("Settings")
            }
        }
        if (signsIn) item(key = "profile") { ProfileCard(Modifier.padding(horizontal = 20.dp).padding(top = 4.dp)) }
        item(key = "accounts") {
            Group("Connected accounts") {
                SettingRow("YouTube Music", account.line(), { ui.open(Route.Accounts) }) { Chevron() }
            }
        }
        item(key = "look") {
            Group("Appearance") {
                ChoiceRow("Theme", null) { Segments(ThemeMode.entries, theme, { if (it == ThemeMode.System) "Automatic" else it.name }, "Theme") { settings.setTheme(it) } }
                Line()
                ChoiceRow("Colour", accent.title) { Accents(accent) { settings.setAccent(it) } }
                Line()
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
        item(key = "sources") {
            Group("Where songs come from") {
                PlayingNow()
                ChoiceRow("YouTube Music", if (premium == true) "Nearly every song there is. With your Premium it sends about 256 kbps, the most it has. 128 kbps uses less data." else "Nearly every song there is. It sends 130 to 160 kbps, and about 256 with a Premium account connected. 128 kbps uses less data.") {
                    Segments(YouTubeQuality.entries, quality, { it.title }, "YouTube Music quality") { settings.setYouTubeQuality(it) }
                }
                Line()
                SwitchRow("Audius", "Songs their artists share for free: electronic, hip-hop, phonk, remixes and more. Every one plays at 320 kbps. Turned off, it stays out of Search.", audius) { settings.setAudius(it) }
                Line()
                SwitchRow("Live radio", "Stations from around the world, for free. Each one shows what it broadcasts at: most of them 128 kbps, the best 320. Turned off, it stays out of Search.", radio) { settings.setRadio(it) }
            }
        }
        item(key = "playback") {
            Group("Playback") {
                SwitchRow("Autoplay", "Keep playing similar songs when your queue ends.", autoplay) { settings.setAutoplay(it) }
                Line()
                SettingRow("Sound", sound.summary, { ui.sheets.show(SheetSpec.Sound) }) { Chevron() }
            }
        }
        item(key = "lyrics") {
            Group("Lyrics") {
                ChoiceRow("Text size", null) { Segments(LyricsSize.entries, lyricsSize, { it.name }, "Lyrics size") { settings.setLyricsSize(it) } }
            }
        }
        item(key = "about") {
            Group("About") {
                Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Image(painterResource(R.drawable.app_icon), null, Modifier.size(52.dp).clip(RoundedCornerShape(14.dp)))
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Txt("Vyse Music", Vyse.type.title3)
                        Txt("Version ${BuildConfig.VERSION_NAME}", Vyse.type.caption, color = colors.ink2)
                    }
                }
                Line()
                Txt(
                    "Free and open source. Your likes, playlists and history stay on this phone. Songs come from YouTube Music and Audius, stations from Radio Browser, lyrics from YouTube Music and LRCLIB.",
                    Vyse.type.caption, color = colors.ink2, modifier = Modifier.padding(16.dp),
                )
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
        Words("Playing now", app.encore.player.ui.heard(track).title, Modifier.weight(1f))
        Spacer(Modifier.width(14.dp))
        Txt(quality.described, Vyse.type.caption, color = Vyse.colors.ink)
    }
    Line()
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
