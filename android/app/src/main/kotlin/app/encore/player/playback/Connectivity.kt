package app.encore.player.playback

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** whether the phone can reach the internet right now, so the player can wait for a connection instead of skipping songs */
class Connectivity(context: Context) {
    private val manager = context.getSystemService(ConnectivityManager::class.java)
    private val _online = MutableStateFlow(check())
    val online: StateFlow<Boolean> = _online
    private val _unmetered = MutableStateFlow(free())
    /** online on a connection that isn't paid for by the megabyte, such as Wi-Fi at home */
    val unmetered: StateFlow<Boolean> = _unmetered

    init {
        manager?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                _online.value = check()
                _unmetered.value = free()
            }

            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                _online.value = capabilities.isUsable()
                _unmetered.value = capabilities.isUsable() && capabilities.isFree()
            }

            override fun onLost(network: Network) {
                _online.value = check()
                _unmetered.value = free()
            }
        })
    }

    /** safe from any thread */
    val isOnline: Boolean get() = _online.value

    private fun check(): Boolean {
        val m = manager ?: return true
        val network = m.activeNetwork ?: return false
        return m.getNetworkCapabilities(network)?.isUsable() ?: false
    }

    private fun free(): Boolean = manager?.let { m -> m.activeNetwork?.let(m::getNetworkCapabilities) }?.let { it.isUsable() && it.isFree() } ?: false

    private fun NetworkCapabilities.isFree() = hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)

    private fun NetworkCapabilities.isUsable() =
        hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
}
