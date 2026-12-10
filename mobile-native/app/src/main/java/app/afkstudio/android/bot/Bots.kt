package app.afkstudio.android.bot

import android.content.Context

/** The handful of app-level facts that are not the engine's business. */
object Bots {
    private const val PREFS = "afk"
    private const val KEY_START_ON_BOOT = "start_on_boot"
    private const val KEY_SERVICE_WANTED = "service_wanted"

    fun startOnBoot(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_START_ON_BOOT, false)

    fun setStartOnBoot(context: Context, value: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit().putBoolean(KEY_START_ON_BOOT, value).apply()
    }

    fun serviceWanted(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_SERVICE_WANTED, false)
}
