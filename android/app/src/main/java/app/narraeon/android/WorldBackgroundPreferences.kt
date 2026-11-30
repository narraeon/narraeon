package app.narraeon.android

/** World and image identifiers are percent-encoded by the browser. An empty choice turns the picture off. */
internal class WorldBackgroundPreferences(
    private val read: (String) -> String?,
    private val write: (String, String?) -> Unit,
) {
    fun reply(world: String): String? {
        if (!validWorld(world)) return null
        val value = read(world)?.let { "$CHOICE$it" } ?: DEFAULT
        return "world-background:$world:$value"
    }

    fun save(message: String) {
        val split = message.indexOf(':')
        if (split <= 0) return
        val world = message.substring(0, split)
        if (!validWorld(world)) return
        val value = message.substring(split + 1)
        if (value == DEFAULT) {
            write(world, null)
        } else if (value.startsWith(CHOICE)) {
            val id = value.removePrefix(CHOICE)
            if (ENCODED_ID.matches(id)) write(world, id)
        }
    }

    private fun validWorld(world: String) = world.isNotEmpty() && ENCODED_ID.matches(world)

    companion object {
        const val READ = "read-world-background:"
        const val SAVE = "save-world-background:"
        private const val CHOICE = "choice:"
        private const val DEFAULT = "default"
        private val ENCODED_ID = Regex("[A-Za-z0-9_.!~*'()%-]{0,1024}")
    }
}
