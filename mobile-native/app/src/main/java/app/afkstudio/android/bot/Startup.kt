package app.afkstudio.android.bot

import android.content.Context

/** Small one-time work that is safe to repeat. */
object Startup {
    fun prepare(context: Context) {
        // The Node project is unpacked lazily by NodeRuntime; touching the
        // directory here only makes the fail path faster to reach.
        java.io.File(context.filesDir, "engine").mkdirs()
    }
}
