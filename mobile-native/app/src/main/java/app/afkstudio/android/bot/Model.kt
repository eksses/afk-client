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

/**
 * Where a bot runs.
 *
 * [SELF] is not a fourth kind of bot: it is the cloud mode pointed at a server
 * the person runs. Keeping it in the enum means a screen can say "your server"
 * without every call site having to ask the engine which address is active.
 */
enum class Where {
    PHONE,
    CLOUD,
    SELF;

    val isCloud: Boolean get() = this == CLOUD || this == SELF

    /** The engine's name for this destination. */
    val server: String get() = if (this == SELF) "self" else "official"
}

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

/**
 * The published configuration, as the app reads it.
 *
 * Mirrors `defaults.json` in the repository root, and mirrors the engine's
 * `CONFIG_SHAPE`: every field has a default that is correct for a build which
 * has never seen the file, so a phone that has never been online is not a
 * degraded phone.
 */
data class Defaults(
    val cloudUrl: String? = null,
    val cloudLabel: String? = null,
    val links: Map<String, String> = emptyMap(),
    val fetchedFromRepo: Boolean = false,
    /** ISO timestamp of the last successful read from the repository. */
    val checkedAt: String? = null,
    /** The `updated` line inside defaults.json, for support conversations. */
    val updated: String? = null,
    /** What things are called. Renaming without a release. */
    val labels: Map<String, String> = emptyMap(),
    val limits: Limits = Limits(),
    val flags: Flags = Flags(),
    val refreshHours: RefreshHours = RefreshHours()
) {
    /** A label, with the string in the APK as the fallback. */
    fun label(key: String): String? = labels[key]?.takeIf { it.isNotBlank() }
}

data class Limits(val maxBots: Int = 8, val maxSelfBots: Int = 32) {
    fun forServer(server: String) = if (server == "self") maxSelfBots else maxBots
}

data class Flags(
    val allowLocalBots: Boolean = true,
    val allowSignups: Boolean = true,
    val allowSelfHosting: Boolean = true
)

data class RefreshHours(val config: Int = 48, val servers: Int = 168)

/**
 * The cloud half, which is really two servers.
 *
 * `official` is published in this repository and cannot be edited by the user:
 * it is where most people start, and a mistyped address would otherwise look
 * like the app being broken. `self` is a server the person runs themselves, at
 * an address only they know. Each carries its own session, so adding one never
 * signs you out of the other.
 */
/**
 * What this account is allowed, as the server last said so.
 *
 * Kept as plain numbers rather than derived from the plan name, because the
 * allowance is decided by the server: on an install that sells nothing everybody
 * has the unlimited one whatever the plan field says.
 */
data class Allowance(
    val unlimited: Boolean = false,
    val cloudBots: Int = 0,
    val cloudBotsUsed: Int = 0,
    val minutesToday: Int = 0,
    val minutesLimit: Int? = null
) {
    /** "3 of 1 bots" would be nonsense, so the caller gets a sentence, not maths. */
    val minutesLeft: Int? get() = minutesLimit?.let { (it - minutesToday).coerceAtLeast(0) }
}

