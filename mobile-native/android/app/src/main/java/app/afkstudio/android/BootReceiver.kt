package app.afkstudio.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Puts the bots back after a restart or an app update.
 *
 * Only does anything if the user left a bot set to start on boot, so the phone
 * never surprises anyone with a background service they did not ask for.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED &&
            intent.action != Intent.ACTION_MY_PACKAGE_REPLACED
        ) return

        val prefs = context.getSharedPreferences("afk_engine", Context.MODE_PRIVATE)
        if (!prefs.getBoolean("start_on_boot", false)) return

        // Without an exemption the system would stop the service again within
        // minutes of boot. Starting a service just to have it killed is worse
        // than not starting it, so the switch is honoured only when it can work.
        if (!BatteryHelp.isUnrestricted(context)) return
        BotService.start(context)
    }
}
