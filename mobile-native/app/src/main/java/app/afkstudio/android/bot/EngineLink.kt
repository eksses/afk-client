package app.afkstudio.android.bot

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject

/**
 * The one place that sends commands to the engine and turns its events into
 * something a screen can draw.
 *
 * Events arrive on the Node thread, so everything is re-posted to the main
 * thread before it reaches a view. The last few events are kept in a small
 * buffer, which is what makes a screen opened late show real state instead of an
 * empty list.
 */
object EngineLink {
    private const val TAG = "AFKEngine"

    /** A subscriber; called on the main thread. */
    fun interface Observer {
        fun onEngine(event: JSONObject)
    }

    private val main = Handler(Looper.getMainLooper())
    private val observers = mutableListOf<Observer>()
    private val recent = ArrayDeque<String>()
    private var lastReady: JSONObject? = null

    init {
        // The socket is what actually talks to the engine (see EngineSocket for
        // why it is a socket and not the in-process channel). Lines land here on
        // a background thread and are moved to the main thread before any view
        // sees them.
        EngineSocket.addListener { line -> main.post { deliver(line) } }
    }

    /** Points the channel at the engine's port and keeps it connected. */
    fun attach(port: Int) = EngineSocket.start(port)

    private fun deliver(line: String) {
        val event = Json.parse(line) ?: return
        if (event.optString("type") == "ready") lastReady = event
        recent.addLast(line)
        while (recent.size > 40) recent.removeFirst()

        val snapshot = synchronized(observers) { observers.toList() }
        for (observer in snapshot) {
            try {
                observer.onEngine(event)
            } catch (error: Throwable) {
                Log.w(TAG, "An observer failed", error)
            }
        }
    }

    fun observe(observer: Observer): AutoCloseable {
        synchronized(observers) { observers.add(observer) }
        // A screen that just appeared should not wait for the next event.
        lastReady?.let(observer::onEngine)
        return AutoCloseable {
            synchronized(observers) { observers.remove(observer) }
        }
    }

    fun observerRemoved(observer: Observer) {
        synchronized(observers) { observers.remove(observer) }
    }

    /** Command: one JSON object with a `t` field. */
    fun send(command: JSONObject) {
        EngineSocket.send(command.toString())
    }

    fun send(build: JSONObject.() -> Unit) {
        send(JSONObject().apply(build))
    }

    // --- the commands the interface actually uses ---------------------------

    fun hello() = send { put("t", "hello") }

    fun startAll() = send { put("t", "startAll") }

    fun stopAll() = send { put("t", "stopAll") }

    fun start(id: String) = send { put("t", "start"); put("id", id) }

    fun stop(id: String) = send { put("t", "stop"); put("id", id) }

    fun remove(id: String) = send { put("t", "removeBot"); put("id", id) }

    fun chat(id: String, text: String) = send {
        put("t", "chat"); put("id", id); put("text", text)
    }

    fun update(id: String, changes: JSONObject) = send {
        put("t", "updateBot"); put("id", id); put("changes", changes)
    }

    fun add(bot: JSONObject, requestId: String? = null) = send {
        put("t", "addBot")
        put("bot", bot)
        requestId?.let { put("requestId", it) }
    }

    fun refreshServers() = send { put("t", "refreshServers") }

    fun refreshDefaults() = send { put("t", "refreshDefaults") }

    fun saveSettings(settings: JSONObject) = send {
        put("t", "saveSettings"); put("settings", settings)
    }

    /** Sign in to the official server, or to the person's own. */
    fun signIn(server: String, email: String, password: String) = send {
        put("t", "signIn"); put("server", server); put("email", email); put("password", password)
    }

    fun signUp(server: String, email: String, password: String, displayName: String) = send {
        put("t", "signUp"); put("server", server); put("email", email)
        put("password", password); put("displayName", displayName)
    }

    fun signOut(server: String) = send { put("t", "signOut"); put("server", server) }

    /**
     * Turn a key from whoever runs the server into a paid plan.
     *
     * Payment is manual — a transfer, a message, a handshake — and the operator
     * issues the key. Nothing about money happens in this app; this is the one
     * step where the server writes down that it happened.
     */
    fun redeemKey(server: String, key: String) = send {
        put("t", "redeemKey")
        put("server", server)
        put("key", key)
    }

    /** Switch which server the app is looking at. */
    /**
     * Ask a server what it allows, before the form is filled in.
     *
     * Nothing comes back if the server cannot be reached, which the screen
     * treats as "assume open" rather than "assume closed".
     */
    fun serverInfo(server: String) = send { put("t", "serverInfo"); put("server", server) }

    fun useServer(server: String) = send { put("t", "useServer"); put("server", server) }

    /** Validate and save the address of a server the person runs themselves. */
    fun setSelfHost(url: String, requestId: String? = null) = send {
        put("t", "setSelfHost")
        put("url", url)
        requestId?.let { put("requestId", it) }
    }

    fun cloudBots(server: String? = null) = send {
        put("t", "cloudBots")
        server?.let { put("server", it) }
    }

    fun cloudStart(id: String, server: String = "official") = send {
        put("t", "cloudStart"); put("id", id); put("server", server)
    }

    fun cloudStop(id: String, server: String = "official") = send {
        put("t", "cloudStop"); put("id", id); put("server", server)
    }

    fun cloudRemove(id: String, server: String = "official") = send {
        put("t", "cloudRemove"); put("id", id); put("server", server)
    }

    fun cloudChat(id: String, text: String, server: String = "official") = send {
        put("t", "cloudChat"); put("id", id); put("text", text); put("server", server)
    }

    fun cloudAdd(bot: Bundle, server: String = "official", requestId: String? = null) = send {
        put("t", "cloudAddBot")
        put("bot", bot.toJson())
        put("server", server)
        requestId?.let { put("requestId", it) }
    }

    /** The service's notification summary: what to put on one line. */
    fun summary(event: JSONObject): String? {
        if (event.optString("type") != "bots") return null
        val bots = Json.bots(event.optJSONArray("bots"), Where.PHONE)
        if (bots.isEmpty()) return "No bots yet"
        val online = bots.count { it.status == Status.ONLINE }
        val running = bots.count { it.isRunning }
        return when {
            online == bots.size -> "${bots.size} online"
            running == 0 -> "${bots.size} waiting"
            else -> "$online of ${bots.size} online"
        }
    }
}

/** Terser Bundle → JSON than hand-writing every field twice. */
fun Bundle.toJson(): JSONObject {
    val json = JSONObject()
    for (key in keySet()) {
        when (val value = get(key)) {
            null -> json.put(key, JSONObject.NULL)
            is Bundle -> json.put(key, value.toJson())
            else -> json.put(key, value)
        }
    }
    return json
}
