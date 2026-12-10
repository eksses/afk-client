package app.afkstudio.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Keeps the bots online with the screen off.
 *
 * Android will happily freeze an app in the background; a foreground service
 * plus a partial wake lock plus (with the user's consent) a battery
 * optimisation exemption is the only combination that reliably holds a TCP
 * session for hours on a stock phone.
 *
 * The service deliberately does no networking itself. It starts Node, holds the
 * lock, keeps the notification honest and stops everything when asked.
 */
class BotService : Service() {
    companion object {
        const val ACTION_START = "app.afkstudio.android.START"
        const val ACTION_STOP_ALL = "app.afkstudio.android.STOP_ALL"
        private const val CHANNEL_ID = "bots"
        private const val NOTIFICATION_ID = 42
        private const val KEY_WANTED = "service_wanted"

        fun start(context: Context) {
            val intent = Intent(context, BotService::class.java).setAction(ACTION_START)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var resumed = false
    private val listener = EngineHost.Listener { json: String -> onEngineEvent(json) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForegroundCompat(buildNotification("Starting the bot engine…"))
        acquireWakeLock()
        EngineHost.addListener(listener)
        EngineHost.start(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP_ALL) {
            EngineHost.send("""{"t":"stopAll"}""")
            prefs().edit().putBoolean(KEY_WANTED, false).apply()
            return START_NOT_STICKY
        }
        if (intent?.action == ACTION_START) {
            prefs().edit().putBoolean(KEY_WANTED, true).apply()
            // After a restart, bring back only the bots marked for it.
            if (!resumed) {
                resumed = true
                EngineHost.send("""{"t":"resume"}""")
            }
        }
        EngineHost.start(this)
        // Restart after a kill: a bot that was online should come back.
        return START_STICKY
    }

    override fun onDestroy() {
        EngineHost.removeListener(listener)
        releaseWakeLock()
        super.onDestroy()
    }

    /** Mirrors the engine's own statuses into one quiet line of text. */
    private fun onEngineEvent(json: String) {
        if (!json.contains("\"type\":\"status\"")) return
        val online = Regex("\"status\":\"online\"").findAll(json).count()
        val total = Regex("\"status\":\"").findAll(json).count()
        val text = when {
            total == 0 -> "No bots yet"
            online == 0 -> "$total ${if (total == 1) "bot" else "bots"} waiting"
            online == total -> "$online ${if (online == 1) "bot" else "bots"} online"
            else -> "$online of $total online"
        }
        NotificationManagerCompat.from(this)
            .takeIf { it.areNotificationsEnabled() }
            ?.let { manager ->
                try {
                    manager.notify(NOTIFICATION_ID, buildNotification(text))
                } catch (_: SecurityException) {
                    // Notification permission was refused; the bots still run.
                }
            }
    }

    private fun buildNotification(text: String): Notification {
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stopAll = PendingIntent.getService(
            this,
            1,
            Intent(this, BotService::class.java).setAction(ACTION_STOP_ALL),
            PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(text)
            .setContentIntent(open)
            .addAction(0, getString(R.string.notification_stop), stopAll)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun prefs() = getSharedPreferences("afk_engine", MODE_PRIVATE)

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.channel_description)
            setShowBadge(false)
            enableVibration(false)
        }
        getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val power = getSystemService(POWER_SERVICE) as PowerManager
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "afkstudio:bots").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
    }
}
