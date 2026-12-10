package app.afkstudio.android

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.Keep
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.janeasystems.rn_nodejs_mobile.RNNodeJsMobileModule
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/**
 * Owns the Node runtime and the loopback connection to it.
 *
 * Node runs in its own native thread, so bots keep running when the window
 * closes. The app talks to it over a socket on 127.0.0.1 — the only transport
 * that still works with no Activity alive (see engine/src/bridge.js).
 *
 * Responsibilities, in the order things break on a real phone:
 *   1. start Node exactly once per process;
 *   2. hand it a free port and a private data directory;
 *   3. retry the socket while the engine copies its files on first launch;
 *   4. keep a small replay buffer, so a screen opened late is not empty.
 */
@Keep
object EngineHost {
    private const val TAG = "AFKEngine"
    private const val PREFS = "afk_engine"
    private const val KEY_PORT = "bridge_port"
    private const val BACKLOG_SIZE = 240

    /** A screen or the service that wants engine events. */
    fun interface Listener {
        fun onEngineEvent(json: String)
    }

    private val main = Handler(Looper.getMainLooper())
    private val listeners = CopyOnWriteArrayList<Listener>()
    private val backlog = ArrayDeque<String>()
    private val lock = Any()

    @Volatile private var module: RNNodeJsMobileModule? = null
    @Volatile private var started = false
    @Volatile private var socket: Socket? = null
    @Volatile private var writer: OutputStreamWriter? = null
    private var port = 0

    /** Called by the service, the Activity and the boot receiver alike. */
    @Synchronized
    fun start(context: Context) {
        val app = context.applicationContext
        if (started) {
            ensureConnected(app)
            return
        }
        started = true
        port = savedPort(app) ?: freePort()
        savePort(app, port)

        val module = nodeModule()
        if (module == null) {
            // Not an error: opening the app once is what creates the module, and
            // this app opens its own window to add bots in the first place.
            started = false
            return
        }

        if (RNNodeJsMobileModule._startedNodeAlready) {
            // A previous window already started it; just reconnect.
            ensureConnected(app)
            return
        }

        try {
            module.registerNodeDataDirPath(app.filesDir.absolutePath)
            // The port is an argument, not an environment variable: a phone
            // runtime has no convenient way to set one.
            module.startNodeProjectWithArgs(
                "index.js $port",
                Arguments.createMap().apply { putBoolean("redirectOutputToLogcat", true) }
            )
            Log.i(TAG, "Node engine asked to start on port $port")
        } catch (error: Exception) {
            started = false
            Log.e(TAG, "Node could not start", error)
            emitError("The bot engine could not start on this phone.")
            return
        }
        ensureConnected(app)
    }

    /** Sends one command object to the engine. */
    fun send(json: String) {
        val out = writer ?: return
        try {
            synchronized(this) {
                out.write(json)
                out.write("\n")
                out.flush()
            }
        } catch (error: Exception) {
            Log.w(TAG, "Command not delivered", error)
        }
    }

    fun addListener(listener: Listener) {
        val replay: List<String>
        synchronized(lock) {
            if (!listeners.contains(listener)) listeners.add(listener)
            replay = backlog.toList()
        }
        if (replay.isNotEmpty()) {
            main.post { replay.forEach(listener::onEngineEvent) }
        }
    }

    fun removeListener(listener: Listener) {
        listeners.remove(listener)
    }

    /**
     * The library keeps one module instance for the whole process, and React
     * creates it as soon as a window exists.
     *
     * There is deliberately no fallback that builds one here: the module needs a
     * real React context, and inventing a subclass of an abstract class would be
     * a lie that fails later, in the phone's logs, far from this file. Until a
     * window has been opened once there is nothing to start, so the service
     * waits for one instead.
     */
    /**
     * Called once by the native module when React creates it.
     *
     * The library only assigns its own `_instance` inside its `start*` methods,
     * so a module built here is what makes those methods usable. Building it
     * needs a real React context, which is exactly what this call receives.
     */
    fun attachModule(context: ReactApplicationContext) {
        val instance = RNNodeJsMobileModule._instance
            ?: RNNodeJsMobileModule(context).also { RNNodeJsMobileModule._instance = it }
        module = instance
        start(context)
    }

    private fun nodeModule(): RNNodeJsMobileModule? {
        module?.let { return it }
        Log.d(TAG, "Waiting for the React context before starting the engine")
        return null
    }

    private fun ensureConnected(app: Context) {
        if (socket?.isConnected == true) return
        thread(name = "afk-engine-link", isDaemon = true) {
            var attempt = 0
            while (started && attempt < 80) {
                attempt++
                try {
                    val link = Socket(InetAddress.getByName("127.0.0.1"), port)
                    link.tcpNoDelay = true
                    socket = link
                    writer = OutputStreamWriter(link.getOutputStream(), Charsets.UTF_8)
                    send("""{"t":"hello"}""")
                    readLoop(link)
                    return@thread
                } catch (_: Exception) {
                    // First launch extracts ~40 MB of assets; give it time.
                    Thread.sleep(minOf(250L * attempt, 2_000L))
                }
            }
            if (started) emitError("The bot engine is not answering. Open the app again to restart it.")
        }
    }

    private fun readLoop(connection: Socket) {
        try {
            val reader = BufferedReader(InputStreamReader(connection.getInputStream(), Charsets.UTF_8))
            while (true) {
                val line = reader.readLine() ?: break
                if (line.isNotBlank()) publish(line)
            }
        } catch (error: Exception) {
            Log.w(TAG, "Engine link closed", error)
        } finally {
            try {
                connection.close()
            } catch (_: Exception) {
            }
            socket = null
            writer = null
        }
    }

    private fun publish(json: String) {
        synchronized(lock) {
            backlog.addLast(json)
            while (backlog.size > BACKLOG_SIZE) backlog.removeFirst()
        }
        main.post {
            for (listener in listeners) {
                try {
                    listener.onEngineEvent(json)
                } catch (error: RuntimeException) {
                    Log.w(TAG, "A listener failed", error)
                }
            }
        }
    }

    private fun emitError(message: String) {
        publish("""{"type":"error","message":"${message.replace("\"", "\\\"")}"}""")
    }

    private fun freePort(): Int =
        ServerSocket(0, 0, InetAddress.getByName("127.0.0.1")).use { it.localPort }

    private fun savedPort(context: Context): Int? =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getInt(KEY_PORT, 0)
            .takeIf { it > 1024 }

    private fun savePort(context: Context, value: Int) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putInt(KEY_PORT, value)
            .apply()
    }
}
