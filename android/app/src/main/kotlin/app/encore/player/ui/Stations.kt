package app.encore.player.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.encore.player.core.PlayContext
import app.encore.player.core.Station
import app.encore.player.core.StationKind
import app.encore.player.core.StationNow
import app.encore.player.core.Track
import app.encore.player.core.asHeard
import app.encore.player.ui.theme.Vyse

// Radio stations as the screens show them: a card with what it broadcasts at on its cover, and the song that's on in place of
// the station's name while it plays.

/** what the station that's on says about itself */
@Composable
fun rememberNow(): StationNow? {
    val now by LocalAppUi.current.graph.stations.now.collectAsState()
    return now
}

/** the track as it's shown while it plays: a radio station that says which song is on shows that song */
@Composable
fun heard(track: Track): Track = if (track.isLive) track.asHeard(rememberNow()) else track

/** a kind of station by name; the first is the country the phone is in */
fun StationKind.named(near: String?): String = if (this != StationKind.Near) title else if (near != null) "In $near" else "Popular"

/** what a list of them is called where the player says what it's playing from */
fun StationKind.label(near: String?): String = if (this != StationKind.Near) "$title radio" else if (near != null) "radio in $near" else "popular radio"

/** plays the station at [index], and Next goes on to the one after it; pressed while it's on, it stops */
fun AppUi.playStation(stations: List<Station>, index: Int, label: String) {
    val track = stations[index].track
    if (playback.queue.value.current?.track?.id == track.id) return playback.togglePlay()
    note(stations)
    play(stations.map { it.track }, index, PlayContext("stations", label))
}

@Composable
fun StationCard(stations: List<Station>, index: Int, label: String, width: Dp = CARD_WIDTH) {
    val ui = LocalAppUi.current
    val station = stations[index]
    val current = LocalNowPlaying.current.value == station.track.id
    val menu = {
        ui.note(stations)
        ui.songMenu(station.track)
    }
    Column(Modifier.width(width).pressable({ ui.playStation(stations, index, label) }, menu, label = "Play ${station.track.title}")) {
        Box {
            Artwork(station.track.artwork, size = width, shape = RoundedCornerShape(16.dp))
            if (current) Box(Modifier.size(width).clip(RoundedCornerShape(16.dp)).background(Color.Black.copy(alpha = 0.45f)), contentAlignment = Alignment.Center) {
                PlayingBars(LocalIsPlaying.current.value, color = Color.White, size = 30.dp)
            }
            if (station.kbps > 0) Txt(
                "${station.kbps} kbps", Vyse.type.small, color = Color.White, maxLines = 1,
                modifier = Modifier.align(Alignment.BottomStart).padding(8.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.72f)).padding(horizontal = 9.dp, vertical = 4.dp),
            )
        }
        Spacer(Modifier.height(10.dp))
        Txt(station.track.title, Vyse.type.callout, color = if (current) Vyse.colors.accent else Vyse.colors.ink, maxLines = 1)
        Spacer(Modifier.height(2.dp))
        Txt(station.country ?: "Live radio", Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 1)
    }
}
