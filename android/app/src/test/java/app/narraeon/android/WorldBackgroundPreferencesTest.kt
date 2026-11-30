package app.narraeon.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WorldBackgroundPreferencesTest {
    @Test
    fun aNewLaunchRecoversEachWorldAndDistinguishesOffFromTheDefault() {
        val stored = mutableMapOf<String, String>()
        fun launch() = WorldBackgroundPreferences(stored::get) { world, choice ->
            if (choice == null) stored.remove(world) else stored[world] = choice
        }
        val first = launch()
        first.save("world-1:choice:background-2")
        first.save("world%3A2:choice:")
        val reopened = launch()
        assertEquals("world-background:world-1:choice:background-2", reopened.reply("world-1"))
        assertEquals("world-background:world%3A2:choice:", reopened.reply("world%3A2"))
        assertEquals("world-background:new:default", reopened.reply("new"))
        reopened.save("world-1:default")
        assertEquals("world-background:world-1:default", launch().reply("world-1"))
        assertEquals(mapOf("world%3A2" to ""), stored)
    }

    @Test
    fun ignoresMalformedOrOversizedBridgeMessages() {
        val choices = WorldBackgroundPreferences({ null }) { _, _ -> error("unexpected write") }
        for (message in listOf("world", ":choice:a", "a:unknown", "a:choice:b:c", "a:choice:" + "x".repeat(1025)))
            choices.save(message)
        assertNull(choices.reply(""))
        assertNull(choices.reply("a:b"))
    }
}
