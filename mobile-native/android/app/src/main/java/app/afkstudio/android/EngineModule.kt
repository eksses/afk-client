package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * The thin native surface the interface needs.
 *
 * Everything about Minecraft lives in the engine. This module only answers
 * "what can the phone do?" — battery, notifications, background permission —
 * and carries engine events up to React.
 */
class EngineModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

    private val listener = EngineHost.Listener { json: String ->
        // Events arrive on the main thread already; React Native expects that.
        if (context.hasActiveReactInstance()) {
            context
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_NAME, json)
        }
    }

    init {
        EngineHost.addListener(listener)
        // React has made a context, so the engine can start. This is the one
        // moment in the app's life where a React context is guaranteed to exist.
        EngineHost.attachModule(context)
    }

    override fun getName(): String = "AFKEngine"

    @ReactMethod
    fun start() {
        BotService.start(context)
    }

    @ReactMethod
    fun send(commandJson: String) {
        EngineHost.send(commandJson)
    }

    /** Parsed in React; this only answers, so the UI never guesses. */
    @ReactMethod
    fun getBackgroundStatus(promise: Promise) {
        val result = Arguments.createMap().apply {
            putBoolean("batteryUnrestricted", BatteryHelp.isUnrestricted(context))
            putBoolean(
                "notificationsAllowed",
                androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()
            )
            putBoolean("serviceRunning", prefs().getBoolean("service_wanted", false))
            putBoolean("startOnBoot", prefs().getBoolean("start_on_boot", false))
            putInt("sdk", Build.VERSION.SDK_INT)
        }
        promise.resolve(result)
    }

    /** Opens the system's battery screen for this app. No permission prompts are faked. */
    @ReactMethod
    fun openBatterySettings() = BatteryHelp.openBatterySettings(context)

    @ReactMethod
    fun openNotificationSettings() = BatteryHelp.openNotificationSettings(context)

    @ReactMethod
    fun setStartOnBoot(enabled: Boolean) {
        prefs().edit().putBoolean("start_on_boot", enabled).apply()
    }

    @ReactMethod
    fun getStartOnBoot(promise: Promise) {
        promise.resolve(prefs().getBoolean("start_on_boot", false))
    }

    @ReactMethod
    fun stopService() {
        prefs().edit().putBoolean("service_wanted", false).apply()
        context.stopService(Intent(context, BotService::class.java))
    }

    // Required by React Native when a module emits events.
    @ReactMethod
    fun addListener(eventName: String) = Unit

    @ReactMethod
    fun removeListeners(count: Int) = Unit

    private fun prefs() = context.getSharedPreferences("afk_engine", Context.MODE_PRIVATE)

    companion object {
        const val EVENT_NAME = "AFKEngineEvent"
    }
}
