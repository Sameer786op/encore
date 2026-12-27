package app.encore.player.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.layout
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import app.encore.player.core.Track
import app.encore.player.core.mosaicArtwork
import app.encore.player.ui.theme.Motion
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.pool
import coil3.compose.AsyncImage
import kotlinx.coroutines.launch

// More parts the screens are built from: covers made of covers, chips to pick from, the find field, and dragging rows into a
// new order.

/** a cover filling its frame whatever its shape; [px] is the size to fetch */
@Composable
fun FillArtwork(url: String?, px: Int, modifier: Modifier = Modifier, contentDescription: String? = null) {
    AsyncImage(model = rememberCover(url, px), contentDescription = contentDescription, contentScale = ContentScale.Crop, modifier = modifier.fillMaxSize())
}

/** a playlist's cover: four of its songs' covers, or the first, or a pool of lava while it's empty */
@Composable
fun Mosaic(tracks: List<Track>, size: Dp, shape: Shape, modifier: Modifier = Modifier) {
    val covers = remember(tracks) { mosaicArtwork(tracks) }
    when {
        covers.size == 4 -> Column(modifier.size(size).clip(shape)) {
            for (row in covers.chunked(2)) Row {
                for (cover in row) Artwork(cover, size = size / 2, shape = androidx.compose.ui.graphics.RectangleShape)
            }
        }
        covers.isNotEmpty() -> Artwork(covers.first(), modifier, shape, size)
        else -> PoolArt(Icons.Playlist, size, shape, modifier)
    }
}

/** a sign over a pool of lava, standing in for a cover: the heart of Liked Songs */
@Composable
fun PoolArt(icon: ImageVector, size: Dp, shape: Shape, modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    Box(modifier.size(size).clip(shape).drawBehind { drawRect(colors.pool()) }, contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = Color(0xFFFFF7F1), size = (size * 0.36f).coerceAtMost(76.dp))
    }
}

/** a few choices as chips; the one picked is lava */
@Composable
fun <T> PillTabs(options: List<T>, selected: T, label: (T) -> String, onSelect: (T) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.padding(horizontal = 20.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (option in options) Chip(label(option), option == selected, { onSelect(option) })
    }
}

/** a small field for narrowing a list */
@Composable
fun FindBar(text: String, onChange: (String) -> Unit, prompt: String, modifier: Modifier = Modifier) {
    val colors = Vyse.colors
    val focus = LocalFocusManager.current
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier
            .height(42.dp)
            .water(CircleShape)
            .then(if (focused) Modifier.border(1.5.dp, colors.fill, CircleShape) else Modifier)
            .padding(start = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Search, null, tint = colors.ink3, size = 17.dp)
        Spacer(Modifier.width(9.dp))
        BasicTextField(
            value = text,
            onValueChange = onChange,
            modifier = Modifier.weight(1f).onFocusChanged { focused = it.isFocused },
            textStyle = Vyse.type.callout.copy(color = colors.ink),
            cursorBrush = SolidColor(colors.accent),
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            decorationBox = { field ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (text.isEmpty()) Txt(prompt, Vyse.type.callout, color = colors.ink3, maxLines = 1)
                    field()
                }
            },
        )
        if (text.isNotEmpty()) {
            IconButton(Icons.Close, "Clear", { onChange("") }, tint = colors.ink3, size = 15.dp)
        } else Spacer(Modifier.width(14.dp))
    }
}

/** the find field with a round button beside it that picks how the list is sorted; lit while it isn't the usual order */
@Composable
fun <T> FindAndSort(
    text: String,
    onFind: (String) -> Unit,
    prompt: String,
    sorts: List<T>,
    sort: T,
    label: (T) -> String,
    onSort: (T) -> Unit,
    modifier: Modifier = Modifier,
) {
    val ui = LocalAppUi.current
    Row(modifier.fillMaxWidth().padding(start = 20.dp, end = 17.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        FindBar(text, onFind, prompt, Modifier.weight(1f))
        Spacer(Modifier.width(10.dp))
        RoundButton(Icons.Sort, "Sort by ${label(sort)}", { ui.sheets.show(SheetSpec.Choose("Sort by", sorts.map(label), sorts.indexOf(sort)) { onSort(sorts[it]) }) }, on = sort != sorts.first(), size = 42.dp)
    }
}

/** a titled tile, with something at the end of its title such as a switch */
@Composable
fun TitledCard(title: String, icon: ImageVector, value: String? = null, end: (@Composable RowScope.() -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val colors = Vyse.colors
    Column(Modifier.fillMaxWidth().tile(RoundedCornerShape(22.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, null, tint = colors.ink2, size = 19.dp)
            Spacer(Modifier.width(10.dp))
            Txt(title, Vyse.type.title3, Modifier.weight(1f), maxLines = 1)
            if (value != null) Txt(value, Vyse.type.callout, color = colors.ink2, maxLines = 1)
            if (end != null) {
                Spacer(Modifier.width(12.dp))
                end()
            }
        }
        content()
    }
}

/** small print that changes with what it's about */
@Composable
fun Note(text: String) {
    AnimatedContent(text, transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(120)) }, label = "note") {
        Txt(it, Vyse.type.caption, color = Vyse.colors.ink2)
    }
}

