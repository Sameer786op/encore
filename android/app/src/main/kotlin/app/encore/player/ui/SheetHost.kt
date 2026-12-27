package app.encore.player.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animate
import androidx.compose.animation.core.spring
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp
import app.encore.player.core.PlaylistSort
import app.encore.player.core.findPlaylists
import app.encore.player.core.plural
import app.encore.player.ui.player.DetailsSheet
import app.encore.player.ui.theme.Vyse
import kotlin.math.abs
import kotlin.math.sign
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

// Sheets that slide up over everything: menus, a playlist's name, and questions. Drag one down, tap outside
// it or go back to put it away.

private fun sheetScroll(sheets: Sheets) = object : NestedScrollConnection {
    override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
        // a lowered sheet rises back before its list scrolls
        if (available.y < 0f && sheets.offset > 0f && source == NestedScrollSource.UserInput) {
            sheets.dragBy(available.y)
            return Offset(0f, available.y)
        }
        return Offset.Zero
    }

    override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset {
        // pulling down past the top of the list lowers the sheet
        if (available.y > 0f && source == NestedScrollSource.UserInput) {
            sheets.dragBy(available.y)
            return Offset(0f, available.y)
        }
        return Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        if (sheets.offset > 0f) {
            sheets.release(available.y)
            return available
        }
        return Velocity.Zero
    }
}

@Composable
fun SheetHost() {
    val ui = LocalAppUi.current
    val sheets = ui.sheets
    val spec = sheets.shown ?: return
    val colors = Vyse.colors
    BackHandler(sheets.current != null) { sheets.dismiss() }
    val connection = remember(sheets) { sheetScroll(sheets) }
    // YouTube's screen stays in sight over it
    val above = officialOverMenus()
    BoxWithConstraints(Modifier.fillMaxSize()) {
        Box(
            Modifier
                .fillMaxSize()
                .drawBehind { drawRect(Color.Black, alpha = (if (colors.dark) 0.55f else 0.3f) * (1f - sheets.offset)) }
                .pointerInput(Unit) { detectTapGestures { sheets.dismiss() } },
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .widthIn(max = 640.dp)
                .fillMaxWidth()
                .heightIn(max = if (above > 0f) maxHeight - above.dp else maxHeight * 0.88f)
                .onSizeChanged { sheets.travel = it.height.toFloat().coerceAtLeast(1f) }
                .graphicsLayer { translationY = sheets.offset * size.height }
                .menu(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp))
                .nestedScroll(connection)
                .draggable(
                    orientation = Orientation.Vertical,
                    state = rememberDraggableState { sheets.dragBy(it) },
                    onDragStopped = { velocity -> sheets.release(velocity) },
                )
                .pointerInput(Unit) { detectTapGestures { } }
                .windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime)),
        ) {
            Box(Modifier.fillMaxWidth().padding(top = 10.dp, bottom = 6.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(width = 38.dp, height = 5.dp).clip(CircleShape).drawBehind { drawRect(colors.ink3.copy(alpha = 0.5f)) })
            }
            when (spec) {
                is SheetSpec.Song -> SongMenu(spec)
                is SheetSpec.AddTo -> AddToSheet(spec)
                is SheetSpec.Name -> NameSheet(spec)
                is SheetSpec.Choose -> ChooseSheet(spec)
                is SheetSpec.Menu -> MoreMenu(spec)
                is SheetSpec.Confirm -> ConfirmSheet(spec)
                SheetSpec.Sound -> SoundSheet()
                SheetSpec.Quality -> QualitySheet()
                SheetSpec.Details -> DetailsSheet()
                is SheetSpec.Export -> ExportSheet(spec)
                is SheetSpec.PickSong -> PickSongSheet(spec)
            }
        }
    }
}

@Composable
private fun MenuRow(icon: ImageVector, label: String, tint: Color = Vyse.colors.ink, trailing: @Composable () -> Unit = {}, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .height(54.dp)
            .pressable(onClick, pressedScale = 0.98f, label = label)
            .padding(horizontal = 22.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, size = 22.dp, tint = tint)
        Spacer(Modifier.width(18.dp))
        Txt(label, Vyse.type.body, Modifier.weight(1f), color = tint, maxLines = 1)
        trailing()
    }
}

