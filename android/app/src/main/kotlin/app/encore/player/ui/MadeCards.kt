package app.encore.player.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.encore.player.core.MadePlaylist
import app.encore.player.core.Mood
import app.encore.player.core.Track
import app.encore.player.core.plural
import app.encore.player.ui.nav.Route
import app.encore.player.ui.theme.Vyse
import coil3.compose.AsyncImage

// The covers and cards of playlists made for you and of your songs by mood: a song's picture bathed in the light of the
// mood, with its name set large.

/** songs new to you have no one mood: they're lit by the lava itself */
private val LAVA = listOf(0xFFFFC58A, 0xFFFF5F2E, 0xFF7D1420)

/** a picture in two colours: its dark parts [deep], its bright ones [light], with a little of its own left in */
private fun duotone(deep: Color, light: Color, own: Float = 0.2f): ColorFilter {
    val k = 1 - own
    fun row(channel: Int, from: Float, to: Float): FloatArray {
        val span = (to - from) * k
        return floatArrayOf(0.299f * span, 0.587f * span, 0.114f * span, 0f, from * k * 255f).also { it[channel] += own }
    }
    return ColorFilter.colorMatrix(ColorMatrix(row(0, deep.red, light.red) + row(1, deep.green, light.green) + row(2, deep.blue, light.blue) + floatArrayOf(0f, 0f, 0f, 1f, 0f)))
}

@Composable
fun LitCover(name: String, mood: Mood?, artwork: String?, size: Dp, shape: Shape, modifier: Modifier = Modifier) {
    val (light, mid, deep) = remember(mood) { (mood?.colors ?: LAVA).map { Color(it) } }
    val filter = remember(mood) { duotone(lerpColor(Color.Black, deep, 0.75f), lerpColor(mid, light, 0.75f)) }
    val px = with(LocalDensity.current) { size.roundToPx() }.coerceIn(64, 1200)
    Box(modifier.size(size).clip(shape).background(Color(0xFF0B0A0C))) {
        rememberCover(artwork, px)?.let { AsyncImage(it, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop, colorFilter = filter) }
        Box(
            Modifier.matchParentSize().drawBehind {
                val w = this.size.width
                drawRect(Brush.radialGradient(listOf(light.copy(alpha = 0.34f), Color.Transparent), Offset(w, 0f), w * 0.8f))
                drawRect(Brush.radialGradient(listOf(deep.copy(alpha = 0.8f), Color.Transparent), Offset(0f, w), w * 0.95f))
                drawRect(Brush.verticalGradient(0.35f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.72f)))
            },
        )
        // big, and still whole words
        val long = name.length > 16 || name.split(' ', '-').any { it.length > 8 }
        val letters = size.value * if (long) 0.122f else 0.15f
        // the size is the cover's, whatever the size of the phone's letters
        val scale = LocalDensity.current.fontScale
        Txt(
            name, Vyse.type.title1.copy(fontSize = (letters / scale).sp, lineHeight = 1.02.em, letterSpacing = (-0.04).em, fontWeight = FontWeight.Bold),
            Modifier.align(Alignment.BottomStart).padding(size * 0.07f), color = Color.White, maxLines = 3,
        )
    }
}

private val CORNERS = RoundedCornerShape(16.dp)

@Composable
private fun LitCard(name: String, line: String, mood: Mood?, artwork: String?, width: Dp, lines: Int, onClick: () -> Unit, onLongClick: () -> Unit) {
    Column(Modifier.size(width = width, height = width + 18.dp + 20.dp * lines).pressable(onClick, onLongClick, label = name)) {
        LitCover(name, mood, artwork, width, CORNERS)
        Spacer(Modifier.height(10.dp))
        // its name is on the cover; this says what's in it
        Txt(line, Vyse.type.caption, Modifier.fillMaxWidth(), color = Vyse.colors.ink2, maxLines = lines)
    }
}

fun AppUi.madeMenu(made: MadePlaylist) = songsMenu(made.title, made.description, made.tracks, savedAs = made.title)

/** a playlist made for you */
@Composable
fun MadeCard(made: MadePlaylist, width: Dp = CARD_WIDTH) {
    val ui = LocalAppUi.current
    LitCard(made.title, made.description, made.mood, bestCover(made.tracks), width, lines = 2, { ui.open(Route.Made(made.id)) }, { ui.madeMenu(made) })
}

/** a playlist made for you, offered among your own: one tap keeps it */
@Composable
fun SuggestedCard(made: MadePlaylist, width: Dp) {
    val ui = LocalAppUi.current
    Column {
        MadeCard(made, width)
        WaterButton("Keep", { ui.keep(made) }, icon = Icons.Plus, height = 38.dp)
    }
}

/** your own songs of one mood */
@Composable
fun MoodSongsCard(mood: Mood, tracks: List<Track>, artwork: String?, width: Dp) {
    val ui = LocalAppUi.current
    LitCard(mood.title, plural(tracks.size, "song"), mood, artwork, width, lines = 1, { ui.open(Route.MoodSongs(mood.key)) }, { ui.songsMenu(mood.title, plural(tracks.size, "song"), tracks, savedAs = mood.title) })
}

/** the first song's picture that's a real cover, before stills from videos, which are often blurred */
fun bestCover(tracks: List<Track>, besides: Set<String> = emptySet()): String? {
    val pictures = tracks.mapNotNull { it.artwork }.filter { it !in besides }
    return pictures.firstOrNull { "i.ytimg.com" !in it } ?: pictures.firstOrNull()
}

/** a picture for each group of songs, and not the same one twice while there are others */
fun coversOf(groups: List<List<Track>>): List<String?> {
    val used = HashSet<String>()
    return groups.map { tracks ->
        (bestCover(tracks, besides = used) ?: bestCover(tracks))?.also { used += it }
    }
}
