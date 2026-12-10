package app.afkstudio.android.bot

import android.content.Context

/**
 * A stable local port for the engine's message channel.
 *
 * The channel is in-process (JNI), so the port is only an identifier; it is
 * persisted so the same value survives a restart and shows up in logs.
 */
object Starter {
    private const val PREFS = "afk"
    private const val KEY_PORT = "engine_port"

    fun port(context: Context): Int {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val saved = prefs.getInt(KEY_PORT, 0)
        if (saved in 1025..65000) return saved
        val fresh = (20000..45000).random()
        prefs.edit().putInt(KEY_PORT, fresh).apply()
        return fresh
    }
}