@Composable
private fun Line() {
    val colors = Vyse.colors
    Box(Modifier.fillMaxWidth().padding(vertical = 6.dp).height(1.dp).drawBehind { drawRect(colors.line) })
}

@Composable
fun SheetTitle(text: String, line: String? = null) {
    Column(Modifier.padding(horizontal = 22.dp).padding(top = 6.dp, bottom = 10.dp)) {
        Txt(text, Vyse.type.title2, maxLines = 2)
        if (line != null) Txt(line, Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 2)
    }
}

@Composable
private fun SongMenu(spec: SheetSpec.Song) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val sheets = ui.sheets
    val track = spec.track
    val on by remember(track.id) { ui.hearted(track) }.collectAsState(false)
    fun then(action: () -> Unit): () -> Unit = {
        sheets.dismiss()
        action()
    }
    LazyColumn(Modifier.fillMaxWidth()) {
        item {
            Column(Modifier.padding(bottom = 8.dp)) {
                Row(Modifier.padding(start = 20.dp, end = 10.dp, top = 8.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Artwork(track.artwork, size = 54.dp, shape = RoundedCornerShape(12.dp))
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Txt(track.title, Vyse.type.bodyStrong, maxLines = 2)
                        Spacer(Modifier.height(3.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (track.explicit) {
                                ExplicitBadge()
                                Spacer(Modifier.width(6.dp))
                            }
                            Txt(listOfNotNull(track.artistNames.ifBlank { null }, track.album?.title).joinToString(" · "), Vyse.type.caption, color = colors.ink2, maxLines = 1)
                        }
                    }
                    IconButton(if (on) FilledIcons.Heart else Icons.Heart, ui.heartLabel(track, on), { ui.setHearted(track, !on) }, tint = if (on) colors.fill else colors.ink)
                }
                Line()
                if (track.isLive) {
                    MenuRow(if (on) FilledIcons.Heart else Icons.Heart, ui.heartLabel(track, on), onClick = then { ui.setHearted(track, !on) })
                    val song = heard(track).title
                    if (song != track.title) MenuRow(Icons.Search, "Find “$song”", onClick = then { ui.findSong(song) })
                    MenuRow(Icons.Share, "Share", onClick = then { ui.share(track) })
                    for (item in spec.extra) MenuRow(item.icon, item.label, if (item.strong) colors.bad else colors.ink, onClick = then(item.onClick))
                    return@Column
                }
                if (spec.queueing) {
                    MenuRow(Icons.PlayNext, "Play next", onClick = then { ui.playNext(listOf(track), "“${track.title}”") })
                    MenuRow(Icons.AddToQueue, "Add to queue", onClick = then { ui.addToQueue(listOf(track), "“${track.title}”") })
                }
                MenuRow(Icons.Radio, "Start radio", onClick = then { ui.playback.startRadio(track) })
                // one sheet gives way to the next
                MenuRow(Icons.Plus, "Add to a playlist", onClick = { ui.addToPlaylist(listOf(track), "“${track.title}”") })
                val albumId = track.album?.id
                if (albumId != null) MenuRow(Icons.Album, "Go to album", onClick = then { ui.openAlbum(albumId) })
                val artists = track.artists.filter { it.id != null }.take(3)
                for (artist in artists) {
                    MenuRow(Icons.Artist, if (artists.size == 1) "Go to artist" else "Go to ${artist.name}", onClick = then { ui.openArtist(artist.id!!) })
                }
                MenuRow(Icons.Share, "Share", onClick = then { ui.share(track) })
                if (spec.extra.isNotEmpty()) Line()
                for (item in spec.extra) MenuRow(item.icon, item.label, if (item.strong) colors.bad else colors.ink, onClick = then(item.onClick))
            }
        }
    }
}

