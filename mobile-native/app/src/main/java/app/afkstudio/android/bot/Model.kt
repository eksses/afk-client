package app.afkstudio.android.bot

import org.json.JSONArray
import org.json.JSONObject

/**
 * What the interface knows about a bot.
 *
 * A plain data class on purpose: no annotations, no reflection, and parsing is
 * written by hand below. That keeps the app small and makes the wire format
 * obvious in one file.
 */
data class Bot(
    val id: String,
    val name: String,
    val username: String,
    val address: String,
    val preset: String,
    val status: Status = Status.OFFLINE,
    val detail: String? = null,
    val where: Where = Where.PHONE,
    val hasPassword: Boolean = false,
    val health: Int? = null,
    val food: Int? = null,
    val ping: Int? = null
) {
    val isRunning: Boolean get() = status != Status.OFFLINE
}

enum class Status {
    OFFLINE, CONNECTING, ONLINE, RECONNECTING, NEEDS_ATTENTION;

    companion object {
        fun of(raw: String?): Status = when (raw) {
            "connecting" -> CONNECTING
            "online" -> ONLINE
            "reconnecting" -> RECONNECTING
            "needs_attention" -> NEEDS_ATTENTION
            else -> OFFLINE
        }
    }
}

enum class Where { PHONE, CLOUD }

data class Server(
    val id: String,
    val name: String,
    val address: String,
    val note: String?,
    val featured: Boolean
)

data class Preset(val id: String, val name: String, val description: String)

data class LogLine(val text: String, val at: String)

data class ChatLine(val username: String, val message: String)

/** The address published in the repository, plus the links the app shows. */
data class Defaults(
    val cloudUrl: String? = null,
    val cloudLabel: String? = null,
    val links: Map<String, String> = emptyMap(),
    val fetchedFromRepo: Boolean = false
)

data class CloudState(
    val url: String? = null,
    val email: String? = null,
    val signedIn: Boolean = false
)

/** Parsing helpers. Everything here is defensive: a malformed line must never
 *  take down a screen. */
object Json {
    fun parse(raw: String): JSONObject? = try {
        JSONObject(raw)
    } catch (_: Exception) {
        null
    }

    fun bot(json: JSONObject, where: Where): Bot? {
        val id = json.optString("id").takeIf { it.isNotEmpty() } ?: return null
        val host = json.optString("host")
        val port = json.optInt("port", 25565)
        val address = json.optString("address").ifEmpty {
            if (port == 25565 || port == 0) host else "$host:$port"
        }
        return Bot(
            id = id,
            name = json.optString("name").ifEmpty { json.optString("username", "Bot") },
            username = json.optString("username"),
            address = address,
            preset = json.optString("preset").ifEmpty { "gentle" },
            status = Status.of(json.optString("status")),
            detail = json.optString("detail").takeIf { it.isNotEmpty() && it != "null" },
            where = where,
            hasPassword = json.optBoolean("hasPassword", false)
        )
    }

    fun bots(array: JSONArray?, where: Where): List<Bot> {
        if (array == null) return emptyList()
        val out = ArrayList<Bot>(array.length())
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            bot(item, where)?.let(out::add)
        }
        return out
    }

    fun servers(array: JSONArray?): List<Server> {
        if (array == null) return emptyList()
        val out = ArrayList<Server>(array.length())
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val address = item.optString("address").takeIf { it.isNotEmpty() } ?: continue
            out += Server(
                id = item.optString("id").ifEmpty { address },
                name = item.optString("name").ifEmpty { address },
                address = address,
                note = item.optString("note").takeIf { it.isNotEmpty() && it != "null" },
                featured = item.optBoolean("featured")
            )
        }
        return out
    }

    fun presets(array: JSONArray?): List<Preset> {
        if (array == null) return emptyList()
        val out = ArrayList<Preset>(array.length())
        for (index in 0 until array.length()) {
            val item = array.optJSONObject(index) ?: continue
            val id = item.optString("id").takeIf { it.isNotEmpty() } ?: continue
            // The engine calls these `label` and `hint`; older builds of the
            // defaults file said `name` and `description`. Accept either.
            out += Preset(
                id = id,
                name = item.optString("label").ifEmpty { item.optString("name") }
                    .ifEmpty { id.replace('_', ' ') },
                description = item.optString("hint").ifEmpty { item.optString("description") }
            )
        }
        return out
    }

    fun defaults(json: JSONObject?): Defaults {
        if (json == null) return Defaults()
        val cloud = json.optJSONObject("cloud")
        val linksJson = json.optJSONObject("links")
        val links = mutableMapOf<String, String>()
        if (linksJson != null) {
            for (key in linksJson.keys()) {
                val value = linksJson.optString(key)
                if (value.isNotEmpty()) links[key] = value
            }
        }
        return Defaults(
            cloudUrl = cloud?.optString("url")?.takeIf { it.isNotEmpty() },
            cloudLabel = cloud?.optString("label")?.takeIf { it.isNotEmpty() },
            links = links,
            fetchedFromRepo = json.optBoolean("fetchedFromRepo")
        )
    }

    fun cloud(json: JSONObject?): CloudState {
        if (json == null) return CloudState()
        return CloudState(
            url = json.optString("url").takeIf { it.isNotEmpty() && it != "null" },
            email = json.optString("email").takeIf { it.isNotEmpty() && it != "null" },
            signedIn = json.optBoolean("signedIn")
        )
    }
}
