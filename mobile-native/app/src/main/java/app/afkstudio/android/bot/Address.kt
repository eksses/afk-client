package app.afkstudio.android.bot

/**
 * Turning what someone types into a host and a port.
 *
 * This lives apart from the screen so it can be tested without an emulator: it
 * is the only place in the app where a person's input is reinterpreted, and it
 * is the difference between "connected" and "Timed out".
 */
object Address {

    data class HostPort(val host: String, val port: Int)

    /**
     * Splits `host[:port]`, defaulting to 25565.
     *
     * A bare IPv6 address has several colons and no port; a bracketed one has a
     * colon inside brackets and possibly a port after them. Both are handled, so
     * a copied address from a server list just works.
     */
    fun split(raw: String): HostPort {
        var text = raw.trim()
        if (text.isEmpty()) return HostPort("", 25565)

        // People paste what their browser offers, and servers publish with a
        // scheme. Neither is part of the address.
        text = text.removePrefix("minecraft://").removePrefix("mc://")
        text = text.trimEnd('/')
        text = text.substringAfter("://", text)

        // [::1]:25566 or [::1]
        if (text.startsWith("[")) {
            val close = text.indexOf(']')
            if (close > 0) {
                val host = text.substring(1, close)
                val rest = text.substring(close + 1).removePrefix(":")
                return HostPort(host, portOr(rest, 25565))
            }
        }

        // More than one colon and no brackets: a bare IPv6 literal.
        if (text.count { it == ':' } > 1) return HostPort(text, 25565)

        val colon = text.lastIndexOf(':')
        if (colon > 0) {
            val port = text.substring(colon + 1).toIntOrNull()
            if (port != null && port in 1..65535) return HostPort(text.substring(0, colon), port)
        }
        return HostPort(text, 25565)
    }

    /** How the list shows an address: the port only when it is not the default. */
    fun display(host: String, port: Int): String =
        if (port == 25565 || port <= 0) host else "$host:$port"

    private fun portOr(text: String, fallback: Int): Int =
        text.toIntOrNull()?.takeIf { it in 1..65535 } ?: fallback
}
