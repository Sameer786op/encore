package app.encore.player.youtube

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.net.URLDecoder
import java.net.URLEncoder

// YouTube's player script (base.js), which every YouTube player runs. A TV-app streaming address carries an "n" value that
// must first go through a function in that script, or YouTube refuses the stream; and the player request names the
// script's version (its signature timestamp). This is youtubei.js's Player, as on the desktop and the iPhone: the app runs
// the JavaScript in Android's own sandbox for it, with youtubei.js's reader bundled in nsig.js.

/** works out "n" values with the live player script */
interface NChallenge {
    /** the signature timestamp the player request names; null when the script couldn't be made ready */
    suspend fun timestamp(): Int?
    /** the n value a streaming address should carry instead of [n] */
    suspend fun solve(n: String): String
}

object PlayerScript {
    /** the live player's id, from YouTube's iframe API script */
    suspend fun currentId(http: OkHttpClient): String =
        playerId(text(http, Request.Builder().url("https://www.youtube.com/iframe_api").build())) ?: throw YouTubeException("YouTube's player list has changed")

    /** the id in `.../player\/<id>\/...`, as youtubei.js reads it */
    internal fun playerId(text: String): String? = text.substringAfter("player\\/", "").substringBefore("\\/", "").takeIf { it.length in 1..32 }

    /** the player script itself, about 3 MB */
    suspend fun source(http: OkHttpClient, id: String): String =
        text(http, Request.Builder().url("https://www.youtube.com/s/player/$id/player_es6.vflset/en_US/base.js").header("user-agent", ClientProfile.WebRemix.userAgent).build())

    private suspend fun text(http: OkHttpClient, request: Request): String = http.newCall(request).await().use { answer ->
        if (!answer.isSuccessful) throw YouTubeException("YouTube's player script answered ${answer.code}", answer.code)
        withContext(Dispatchers.IO) { answer.body.string() }
    }

    /**
     * The script nsig.js cut out of the player, wrapped so that `vyseSolveN(n)` answers n. After youtubei.js's
     * getNsigProcessorFn: the cut-out function builds the player's URL object for a streaming link; running its methods
     * applies the transform, and the new n is read back.
     */
    fun solverProgram(script: String): String = """
        var vyseSolveN = (function () {
        $script
          return function (n) {
            var url = exportedVars.nsigFunction("https://ytjs.googlevideo.com/videoplayback?expire=1234567890&n=" + encodeURIComponent(n), "", "");
            var names = Object.getOwnPropertyNames(Object.getPrototypeOf(url));
            for (var i = 0; i < names.length; i++) {
              var name = names[i];
              if (name === "constructor" || name === "clone" || name === "set" || name === "get") continue;
              if (typeof url[name] === "function") url[name]();
            }
            var result = url.get("n");
            return result ? decodeURIComponent(result) : "";
          };
        })();
    """

    /** a streaming address with its n worked out, and `cver` set to the TV app's version as youtubei.js does */
    internal suspend fun decipher(address: String, challenge: NChallenge): String {
        val items = address.substringAfter('?', "").split('&').map { it.substringBefore('=') to it.substringAfter('=', "") }
        val forTv = items.any { (name, value) -> name == "c" && value == ClientProfile.Tv.name }
        // the other values stay exactly as YouTube wrote them
        val solved = items.map { (name, value) ->
            when {
                name == "n" -> {
                    val n = challenge.solve(withContext(Dispatchers.IO) { URLDecoder.decode(value, "UTF-8") })
                    if (n.isEmpty() || n.startsWith("enhanced_except_")) throw YouTubeException("The player script didn't work out the address")
                    name to withContext(Dispatchers.IO) { URLEncoder.encode(n, "UTF-8") }
                }
                name == "cver" && forTv -> name to ClientProfile.Tv.version
                else -> name to value
            }
        }
        return address.substringBefore('?') + "?" + solved.joinToString("&") { (name, value) -> "$name=$value" }
    }
}