/** your playlists, the one changed last first, and a new one */
@Composable
private fun AddToSheet(spec: SheetSpec.AddTo) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val library by ui.library.collections.collectAsState()
    val playlists = remember(library.playlists) { findPlaylists(library.playlists.filter { it.synced == null }, "", PlaylistSort.Recent) }
    Column(Modifier.fillMaxWidth()) {
        SheetTitle("Add to a playlist", spec.what)
        LazyColumn(Modifier.fillMaxWidth()) {
            item(key = "new") {
                PlaylistChoice("New playlist", null, { ui.sheets.show(SheetSpec.Name(spec.tracks)) }) {
                    Box(Modifier.size(48.dp).water(RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) { Icon(Icons.Plus, null) }
                }
            }
            items(playlists, key = { it.id }) { playlist ->
                PlaylistChoice(playlist.name, plural(playlist.items.size, "song"), {
                    ui.sheets.dismiss()
                    ui.put(spec.tracks, playlist)
                }) { Mosaic(playlist.tracks, 48.dp, RoundedCornerShape(12.dp)) }
            }
            item(key = "end") { Spacer(Modifier.height(10.dp)) }
        }
    }
}

@Composable
private fun PlaylistChoice(name: String, line: String?, onClick: () -> Unit, art: @Composable () -> Unit) {
    Row(Modifier.fillMaxWidth().pressable(onClick, pressedScale = 0.98f, label = name).padding(horizontal = 20.dp, vertical = 7.dp), verticalAlignment = Alignment.CenterVertically) {
        art()
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Txt(name, Vyse.type.bodyStrong, maxLines = 1)
            if (line != null) Txt(line, Vyse.type.caption, color = Vyse.colors.ink2, maxLines = 1)
        }
    }
}

/** asks for a playlist's name: a new one, maybe with songs already picked, or a new name */
@Composable
private fun NameSheet(spec: SheetSpec.Name) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    val renaming = spec.rename != null
    var name by remember(spec) { mutableStateOf(TextFieldValue(spec.start, TextRange(0, spec.start.length))) }
    val field = remember { FocusRequester() }
    LaunchedEffect(spec) {
        // once the sheet has come up, so the keyboard doesn't jolt it
        delay(260)
        field.requestFocus()
    }
    fun save() {
        if (renaming && name.text.isBlank()) return
        ui.sheets.dismiss()
        if (renaming) ui.library.renamePlaylist(spec.rename!!, name.text) else ui.makePlaylist(name.text, spec.tracks, spec.open)
    }
    // over the keyboard there isn't always room for its cover
    val roomy = officialOverMenus() == 0f && LocalConfiguration.current.screenHeightDp >= 720
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Txt(if (renaming) "Rename playlist" else "New playlist", Vyse.type.title2, Modifier.padding(top = 6.dp, bottom = 16.dp))
        if (!renaming && roomy) {
            Mosaic(spec.tracks, 104.dp, RoundedCornerShape(22.dp))
            Spacer(Modifier.height(10.dp))
            if (spec.tracks.isNotEmpty()) Txt(if (spec.tracks.size == 1) "With “${spec.tracks[0].title}”" else "With ${plural(spec.tracks.size, "song")}", Vyse.type.caption, color = colors.ink2, maxLines = 1)
            Spacer(Modifier.height(14.dp))
        }
        BasicTextField(
            name,
            { name = it },
            Modifier.fillMaxWidth().focusRequester(field),
            textStyle = Vyse.type.title2.copy(color = colors.ink, textAlign = TextAlign.Center),
            singleLine = true,
            cursorBrush = SolidColor(colors.accent),
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { save() }),
            decorationBox = { inner ->
                Box(
                    Modifier.fillMaxWidth().height(56.dp).water(RoundedCornerShape(18.dp)).border(1.5.dp, colors.fill, RoundedCornerShape(18.dp)).padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    if (name.text.isEmpty()) Txt("Playlist name", Vyse.type.title2, color = colors.ink3, maxLines = 1)
                    inner()
                }
            },
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PillButton("Cancel", { ui.sheets.dismiss() }, Modifier.weight(1f), quiet = true)
            PillButton(if (renaming) "Save" else "Create", ::save, Modifier.weight(1f), enabled = !renaming || name.text.isNotBlank())
        }
    }
}

