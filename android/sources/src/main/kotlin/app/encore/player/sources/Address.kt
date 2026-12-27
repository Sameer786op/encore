package app.encore.player.sources

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

private val IPV4 = Regex("""\d{1,3}(?:\.\d{1,3}){3}""")
private val HOME_IPV4 = Regex("""^(?:0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(?:1[6-9]|2\d|3[01])\.|^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.""")
private val HOME_IPV6 = Regex("""^(?:::1?$|::ffff:|f[cd]|fe[89ab])""")
private val HOME_NAME = Regex("""\.(?:local|localhost|internal|lan|home|test)$""")

/** an address on the internet, not one on this phone or the home network, which a list from outside has no business naming */
fun onTheInternet(address: String?): HttpUrl? {
    if (address == null || address.length > 2000) return null
    val url = address.toHttpUrlOrNull() ?: return null
    val host = url.host
    val out = when {
        ':' in host -> !HOME_IPV6.containsMatchIn(host)
        IPV4.matches(host) -> !HOME_IPV4.containsMatchIn(host)
        else -> '.' in host && !HOME_NAME.containsMatchIn(host)
    }
    return url.takeIf { out }
}
