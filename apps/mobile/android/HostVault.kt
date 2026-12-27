package ai.truenorth.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.Keep
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Native-only vault. Bind each encrypted cookie to its host so entries cannot be swapped. */
@Keep
object HostVault {
    private const val PROVIDER = "AndroidKeyStore"
    private const val ALIAS = "ai.truenorth.mobile.host-cookie"

    @JvmStatic
    @Synchronized
    fun access(context: Context, operation: String, host: String, token: String): String? {
        val prefs = context.getSharedPreferences("host-vault", Context.MODE_PRIVATE)
        if (operation == "delete") {
            check(prefs.edit().remove(host).commit())
            return null
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        val store = KeyStore.getInstance(PROVIDER).apply { load(null) }
        val key = store.getKey(ALIAS, null) as? SecretKey
        if (operation == "get") {
            val encoded = prefs.getString(host, null) ?: return null
            val bytes = Base64.decode(encoded, Base64.NO_WRAP)
            require(bytes.size >= 28)
            cipher.init(Cipher.DECRYPT_MODE, checkNotNull(key), GCMParameterSpec(128, bytes, 0, 12))
            cipher.updateAAD(host.toByteArray())
            return cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString()
        }
        require(operation == "set")
        val secret = key ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
            init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
        cipher.init(Cipher.ENCRYPT_MODE, secret)
        cipher.updateAAD(host.toByteArray())
        check(cipher.iv.size == 12)
        val encoded = Base64.encodeToString(cipher.iv + cipher.doFinal(token.toByteArray()), Base64.NO_WRAP)
        check(prefs.edit().putString(host, encoded).commit())
        return null
    }
}
