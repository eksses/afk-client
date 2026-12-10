package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import app.afkstudio.android.bot.Bot
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Status
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityDetailBinding
import app.afkstudio.android.ui.ChatAdapter
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.LogAdapter
import kotlinx.coroutines.launch

/**
 * One bot: what it is doing, what it said, and one field to say something back.
 *
 * Chat is the default tab because that is what people open this for. Raw lines
 * are one tap away, and only appear when someone asks for them.
 */
class DetailActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDetailBinding
    private val store: BotStore by viewModels()

    private lateinit var chatAdapter: ChatAdapter
    private lateinit var logAdapter: LogAdapter

    private var botId: String = ""
    private var where: Where = Where.PHONE
    private var tab: Tab = Tab.CHAT

    private enum class Tab { CHAT, LOGS }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityDetailBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        botId = intent.getStringExtra(EXTRA_ID).orEmpty()
        where = intent.getStringExtra(EXTRA_WHERE)
            ?.let { if (it == Where.CLOUD.name) Where.CLOUD else Where.PHONE } ?: Where.PHONE

        chatAdapter = ChatAdapter()
        logAdapter = LogAdapter()
        binding.chatList.layoutManager = LinearLayoutManager(this)
        binding.chatList.adapter = chatAdapter
        binding.logList.layoutManager = LinearLayoutManager(this)
        binding.logList.adapter = logAdapter

        binding.back.setOnClickListener { finish() }
        binding.tabChat.setOnClickListener { setTab(Tab.CHAT) }
        binding.tabLogs.setOnClickListener { setTab(Tab.LOGS) }
        binding.send.setOnClickListener { send() }
        binding.message.setOnEditorActionListener { _, action, _ ->
            if (action == android.view.inputmethod.EditorInfo.IME_ACTION_SEND) {
                send()
                true
            } else {
                false
            }
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect { ui ->
                    val bot = (if (where == Where.CLOUD) ui.cloudBots else ui.bots).firstOrNull { it.id == botId }
                    render(bot, ui)
                }
            }
        }
    }

    private fun render(bot: Bot?, ui: BotStore.Ui) {
        if (bot == null) {
            finish()
            return
        }
        binding.name.text = bot.name
        binding.address.text = bot.address

        val (label, ink, wash) = when (bot.status) {
            Status.ONLINE -> Triple(R.string.status_online, R.color.live, R.color.live_wash)
            Status.CONNECTING -> Triple(R.string.status_connecting, R.color.wait, R.color.wait_wash)
            Status.RECONNECTING -> Triple(R.string.status_reconnecting, R.color.wait, R.color.wait_wash)
            Status.NEEDS_ATTENTION -> Triple(R.string.status_needs_attention, R.color.stop, R.color.stop_wash)
            Status.OFFLINE -> Triple(R.string.status_offline, R.color.muted, R.color.surface_sunken)
        }
        binding.status.setText(label)
        binding.status.setTextColor(getColor(ink))
        binding.pill.backgroundTintList = ColorStateList.valueOf(getColor(wash))
        binding.dot.backgroundTintList = ColorStateList.valueOf(getColor(ink))

        if (bot.detail.isNullOrEmpty()) {
            binding.detailNote.visibility = View.GONE
        } else {
            binding.detailNote.visibility = View.VISIBLE
            binding.detailNote.text = bot.detail
        }

        if (tab == Tab.CHAT) {
            chatAdapter.submitList(ui.chats[botId].orEmpty())
            binding.quiet.visibility = if (ui.chats[botId].isNullOrEmpty()) View.VISIBLE else View.GONE
            scrollToEnd(binding.chatList)
        } else {
            logAdapter.submitList(ui.logs[botId].orEmpty())
            binding.quiet.visibility = if (ui.logs[botId].isNullOrEmpty()) View.VISIBLE else View.GONE
            scrollToEnd(binding.logList)
        }

        binding.quietTitle.setText(
            if (tab == Tab.CHAT) R.string.nothing_said else R.string.no_entries
        )
        binding.quietLine.setText(
            if (tab == Tab.CHAT) R.string.nothing_said_line else R.string.no_entries_line
        )

        val canChat = bot.status == Status.ONLINE
        binding.message.isEnabled = canChat
        binding.send.isEnabled = canChat
        binding.send.alpha = if (canChat) 1f else 0.45f
    }

    private fun setTab(next: Tab) {
        tab = next
        val chat = next == Tab.CHAT
        binding.chatList.visibility = if (chat) View.VISIBLE else View.GONE
        binding.logList.visibility = if (chat) View.GONE else View.VISIBLE
        binding.composer.visibility = if (chat) View.VISIBLE else View.GONE
        // Two words, one of them ink. No background, no pill, no animating
        // indicator: the colour is the whole state.
        binding.tabChat.setTextColor(getColor(if (chat) R.color.ink else R.color.muted))
        binding.tabLogs.setTextColor(getColor(if (chat) R.color.muted else R.color.ink))
        binding.tabChat.alpha = if (chat) 1f else 0.75f
        binding.tabLogs.alpha = if (chat) 0.75f else 1f
    }

    private fun send() {
        val text = binding.message.text?.toString()?.trim().orEmpty()
        if (text.isEmpty()) return
        if (where == Where.CLOUD) EngineLink.cloudChat(botId, text) else EngineLink.chat(botId, text)
        binding.message.setText("")
        Chrome.tick(this)
    }

    /**
     * Follows the newest line, but only when the reader is already at the
     * bottom: someone scrolling back through chat must not be yanked forward by
     * the next message.
     */
    private fun scrollToEnd(list: androidx.recyclerview.widget.RecyclerView) {
        val count = list.adapter?.itemCount ?: 0
        if (count == 0) return
        val manager = list.layoutManager as? androidx.recyclerview.widget.LinearLayoutManager ?: return
        val atBottom = manager.findLastVisibleItemPosition() >= count - 3
        if (!atBottom) return
        list.post { list.scrollToPosition(count - 1) }
    }

    companion object {
        private const val EXTRA_ID = "id"
        private const val EXTRA_WHERE = "where"

        fun open(context: Context, id: String, where: Where) {
            context.startActivity(
                Intent(context, DetailActivity::class.java)
                    .putExtra(EXTRA_ID, id)
                    .putExtra(EXTRA_WHERE, where.name)
            )
        }
    }
}
