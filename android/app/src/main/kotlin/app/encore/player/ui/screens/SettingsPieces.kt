package app.encore.player.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.encore.player.ui.Hairline
import app.encore.player.ui.Icon
import app.encore.player.ui.Icons
import app.encore.player.ui.SectionTitle
import app.encore.player.ui.Switch
import app.encore.player.ui.Txt
import app.encore.player.ui.pressable
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.tile
import app.encore.player.ui.water

// What the pages of Settings are built from: a titled tile, and the rows on it.

internal val TILE = RoundedCornerShape(22.dp)

/** a group of settings on a tile, under its name when it has one */
@Composable
internal fun Group(title: String?, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = if (title == null) 14.dp else 26.dp)) {
        if (title != null) {
            SectionTitle(title)
            Spacer(Modifier.height(10.dp))
        }
        Column(Modifier.padding(horizontal = 20.dp).fillMaxWidth().tile(TILE), content = content)
    }
}

@Composable
internal fun Line(from: Dp = 16.dp) = Hairline(Modifier.fillMaxWidth().padding(start = from))

/** a setting's name, with a line under it saying what it does or what it's set to */
@Composable
internal fun Named(title: String, detail: String?, modifier: Modifier = Modifier) {
    Column(modifier) {
        Txt(title, Vyse.type.bodyStrong)
        if (detail != null) {
            Spacer(Modifier.height(2.dp))
            AnimatedContent(detail, transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(120)) }, label = "detail") { Txt(it, Vyse.type.caption, color = Vyse.colors.ink2) }
        }
    }
}

@Composable
internal fun SettingRow(title: String, detail: String?, onClick: () -> Unit, role: Role = Role.Button, icon: ImageVector? = null, end: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().pressable(onClick, pressedScale = 0.985f, label = title, role = role).padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) {
            Icon(icon, null, tint = Vyse.colors.ink2, size = 20.dp)
            Spacer(Modifier.width(14.dp))
        }
        Named(title, detail, Modifier.weight(1f))
        Spacer(Modifier.width(14.dp))
        end()
    }
}

@Composable
internal fun SwitchRow(title: String, detail: String, on: Boolean, set: (Boolean) -> Unit) = SettingRow(title, detail, { set(!on) }, Role.Switch) { Switch(on, set, title) }

/** a setting with its choices under it */
@Composable
internal fun ChoiceRow(title: String, detail: String?, choices: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 14.dp)) {
        Named(title, detail)
        Spacer(Modifier.height(12.dp))
        choices()
    }
}

@Composable
internal fun Chevron() = Icon(Icons.ChevronRight, null, tint = Vyse.colors.ink3, size = 18.dp)

/** it leads out of the app, to a web page */
@Composable
internal fun Outside() = Icon(Icons.External, null, tint = Vyse.colors.ink3, size = 17.dp)

/** small print beside a tile, not on it */
@Composable
internal fun Aside(text: String, modifier: Modifier = Modifier) = Txt(text, Vyse.type.caption, modifier.padding(horizontal = 22.dp, vertical = 10.dp), color = Vyse.colors.ink3)

/** a place to write in; [tall] for more than a line of it */
@Composable
internal fun Field(
    text: String, onChange: (String) -> Unit, prompt: String, label: String, modifier: Modifier = Modifier, tall: Boolean = false, hidden: VisualTransformation = VisualTransformation.None,
    keyboard: KeyboardOptions = KeyboardOptions.Default, actions: KeyboardActions = KeyboardActions.Default,
) {
    val colors = Vyse.colors
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(if (tall) 18.dp else 15.dp)
    BasicTextField(
        text, onChange,
        modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }.semantics { contentDescription = label },
        textStyle = Vyse.type.body.copy(color = colors.ink),
        singleLine = !tall,
        minLines = if (tall) 6 else 1,
        maxLines = if (tall) 14 else 1,
        cursorBrush = SolidColor(colors.accent),
        visualTransformation = hidden,
        keyboardOptions = keyboard,
        keyboardActions = actions,
        decorationBox = { inner ->
            Box(
                Modifier.fillMaxWidth().defaultMinSize(minHeight = 48.dp).then(if (tall) Modifier.clip(shape).background(colors.ink.copy(alpha = 0.06f)).border(1.dp, colors.rim, shape) else Modifier.water(shape)).then(if (focused) Modifier.border(1.5.dp, colors.fill, shape) else Modifier).padding(horizontal = 14.dp, vertical = 13.dp),
                contentAlignment = if (tall) Alignment.TopStart else Alignment.CenterStart,
            ) {
                if (text.isEmpty()) Txt(prompt, Vyse.type.body, color = colors.ink3)
                inner()
            }
        },
    )
}

/** a drop of lava on something that has news */
@Composable
internal fun NewsDot(size: Dp = 9.dp) {
    val colors = Vyse.colors
    Box(Modifier.size(size).drawBehind { drawCircle(colors.fill) })
}
