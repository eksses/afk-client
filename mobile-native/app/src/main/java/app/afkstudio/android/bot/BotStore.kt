package app.afkstudio.android.bot

import androidx.lifecycle.ViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONObject

/**
 * The screen's view of the world, fed only by engine events.
 *
 * There is exactly one of these per process, even though every screen holds a
 * `ViewModel`: the state lives in [Shared], and the `ViewModel` is just a
 * handle. Otherwise the list and the detail screen would each keep their own
 * copy, and a bot could be "online" on one screen and "connecting" on the
 * next depending on which event arrived where.
 */
class BotStore : ViewModel() {

    data class Ui(
        val ready: Boolean = false,
        val bots: List<Bot> = emptyList(),
        val officialBots: List<Bot> = emptyList(),
        val selfBots: List<Bot> = emptyList(),
        val servers: List<Server> = emptyList(),
        val presets: List<Preset> = emptyList(),
        val cloud: CloudState = CloudState(),
        val defaults: Defaults = Defaults(),
        val logs: Map<String, List<LogLine>> = emptyMap(),
        val chats: Map<String, List<ChatLine>> = emptyMap(),
        val notice: String? = null,
        /**
         * The last thing a server said when it refused something, and which
         * form it belongs to. Set by a `problem` event, cleared when the form
         * is submitted again.
         */
        val problem: Problem? = null,
        /** Set for one render after a key is accepted; cleared by the screen. */
        val planJustChanged: String? = null,
        /**
         * What each server said about itself: whether it is taking new accounts,
         * its name, its support address. Keyed by server.
         *
         * Absent is not "closed": an unreachable server leaves its entry out,
         * and the form stays open, because that is the failure that cannot lock
         * somebody out of an account they already have.
         */
        val serverInfo: Map<String, Map<String, Any?>> = emptyMap()
    ) {
        /** The list for whichever cloud server the engine currently targets. */
        val cloudBots: List<Bot> get() = if (cloud.activeServer == "self") selfBots else officialBots

        fun botsFor(where: Where): List<Bot> = when (where) {
            Where.PHONE -> bots
            Where.CLOUD -> officialBots
            Where.SELF -> selfBots
        }

        val phoneOnline: Int get() = bots.count { it.status == Status.ONLINE }
        val phoneRunning: Int get() = bots.count { it.isRunning }
    }

    val state: StateFlow<Ui> get() = Shared.state

    fun dismissNotice() = Shared.dismissNotice()

    /** A refusal: sign-in, sign-up, or a request the server would not accept. */
    data class Problem(
        val server: String,
        val action: String,
        val message: String,
        /** Bumped on every problem, so two identical refusals both register. */
        val nonce: Long = System.nanoTime()
    )

    /** Clear a form's error when the person starts again. */
    fun clearProblem() = Shared.clearProblem()

    /** A plan change has been announced; do not announce it again. */
    fun clearPlanChange() = Shared.clearPlanChange()

    /** Kept for symmetry with the other stores; the shared one never closes. */
    fun release() = Unit

    /**
     * The one copy of the state, subscribed once and never torn down while the
     * process lives. The engine keeps running in the service, so its state has
     * to outlive any single window.
     */
    private object Shared {
        val stateFlow = MutableStateFlow(Ui())
        val state: StateFlow<Ui> = stateFlow.asStateFlow()
        private val subscription = EngineLink.observe { event -> reduce(event) }

        fun dismissNotice() {
            stateFlow.value = stateFlow.value.copy(notice = null)
        }

        fun clearProblem() {
            if (stateFlow.value.problem != null) {
                stateFlow.value = stateFlow.value.copy(problem = null)
            }
        }

        /** Called once the confirmation has been shown, so it cannot repeat. */
        fun clearPlanChange() {
            if (stateFlow.value.planJustChanged != null) {
                stateFlow.value = stateFlow.value.copy(planJustChanged = null)
            }
        }

        fun release() {
            subscription.close()
        }

