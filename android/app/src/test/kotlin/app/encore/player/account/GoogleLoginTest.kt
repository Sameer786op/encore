package app.encore.player.account

import java.util.Base64
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFails

class GoogleLoginTest {
    private val app = "123-abc.apps.googleusercontent.com"
    private fun token(aud: String = app, nonce: String = "n", exp: Long = 1_798_300_000) =
        "x." + Base64.getUrlEncoder().withoutPadding().encodeToString("""{"iss":"https://accounts.google.com","aud":"$aud","nonce":"$nonce","exp":$exp,"name":"Alex Morgan","given_name":"Alex","email":"alex@example.com"}""".toByteArray()) + ".y"

    @Test fun `a phone whose clock is hours ahead still signs in`() {
        assertEquals("Alex Morgan", readIdToken(token(exp = 1), app, "n").name)
    }

    @Test fun `an answer for another app or another sign-in is turned down`() {
        assertFails { readIdToken(token(aud = "other"), app, "n") }
        assertFails { readIdToken(token(nonce = "other"), app, "n") }
    }
}
