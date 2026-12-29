package app.encore.player.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.StreamQuality
import app.encore.player.core.Track
import app.encore.player.core.TrackSource
import app.encore.player.core.YouTubeQuality
import app.encore.player.playback.PlayerStatus
import app.encore.player.ui.nav.Tab
import app.encore.player.ui.theme.Vyse

// What the song that's playing really plays at, in kbps, and the sheet that says why, where the song comes from, and what
// other sources give.

/** what [track] plays at, once it has started loading; null while that isn't known */
@Composable
fun rememberQuality(track: Track, status: PlayerStatus): StreamQuality? {
    val sound = LocalAppUi.current.graph.sound
    val now = if (track.isLive) rememberNow() else null
    return remember(track.id, status.playing, status.buffering, status.durationMs, now) { sound.qualityOf(track) }
}

val YouTubeQuality.title: String get() = if (this == YouTubeQuality.Best) "Best" else "128 kbps"

/** why the song has the bitrate it has, by where it comes from */
private fun reason(track: Track, quality: StreamQuality?, choice: YouTubeQuality): String = when (track.source) {
    TrackSource.Audius -> "This song is from Audius, where every song plays at 320 kbps."
    TrackSource.Station -> "That’s what this station broadcasts. Each station has its own, from 32 up to 320 kbps."
    TrackSource.Local -> when {
        quality?.isHiRes == true -> "Your own file, played as it is. It’s hi-res: finer than a CD, with nothing left out."
        quality?.lossless == true -> "Your own file, played as it is. It’s lossless, so nothing was left out to make it smaller."
        else -> "Your own file, played as it is."
    }
    TrackSource.YouTube -> when {
        quality?.premium == true -> "This song is from YouTube Music. With your Premium account that’s the most it sends; it has nothing lossless."
        choice == YouTubeQuality.Low -> "This song is from YouTube Music, kept at about 128 kbps as you chose."
        else -> "This song is from YouTube Music. Without Premium it sends 130 to 160 kbps, and it has nothing lossless."
    }
}

@Composable
fun QualitySheet() {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val queue by ui.playback.queue.collectAsState()
    val status by ui.playback.status.collectAsState()
    val choice by ui.settings.youtubeQuality.collectAsState()
    val track = queue.current?.track ?: return
    val quality = rememberQuality(track, status)
    if (rememberOfficial()) return Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp).padding(top = 6.dp, bottom = 22.dp)) {
        LitText("Playing in YouTube’s own player", Vyse.type.title1)
        Spacer(Modifier.height(10.dp))
        Txt("YouTube didn’t hand this song to Vyse Music’s player, as it does to many people who listen without an account. It plays whole songs in its own player for anyone, so this one goes on there, free.", Vyse.type.body.copy(lineHeight = 22.sp))
        Spacer(Modifier.height(10.dp))
        Txt("It plays while Vyse Music is open on the screen, and sound settings don’t reach it. The next song tries Vyse Music’s own player first.", Vyse.type.callout, color = colors.ink2)
        Spacer(Modifier.height(10.dp))
        Txt("Have YouTube Music Premium? Connect that account under Settings, and every song plays in Vyse Music’s own player, at about 256 kbps.", Vyse.type.callout, color = colors.ink2)
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 22.dp).padding(top = 6.dp, bottom = 18.dp)) {
        if (quality?.lossless == true) LitText(quality.short!!, Vyse.type.number)
        else Row(verticalAlignment = Alignment.Bottom) {
            LitText(quality?.kbps?.takeIf { it > 0 }?.toString() ?: "–", Vyse.type.number)
            Spacer(Modifier.width(7.dp))
            Txt("kbps", Vyse.type.title2, Modifier.padding(bottom = 6.dp), color = colors.ink2)
        }
        if (quality != null) Txt(if (quality.lossless) quality.described else listOfNotNull(quality.codecName, quality.kiloHertz, if (quality.premium) "Premium" else null).joinToString(", "), Vyse.type.callout, color = colors.ink2)
        Spacer(Modifier.height(12.dp))
        Txt(reason(track, quality, choice), Vyse.type.body.copy(lineHeight = 22.sp))
        val out = ui.graph.sound.outputRate
        if (quality?.lossless == true && quality.sampleRate > out) {
            Spacer(Modifier.height(8.dp))
            Txt("Android sends sound to what you’re listening on at ${StreamQuality("", 0, out).kiloHertz}, so it brings this file down to that at the end.", Vyse.type.callout, color = colors.ink2)
        }
        if (track.source == TrackSource.YouTube) {
            Spacer(Modifier.height(16.dp))
            Segments(YouTubeQuality.entries, choice, { it.title }, "YouTube Music quality") { ui.settings.setYouTubeQuality(it) }
            Spacer(Modifier.height(8.dp))
            Txt("For the songs after this one. 128 kbps uses less data.", Vyse.type.caption, color = colors.ink3)
        }
        Spacer(Modifier.height(18.dp))
        PillButton("What each source plays at", {
            ui.sheets.dismiss()
            ui.goTo(Tab.Settings)
            ui.showSources++
        }, Modifier.fillMaxWidth(), quiet = true)
    }
}