data class CloudState(
    val url: String? = null,
    val officialUrl: String? = null,
    val selfHostUrl: String? = null,
    val activeServer: String = "official",
    val email: String? = null,
    val signedIn: Boolean = false,
    val officialSignedIn: Boolean = false,
    val selfSignedIn: Boolean = false,
    val selfEmail: String? = null,
    /**
     * The plan the server reported, or null before it has been asked.
     *
     * Null is not "free": it means the phone does not know yet, and a screen that
     * renders it as "free" would tell somebody with a paid account that they are
     * not paying.
     */
    val plan: String? = null,
    val allowance: Allowance? = null,
    /** Does this server sell plans? When not, a key is a dead end. */
    val selling: Boolean = false
) {
    /** True only when the server has actually confirmed the paid plan. */
    val isPro: Boolean get() = plan == "pro"

    /** True when the server in use has a session. */
    val activeSignedIn: Boolean
        get() = if (activeServer == "self") selfSignedIn else officialSignedIn

    /** The email shown for whichever server is active. */
    val activeEmail: String?
        get() = if (activeServer == "self") selfEmail else email

    val isSelfHosted: Boolean get() = activeServer == "self"
}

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
        val address = json.optString("address").ifEmpty { Address.display(host, port) }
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
        fun strings(key: String): Map<String, String> {
            val block = json.optJSONObject(key) ?: return emptyMap()
            val out = mutableMapOf<String, String>()
            for (name in block.keys()) {
                val value = block.optString(name)
                if (value.isNotEmpty()) out[name] = value
            }
            return out
        }

        val limits = json.optJSONObject("limits")
        val flags = json.optJSONObject("flags")
        val refresh = json.optJSONObject("refreshHours")

        return Defaults(
            cloudUrl = cloud?.optString("url")?.takeIf { it.isNotEmpty() },
            cloudLabel = cloud?.optString("label")?.takeIf { it.isNotEmpty() },
            links = links,
            fetchedFromRepo = json.optBoolean("fetchedFromRepo"),
            checkedAt = json.optString("checkedAt").takeIf { it.isNotEmpty() && it != "null" },
            updated = json.optString("updated").takeIf { it.isNotEmpty() && it != "null" },
            labels = strings("labels"),
            limits = Limits(
                maxBots = limits?.optInt("maxBots", 8) ?: 8,
                maxSelfBots = limits?.optInt("maxSelfBots", 32) ?: 32
            ),
            flags = Flags(
                allowLocalBots = flags?.optBoolean("allowLocalBots", true) ?: true,
                allowSignups = flags?.optBoolean("allowSignups", true) ?: true,
                allowSelfHosting = flags?.optBoolean("allowSelfHosting", true) ?: true
            ),
            refreshHours = RefreshHours(
                config = refresh?.optInt("config", 48) ?: 48,
                servers = refresh?.optInt("servers", 168) ?: 168
            )
        )
    }

    fun cloud(json: JSONObject?): CloudState {
        if (json == null) return CloudState()
        fun text(key: String): String? =
            json.optString(key).takeIf { it.isNotEmpty() && it != "null" }
        val activeServer = text("activeServer") ?: "official"
        val activeSignedIn = json.optBoolean("signedIn")
        return CloudState(
            url = text("url"),
            officialUrl = text("officialUrl"),
            selfHostUrl = text("selfHostUrl"),
            activeServer = activeServer,
            email = text("email"),
            signedIn = activeSignedIn,
            // Older engines only reported whether the active server was signed
            // in. Do not misread a self-hosted session as an official one.
            officialSignedIn = json.optBoolean("officialSignedIn", activeServer != "self" && activeSignedIn),
            selfSignedIn = json.optBoolean("selfSignedIn", activeServer == "self" && activeSignedIn),
            selfEmail = text("selfEmail"),
            // Both may be absent: a server that has not been asked yet, or one
            // version behind. Absent stays null rather than becoming "free".
            plan = text("plan"),
            allowance = allowance(json.optJSONObject("quota")),
            selling = json.optBoolean("selling")
        )
    }

    /**
     * The allowance in the shape a screen can read.
     *
     * `minutesLimit` is deliberately nullable: null means "no limit" and is not
     * the same as zero, which would render as a plan that has already run out.
     */
    fun allowance(json: JSONObject?): Allowance? {
        if (json == null) return null
        val limit = if (json.isNull("minutesLimit")) null else json.optInt("minutesLimit", 0)
        return Allowance(
            unlimited = json.optBoolean("unlimited"),
            cloudBots = json.optInt("cloudBotSlots", 0),
            cloudBotsUsed = json.optInt("cloudBotsUsed", 0),
            minutesToday = json.optInt("minutesUsedToday", 0),
            minutesLimit = limit
        )
    }
}

/**
 * A bot put back into the shape the engine accepts.
 *
 * Used by undo: the row is gone from the list, but everything needed to recreate
 * it is in memory, so an accidental swipe costs one tap rather than retyping an
 * address. The password is deliberately absent — it was never sent to the
 * interface in the first place, and a re-created bot that needs a password says
 * so on the card.
 */
fun Bot.toJson(): JSONObject = JSONObject().apply {
    put("name", name)
    put("username", username)
    put("address", address)
    put("preset", preset)
}

/** The same object as a Bundle, for the cloud command that takes one. */
fun Bot.toBundle(): android.os.Bundle = android.os.Bundle().apply {
    putString("name", name)
    putString("username", username)
    putString("address", address)
    putString("preset", preset)
}
