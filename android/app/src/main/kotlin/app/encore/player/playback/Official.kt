package app.encore.player.playback

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import app.encore.player.core.Track
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

// YouTube's own embedded player, for the songs YouTube won't hand to Vyse Music's: it stops many listeners without an account
// (since December 2026), while its own player plays whole songs for anyone, free. The desktop app's `player/official.ts`.
//
// It's YouTube's page in a frame, steered by messages the way YouTube's IFrame API does it, so none of YouTube's code runs in
// the app. It stands where the song's cover does and leaves the controls to the app's own (YouTube's own setting for that).
// YouTube asks a few things of apps that use it, and they're kept: it says which app it is (the page's address), it's at least
// 200 dp each way with nothing on top, its ads and their buttons are its own, and it plays only while it's on screen. What it
// plays can't be changed: no equalizer, Spatial Audio or speed.

/** the privacy-enhanced address: no cookies until something plays */
private const val HOST = "https://www.youtube-nocookie.com"
/** who's asking, as YouTube wants apps to say it */
private const val APP_ADDRESS = "https://app.encore.player"
/** no word from the frame by now: it didn't load */
private const val PATIENCE_MS = 15_000L
/** the screen waits this long for the next song before it goes */
private const val LINGER_MS = 5_000L

/** what YouTube's page shows: a song's cover, which is square, or a film */
enum class OfficialShape { Cover, Film }

class OfficialPlayer(private val events: Events) {
    interface Events {
        /** something about it changed: playing, waiting, the length or the place in the song */
        fun onOfficialChanged()
        fun onOfficialEnded()
        /** it can't play this one; [why] is YouTube's number, or null when its page never came */
        fun onOfficialFailed(track: Track, why: Int?)
    }

    private val scope = MainScope()
    private val _opened = MutableStateFlow<String?>(null)
    /** the song it opened with: its screen is there while this is set. Later songs load into the same page */
    val opened: StateFlow<String?> = _opened.asStateFlow()
    private val _loaded = MutableStateFlow(false)
    /** YouTube's page has a song on, or something to say about it: until then the cover shows in its place */
    val loaded: StateFlow<Boolean> = _loaded.asStateFlow()
    private val _shape = MutableStateFlow(OfficialShape.Cover)
    /** the shape of what it shows: a guess, until YouTube says whose it is */
    val shape: StateFlow<OfficialShape> = _shape.asStateFlow()
    private val shapes = HashMap<String, OfficialShape>()

    /** the song it has, or null when the app plays for itself */
    var track: Track? = null
        private set
    /** what the listener wants, whatever the page is up to */
    var wantsToPlay = false
        private set
    var durationMs = 0L
        private set
    private var frame: WebView? = null
    private var ready = false
    /** the song is on its way into the page: times still belong to the last one */
    private var loading = false
    private var state = -1
    private var at = 0.0
    private var heardAt = 0L
    /** why it can't be seen, when it can't: then it waits */
    private val hidden = HashSet<String>()
    val away: Boolean get() = hidden.isNotEmpty()
    private var patience: Job? = null
    private var linger: Job? = null
    private var knock: Job? = null
    private var waking: Job? = null

    val playing: Boolean get() = state == PLAYING && !loading && !away
    val buffering: Boolean get() = track != null && wantsToPlay && !playing && !away

    val positionMs: Long
        get() = ((if (playing) at + (SystemClock.elapsedRealtime() - heardAt) / 1000.0 else at) * 1000).toLong().let { if (durationMs > 0) it.coerceAtMost(durationMs) else it }

    /** plays a song from [startMs] in; the screen comes up if it isn't there */
    fun play(track: Track, startMs: Long) {
        linger?.cancel()
        this.track = track
        wantsToPlay = true
        at = startMs.coerceAtLeast(0) / 1000.0
        durationMs = track.durationMs
        loading = true
        state = -1
        // a song has a cover of its own, a film only a picture out of it
        _shape.value = shapes[track.sourceId] ?: if (track.artwork?.contains("ytimg.com") == true) OfficialShape.Film else OfficialShape.Cover
        if (_opened.value == null) _opened.value = track.sourceId
        if (!away) if (ready) start() else expect()
        events.onOfficialChanged()
    }

    /** the view is gone; when another has taken over already, that one stays */
    fun detach(view: WebView) {
        if (frame !== view) return
        knock?.cancel()
        ready = false
        _loaded.value = false
        frame = null
        hide("gone", true)
    }