@Composable
private fun ChooseSheet(spec: SheetSpec.Choose) {
    val ui = LocalAppUi.current
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        SheetTitle(spec.title)
        for ((i, option) in spec.options.withIndex()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .pressable({
                        ui.sheets.dismiss()
                        spec.onPick(i)
                    }, pressedScale = 0.98f, label = option, role = Role.RadioButton)
                    .padding(horizontal = 22.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Txt(option, if (i == spec.selected) Vyse.type.bodyStrong else Vyse.type.body, Modifier.weight(1f), maxLines = 1)
                if (i == spec.selected) Icon(Icons.Check, "Picked", tint = Vyse.colors.accent, size = 20.dp)
            }
        }
    }
}

@Composable
private fun MoreMenu(spec: SheetSpec.Menu) {
    val ui = LocalAppUi.current
    val colors = Vyse.colors
    Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
        SheetTitle(spec.title, spec.line)
        Line()
        for (item in spec.rows) MenuRow(item.icon, item.label, if (item.strong) colors.bad else colors.ink) {
            // an action that opens another sheet replaces this one
            ui.sheets.dismiss()
            item.onClick()
        }
    }
}

@Composable
private fun ConfirmSheet(spec: SheetSpec.Confirm) {
    val ui = LocalAppUi.current
    Column(Modifier.fillMaxWidth().padding(horizontal = 24.dp).padding(top = 8.dp, bottom = 20.dp)) {
        Txt(spec.title, Vyse.type.title2)
        Spacer(Modifier.height(8.dp))
        Txt(spec.body, Vyse.type.body, color = Vyse.colors.ink2)
        Spacer(Modifier.height(22.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            PillButton("Cancel", { ui.sheets.dismiss() }, Modifier.weight(1f), quiet = true)
            PillButton(spec.action, {
                ui.sheets.dismiss()
                spec.onYes()
            }, Modifier.weight(1f))
        }
    }
}

/** a row that slides away sideways to be removed */
@Composable
fun SwipeToRemove(onRemove: () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val colors = Vyse.colors
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val offset = remember { mutableFloatStateOf(0f) }
    val width = remember { mutableFloatStateOf(1f) }
    Box(
        modifier
            .fillMaxWidth()
            .onSizeChanged { width.floatValue = it.width.toFloat().coerceAtLeast(1f) }
            .draggable(
                orientation = Orientation.Horizontal,
                state = rememberDraggableState { offset.floatValue += it },
                onDragStopped = { velocity ->
                    val dx = offset.floatValue
                    val gone = abs(dx) > width.floatValue * 0.4f || (abs(velocity) > 1600f && abs(dx) > width.floatValue * 0.1f)
                    if (gone) {
                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        scope.launch {
                            animate(dx, sign(dx) * width.floatValue, velocity, spring(stiffness = 900f)) { v, _ -> offset.floatValue = v }
                            onRemove()
                        }
                    } else {
                        scope.launch { animate(dx, 0f, velocity, spring(dampingRatio = 0.7f, stiffness = 600f)) { v, _ -> offset.floatValue = v } }
                    }
                },
            ),
    ) {
        Box(
            Modifier
                .matchParentSize()
                .drawBehind {
                    val reach = (abs(offset.floatValue) / (width.floatValue * 0.4f)).coerceIn(0f, 1f)
                    drawRect(colors.bad.copy(alpha = 0.22f * reach))
                },
        ) {
            Box(
                Modifier
                    .align(Alignment.CenterEnd)
                    .padding(end = 24.dp)
                    .graphicsLayer { alpha = (offset.floatValue / -(width.floatValue * 0.25f)).coerceIn(0f, 1f) },
            ) { Icon(Icons.Trash, null, tint = colors.bad, size = 20.dp) }
            Box(
                Modifier
                    .align(Alignment.CenterStart)
                    .padding(start = 24.dp)
                    .graphicsLayer { alpha = (offset.floatValue / (width.floatValue * 0.25f)).coerceIn(0f, 1f) },
            ) { Icon(Icons.Trash, null, tint = colors.bad, size = 20.dp) }
        }
        Box(Modifier.graphicsLayer { translationX = offset.floatValue }) { content() }
    }
}
