package app.afkstudio.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.Power

/**
 * Brings the bots back after a restart or an app update.
 *
 * Only when the user asked for it, and only when Android cannot immediately
 * freeze the app again: starting a service just to watch it die is worse than
 * not starting it.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        if (!Bots.startOnBoot(context)) return
        if (!Power.unrestricted(context)) return
        BotService.start(context)
    }
}
