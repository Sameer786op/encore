package app.encore.player.ui

import android.os.SystemClock
import android.util.LruCache
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.foundation.text.modifiers.TextAutoSizeLayoutScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableIntState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.encore.player.core.sizedArtwork
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.litText
import app.encore.player.ui.theme.pool
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import java.util.Collections
import java.util.WeakHashMap
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first

// The small parts every screen is built from.

/** a Lucide outline icon */
internal fun lucide(name: String, vararg paths: String): ImageVector = buildIcon(name, paths, filled = false)

/** the same outline, filled: for the big player buttons */
internal fun lucideFilled(name: String, vararg paths: String): ImageVector = buildIcon(name, paths, filled = true)

private fun buildIcon(name: String, paths: Array<out String>, filled: Boolean): ImageVector =
    ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        for (d in paths) {
            addPath(
                pathData = addPathNodes(d),
                fill = if (filled) SolidColor(Color.Black) else null,
                stroke = SolidColor(Color.Black),
                strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round,
                strokeLineJoin = StrokeJoin.Round,
            )
        }
    }.build()

/** filled versions of the player's buttons */
object FilledIcons {
    val Play: ImageVector by lazy { lucideFilled("play", "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z") }
    val Pause: ImageVector by lazy { lucideFilled("pause", "M15 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z", "M6 3h3a1 1 0 0 1 1 1v16a1 1 0 0 1 -1 1h-3a1 1 0 0 1 -1 -1v-16a1 1 0 0 1 1 -1z") }
    val SkipForward: ImageVector by lazy { lucideFilled("skip-forward", "M21 4v16", "M6.029 4.285A2 2 0 0 0 3 6v12a2 2 0 0 0 3.029 1.715l9.997-5.998a2 2 0 0 0 .003-3.432z") }
    val Home: ImageVector by lazy { lucideFilled("house", "M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z") }
    val Library: ImageVector by lazy { lucideFilled("library", "M5 11h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z", "M5 7h14", "M8 3h8") }
    val You: ImageVector by lazy { lucideFilled("user-round", "M7.5 7.5a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0 -9 0", "M20 21a8 8 0 0 0-16 0z") }
    val Heart: ImageVector by lazy { lucideFilled("heart", "M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5") }
    val SkipBack: ImageVector by lazy { lucideFilled("skip-back", "M17.971 4.285A2 2 0 0 1 21 6v12a2 2 0 0 1-3.029 1.715l-9.997-5.998a2 2 0 0 1-.003-3.432z", "M3 20V4") }
}

@Composable
fun Icon(icon: ImageVector, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = Vyse.colors.ink, size: Dp = 22.dp) {
    Image(
        painter = rememberVectorPainter(icon),
        contentDescription = contentDescription,
        modifier = modifier.size(size),
        colorFilter = ColorFilter.tint(tint),
    )
}

@Composable
fun Txt(
    text: String,
    style: TextStyle,
    modifier: Modifier = Modifier,
    color: Color = Vyse.colors.ink,
    maxLines: Int = Int.MAX_VALUE,
    align: TextAlign? = null,
    autoSize: TextAutoSize? = null,
) {
    BasicText(
        text = text,
        modifier = modifier,
        style = if (align != null) style.copy(color = color, textAlign = align) else style.copy(color = color),
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
        autoSize = autoSize,
    )
}

/** a title as big as it fits, and never so big that a word is cut in two */
class WholeWords(private val smallest: Int, private val biggest: Int) : TextAutoSize {
    override fun TextAutoSizeLayoutScope.getFontSize(constraints: Constraints, text: AnnotatedString): TextUnit {
        for (size in biggest downTo smallest + 1) {
            val it = performLayout(constraints, text, size.sp)
            if (!it.hasVisualOverflow && (0 until it.lineCount).none { line -> it.isLineEllipsized(line) || line < it.lineCount - 1 && splits(text, it.getLineEnd(line)) }) return size.sp
        }
        return smallest.sp
    }

