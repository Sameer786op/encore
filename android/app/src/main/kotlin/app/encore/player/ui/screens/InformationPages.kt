package app.encore.player.ui.screens

import android.os.Build
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import app.encore.player.BuildConfig
import app.encore.player.R
import app.encore.player.core.Block
import app.encore.player.core.CONTACT_EMAIL
import app.encore.player.core.FeedbackKind
import app.encore.player.core.ISSUES
import app.encore.player.core.LONGEST_MESSAGE
import app.encore.player.core.MAKER
import app.encore.player.core.RELEASES
import app.encore.player.core.SOURCE_CODE
import app.encore.player.core.WEBSITE
import app.encore.player.core.Words
import app.encore.player.core.androidSystem
import app.encore.player.core.feedbackBody
import app.encore.player.core.readDocument
import app.encore.player.ui.Icons
import app.encore.player.ui.LocalAppUi
import app.encore.player.ui.PillButton
import app.encore.player.ui.Segments
import app.encore.player.ui.Txt
import app.encore.player.ui.nav.Route
import app.encore.player.ui.nav.SettingsPart
import app.encore.player.ui.theme.Vyse
import app.encore.player.ui.theme.VyseColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

// Under the parts of Settings: feedback, the policies, who makes Vyse Music and how to reach them, in the desktop's words.

// ---- Feedback ----

/** what someone writes here opens as an email to whoever makes Vyse Music, and they send it themselves */
@Composable
internal fun Feedback() {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    val colors = Vyse.colors
    val system = remember { androidSystem(Build.VERSION.RELEASE, Build.MANUFACTURER, Build.MODEL) }
    val kind = ui.feedbackKind
    val text = ui.feedback
    fun body() = feedbackBody(text, BuildConfig.VERSION_NAME, system)
    Column {
        Txt("Tell $MAKER what’s wrong or what’s missing. You write it here and send it as an email.", Vyse.type.body, Modifier.padding(horizontal = 20.dp), color = colors.ink2)
        Group(null) {
            Column(Modifier.padding(16.dp)) {
                Segments(FeedbackKind.entries, kind, { it.label }, "What it’s about") { ui.feedbackKind = it }
                Spacer(Modifier.height(18.dp))
                Txt(kind.ask, Vyse.type.bodyStrong)
                Spacer(Modifier.height(10.dp))
                Field(text, { ui.feedback = it.take(LONGEST_MESSAGE) }, kind.hint, kind.ask, tall = true, keyboard = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences))
                Spacer(Modifier.height(12.dp))
                Txt("This is added at the end: Vyse Music ${BuildConfig.VERSION_NAME}, $system. Nothing is sent until you press Send in the email.", Vyse.type.caption, color = colors.ink3)
                Spacer(Modifier.height(16.dp))
                PillButton("Open in my email app", { activity?.let { ui.writeEmail(it, kind.subject, body()) } }, Modifier.fillMaxWidth(), icon = Icons.Mail, enabled = text.isNotBlank())
                Spacer(Modifier.height(10.dp))
                PillButton("Copy message", { ui.copy(body(), "your message") }, Modifier.fillMaxWidth(), icon = Icons.Copy, quiet = true, enabled = text.isNotBlank())
            }
        }
    }
}

// ---- Privacy Policy, Terms and Conditions ----

/** the very file in the project, read as it's opened */
@Composable
internal fun rememberPolicy(part: SettingsPart): List<Block> {
    val context = LocalContext.current
    val blocks by produceState(emptyList<Block>(), part) {
        value = withContext(Dispatchers.IO) { readDocument(context.assets.open(if (part == SettingsPart.Terms) "TERMS.md" else "PRIVACY.md").use { it.readBytes().decodeToString() }) }
    }
    return blocks
}

internal fun LazyListScope.policy(blocks: List<Block>) = itemsIndexed(blocks, key = { i, _ -> "block$i" }, contentType = { _, block -> block::class }) { _, block ->
    val colors = Vyse.colors
    val style = Vyse.type.body.copy(color = colors.ink2, lineHeight = Vyse.type.body.fontSize * 1.6f)
    val side = Modifier.padding(horizontal = 20.dp)
    when (block) {
        is Block.Note -> Txt(block.text, Vyse.type.caption, side.padding(bottom = 6.dp), color = colors.ink3)
        is Block.Heading -> Txt(block.text, Vyse.type.title3, side.padding(top = 24.dp, bottom = 4.dp).semantics { heading() })
        is Block.Paragraph -> SelectionContainer { BasicText(rememberWords(block.words), side.padding(vertical = 6.dp), style = style) }
        is Block.Points -> Column(side.padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (item in block.items) Row {
                Box(Modifier.padding(top = 9.dp, end = 13.dp).size(5.dp).drawBehind { drawCircle(colors.ink3) })
                SelectionContainer { BasicText(rememberWords(item), style = style) }
            }
        }
    }
}

