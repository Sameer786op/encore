package app.encore.player

import android.content.ComponentName
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.encore.player.playback.PlaybackService
import app.encore.player.ui.VyseRoot
import app.encore.player.ui.lake.Lake
import app.encore.player.ui.nav.Route
import app.encore.player.ui.theme.VyseColors
import app.encore.player.ui.theme.vyseColors
import com.google.common.util.concurrent.ListenableFuture

@UnstableApi
class MainActivity : ComponentActivity() {
    private var controller: ListenableFuture<MediaController>? = null
    /** counts requests to open the full player */
    private val openPlayer = mutableIntStateOf(0)
    /** the page a notification asks for; put back to null once it's open */
    private val opened = mutableStateOf<Route?>(null)
    private var look: VyseColors? = null
    private var lake: Lake? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        applyLook(vyseColors(graph().settings.accent.value, startsDark()))
        super.onCreate(savedInstanceState)
        if (savedInstanceState == null && intent?.action == ACTION_OPEN_PLAYER) openPlayer.intValue++
        if (savedInstanceState == null) {
            graph().playback.carryOn()
            opened.value = intent?.opens()
        }
        val plain = BuildConfig.DEBUG && intent?.getBooleanExtra("plain", false) == true
        val lake = Lake(this).also { lake = it }
        // the lake has a surface of its own behind the screens, which leave it free where it's to be seen
        setContentView(
            FrameLayout(this).apply {
                addView(lake.view, MATCH_PARENT, MATCH_PARENT)
                addView(ComposeView(context).apply { setContent { VyseRoot(graph(), lake, openPlayer, opened, plain) { applyLook(it) } } }, MATCH_PARENT, MATCH_PARENT)
            },
        )
    }

    private fun graph() = (application as VyseApp).graph

    private fun startsDark(): Boolean = when (graph().settings.theme.value) {
        ThemeMode.System -> resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        ThemeMode.Dark -> true
        ThemeMode.Light -> false
    }

    /** the bars' icons follow what's under them: light on the dark look, dark on the light one */
    private fun applyLook(colors: VyseColors, force: Boolean = false) {
        if (!force && look === colors) return
        look = colors
        val style = if (colors.dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        window.setBackgroundDrawable(ColorDrawable(colors.bg.toArgb()))
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // turning the phone puts the bars' icons back to the theme's colours, so set them again
        // once the turn has settled
        window.decorView.post { look?.let { applyLook(it, force = true) } }
    }

    override fun onStart() {
        super.onStart()
        // connecting starts the player service, so a tap on play has a player to go to
        controller = MediaController.Builder(this, SessionToken(this, ComponentName(this, PlaybackService::class.java))).buildAsync()
        if (windows++ == 0) {
            graph().youtube.appShown()
            graph().made.onVisible()
            graph().playback.shown(true)
            graph().updates.checkIfDue()
            graph().releases.appShown()
        }
        // an import the app was closed on goes on by itself, once the opening is over
        window.decorView.postDelayed({ graph().goOnImporting() }, 4000)
    }

    override fun onStop() {
        if (--windows == 0) {
            graph().youtube.appHidden()
            graph().made.onHidden()
            graph().playback.shown(false)
            graph().releases.appHidden()
        }
        controller?.let { MediaController.releaseFuture(it) }
        controller = null
        super.onStop()
    }

    override fun onDestroy() {
        super.onDestroy()
        lake?.close()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.action == ACTION_OPEN_PLAYER) openPlayer.intValue++
        intent.opens()?.let { opened.value = it }
    }

    private fun Intent.opens(): Route? = if (action == ACTION_OPEN_PAGE) getStringExtra(PAGE)?.let(Route::decode) else null

    companion object {
        const val ACTION_OPEN_PLAYER = "app.encore.player.OPEN_PLAYER"
        const val ACTION_OPEN_PAGE = "app.encore.player.OPEN_PAGE"
        const val PAGE = "page"

        /** how many of the app's windows are on screen: when one takes over from another, the new one comes before the old one goes */
        private var windows = 0
    }
}