    /** a line ends here in the middle of a word. Scripts written without spaces may break anywhere */
    private fun splits(text: CharSequence, at: Int): Boolean {
        if (at <= 0 || at >= text.length) return false
        val pair = listOf(Character.codePointBefore(text, at), Character.codePointAt(text, at))
        return pair.all { Character.isLetterOrDigit(it) && !Character.isIdeographic(it) && Character.UnicodeScript.of(it) !in SPACELESS }
    }

    override fun equals(other: Any?) = other is WholeWords && other.smallest == smallest && other.biggest == biggest
    override fun hashCode() = smallest * 100 + biggest

    private companion object {
        val SPACELESS = setOf(Character.UnicodeScript.HIRAGANA, Character.UnicodeScript.KATAKANA, Character.UnicodeScript.THAI, Character.UnicodeScript.LAO, Character.UnicodeScript.KHMER, Character.UnicodeScript.MYANMAR)
    }
}

/** a button's word must be read whole: with big letters on a narrow phone it gives in a little, instead of losing its end */
@Composable
fun wholeWord(style: TextStyle, smallest: TextUnit = 10.sp): TextAutoSize? =
    if (LocalDensity.current.fontScale <= 1.05f) null else TextAutoSize.StepBased(minFontSize = smallest, maxFontSize = style.fontSize, stepSize = 0.5.sp)

/** a big title, lit from below by the lava; [onLake] puts a little dark round it, so it reads over the lake's brighter spots */
@Composable
fun LitText(text: String, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE, align: TextAlign? = null, autoSize: TextAutoSize? = null, onLake: Boolean = false) {
    val colors = Vyse.colors
    val brush = remember(colors) { colors.litText() }
    val set = style.copy(textAlign = align ?: TextAlign.Unspecified)
    val words: @Composable (TextStyle, Modifier) -> Unit = { how, place -> BasicText(text, place, style = how, maxLines = maxLines, overflow = TextOverflow.Ellipsis, autoSize = autoSize) }
    if (!onLake) words(set.copy(brush = brush), modifier) else Box(modifier) {
        // painted with a brush, letters throw a shadow of the brush's colours, so theirs comes from plain ones underneath
        words(set.copy(color = colors.ink).overLake(), Modifier.clearAndSetSemantics { })
        words(set.copy(brush = brush), Modifier)
    }
}

/**
 * Tappable with a springy press instead of a ripple: the element dips a little under the finger.
 * A long press gives a short buzz.
 */
@Composable
fun Modifier.pressable(
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
    enabled: Boolean = true,
    pressedScale: Float = 0.96f,
    label: String? = null,
    role: Role = Role.Button,
    /** told when a finger comes down on it and goes up again */
    onPress: ((Boolean) -> Unit)? = null,
): Modifier {
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    if (onPress != null) LaunchedEffect(pressed) { onPress(pressed) }
    val reduce = Vyse.reduceMotion
    val scale by animateFloatAsState(
        targetValue = if (pressed && !reduce) pressedScale else 1f,
        animationSpec = if (pressed) tween(90) else androidx.compose.animation.core.spring(dampingRatio = 0.55f, stiffness = 700f),
        label = "press",
    )
    val haptics = LocalHapticFeedback.current
    return this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
            alpha = if (enabled) 1f else 0.4f
            // the glow round a button reaches past its edges, and would be cut off there
            compositingStrategy = CompositingStrategy.ModulateAlpha
        }
        .combinedClickable(
            interactionSource = interaction,
            indication = null,
            enabled = enabled,
            onClickLabel = label,
            role = role,
            onLongClick = onLongClick?.let { long ->
                {
                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                    long()
                }
            },
            onClick = onClick,
        )
}

/** a round icon button with a 48 dp target */
@Composable
fun IconButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = Vyse.colors.ink,
    size: Dp = 22.dp,
    enabled: Boolean = true,
) {
    Box(modifier.size(48.dp).pressable(onClick, enabled = enabled, pressedScale = 0.88f, label = label), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = tint, size = size)
    }
}

