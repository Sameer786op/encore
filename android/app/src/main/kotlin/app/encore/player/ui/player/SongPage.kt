package app.encore.player.ui.player

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.encore.player.core.Track
import app.encore.player.playback.OfficialShape
import app.encore.player.ui.CoverLook
import app.encore.player.ui.FillArtwork
import app.encore.player.ui.FilledIcons
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.LitText
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.Txt
import app.encore.player.ui.WholeWords
import app.encore.player.ui.heard
import app.encore.player.ui.lake.LocalLake
import app.encore.player.ui.pressable
import app.encore.player.ui.rememberOfficialShape
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.water

// The player's first page: room for the cover, which stands on the lake behind it, and the song's name under it.

@Composable
internal fun SongPage(track: Track, look: CoverLook, cover: Rect, named: Boolean, side: Dp, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize()) {
        val place = Modifier.offset(cover.left.dp, cover.top.dp).size(cover.width.dp)
        // on the lake the cover is part of the lake's own picture
        if (rememberOfficialShape() == OfficialShape.Film) Unit
        else if (LocalLake.current != null) Box(place.semantics { contentDescription = "Cover of ${track.title}" })
        else FramedCover(track, look, cover.width.dp, place)
        if (named) SongName(track, Modifier.align(Alignment.BottomStart).padding(start = side, end = side - 6.dp, bottom = 14.dp))
    }
}

/** the cover where there's no lake: the same clear water round it, with the lava's light under it */
@Composable
fun FramedCover(track: Track, look: CoverLook, size: Dp, modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    val corner = size * 0.075f
    Box(
        modifier.size(size).drawBehind {
            val r = this.size.width * 0.86f
            val low = Offset(center.x, this.size.height * 0.92f)
            drawCircle(Brush.radialGradient(listOf(colors.lava[2].copy(alpha = 0.5f), colors.lava[1].copy(alpha = 0.18f), Color.Transparent), low, r), r, low)
            drawCircle(Brush.radialGradient(listOf(look.tint.copy(alpha = 0.34f), Color.Transparent), Offset(center.x, 0f), r), r, Offset(center.x, 0f))
        }.water(RoundedCornerShape(corner + 7.dp)).padding(7.dp),
    ) {
        // a new song's cover melts in over the old one
        Crossfade(track.artwork, Modifier.fillMaxSize().clip(RoundedCornerShape(corner)), tween(450), label = "cover") { FillArtwork(it, 900, contentDescription = "Cover of ${track.title}") }
    }
}

/** its name and artist, and the heart */
@Composable
internal fun SongName(track: Track, modifier: Modifier = Modifier, lines: Int = 2) {
    val ui = LocalAppUi.current
    val shown = heard(track)
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        AnimatedContent(
            shown, Modifier.weight(1f),
            transitionSpec = { (fadeIn(tween(320)) + scaleIn(Motion.vyse(), 0.96f, TransformOrigin(0f, 1f))) togetherWith fadeOut(tween(160)) },
            contentAlignment = Alignment.BottomStart, contentKey = { it.id + it.title }, label = "name",
        ) { song ->
            Column {
                LitText(song.title, Vyse.type.hero.copy(fontSize = 31.sp, lineHeight = 1.18.em), maxLines = lines, autoSize = WholeWords(20, 31), onLake = true)
                val artist = song.artists.firstOrNull { it.id != null }
                Txt(
                    song.artistNames, Vyse.type.bodyStrong.copy(fontSize = 16.5.sp, lineHeight = 22.sp),
                    if (artist != null) Modifier.pressable({ ui.openArtist(artist.id!!) }, pressedScale = 0.98f, label = "Open ${artist.name}").padding(vertical = 3.dp) else Modifier.padding(vertical = 3.dp),
                    color = Vyse.colors.ink2, maxLines = 1,
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Heart(track)
    }
}

/** full of lava once the song is liked */
@Composable
fun Heart(track: Track, size: Dp = 28.dp) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val haptics = LocalHapticFeedback.current
    val on by ui.hearted(track).collectAsState(false)
    Box(
        Modifier.size(48.dp).pressable({
            haptics.performHapticFeedback(if (on) HapticFeedbackType.ToggleOff else HapticFeedbackType.ToggleOn)
            ui.setHearted(track, !on)
        }, pressedScale = 0.8f, label = ui.heartLabel(track, on), role = Role.Switch),
        contentAlignment = Alignment.Center,
    ) {
        AnimatedContent(on, transitionSpec = { (scaleIn(Motion.bouncy(), 0.3f) + fadeIn(tween(80))) togetherWith fadeOut(tween(80)) }, label = "heart") {
            Icon(if (it) FilledIcons.Heart else Icons.Heart, if (it) "Liked" else "Like", tint = if (it) colors.fill else colors.ink, size = size)
        }
    }
}
