package app.afkstudio.android.bot

import android.util.Log
import java.io.BufferedWriter
import java.io.OutputStreamWriter
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.LinkedBlockingQueue

/**
 * The wire between the app and the engine.
 *
 * The engine listens on 127.0.0.1 for one reason: the bots have to keep running
 * when no screen exists. A foreground service has no view tree to carry a
 * message through, so both sides speak the same thing — one JSON object per
 * line, over a loopback socket. Nothing outside the phone can reach it.
 *
 * Two properties matter more than throughput:
 *
 *   - **It reconnects.** The engine can restart (a crash, an update, the OS
 *     reclaiming the process), and when it does the socket disappears. This
 *     class retries quietly and re-sends nothing, because the engine's `hello`
 *     is what rebuilds state.
 *   - **Commands queue while it is down.** A tap that happens during a restart
 *     still lands, in order, a second later.
 */
object EngineSocket {
    private const val TAG = "AFKEngineSocket"

    fun interface Listener {
        fun onLine(line: String)
    }

    private val listeners = mutableListOf<Listener>()
    private val outbox = LinkedBlockingQueue<String>()

    @Volatile private var port: Int = 0
    @Volatile private var running = false
    private var thread: Thread? = null

    val connected: Boolean get() = running && socket?.isConnected == true

    private var socket: Socket? = null
    private var writer: BufferedWriter? = null
    private val writeLock = Any()

    fun addListener(listener: Listener) {
        synchronized(listeners) { if (!listeners.contains(listener)) listeners.add(listener) }
    }

    fun removeListener(listener: Listener) {
        synchronized(listeners) { listeners.remove(listener) }
    }

    /** Starts connecting to the engine on `port`. Calling it twice is a no-op. */
    fun start(port: Int) {
        if (this.port == port && thread?.isAlive == true) return
        this.port = port
        thread?.interrupt()
        thread = Thread({ loop(port) }, "engine-socket").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        running = false
        thread?.interrupt()
        closeQuietly()
    }

    /** Queues one line for the engine. Written as soon as a socket exists. */
    fun send(line: String) {
        // A runaway producer must not turn into unbounded memory on a phone
        // that has been in a pocket for a week.
        if (outbox.size > 500) outbox.poll()
        outbox.offer(line)
        // Wake the writer if it is parked waiting for input.
        thread?.let { if (it.state == Thread.State.WAITING) it.interrupt() }
    }

    private fun loop(port: Int) {
        running = true
        var backoff = 200L
        while (running) {
            try {
                open(port)
                backoff = 200L
                pump()
            } catch (error: InterruptedException) {
                // stop() or a nudge from send(); fall through and retry.
            } catch (error: Throwable) {
                Log.i(TAG, "Engine socket closed: ${error.message}")
            } finally {
                closeQuietly()
            }
            if (!running) break
            try {
                Thread.sleep(backoff)
            } catch (_: InterruptedException) {
                // A command arrived while we were waiting; connect again now.
            }
            backoff = (backoff * 2).coerceAtMost(8_000L)
        }
    }

    private fun open(port: Int) {
        val fresh = Socket()
        fresh.tcpNoDelay = true
        fresh.connect(InetSocketAddress("127.0.0.1", port), 1_500)
        socket = fresh
        writer = BufferedWriter(OutputStreamWriter(fresh.getOutputStream(), Charsets.UTF_8))
        Log.i(TAG, "Connected to the engine on port $port")
    }

    /**
     * Reads events until the socket dies, and flushes the outbox between reads.
     *
     * The socket has a read timeout instead of a dedicated writer thread: one
     * thread handles both directions, so a disconnect cannot leak a half-open
     * socket. Bytes are accumulated by hand rather than with `readLine`,
     * because a timeout in the middle of a line would throw away what had been
     * read — and a truncated JSON event is a dropped bot status.
     */
    private fun pump() {
        val current = socket ?: return
        current.soTimeout = 250
        val input = current.getInputStream()
        val pending = StringBuilder()
        val chunk = ByteArray(8 * 1024)
        while (running) {
            flushOutbox()
            val count = try {
                input.read(chunk)
            } catch (_: java.net.SocketTimeoutException) {
                continue
            }
            if (count < 0) return
            pending.append(String(chunk, 0, count, Charsets.UTF_8))
            var newline = pending.indexOf("\n")
            while (newline >= 0) {
                val line = pending.substring(0, newline).trim()
                pending.delete(0, newline + 1)
                if (line.isNotEmpty()) dispatch(line)
                newline = pending.indexOf("\n")
            }
            if (pending.length > 2 * 1024 * 1024) pending.setLength(0)
        }
    }

    private fun flushOutbox() {
        val out = writer ?: return
        while (true) {
            val line = outbox.poll() ?: return
            synchronized(writeLock) {
                out.write(line)
                out.write("\n")
                out.flush()
            }
        }
    }

    private fun dispatch(line: String) {
        if (line.isBlank()) return
        val snapshot = synchronized(listeners) { listeners.toList() }
        for (listener in snapshot) {
            try {
                listener.onLine(line)
            } catch (error: Throwable) {
                Log.w(TAG, "A listener failed", error)
            }
        }
    }

    private fun closeQuietly() {
        try {
            socket?.close()
        } catch (_: Throwable) {
            // Already gone.
        }
        socket = null
        writer = null
    }
}
