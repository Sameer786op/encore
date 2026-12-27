package app.encore.player.account

import android.app.Activity
import android.content.Context
import android.util.Base64
import android.util.Log
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import app.encore.player.BuildConfig
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.security.SecureRandom

// Signing in to Vyse Music itself, with Google's ordinary sign-in: Android shows the accounts on the
// phone, you pick one, and you're in. Google tells Vyse Music your name, email address and picture and
// nothing else; those are kept on this phone, encrypted. It has nothing to do with playing songs:
// connecting YouTube Music is a sign-in of its own (YouTubeAccount.kt).

@Serializable
data class Profile(val name: String, val firstName: String, val email: String? = null, val photo: String? = null)

data class LoginStatus(val profile: Profile? = null, val waiting: Boolean = false, val problem: String? = null)

/**
 * What Google's token says about who signed in. It comes straight from Google through Android, so what's
 * left to check is that it's for this app and this sign-in. The nonce was made up a moment ago, so an old
 * answer can't pass; its running-out time isn't checked, because phones' clocks can be hours out.
 */
internal fun readIdToken(token: String, clientId: String, nonce: String): Profile {
    val body = token.split('.').getOrNull(1) ?: error("not a token")
    val claims = Json.parseToJsonElement(java.util.Base64.getUrlDecoder().decode(body).decodeToString()) as JsonObject
    fun words(name: String) = (claims[name] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.take(200)?.ifEmpty { null }
    check(words("iss") in setOf("https://accounts.google.com", "accounts.google.com") && words("aud") == clientId && words("nonce") == nonce) { "Google's answer isn't for this sign-in" }
    val email = words("email")
    val name = words("name") ?: email?.substringBefore('@') ?: "You"
    return Profile(name, words("given_name") ?: name.split(' ').first(), email, words("picture")?.takeIf { it.startsWith("https://") })
}

class GoogleLogin(context: Context, private val secrets: Secrets) {
    private val app = context.applicationContext
    private val scope = MainScope()
    private val manager by lazy { CredentialManager.create(app) }

    private val _status = MutableStateFlow(LoginStatus())
    val status: StateFlow<LoginStatus> = _status.asStateFlow()

    /** a copy of the app built without a Google client ID shows nothing of this */
    val available = BuildConfig.GOOGLE_CLIENT_ID.isNotEmpty()

    init {
        scope.launch {
            val saved = withContext(Dispatchers.IO) { secrets.read(NAME)?.let { runCatching { Json.decodeFromString(Profile.serializer(), it) }.getOrNull() } }
            if (saved != null && _status.value.profile == null) _status.value = _status.value.copy(profile = saved)
        }
    }

    /** Android's own sheet with the phone's Google accounts */
    fun signIn(activity: Activity) {
        if (!available || _status.value.waiting) return
        _status.value = _status.value.copy(waiting = true, problem = null)
        scope.launch {
            val nonce = Base64.encodeToString(ByteArray(16).also(SecureRandom()::nextBytes), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            _status.value = try {
                val option = GetSignInWithGoogleOption.Builder(BuildConfig.GOOGLE_CLIENT_ID).setNonce(nonce).build()
                val answer = manager.getCredential(activity, GetCredentialRequest.Builder().addCredentialOption(option).build()).credential
                check(answer is CustomCredential && answer.type in setOf(GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL, GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_SIWG_CREDENTIAL)) { "not a Google account" }
                val profile = readIdToken(GoogleIdTokenCredential.createFrom(answer.data).idToken, BuildConfig.GOOGLE_CLIENT_ID, nonce)
                withContext(Dispatchers.IO) { secrets.write(NAME, Json.encodeToString(Profile.serializer(), profile)) }
                LoginStatus(profile)
            } catch (e: GetCredentialCancellationException) {
                // put away without picking an account: nothing to say
                _status.value.copy(waiting = false)
            } catch (e: NoCredentialException) {
                _status.value.copy(waiting = false, problem = "This phone has no Google account to sign in with. Add one in the phone’s Settings, then try again.")
            } catch (e: GetCredentialException) {
                Log.w(TAG, "sign-in: ${e.type}")
                _status.value.copy(waiting = false, problem = "Google couldn’t finish signing in. Check your connection and try again.")
            } catch (e: Exception) {
                Log.w(TAG, "sign-in: ${e.message?.lineSequence()?.firstOrNull()}")
                _status.value.copy(waiting = false, problem = "Google couldn’t finish signing in. Try again in a moment.")
            }
        }
    }

    fun signOut() {
        _status.value = LoginStatus()
        scope.launch {
            withContext(Dispatchers.IO) { secrets.write(NAME, null) }
            // so the next sign-in asks which account
            runCatching { manager.clearCredentialState(ClearCredentialStateRequest()) }
        }
    }

    private companion object {
        const val NAME = "profile"
        const val TAG = "VyseLogin"
    }
}
