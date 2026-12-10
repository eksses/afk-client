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
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Starter
import app.afkstudio.android.node.NodeRuntime
import org.json.JSONObject

/**
 * Keeps bots online with the screen off.
 *
 * Three things are needed to hold a TCP session for hours on a stock phone, and
 * this service exists to provide all three:
 *
 *   1. a foreground service, so the system does not consider the app idle;
 *   2. a partial wake lock, so the CPU is not parked while a bot is waiting on
 *      the network;
 *   3. a battery exemption, asked for once in plain words, so Doze does not
 *      freeze the app anyway.
 *
 * The service does no networking itself: Node does that. It starts the runtime,
 * holds the lock, and keeps one quiet line of text up to date.
 */
class BotService : Service() {
    companion object {
        const val ACTION_START = "app.afkstudio.android.START"
        const val ACTION_STOP_ALL = "app.afkstudio.android.STOP_ALL"
        private const val CHANNEL_ID = "bots"
        private const val NOTIFICATION_ID = 42
        const val PREFS = "afk"
        const val KEY_WANTED = "service_wanted"
        const val KEY_START_ON_BOOT = "start_on_boot"

        fun start(context: Context) {
            val intent = Intent(context, BotService::class.java).setAction(ACTION_START)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (error: Exception) {
                // Android 12+ can refuse a background start. The app still works
                // while it is open; opening it again is what retries.
                android.util.Log.w("BotService", "Could not start the service", error)
            }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, BotService::class.java))
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var resumed = false
    private var lastSummary = ""

    private val observer = EngineLink.Observer { event -> onEngineEvent(event) }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForegroundCompat(buildNotification("Starting the engine…"))
        acquireWakeLock()
        EngineLink.observe(observer)

        // Unpacking and starting Node reads tens of megabytes; never on the
        // main thread.
        Thread({
            val port = Starter.port(this)
            // Start the socket first: it queues `hello` while Node is still
            // unpacking its libraries, and delivers it the moment the port opens.
            EngineLink.attach(port)
            NodeRuntime.start(this, port)
            EngineLink.hello()
            if (!resumed) {
                resumed = true
                // Bots marked for it come back after a reboot or an update.
                EngineLink.send { put("t", "resume") }
            }
        }, "engine-boot").start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_ALL -> {
                EngineLink.stopAll()
                prefs().edit().putBoolean(KEY_WANTED, false).apply()
                updateNotification("Stopped")
                stopSelf()
                return START_NOT_STICKY
            }
        }
        if (intent?.action == ACTION_START) {
            prefs().edit().putBoolean(KEY_WANTED, true).apply()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        EngineLink.observerRemoved(observer)
        releaseWakeLock()
        super.onDestroy()
    }

    private fun onEngineEvent(event: JSONObject) {
        EngineLink.summary(event)?.let { summary ->
            if (summary != lastSummary) {
                lastSummary = summary
                updateNotification(summary)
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
            .setContentTitle(getString(R.string.app_name))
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

    private fun updateNotification(text: String) {
        val manager = NotificationManagerCompat.from(this)
        if (!manager.areNotificationsEnabled()) return
        try {
            manager.notify(NOTIFICATION_ID, buildNotification(text))
        } catch (_: SecurityException) {
            // Notifications were refused; bots still run.
        }
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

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
            setSound(null, null)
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

    private fun prefs() = getSharedPreferences(PREFS, MODE_PRIVATE)
}
