package app.encore.player.ui.screens

import android.app.Activity
import android.content.Intent
import androidx.activity.compose.LocalActivity
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.encore.player.MainActivity
import app.encore.player.R
import app.encore.player.account.AccountPhase
import app.encore.player.account.AccountStatus
import app.encore.player.account.Profile
import app.encore.player.core.dayLabel
import app.encore.player.ui.AppUi
import app.encore.player.ui.BigTitle
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.Hairline
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.MenuItem
import app.encore.player.ui.Page
import app.encore.player.ui.PillButton
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.SheetSpec
import app.encore.player.ui.Spinner
import app.encore.player.ui.StatusBarSpace
import app.encore.player.ui.Switch
import app.encore.player.ui.Txt
import app.encore.player.ui.WaterButton
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nextTick
import app.encore.player.ui.pressable
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.molten
import app.encore.player.ui.theme.stream
import app.encore.player.ui.tile
import coil3.compose.AsyncImage

// Accounts: signing in to Vyse Music with Google, which is only your name and picture, and connecting
// YouTube Music, which brings your playlists and Liked Music over and keeps them up to date.

private val CARD = RoundedCornerShape(22.dp)

/** Google's own four-colour G, as its sign-in buttons carry it */
private val GoogleG: ImageVector by lazy {
    ImageVector.Builder("google", 24.dp, 24.dp, 24f, 24f).apply {
        for ((colour, path) in listOf(
            0xFF4285F4 to "M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z",
            0xFF34A853 to "M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z",
            0xFFFBBC05 to "M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z",
            0xFFEA4335 to "M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z",
        )) addPath(addPathNodes(path), fill = SolidColor(Color(colour)))
    }.build()
}

/** your picture from Google, or the first letter of your name on lava */
@Composable
fun Avatar(profile: Profile, size: Dp) {
    val colors = Vyse.colors
    Box(Modifier.size(size).clip(CircleShape).drawBehind { drawRect(colors.molten()) }, contentAlignment = Alignment.Center) {
        Txt(profile.firstName.take(1).uppercase(), Vyse.type.title2.copy(fontSize = (size.value * 0.42f).sp), color = colors.onLava)
        if (profile.photo != null) AsyncImage(profile.photo, null, Modifier.size(size), contentScale = ContentScale.Crop)
    }
}

private fun signOutSheet(ui: AppUi, profile: Profile) = ui.sheets.show(
    SheetSpec.Menu(profile.name, profile.email, listOf(MenuItem(Icons.SignOut, "Sign out", strong = true) {
        ui.graph.google.signOut()
        ui.toast("Signed out")
    })),
)

/** who's signed in, at the top of Home, or the way to sign in */
@Composable
fun AccountChip() {
    val ui = LocalAppUi.current
    val google = ui.graph.google
    if (!google.available) return
    val status by google.status.collectAsState()
    val activity = LocalActivity.current
    val profile = status.profile
    val there = { (1f - ui.player.expand * 4f).coerceIn(0f, 1f) }
    if (profile != null) Box(Modifier.size(48.dp).pressable({ signOutSheet(ui, profile) }, pressedScale = 0.9f, label = "Signed in as ${profile.name}"), contentAlignment = Alignment.Center) { Avatar(profile, 36.dp) }
    else WaterButton(if (status.waiting) "Signing in…" else "Sign in", { activity?.let(google::signIn) }, icon = Icons.Person, enabled = !status.waiting, height = 38.dp, onLake = true, there = there)
}

/** the sign-in at the top of Settings: a button before, who you are after */
@Composable
fun ProfileCard(modifier: Modifier = Modifier) {
    val ui = LocalAppUi.current
    val google = ui.graph.google
    if (!google.available) return
    val status by google.status.collectAsState()
    val activity = LocalActivity.current
    val colors = Vyse.colors
    AnimatedContent(status.profile, modifier, transitionSpec = { fadeIn(tween(320)) togetherWith fadeOut(tween(160)) }, label = "profile") { profile ->
        if (profile != null) {
            Row(
                Modifier.fillMaxWidth().pressable({ signOutSheet(ui, profile) }, pressedScale = 0.985f, label = "Signed in as ${profile.name}").tile(CARD).padding(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Avatar(profile, 56.dp)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Txt("Hi, ${profile.firstName}", Vyse.type.title2, maxLines = 1)
                    if (profile.email != null) Txt(profile.email, Vyse.type.caption, color = colors.ink2, maxLines = 1)
                }
                Icon(Icons.ChevronRight, null, Modifier.padding(horizontal = 6.dp), tint = colors.ink3, size = 18.dp)
            }
        } else {
            Column(Modifier.fillMaxWidth().tile(CARD).padding(16.dp)) {
                Txt("Make it yours", Vyse.type.title2)
                Spacer(Modifier.height(4.dp))
                Txt("Sign in and Vyse Music knows your name and picture. They stay on this phone.", Vyse.type.callout, color = colors.ink2)
                Spacer(Modifier.height(14.dp))
                // white, as Google asks of its own button
                Row(
                    Modifier.fillMaxWidth().height(50.dp).pressable({ (activity as? Activity)?.let(google::signIn) }, enabled = !status.waiting, label = "Sign in with Google")
                        .clip(CircleShape).background(Color.White).then(if (colors.dark) Modifier else Modifier.border(1.dp, colors.line, CircleShape)),
                    Arrangement.Center, Alignment.CenterVertically,
                ) {
                    if (status.waiting) Spinner(size = 20.dp, color = Color(0xFF1F1F1F)) else Image(GoogleG, null, Modifier.size(20.dp))
                    Spacer(Modifier.width(12.dp))
                    Txt("Sign in with Google", Vyse.type.bodyStrong, color = Color(0xFF1F1F1F), maxLines = 1)
                }
                Problem(status.problem)
            }
        }
    }
}