@Composable
private fun rememberWords(words: List<Words>): AnnotatedString {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    val colors = Vyse.colors
    return remember(words, colors, activity) {
        words.styled(colors) { link ->
            val here = activity ?: return@styled
            if (link.startsWith("mailto:")) ui.writeEmail(here, "Vyse Music") else ui.openWeb(here, link)
        }
    }
}

private fun List<Words>.styled(colors: VyseColors, open: (String) -> Unit) = buildAnnotatedString {
    for (word in this@styled) when {
        word.link != null -> withLink(LinkAnnotation.Clickable(word.link!!, TextLinkStyles(SpanStyle(color = colors.accent, fontWeight = FontWeight.SemiBold))) { open(word.link!!) }) { append(word.text) }
        word.strong -> withStyle(SpanStyle(color = colors.ink, fontWeight = FontWeight.Bold)) { append(word.text) }
        word.code -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace, color = colors.ink)) { append(word.text) }
        else -> append(word.text)
    }
}

// ---- About us ----

@Composable
internal fun AboutUs() {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    val colors = Vyse.colors
    fun open(address: String) = activity?.let { ui.openWeb(it, address) }
    Column {
        Row(Modifier.padding(horizontal = 20.dp).padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Image(painterResource(R.drawable.app_icon), null, Modifier.size(64.dp).clip(RoundedCornerShape(17.dp)))
            Spacer(Modifier.width(16.dp))
            Column {
                Txt("Vyse Music", Vyse.type.title2)
                Spacer(Modifier.height(2.dp))
                Txt("Made by $MAKER", Vyse.type.body, color = colors.ink2)
            }
        }
        Column(Modifier.padding(horizontal = 20.dp).padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (line in listOf(
                "Vyse Music is a free music player for Windows and Android. There’s nothing to buy, and no ads of its own.",
                "Your library, history and settings stay on your own computer or phone. Vyse Music has no server to send them to.",
                "It’s an independent, open-source project. It isn’t made by or connected with Google, YouTube, Spotify or Apple.",
            )) Txt(line, Vyse.type.body.copy(lineHeight = Vyse.type.body.fontSize * 1.55f), color = colors.ink2)
        }
        Group(null) {
            SettingRow("Version ${BuildConfig.VERSION_NAME}", "What changed in each version.", { open(RELEASES) }, icon = Icons.Sparkles) { Outside() }
            Line(from = 50.dp)
            SettingRow("Website", "What Vyse Music does, and where to get it.", { open(WEBSITE) }, icon = Icons.Globe) { Outside() }
            Line(from = 50.dp)
            SettingRow("Source code", "Open to everyone on GitHub, under the MIT License.", { open(SOURCE_CODE) }, icon = Icons.Code) { Outside() }
        }
    }
}

// ---- Contact us ----

@Composable
internal fun ContactUs() {
    val ui = LocalAppUi.current
    val activity = LocalActivity.current
    Column {
        Txt("For questions, problems, and complaints about your data or about copyright, write to $MAKER, who makes Vyse Music.", Vyse.type.body, Modifier.padding(horizontal = 20.dp), color = Vyse.colors.ink2)
        Group(null) {
            Column(Modifier.padding(16.dp)) {
                Txt("Email", Vyse.type.bodyStrong)
                Spacer(Modifier.height(2.dp))
                SelectionContainer { Txt(CONTACT_EMAIL, Vyse.type.body, color = Vyse.colors.ink2) }
                Spacer(Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    PillButton("Copy", { ui.copy(CONTACT_EMAIL, "the address") }, Modifier.weight(1f), icon = Icons.Copy, quiet = true)
                    PillButton("Write", { activity?.let { ui.writeEmail(it, "Vyse Music") } }, Modifier.weight(1f), icon = Icons.Mail)
                }
            }
        }
        Group(null) {
            SettingRow("Something not working?", "Feedback adds which version you have, so it’s easier to find what’s wrong.", { ui.open(Route.Part(SettingsPart.Feedback)) }, icon = Icons.Feedback) { Chevron() }
            Line(from = 50.dp)
            SettingRow("GitHub", "Report a problem where everyone can see and follow it. You need a GitHub account.", { activity?.let { ui.openWeb(it, ISSUES) } }, icon = Icons.Code) { Outside() }
        }
    }
}