    /** the page it's shown in */
    @SuppressLint("SetJavaScriptEnabled")
    fun attach(view: WebView) {
        knock?.cancel()
        ready = false
        _loaded.value = false
        frame = view
        loading = true
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
        }
        view.addJavascriptInterface(Ear(), "Vyse")
        view.loadDataWithBaseURL("$APP_ADDRESS/", page(_opened.value ?: return), "text/html", "utf-8", null)
        // the frame says nothing until it's asked
        knock = scope.launch {
            while (true) {
                delay(200)
                send(JSONObject().put("event", "listening"))
            }
        }
        hide("gone", false)
        if (track != null && !away) expect()
    }

    private fun expect() {
        patience?.cancel()
        patience = scope.launch {
            delay(PATIENCE_MS)
            val song = track ?: return@launch
            if (ready || away) return@launch
            stop(now = true)
            events.onOfficialFailed(song, null)
        }
    }

    private fun start() {
        val song = track ?: return
        loading = true
        command("setVolume", 100)
        command("loadVideoById", JSONObject().put("videoId", song.sourceId).put("startSeconds", at))
    }

    fun resume() {
        wantsToPlay = true
        if (!away) if (loading && ready && state == -1) start() else carryOn()
        events.onOfficialChanged()
    }

    fun pause() {
        at = positionMs / 1000.0
        wantsToPlay = false
        command("pauseVideo")
        events.onOfficialChanged()
    }

    fun seekTo(positionMs: Long) {
        at = positionMs / 1000.0
        heardAt = SystemClock.elapsedRealtime()
        command("seekTo", at, true)
        events.onOfficialChanged()
    }

    /** on screen or not, for one reason or another: it waits while it can't be seen, and carries on by itself after */
    fun hide(why: String, on: Boolean) {
        val before = away
        val now = positionMs
        if (on) hidden += why else hidden -= why
        if (away == before || track == null || !wantsToPlay) return
        if (away) {
            at = now / 1000.0
            command("pauseVideo")
        } else if (!ready) expect() else if (loading) start() else carryOn()
        events.onOfficialChanged()
    }

    /** its page wakes a moment after the app does, and doesn't hear what's said to it before */
    private fun carryOn() {
        waking?.cancel()
        waking = scope.launch {
            repeat(8) {
                if (away || !wantsToPlay || track == null || state == PLAYING && it > 0) return@launch
                command("playVideo")
                delay(400)
            }
        }
    }

    /** the song is over with; the screen stays a moment in case the next one needs it too, unless [now] */
    fun stop(now: Boolean = false) {
        patience?.cancel()
        linger?.cancel()
        if (track != null) command("stopVideo")
        track = null
        wantsToPlay = false
        state = -1
        if (now) _opened.value = null else linger = scope.launch {
            delay(LINGER_MS)
            _opened.value = null
        }
    }

    private fun send(message: JSONObject) {
        val text = message.put("id", 1).put("channel", "widget").toString()
        frame?.evaluateJavascript("tell(${JSONObject.quote(text)})", null)
    }

    private fun command(func: String, vararg args: Any) {
        if (ready) send(JSONObject().put("event", "command").put("func", func).put("args", JSONArray(args)))
    }

    /** what YouTube's page says; it comes in on a thread of the web view's own */
    private inner class Ear {
        @JavascriptInterface
        fun say(text: String) {
            scope.launch {
                try {
                    hear(JSONObject(text))
                } catch (e: JSONException) {
                    // not one of its messages
                }
            }
        }
    }

    private fun hear(message: JSONObject) {
        if (frame == null) return
        knock?.cancel()
        val song = track
        when (message.optString("event")) {
            "onReady" -> {
                ready = true
                patience?.cancel()
                scope.launch {
                    // it doesn't start by itself: then its own button has to be seen
                    delay(SHOWN_ANYWAY_MS)
                    if (ready) _loaded.value = true
                }
                command("addEventListener", "onStateChange")
                command("addEventListener", "onError")
                if (song != null && wantsToPlay && !away) start()
            }
            "onStateChange" -> if (song != null) turn(message.optInt("info", -1))
            "onError" -> if (song != null) {
                stop(now = true)
                events.onOfficialFailed(song, message.optInt("info"))
            }
            "infoDelivery" -> {
                val info = message.optJSONObject("info")
                val about = info?.optJSONObject("videoData")
                if (song != null && about != null && about.optString("video_id") == song.sourceId && about.optString("author").isNotEmpty()) {
                    // songs that YouTube shows as their cover come from channels it makes itself, named "Artist - Topic"
                    val found = if (about.optString("author").endsWith(" - Topic")) OfficialShape.Cover else OfficialShape.Film
                    shapes[song.sourceId] = found
                    _shape.value = found
                }
                if (info == null || song == null || loading) return
                val length = info.optDouble("duration", 0.0)
                val time = info.optDouble("currentTime", -1.0)
                if (length > 0) durationMs = (length * 1000).toLong()
                if (time >= 0) {
                    at = time
                    heardAt = SystemClock.elapsedRealtime()
                }
                if (length > 0 || time >= 0) events.onOfficialChanged()
            }
        }
    }

    private fun turn(to: Int) {
        state = to
        when (to) {
            PLAYING -> {
                loading = false
                _loaded.value = true
                heardAt = SystemClock.elapsedRealtime()
                wantsToPlay = true
            }
            // paused with YouTube's own button, or by the listener here
            PAUSED -> if (!loading && !away && waking?.isActive != true) wantsToPlay = false
            ENDED -> if (!loading) return events.onOfficialEnded()
        }
        events.onOfficialChanged()
    }

    companion object {
        // YouTube's player states
        private const val ENDED = 0
        private const val PLAYING = 1
        private const val PAUSED = 2
        private const val SHOWN_ANYWAY_MS = 3500L

        private fun page(videoId: String): String {
            val address = "$HOST/embed/$videoId?enablejsapi=1&playsinline=1&controls=0&disablekb=1&fs=0&iv_load_policy=3&rel=0&widget_referrer=$APP_ADDRESS&origin=$APP_ADDRESS"
            return """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style></head><body>
<iframe id="player" src="$address" allow="autoplay; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>const frame=document.getElementById("player").contentWindow;
addEventListener("message",e=>{if(e.source===frame&&e.origin==="$HOST")Vyse.say(typeof e.data==="string"?e.data:JSON.stringify(e.data))});
function tell(text){frame.postMessage(text,"$HOST")}</script></body></html>"""
        }

        /** the view it's shown in. Links in YouTube's page ("Watch on YouTube") open outside the app */
        fun view(context: Context, open: (String) -> Unit): WebView = WebView(context).apply {
            // left to find its own height, a web view gives everything in it that's as tall as the page no height at all
            layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundColor(android.graphics.Color.BLACK)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return false
                    if (request.hasGesture()) open(request.url.toString())
                    return true
                }
            }
        }
    }
}