@Composable
internal fun Problem(text: String?) {
    AnimatedContent(text, transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(120)) }, label = "problem") {
        if (it != null) Row(Modifier.padding(top = 12.dp)) {
            Icon(Icons.Alert, null, Modifier.padding(top = 1.dp), tint = Vyse.colors.bad, size = 16.dp)
            Spacer(Modifier.width(8.dp))
            Txt(it, Vyse.type.caption)
        }
    }
}

/** what a connected account's line says: "Connected as …", "Reading your playlists…" */
fun AccountStatus.line(): String = when (phase) {
    AccountPhase.SignedOut -> "Not connected"
    AccountPhase.Starting -> "Connecting…"
    is AccountPhase.Waiting -> "Waiting for you to allow it"
    AccountPhase.Connected -> if (syncing) "Reading your playlists…" else name?.let { "Connected as $it" } ?: "Connected"
}

@Composable
fun AccountsScreen() {
    val ui = LocalAppUi.current
    val account = ui.graph.youtube
    val status by account.status.collectAsState()
    val colors = Vyse.colors
    Page(title = "YouTube Music", list = rememberLazyListState(), onBack = { ui.nav.pop() }, titleBottom = rootTitleBottom().let { bottom -> { bottom() + 200f } }) {
        item(key = "top") {
            Column {
                StatusBarSpace(extra = 52.dp)
                BigTitle("YouTube Music")
            }
        }
        item(key = "account") { YouTubeCard(status, Modifier.padding(horizontal = 20.dp).padding(top = 8.dp)) }
        if (status.phase == AccountPhase.Connected && status.playlists.isNotEmpty()) {
            item(key = "lists") {
                Column(Modifier.padding(top = 28.dp).animateItem()) {
                    SectionTitle("Your playlists there")
                    Spacer(Modifier.height(10.dp))
                    Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth().tile(CARD)) {
                        status.playlists.forEachIndexed { i, list ->
                            if (i > 0) Hairline(Modifier.fillMaxWidth().padding(start = 16.dp))
                            Row(
                                Modifier.fillMaxWidth().pressable({ account.setPlaylist(list.remoteId, !list.on) }, pressedScale = 0.99f, label = list.name, role = Role.Switch).padding(horizontal = 16.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(if (list.liked) FilledIcons.Heart else Icons.Playlist, null, tint = colors.ink2, size = 19.dp)
                                Spacer(Modifier.width(14.dp))
                                Txt(list.name, Vyse.type.bodyStrong, Modifier.weight(1f), maxLines = 1)
                                Spacer(Modifier.width(12.dp))
                                Switch(list.on, { account.setPlaylist(list.remoteId, it) }, list.name)
                            }
                        }
                    }
                    Txt(
                        "A playlist switched off leaves your library and stays on YouTube Music. New ones you make there come over by themselves.",
                        Vyse.type.caption, color = colors.ink3, modifier = Modifier.padding(horizontal = 22.dp, vertical = 10.dp),
                    )
                }
            }
        }
        item(key = "others") {
            Row(
                Modifier.padding(horizontal = 20.dp).padding(top = 14.dp).fillMaxWidth().pressable({ ui.open(Route.Imports) }, label = "Bring your music").tile(CARD).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Txt("Music somewhere else?", Vyse.type.title3)
                    Spacer(Modifier.height(3.dp))
                    Txt("Bring playlists over from Spotify and Apple Music with a link or a data export.", Vyse.type.caption, color = colors.ink2)
                }
                Icon(Icons.ChevronRight, null, Modifier.padding(start = 12.dp), tint = colors.ink3, size = 18.dp)
            }
        }
    }
}

