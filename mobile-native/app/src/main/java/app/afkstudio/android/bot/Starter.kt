package app.afkstudio.android.bot

import android.content.Context

/**
 * A stable loopback port for the engine.
 *
 * The engine binds it and the app connects to it; the value is persisted so a
 * reconnect after a restart finds the same port. Nothing outside the phone can
 * reach it, because the engine binds 127.0.0.1.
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
