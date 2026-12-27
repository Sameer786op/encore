package app.encore.player.core

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class LavaTest {
    @Test fun `the first accent is the lava mixed by hand, the same as the desktop's`() {
        val night = accentShades(Accent.Lava, dark = true)
        assertEquals(listOf(0x42050D, 0xC7121F, 0xFF662B, 0xFFD69E), night.lava.map { it.hex })
        assertEquals(0xFF6A3D, night.accent.hex)
        assertEquals(0x0C0505, night.page.hex)
        assertEquals(0x180A0B, night.pane.hex)
        assertEquals(0x301719, night.control.hex)
        assertEquals(0x1F0E0F, night.tile.hex)
        val day = accentShades(Accent.Lava, dark = false)
        assertEquals(0xF2EAEB, day.page.hex)
        assertEquals(0xFFFFFF, day.tile.hex)
    }

    @Test fun `every accent's lava gets hotter towards its core, and dark words read on its two hottest`() {
        for (accent in Accent.entries) {
            val lava = accentShades(accent, dark = true).lava
            val black = Rgb(0.0, 0.0, 0.0)
            val light = lava.map { contrast(it, black) }
            assertEquals(light.sorted(), light, accent.title)
            assertTrue(contrast(lava[2], LAVA_INK) >= 4.5, accent.title)
            assertTrue(contrast(lava[3], LAVA_INK) >= 4.5, accent.title)
        }
    }

    @Test fun `accents read as text on their page, by night and by day`() {
        for (accent in Accent.entries) for (dark in listOf(true, false)) {
            val shades = accentShades(accent, dark)
            assertTrue(contrast(shades.ink, shades.page) >= 4.5, "${accent.title}, dark $dark: ${contrast(shades.ink, shades.page)}")
        }
    }

    @Test fun `a saved name that's gone falls back to lava`() {
        assertEquals(Accent.Ocean, Accent.of("Ocean"))
        assertEquals(Accent.Lava, Accent.of("Mercury"))
        assertEquals(Accent.Lava, Accent.of(null))
    }
}
