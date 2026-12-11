package app.afkstudio.android.bot

import android.content.Context

/** Small one-time work that is safe to repeat. */
object Startup {
    /** The app-private directory where the engine persists phone bots/settings. */
    fun dataDirectory(context: Context): java.io.File = java.io.File(context.filesDir, ".afk-studio")

    fun prepare(context: Context) {
        // Both locations are private to this app. No external-storage permission
        // is needed, and another app cannot read bot names or saved passwords.
        java.io.File(context.filesDir, "engine").mkdirs()
        dataDirectory(context).mkdirs()
    }
}
