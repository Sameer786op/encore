package app.encore.player.ui.screens

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import app.encore.player.BuildConfig
import app.encore.player.LakeLevel
import app.encore.player.ThemeMode
import app.encore.player.account.AccountPhase
import app.encore.player.core.YouTubeQuality
import app.encore.player.ui.BigTitle
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Page
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.Txt
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.SettingsPart
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.pressable
import app.encore.player.ui.title
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.tile
import app.encore.player.ui.water

// Settings, as on the desktop: a list of its parts, each saying what it's set to, and each a page of its own. Under them
// are feedback, the policies, and who makes the app.

private val SettingsPart.icon: ImageVector
    get() = when (this) {
        SettingsPart.General -> Icons.Sliders
        SettingsPart.Accounts -> Icons.Link
        SettingsPart.Appearance -> Icons.Palette
        SettingsPart.Sources -> Icons.Album
        SettingsPart.Sound -> Icons.AudioLines
        SettingsPart.Playback -> Icons.Queue
        SettingsPart.Lyrics -> Icons.Artist
        SettingsPart.Notifications -> Icons.Bell
        SettingsPart.Feedback -> Icons.Feedback
        SettingsPart.Privacy -> Icons.Shield
        SettingsPart.Terms -> Icons.File
        SettingsPart.About -> Icons.Info
        SettingsPart.Contact -> Icons.Mail
    }

/** what a part is set to, in a few words */
@Composable
private fun SettingsPart.summary(): String? {
    val ui = LocalAppUi.current
    val settings = ui.settings
    return when (this) {
        SettingsPart.General -> {
            val update by ui.graph.updates.state.collectAsState()
            update.newer?.let { "Version ${it.version} is out" } ?: "Version ${BuildConfig.VERSION_NAME}"
        }
        SettingsPart.Accounts -> {
            val account by ui.graph.youtube.status.collectAsState()
            val scrobbling by ui.graph.scrobbler.status.collectAsState()
            listOfNotNull("YouTube Music".takeIf { account.phase == AccountPhase.Connected }, "ListenBrainz".takeIf { scrobbling.listenBrainz.user != null }, "Last.fm".takeIf { scrobbling.lastfm.user != null })
                .joinToString(", ").ifEmpty { "Nothing connected yet" }
        }
        SettingsPart.Appearance -> {
            val theme by settings.theme.collectAsState()
            val accent by settings.accent.collectAsState()
            val lake by settings.lake.collectAsState()
            listOfNotNull(if (theme == ThemeMode.System) "Automatic" else theme.name, accent.title, if (lake == LakeLevel.Off) "no lake" else null).joinToString(", ")
        }
        SettingsPart.Sources -> {
            val quality by settings.youtubeQuality.collectAsState()
            val audius by settings.audius.collectAsState()
            val radio by settings.radio.collectAsState()
            listOfNotNull(if (quality == YouTubeQuality.Best) "Best quality" else quality.title, "Audius".takeIf { audius }, "live radio".takeIf { radio }).joinToString(", ")
        }
        SettingsPart.Sound -> {
            val sound by ui.graph.sound.settings.collectAsState()
            sound.summary
        }
        SettingsPart.Playback -> {
            val transitions by settings.transitions.flow.collectAsState()
            val autoplay by settings.autoplay.collectAsState()
            listOfNotNull(if (transitions.seconds > 0) "${transitions.seconds} s crossfade" else "No crossfade", if (autoplay) "autoplay" else null).joinToString(", ")
        }
        SettingsPart.Lyrics -> {
            val size by settings.lyricsSize.collectAsState()
            val edge by settings.edgeLight.flow.collectAsState()
            "${size.name} words" + if (edge.on) ", edge light" else ""
        }
        SettingsPart.Notifications -> {
            val on by settings.releaseAlerts.flow.collectAsState()
            if (on) "New releases" else "Off"
        }
        else -> null
    }
}

@Composable
fun SettingsScreen() {
    val ui = LocalAppUi.current
    Page(title = "Settings", list = rememberLazyListState(), tab = Tab.Settings, titleBottom = rootTitleBottom()) {
        item(key = "top") {
            Column {
                StatusBarSpace()
                BigTitle("Settings")
            }
        }
        if (ui.graph.google.available) item(key = "profile") { ProfileCard(Modifier.padding(horizontal = 20.dp).padding(top = 4.dp)) }
        for (information in listOf(false, true)) item(key = information) {
            Column(Modifier.padding(horizontal = 20.dp).padding(top = 14.dp).fillMaxWidth().tile(TILE)) {
                SettingsPart.entries.filter { it.isInformation == information }.forEachIndexed { i, part ->
                    if (i > 0) Line(from = 66.dp)
                    PartRow(part) { ui.open(Route.Part(part)) }
                }
            }
        }
    }
}

@Composable
private fun PartRow(part: SettingsPart, onClick: () -> Unit) {
    val summary = part.summary()
    Row(
        Modifier.fillMaxWidth().pressable(onClick, pressedScale = 0.985f, label = part.title).padding(start = 14.dp, end = 16.dp).padding(vertical = if (summary != null) 11.dp else 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(38.dp).water(RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) { Icon(part.icon, null, size = 19.dp) }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(part.title, Vyse.type.bodyStrong, maxLines = 1)
            if (summary != null) {
                Spacer(Modifier.height(1.dp))
                Txt(summary, Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 1)
            }
        }
        Spacer(Modifier.width(12.dp))
        if (part == SettingsPart.General) {
            val update by LocalAppUi.current.graph.updates.state.collectAsState()
            if (update.newer != null) {
                NewsDot()
                Spacer(Modifier.width(10.dp))
            }
        }
        Chevron()
    }
}
