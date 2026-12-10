package app.afkstudio.android

import android.app.Application
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Startup

/**
 * Creates nothing heavy. The engine starts in the service, so the app opens fast
 * even when a dozen bots are already running in the background.
 */
class App : Application() {
    override fun onCreate() {
        super.onCreate()
        // Somewhere for the engine to write; the engine also creates it, but
        // doing it here means the first write never races the first read.
        Startup.prepare(this)
    }

    /** Kept so the engine link is initialised once, on whatever thread is first. */
    fun link(): EngineLink = EngineLink
}