/** choices in a row that runs on to the edges of its card, the picked one lit */
@Composable
fun ChipRow(names: List<String>, selected: String?, /** how far it is from the edges it runs on to */ edge: Dp = 16.dp, onPick: (String) -> Unit) {
    val list = rememberLazyListState()
    LaunchedEffect(names.size, selected) {
        val at = names.indexOf(selected)
        // the one picked is brought in when it's out of sight, or cut off by an edge
        val shown = list.layoutInfo.visibleItemsInfo.firstOrNull { it.index == at }
        val end = list.layoutInfo.viewportEndOffset
        if (at >= 0 && (shown == null || shown.offset < 0 || shown.offset + shown.size > end)) list.animateScrollToItem((at - 1).coerceAtLeast(0))
    }
    // the row runs on to the edges of its card
    LazyRow(
        Modifier.outset(edge).fillMaxWidth(), list,
        contentPadding = PaddingValues(horizontal = edge), horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(names, key = { it }) { name -> Chip(name, name == selected, { onPick(name) }, height = 36.dp, role = Role.RadioButton) }
    }
}

/** wider than its place by this much on each side */
private fun Modifier.outset(by: Dp): Modifier = layout { measurable, constraints ->
    val more = by.roundToPx()
    val placeable = measurable.measure(constraints.copy(minWidth = 0, maxWidth = constraints.maxWidth + more * 2))
    layout(constraints.maxWidth, placeable.height) { placeable.place(-more, 0) }
}

// ---- dragging rows into a new order ----

/** follows one row of a list under the finger and says when it has passed another */
@Stable
class Reorder(private val list: LazyListState, private val movable: (Any) -> Boolean, private val onMove: (from: Any, to: Any) -> Unit, private val onDrop: () -> Unit) {
    /** the row being dragged */
    var key by mutableStateOf<Any?>(null)
        private set
    private var start = 0f
    private var moved by mutableFloatStateOf(0f)

    private fun item(key: Any?) = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }

    /** how far the dragged row is from its place in the list */
    fun offsetOf(key: Any): Float = if (key != this.key) 0f else item(key)?.let { start + moved - it.offset } ?: 0f

    fun begin(key: Any) {
        val item = item(key) ?: return
        this.key = key
        start = item.offset.toFloat()
        moved = 0f
    }

    /** how far the list has to scroll for the finger at its edge */
    fun drag(dy: Float): Float {
        moved += dy
        val me = item(key) ?: return 0f
        val top = start + moved
        val middle = top + me.size / 2
        val over = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key != key && movable(it.key) && middle >= it.offset && middle < it.offset + it.size }
        if (over != null) {
            // the list would otherwise follow its first row to its new place
            if (me.index == list.firstVisibleItemIndex || over.index == list.firstVisibleItemIndex) {
                list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
            }
            onMove(key!!, over.key)
        }
        val info = list.layoutInfo
        val bottom = info.viewportEndOffset - info.afterContentPadding
        return when {
            top + me.size > bottom && dy > 0 -> (top + me.size - bottom).coerceAtMost(24f)
            top < info.viewportStartOffset + 80 && dy < 0 -> (top - info.viewportStartOffset - 80).coerceAtLeast(-24f)
            else -> 0f
        }
    }

    fun end() {
        if (key == null) return
        key = null
        onDrop()
    }
}

/** the row this is on can be dragged by its [ReorderGrip] */
fun Modifier.reorderable(reorder: Reorder, key: Any): Modifier = composed {
    val held = reorder.key == key
    val lift by animateFloatAsState(if (held) 1f else 0f, Motion.vyse(), label = "lift")
    this
        .zIndex(if (held) 1f else 0f)
        .graphicsLayer {
            translationY = reorder.offsetOf(key)
            scaleX = 1f + 0.02f * lift
            scaleY = scaleX
        }
        .then(if (held) Modifier.background(Vyse.colors.surface, RoundedCornerShape(14.dp)) else Modifier)
}

@Composable
fun ReorderGrip(reorder: Reorder, key: Any, list: LazyListState, label: String, tint: Color = Vyse.colors.ink3) {
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    Box(
        Modifier
            .size(44.dp)
            .pointerInput(reorder, key) {
                detectDragGestures(
                    onDragStart = {
                        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                        reorder.begin(key)
                    },
                    onDragEnd = { reorder.end() },
                    onDragCancel = { reorder.end() },
                ) { change, by ->
                    change.consume()
                    val scroll = reorder.drag(by.y)
                    if (scroll != 0f) scope.launch { list.scroll { scrollBy(scroll) } }
                }
            },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Grip, label, tint = tint, size = 18.dp) }
}