        fun reduce(event: JSONObject) {
            val current = stateFlow.value
            val type = event.optString("type")
            val next = when (type) {
                "ready" -> current.copy(
                    ready = true,
                    bots = Json.bots(event.optJSONArray("bots"), Where.PHONE),
                    servers = Json.servers(event.optJSONArray("servers")),
                    presets = Json.presets(event.optJSONArray("presets")),
                    cloud = Json.cloud(event.optJSONObject("cloud")),
                    defaults = Json.defaults(event.optJSONObject("defaults"))
                )

                "bots" -> current.copy(bots = Json.bots(event.optJSONArray("bots"), Where.PHONE))

                "serverInfo" -> {
                    val which = event.optString("server").ifEmpty { "official" }
                    val facts = event.optJSONObject("info")
                    if (facts == null) {
                        current
                    } else {
                        val map = mutableMapOf<String, Any?>()
                        for (key in facts.keys()) {
                            when (val value = facts.opt(key)) {
                                is Boolean, is Number, is String -> map[key] = value
                                JSONObject.NULL -> Unit
                            }
                        }
                        current.copy(serverInfo = current.serverInfo + (which to map))
                    }
                }

                /**
                 * A key was accepted. The engine follows this with a fresh
                 * `cloud` event carrying the new plan and allowance, so all that
                 * is needed here is a one-shot signal for the screen to say so —
                 * a snackbar is dismissible; a flag that lingers is not.
                 */
                "planChanged" -> current.copy(
                    planJustChanged = event.optString("plan").ifEmpty { "pro" }
                )

                "problem" -> current.copy(
                    problem = Problem(
                        server = event.optString("server").ifEmpty { "official" },
                        action = event.optString("action").ifEmpty { "signIn" },
                        message = event.optString("message").ifEmpty { "The server refused that." }
                    )
                )

                "status" -> {
                    val bot = event.optJSONObject("bot") ?: return
                    val id = bot.optString("id")
                    current.copy(
                        bots = current.bots.map { existing ->
                            if (existing.id != id) existing
                            else existing.copy(
                                status = Status.of(bot.optString("status")),
                                detail = bot.optString("detail").takeIf { it.isNotEmpty() && it != "null" }
                            )
                        }
                    )
                }

                "vitals" -> {
                    val id = event.optString("id")
                    current.copy(
                        bots = current.bots.map { existing ->
                            if (existing.id != id) existing
                            else existing.copy(
                                health = event.optInt("health", -1).takeIf { it >= 0 },
                                food = event.optInt("food", -1).takeIf { it >= 0 },
                                ping = event.optInt("ping", -1).takeIf { it >= 0 }
                            )
                        }
                    )
                }

                "log" -> {
                    val entry = event.optJSONObject("entry") ?: return
                    val id = entry.optString("id")
                    val line = LogLine(entry.optString("line"), entry.optString("at"))
                    val existing = current.logs[id] ?: emptyList()
                    current.copy(logs = current.logs + (id to (existing + line).takeLast(300)))
                }

                "chat" -> {
                    val line = event.optJSONObject("line") ?: return
                    val id = line.optString("id")
                    val entry = ChatLine(line.optString("username"), line.optString("message"))
                    val existing = current.chats[id] ?: emptyList()
                    current.copy(chats = current.chats + (id to (existing + entry).takeLast(200)))
                }

                "servers" -> current.copy(servers = Json.servers(event.optJSONArray("servers")))

                "cloud" -> current.copy(cloud = Json.cloud(event.optJSONObject("cloud")))

                "cloudBots" -> {
                    val server = event.optString("server").ifEmpty { current.cloud.activeServer }
                    val where = if (server == "self") Where.SELF else Where.CLOUD
                    val incoming = Json.bots(event.optJSONArray("bots"), where)
                    val existing = if (server == "self") current.selfBots else current.officialBots
                    val updated = if (event.optBoolean("added")) {
                        (existing.filterNot { old -> incoming.any { it.id == old.id } } + incoming)
                    } else incoming
                    if (server == "self") current.copy(selfBots = updated) else current.copy(officialBots = updated)
                }

                "cloudAction" -> {
                    val id = event.optString("id")
                    val server = event.optString("server").ifEmpty { current.cloud.activeServer }
                    val started = event.optString("action") == "start"
                    val update: (List<Bot>) -> List<Bot> = { list ->
                        list.map {
                            if (it.id != id) it
                            else it.copy(status = if (started) Status.CONNECTING else Status.OFFLINE)
                        }
                    }
                    if (server == "self") current.copy(selfBots = update(current.selfBots))
                    else current.copy(officialBots = update(current.officialBots))
                }

                "cloudRemoved" -> {
                    val server = event.optString("server").ifEmpty { current.cloud.activeServer }
                    if (server == "self") {
                        current.copy(selfBots = current.selfBots.filter { it.id != event.optString("id") })
                    } else {
                        current.copy(officialBots = current.officialBots.filter { it.id != event.optString("id") })
                    }
                }

                "error" -> current.copy(notice = event.optString("message").ifEmpty { "Something went wrong." })

                else -> return
            }
            stateFlow.value = next
        }
    }
}