@Composable
private fun YouTubeCard(status: AccountStatus, modifier: Modifier) {
    val ui = LocalAppUi.current
    val account = ui.graph.youtube
    val activity = LocalActivity.current
    val colors = Vyse.colors
    fun connect() {
        val here = activity ?: return
        account.connect(
            open = { ui.openWeb(here, it) },
            // Google's page has done its part: back to Vyse Music
            back = { here.startActivity(Intent(here, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)) },
        )
    }
    Column(modifier.fillMaxWidth().tile(CARD).padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        LinkMotif(status, Modifier.fillMaxWidth().height(92.dp).padding(horizontal = 18.dp))
        Spacer(Modifier.height(10.dp))
        AnimatedContent(status.phase, transitionSpec = { fadeIn(tween(300)) togetherWith fadeOut(tween(140)) }, contentKey = { it::class }, label = "phase") { phase ->
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                when (phase) {
                    AccountPhase.SignedOut -> {
                        Title("Bring your YouTube Music", "Your playlists and Liked Music come over to your library and stay up to date by themselves. With Premium, songs play at about 256 kbps too.")
                        PillButton("Connect", ::connect, Modifier.fillMaxWidth())
                    }
                    AccountPhase.Starting -> {
                        Title("Asking Google…", "Google’s page opens in a moment.")
                        PillButton("Cancel", account::cancelConnect, Modifier.fillMaxWidth(), quiet = true)
                    }
                    is AccountPhase.Waiting -> {
                        Title("Allow it on Google’s page", "Google calls it “YouTube on TV”: that’s Vyse Music. Check that the page shows this code, then pick your account.")
                        Txt(phase.code, Vyse.type.title1.copy(letterSpacing = 0.08.em), align = TextAlign.Center)
                        Spacer(Modifier.height(16.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            PillButton("Cancel", account::cancelConnect, Modifier.weight(1f), quiet = true)
                            PillButton("Open Google", { activity?.let { ui.openWeb(it, phase.link) } }, Modifier.weight(1f), icon = Icons.External)
                        }
                    }
                    AccountPhase.Connected -> {
                        val last = status.lastSync
                        Title(
                            status.name ?: "Connected",
                            if (status.syncing) "Reading your playlists…" else if (last == null) "Connected" else "Up to date, ${updated(last)}",
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            PillButton("Update now", account::sync, Modifier.weight(1f), icon = Icons.Refresh, quiet = true, enabled = !status.syncing)
                            PillButton("Disconnect", { ui.askToDisconnect() }, Modifier.weight(1f), quiet = true)
                        }
                    }
                }
            }
        }
        Box(Modifier.fillMaxWidth()) { Problem(status.problem) }
    }
}

private fun updated(at: Long): String {
    val now = System.currentTimeMillis()
    val minutes = (now - at) / 60_000
    return when {
        minutes < 2 -> "just now"
        minutes < 60 -> "$minutes minutes ago"
        minutes < 24 * 60 -> (minutes / 60).let { if (it == 1L) "an hour ago" else "$it hours ago" }
        else -> dayLabel(at, now).replaceFirstChar { it.lowercase() }
    }
}

@Composable
private fun Title(title: String, body: String) {
    Txt(title, Vyse.type.title2, align = TextAlign.Center)
    Spacer(Modifier.height(5.dp))
    Txt(body, Vyse.type.callout, color = Vyse.colors.ink2, align = TextAlign.Center)
    Spacer(Modifier.height(16.dp))
}

/**
 * Vyse Music and YouTube, with a groove between them. Connecting and reading, drops of lava run along
 * it; connected, the groove is full of it.
 */
@Composable
private fun LinkMotif(status: AccountStatus, modifier: Modifier) {
    val colors = Vyse.colors
    val still = Vyse.reduceMotion
    val connected = status.phase == AccountPhase.Connected
    val busy = status.phase == AccountPhase.Starting || status.phase is AccountPhase.Waiting || status.syncing
    val full by animateFloatAsState(if (connected) 1f else 0f, tween(900, easing = Motion.EaseOutExpo), label = "full")
    val run = remember { mutableFloatStateOf(0f) }
    LaunchedEffect(busy, still) { while (busy && !still) run.floatValue = (nextTick() % 2600) / 2600f }
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Image(painterResource(R.drawable.app_icon), null, Modifier.size(64.dp).clip(RoundedCornerShape(18.dp)).border(1.dp, colors.line, RoundedCornerShape(18.dp)))
        Box(
            Modifier.weight(1f).height(26.dp).padding(horizontal = 6.dp).graphicsLayer { }.drawBehind {
                val groove = 5.dp.toPx()
                val top = size.height / 2 - groove / 2
                drawRoundRect(colors.ink.copy(alpha = 0.12f), Offset(0f, top), Size(size.width, groove), CornerRadius(groove / 2))
                // it fills from YouTube's side: the music comes from there
                val width = size.width * full
                if (width > 1f) drawRoundRect(colors.stream(size.width, size.width - width), Offset(size.width - width, top), Size(width, groove), CornerRadius(groove / 2))
                if (busy && !still) for (i in 0..2) {
                    val at = 1f - (run.floatValue + i / 3f) % 1f
                    // small at the ends, where they come out of one side and go into the other
                    val r = 7.dp.toPx() * (1f - (2 * at - 1).let { it * it * it * it })
                    val x = size.width * at
                    if (r > 0.5f) drawCircle(colors.molten(Offset(x - r, size.height / 2 - r), Size(r * 2, r * 2)), r, Offset(x, size.height / 2))
                }
            },
        )
        Box(Modifier.size(64.dp).clip(RoundedCornerShape(18.dp)).background(Color(0xFFFF0033)), contentAlignment = Alignment.Center) {
            Icon(FilledIcons.Play, null, tint = Color.White, size = 28.dp)
        }
    }
}
