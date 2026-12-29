package app.encore.player.core

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class AboutTest {
    @Test fun `feedback says which copy it is about`() {
        assertEquals("It stops.\nEvery time.\n\n--\nVyse Music 1.2.3, Android 17, OnePlus CPH2447", feedbackBody("  It stops.\nEvery time. ", "1.2.3", androidSystem("17", "OnePlus", "CPH2447")))
        assertEquals("Android 16, Google Pixel 9", androidSystem("16", "Google", "Pixel 9"))
        assertEquals("Android 15, HUAWEI P50", androidSystem("15", "huawei", "HUAWEI P50"))
        assertEquals("Android 15, Samsung SM-S901", androidSystem("15", "samsung", "SM-S901"))
    }

    @Test fun `words of a document`() {
        assertEquals(
            listOf(Words("Choose "), Words("Sign out", strong = true), Words(" in "), Words("%APPDATA%", code = true), Words(" or at "), Words("the page", link = "https://a.b/c"), Words(".")),
            readWords("Choose **Sign out** in `%APPDATA%` or at [the page](https://a.b/c)."),
        )
    }

    @Test fun `the policies come out whole`() {
        for (name in listOf("PRIVACY.md", "TERMS.md")) {
            val text = File("../../$name").readText()
            val blocks = readDocument(text)
            assertTrue(blocks.first() is Block.Note, name)
            assertTrue((blocks.first() as Block.Note).text.startsWith("Last updated: "))
            assertTrue(blocks.count { it is Block.Heading } >= 7, name)
            // no mark of the writing is left in what's read
            val words = blocks.flatMap { b -> when (b) { is Block.Paragraph -> b.words; is Block.Points -> b.items.flatten(); is Block.Heading -> listOf(Words(b.text)); is Block.Note -> listOf(Words(b.text)) } }
            for (w in words) assertFalse(Regex("""\*\*|\]\(|^#|`""").containsMatchIn(w.text), "$name: ${w.text}")
            // and nothing is lost: every letter of the text is there, in order
            fun letters(s: String) = s.filter { it.isLetterOrDigit() }
            val whole = text.replace("\r\n", "\n").trim().substringAfter("\n\n").replace(Regex("""\]\([^)]+\)"""), "]")
            assertEquals(letters(whole), letters(words.joinToString("") { it.text }), name)
        }
    }

    @Test fun `versions compare by their numbers`() {
        assertTrue(isNewer("1.0.1", "1.0.0"))
        assertTrue(isNewer("v1.10.0", "1.9.9"))
        assertTrue(isNewer("2.0", "1.9.9"))
        assertFalse(isNewer("1.0.0", "1.0.0-debug"))
        assertFalse(isNewer("0.16.1", "1.0.0"))
    }

    @Test fun `the newest release with an Android app in it`() {
        fun release(tag: String, vararg files: String, draft: Boolean = false) =
            """{"tag_name":"$tag","draft":$draft,"prerelease":false,"html_url":"https://github.com/x/y/releases/tag/$tag","assets":[${files.joinToString { """{"name":"$it","browser_download_url":"https://github.com/x/y/releases/download/$tag/$it"}""" }}]}"""
        val list = "[" + listOf(release("v1.3.0", "Setup.exe"), release("v1.2.0", "Setup.exe", "Vyse-Music-1.2.0.apk"), release("v1.4.0", "a.apk", draft = true), release("v1.0.0", "Vyse-Music-1.0.0.apk")).joinToString() + "]"
        val found = newestRelease(list)
        assertEquals("1.2.0", found?.version)
        assertEquals("https://github.com/x/y/releases/download/v1.2.0/Vyse-Music-1.2.0.apk", found?.file)
        assertNull(newestRelease("[]"))
        assertNull(newestRelease("""{"message":"API rate limit exceeded"}"""))
    }
}
