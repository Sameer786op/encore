package app.encore.player.account

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Small secrets, such as a sign-in, kept encrypted with a key that never leaves the phone's own
 * keystore. The app isn't backed up, so they stay on this phone. Reading and writing take a moment:
 * not for the main thread.
 */
class Secrets(context: Context) {
    private val prefs by lazy { context.getSharedPreferences("secrets", Context.MODE_PRIVATE) }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (store.getKey(KEY, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).apply {
            init(
                KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build(),
            )
        }.generateKey()
    }

    /** null when there's none, or it can't be read any more (the person then signs in again) */
    @Synchronized
    fun read(name: String): String? {
        val saved = prefs.getString(name, null) ?: return null
        return try {
            val bytes = Base64.decode(saved, Base64.NO_WRAP)
            val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV)) }
            cipher.doFinal(bytes, IV, bytes.size - IV).decodeToString()
        } catch (e: Exception) {
            Log.w("VyseSecrets", "$name couldn't be read: ${e.javaClass.simpleName}")
            null
        }
    }

    @Synchronized
    fun write(name: String, value: String?) {
        if (value == null) return prefs.edit { remove(name) }
        val cipher = Cipher.getInstance(CIPHER).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.iv + cipher.doFinal(value.encodeToByteArray())
        prefs.edit { putString(name, Base64.encodeToString(sealed, Base64.NO_WRAP)) }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val KEY = "vyse"
        const val CIPHER = "AES/GCM/NoPadding"
        const val IV = 12
    }
}
