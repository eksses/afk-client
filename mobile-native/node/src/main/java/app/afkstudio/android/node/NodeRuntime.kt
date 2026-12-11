package app.afkstudio.android.node

import android.content.Context
import android.util.Log
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Node runtime, as a plain library in this app.
 *
 * No React Native and no JS bundle: `libnode.so` runs `index.js` directly, which
 * is the whole reason this app is small. The interface talks to Node over the
 * same little message channel nodejs-mobile provides (`nodejs.channel`), so the
 * engine code is the same as everywhere else in this repository.
 *
 * Responsibilities:
 *   1. unpack `nodejs-project` from assets on first launch (and after an update);
 *   2. start Node once, on its own thread;
 *   3. carry commands down and events up.
 */
object NodeRuntime {
    private const val TAG = "AFKNode"
    private const val CHANNEL = "engine"
    private const val PROJECT_DIR = "nodejs-project"
    private const val PREFS = "afk_node"
    private const val KEY_VERSION = "extracted_version"

    /** A screen or the service that wants events from the engine. */
    fun interface Listener {
        fun onEvent(line: String)
    }

    private val listeners = mutableListOf<Listener>()

    init {
        // `libnode.so` is the Node runtime itself; the JNI glue is separate so a
        // linker error names the right file.
        System.loadLibrary("node")
        System.loadLibrary("afk-node")
    }
    private val started = AtomicBoolean(false)
    private var projectPath: File? = null

    val isRunning: Boolean get() = started.get()

    fun addListener(listener: Listener) {
        synchronized(listeners) { if (!listeners.contains(listener)) listeners.add(listener) }
    }

    fun removeListener(listener: Listener) {
        synchronized(listeners) { listeners.remove(listener) }
    }

    /** Starts Node with `<project>/index.js <port>` as arguments. */
    fun start(context: Context, port: Int) {
        if (!started.compareAndSet(false, true)) return
        val app = context.applicationContext
        try {
            val project = prepare(app)
            projectPath = project
            val library = File(app.applicationInfo.nativeLibraryDir, "libnode.so")
            if (!library.exists()) error("libnode.so is missing for this device's CPU.")
            val privateData = app.filesDir.resolve(".afk-studio")
            check(privateData.mkdirs() || privateData.isDirectory) {
                "Could not create the app-private bot storage directory."
            }
            val code = nativeStart(
                arrayOf("node", File(project, "index.js").absolutePath, port.toString()),
                project.absolutePath,
                app.filesDir.absolutePath,
                privateData.absolutePath,
                true
            )
            if (code != 0) error("nativeStart returned $code")
            Log.i(TAG, "Node started on port $port")
        } catch (error: Throwable) {
            started.set(false)
            Log.e(TAG, "Node could not start", error)
            onNodeMessage("engine", """{"type":"error","message":"The bot engine could not start on this phone."}""")
        }
    }

    /** Sends one command to the engine. Ignored if Node is not up yet. */
    fun post(commandJson: String) {
        if (!started.get()) return
        try {
            nativePost(CHANNEL, commandJson)
        } catch (error: Throwable) {
            Log.w(TAG, "Command not delivered", error)
        }
    }

    /**
     * Copies `assets/nodejs-project` into the app's private files on first run
     * and whenever the app version changes, then deletes the old copy. Runs on
     * the caller's thread; the service starts it from a background thread.
     */
    private fun prepare(context: Context): File {
        val target = File(context.filesDir, PROJECT_DIR)
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val versionCode = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val marker = File(target, ".version")
        if (marker.isFile && marker.readText().trim() == versionCode.toString()) return target

        Log.i(TAG, "Unpacking the engine for version $versionCode")
        if (target.exists()) target.deleteRecursively()
        target.mkdirs()
        copyAssetFolder(context, PROJECT_DIR, target)
        marker.writeText(versionCode.toString())
        prefs.edit().putLong(KEY_VERSION, versionCode).apply()
        return target
    }

    private fun copyAssetFolder(context: Context, assetPath: String, target: File) {
        val assets = context.assets
        val children = assets.list(assetPath) ?: return
        if (children.isEmpty()) {
            // A file, not a folder.
            target.parentFile?.mkdirs()
            assets.open(assetPath).use { input ->
                target.outputStream().use { output -> input.copyTo(output, 64 * 1024) }
            }
            return
        }
        target.mkdirs()
        for (child in children) {
            copyAssetFolder(context, "$assetPath/$child", File(target, child))
        }
    }

    /**
     * Called from the Node thread by the JNI layer. Must be a static method on
     * this exact class: the C++ side looks it up by name.
     */
    @JvmStatic
    fun onNodeMessage(channel: String, message: String) {
        if (channel != CHANNEL) return
        val snapshot: List<Listener>
        synchronized(listeners) { snapshot = listeners.toList() }
        for (listener in snapshot) {
            try {
                listener.onEvent(message)
            } catch (error: Throwable) {
                Log.w(TAG, "A listener failed", error)
            }
        }
    }

    private external fun nativeStart(
        arguments: Array<String>,
        modulesPath: String,
        homeDir: String,
        dataDir: String,
        logToLogcat: Boolean
    ): Int

    private external fun nativePost(channel: String, message: String)
}
