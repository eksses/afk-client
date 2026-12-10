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
        val cloudBots: List<Bot> = emptyList(),
        val servers: List<Server> = emptyList(),
        val presets: List<Preset> = emptyList(),
        val cloud: CloudState = CloudState(),
        val defaults: Defaults = Defaults(),
        val logs: Map<String, List<LogLine>> = emptyMap(),
        val chats: Map<String, List<ChatLine>> = emptyMap(),
        val notice: String? = null
    ) {
        val phoneOnline: Int get() = bots.count { it.status == Status.ONLINE }
        val phoneRunning: Int get() = bots.count { it.isRunning }
    }

    val state: StateFlow<Ui> get() = Shared.state

    fun dismissNotice() = Shared.dismissNotice()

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
                    val incoming = Json.bots(event.optJSONArray("bots"), Where.CLOUD)
                    current.copy(
                        cloudBots = if (event.optBoolean("added")) current.cloudBots + incoming else incoming
                    )
                }

                "cloudAction" -> {
                    val id = event.optString("id")
                    val started = event.optString("action") == "start"
                    current.copy(
                        cloudBots = current.cloudBots.map {
                            if (it.id != id) it
                            else it.copy(status = if (started) Status.CONNECTING else Status.OFFLINE)
                        }
                    )
                }

                "cloudRemoved" -> current.copy(
                    cloudBots = current.cloudBots.filter { it.id != event.optString("id") }
                )

                "error" -> current.copy(notice = event.optString("message").ifEmpty { "Something went wrong." })

                else -> return
            }
            stateFlow.value = next
        }
    }
}