/** which size of each cover was loaded last, to show at once while the size a screen asks for is on its way */
private val atHand = LruCache<String, Pair<Int, String>>(500)

/** pictures on screen that couldn't be loaded, by how often they've been asked for */
private val missing: MutableSet<MutableIntState> = Collections.newSetFromMap(WeakHashMap())

private val anyMissing = MutableStateFlow(false)
/** seconds to wait before asking again: a connection that has just come back often isn't quite there yet */
private val WAITS = listOf(0.6, 2.0, 5.0, 15.0, 45.0)

/** goes up when this picture should be asked for again; [gone] says that it couldn't be loaded */
class Asking(private val turn: MutableIntState) {
    val times: Int get() = turn.intValue
    fun gone() {
        // some pictures simply aren't there any more
        if (turn.intValue >= 6) return
        missing += turn
        anyMissing.value = true
    }
}

/** asks again for pictures that couldn't be loaded, soon at first and then less often, whenever there's a connection */
suspend fun keepAskingForPictures(online: StateFlow<Boolean>) {
    var tries = 0
    var last = 0L
    while (true) {
        anyMissing.first { it }
        online.first { it }
        if (SystemClock.elapsedRealtime() - last > 90_000) tries = 0
        delay((WAITS[tries.coerceAtMost(WAITS.lastIndex)] * 1000).toLong())
        if (!online.value) continue
        tries++
        last = SystemClock.elapsedRealtime()
        val turns = missing.toList()
        missing.clear()
        anyMissing.value = false
        for (turn in turns) turn.intValue++
    }
}

@Composable
fun rememberAsking(url: String?): Asking = remember(url) { Asking(mutableIntStateOf(0)) }

/** a cover at [px] pixels (YouTube's image server resizes it), starting from another size of it when there's one in memory */
@Composable
fun rememberCover(url: String?, px: Int): ImageRequest? {
    val context = LocalContext.current
    val asking = rememberAsking(url)
    return remember(url, px, asking.times) {
        if (url == null) return@remember null
        val sized = sizedArtwork(url, px)!!
        ImageRequest.Builder(context)
            .data(sized)
            .memoryCacheKey(sized)
            .placeholderMemoryCacheKey(atHand[url]?.second)
            // Coil only asks again for a request that differs
            .apply { if (asking.times > 0) memoryCacheKeyExtra("again", "${asking.times}") }
            .listener(onError = { _, _ -> asking.gone() }, onSuccess = { _, _ -> if ((atHand[url]?.first ?: 0) <= px) atHand.put(url, px to sized) })
            .build()
    }
}

/** a cover, loaded at the size it's shown */
@Composable
fun Artwork(
    url: String?,
    modifier: Modifier = Modifier,
    shape: Shape = RoundedCornerShape(8.dp),
    size: Dp = 56.dp,
    contentDescription: String? = null,
) {
    val colors = Vyse.colors
    val px = with(LocalDensity.current) { size.roundToPx() }.coerceIn(64, 1200)
    val request = rememberCover(url, px)
    Box(modifier.size(size).clip(shape).background(colors.surface)) {
        if (request == null) {
            // a pool of lava stands in for it
            Box(Modifier.matchParentSize().drawBehind { drawRect(colors.pool()) }, contentAlignment = Alignment.Center) {
                Icon(Icons.Music, null, tint = Color.White.copy(alpha = 0.9f), size = (size * 0.36f).coerceIn(14.dp, 48.dp))
            }
        } else {
            AsyncImage(model = request, contentDescription = contentDescription, contentScale = ContentScale.Crop, modifier = Modifier.matchParentSize())
        }
    }
}

/** the small "E" next to explicit songs */
@Composable
fun ExplicitBadge(modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    Box(
        modifier.size(15.dp).clip(RoundedCornerShape(3.dp)).background(colors.ink3),
        contentAlignment = Alignment.Center,
    ) {
        Txt("E", Vyse.type.small.copy(fontSize = 9.5.sp, lineHeight = 10.sp), color = colors.bg)
    }
}

/** a thin spinning ring */
@Composable
fun Spinner(modifier: Modifier = Modifier, size: Dp = 22.dp, color: Color = Vyse.colors.accent, stroke: Dp = 2.dp) {
    val turn = rememberInfiniteTransition(label = "spin")
    val angle by turn.animateFloat(0f, 360f, infiniteRepeatable(tween(900, easing = LinearEasing)), label = "angle")
    Box(
        modifier.size(size).drawBehind {
            val width = stroke.toPx()
            drawCircle(color.copy(alpha = 0.18f), style = Stroke(width))
            drawArc(color, startAngle = angle - 90f, sweepAngle = 100f, useCenter = false, style = Stroke(width, cap = StrokeCap.Round))
        },
    )
}

/** a pill switch, full of lava when it's on */
@Composable
fun Switch(checked: Boolean, onChange: (Boolean) -> Unit, label: String, modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    val position by animateFloatAsState(if (checked) 1f else 0f, androidx.compose.animation.core.spring(dampingRatio = 0.7f, stiffness = 600f), label = "switch")
    Box(
        modifier
            .size(width = 51.dp, height = 31.dp)
            .clip(CircleShape)
            .drawBehind {
                drawRect(colors.ink.copy(alpha = if (colors.dark) 0.18f else 0.2f))
                drawRect(colors.steel, alpha = position.coerceIn(0f, 1f))
            }
            .pressable({ onChange(!checked) }, pressedScale = 0.94f, label = label, role = Role.Switch),
    ) {
        Box(
            Modifier
                .padding(2.dp)
                .size(27.dp)
                .graphicsLayer { translationX = position * 20.dp.toPx() }
                .clip(CircleShape)
                .background(Color.White),
        )
    }
}

internal fun lerpColor(a: Color, b: Color, t: Float): Color = androidx.compose.ui.graphics.lerp(a, b, t.coerceIn(0f, 1f))

/** a title over a row or list, with an optional action on the right */
@Composable
fun SectionTitle(title: String, modifier: Modifier = Modifier, action: String? = null, onAction: (() -> Unit)? = null) {
    Row(modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Txt(title, Vyse.type.title2, Modifier.weight(1f), maxLines = 1)
        if (action != null && onAction != null) {
            Box(Modifier.pressable(onAction, label = action).padding(start = 12.dp, top = 8.dp, bottom = 8.dp)) {
                Txt(action, Vyse.type.callout, color = Vyse.colors.accent)
            }
        }
    }
}

/** a short line of state in the middle of a page: nothing here, offline, or failed */
@Composable
fun Message(
    icon: ImageVector,
    title: String,
    body: String? = null,
    modifier: Modifier = Modifier,
    action: String? = null,
    onAction: (() -> Unit)? = null,
) {
    val colors = Vyse.colors
    Column(modifier.fillMaxWidth().padding(horizontal = 40.dp, vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            Modifier.size(64.dp).water(CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, null, tint = colors.accent, size = 27.dp)
        }
        Spacer(Modifier.height(18.dp))
        Txt(title, Vyse.type.title2, align = TextAlign.Center)
        if (body != null) {
            Spacer(Modifier.height(6.dp))
            Txt(body, Vyse.type.body, color = colors.ink2, align = TextAlign.Center)
        }
        if (action != null && onAction != null) {
            Spacer(Modifier.height(20.dp))
            PillButton(action, onAction)
        }
    }
}

/** the main thing to do on a page, in lava; or a [quiet] one beside it, in water */
@Composable
fun PillButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, quiet: Boolean = false, enabled: Boolean = true, height: Dp = 46.dp) =
    if (quiet) WaterButton(text, onClick, modifier, icon, enabled, height) else LavaButton(text, onClick, modifier, icon, enabled, height)
