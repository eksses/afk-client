package app.afkstudio.android

import android.content.Intent
import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Status
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityMainBinding
import app.afkstudio.android.ui.BotAdapter
import app.afkstudio.android.ui.Chrome
import kotlinx.coroutines.launch

/**
 * Bots — the home screen.
 *
 * One question: are my bots up? Everything here answers it, and everything
 * else is one tap away. The three segments are where bots can run, and they are
 * switchable at any moment rather than being an onboarding choice that locked
 * something off:
 *
 *   Phone     bots run in this phone's own Node runtime. Fully local.
 *   Official  bots on the server published in this project's repository.
 *   Mine      bots on a server the person runs. Same app, different address.
 *
 * The distinction between the last two is a string, not a branch: both are the
 * cloud API at a different URL, so a self-hosted server is a first-class
 * citizen and not a degraded mode.
 */
class MainActivity : AppCompatActivity() {

    // Initialised by the welcome hand-off path only when onboarding is skipped;
    // every access is guarded by the check in onResume.
    private lateinit var binding: ActivityMainBinding
    private val store: BotStore by viewModels()
    private lateinit var adapter: BotAdapter
    private var where: Where = Where.PHONE

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // A first run goes straight to the welcome screen: it is where the
        // battery permission is asked for, and finding that out three hours
        // later when the bot dies at 3am is the worst possible time.
        if (!Bots.onboarded(this)) {
            WelcomeActivity.open(this)
            finish()
            return
        }

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        adapter = BotAdapter(
            onToggle = { bot ->
                if (bot.where == Where.CLOUD || bot.where == Where.SELF) {
                    if (bot.isRunning) EngineLink.cloudStop(bot.id) else EngineLink.cloudStart(bot.id)
                } else {
                    if (bot.isRunning) EngineLink.stop(bot.id) else EngineLink.start(bot.id)
                }
            },
            onOpen = { bot -> DetailActivity.open(this, bot.id, bot.where) }
        )

        // The list is the whole scroll surface; the header above it is fixed.
        // No item animator: cards change colour in place, and sliding rows
        // around on a status update is noise, not information.
        binding.botList.layoutManager = LinearLayoutManager(this)
        binding.botList.adapter = adapter
        binding.botList.itemAnimator = null
        binding.botList.setHasFixedSize(true)

        binding.tabPhone.setOnClickListener { setWhere(Where.PHONE) }
        binding.tabCloud.setOnClickListener { setWhere(Where.CLOUD) }
        binding.tabSelf.setOnClickListener { setWhere(Where.SELF) }

        binding.addButton.setOnClickListener {
            Chrome.tick(this)
            AddBotActivity.open(this, where)
        }
        binding.emptyAction.setOnClickListener { openAddOrServers() }
        binding.startAll.setOnClickListener { EngineLink.startAll() }
        binding.stopAll.setOnClickListener { EngineLink.stopAll() }
        binding.notice.setOnClickListener { store.dismissNotice() }
        binding.navSettings.setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java))
        }
        binding.navServers.setOnClickListener {
            startActivity(Intent(this, ServersActivity::class.java))
        }
        binding.navBots.setOnClickListener {
            binding.botList.smoothScrollToPosition(0)
        }

        // The engine belongs to the service; this only makes sure it is up.
        BotService.start(this)
    }

    // Non-null since API 16; the nullable override is what Kotlin refused.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // Opened from the notification, or after onboarding: make sure the list
        // is live rather than whatever was there before.
        EngineLink.hello()
    }

    private fun setWhere(next: Where) {
        where = next
        // The selected segment is a surface on a sunken track; the others are the
        // track. One background, one text colour, no border.
        val segments = listOf(
            Triple(next == Where.PHONE, binding.tabPhone, R.string.seg_phone),
            Triple(next == Where.CLOUD, binding.tabCloud, R.string.seg_official),
            Triple(next == Where.SELF, binding.tabSelf, R.string.seg_mine)
        )
        for ((selected, view, _) in segments) {
            view.background = getDrawable(if (selected) R.drawable.bg_surface else R.drawable.bg_button_quiet)
            view.setTextColor(ContextCompat.getColor(this, if (selected) R.color.ink else R.color.muted))
        }

        // Switching to a cloud segment also switches which server the engine is
        // pointed at, so the bot list and every command after it agree.
        if (next.isCloud) {
            EngineLink.useServer(next.server)
            EngineLink.cloudBots()
            if (store.state.value.cloud.activeServer != next.server) {
                val url = if (next == Where.SELF) store.state.value.cloud.selfHostUrl else null
                if (next == Where.SELF && url.isNullOrBlank()) {
                    // No address yet: send them to the one screen that asks.
                    startActivity(Intent(this, ServersActivity::class.java).apply {
                        putExtra(ServersActivity.EXTRA_FOCUS, "self")
                    })
                }
            }
        }
        render(store.state.value)
    }

    private fun openAddOrServers() {
        if (where.isCloud && !store.state.value.cloud.activeSignedIn) {
            startActivity(Intent(this, ServersActivity::class.java).apply {
                putExtra(ServersActivity.EXTRA_FOCUS, where.server)
            })
        } else {
            AddBotActivity.open(this, where)
        }
    }

    private fun render(ui: BotStore.Ui) {
        val bots = when (where) {
            Where.PHONE -> ui.bots
            else -> ui.cloudBots
        }
        val online = bots.count { it.status == Status.ONLINE }
        val running = bots.count { it.isRunning }

        binding.whereLabel.setText(
            when (where) {
                Where.PHONE -> R.string.this_phone
                Where.CLOUD -> R.string.official_server
                Where.SELF -> R.string.my_server
            }
        )

        binding.headline.text = when {
            !ui.ready -> getString(R.string.starting_up)
            bots.isEmpty() -> getString(R.string.nothing_yet)
            online == bots.size -> if (bots.size == 1) getString(R.string.bot_online) else getString(R.string.all_online)
            running == 0 -> getString(R.string.nothing_running)
            else -> getString(R.string.online_of, online, bots.size)
        }

        // The dot above the word is the same colour as the state it summarises.
        // Amber for "not all up", which is a state to look at, not an error.
        val tone = when {
            !ui.ready -> R.color.muted
            bots.isEmpty() -> R.color.muted
            online == bots.size && bots.isNotEmpty() -> R.color.live
            running == 0 -> R.color.muted
            else -> R.color.wait
        }
        binding.headlineDot.backgroundTintList =
            ContextCompat.getColorStateList(this, tone)

        binding.notice.visibility = if (ui.notice != null) View.VISIBLE else View.GONE
        ui.notice?.let { binding.notice.text = it }

        adapter.submitList(bots)

        val empty = ui.ready && bots.isEmpty()
        binding.empty.visibility = if (empty) View.VISIBLE else View.GONE
        binding.botList.visibility = if (empty) View.GONE else View.VISIBLE
        binding.segments.visibility = if (empty && !ui.cloud.officialSignedIn) View.GONE else View.VISIBLE
        binding.bulkActions.visibility =
            if (!empty && where == Where.PHONE && bots.size > 1) View.VISIBLE else View.GONE

        // The empty state says different things in each place. On the two cloud
        // segments the honest first step is signing in, not creating a bot.
        val signedIn = ui.cloud.activeSignedIn
        binding.emptyTitle.setText(
            when {
                where == Where.PHONE -> R.string.empty_title
                signedIn -> if (where == Where.SELF) R.string.empty_self_title else R.string.empty_cloud_title
                else -> R.string.empty_cloud_signin_title
            }
        )
        binding.emptyLine.setText(
            when {
                where == Where.PHONE -> R.string.empty_line
                signedIn -> if (where == Where.SELF) R.string.empty_self_line else R.string.empty_cloud_line
                else -> R.string.empty_cloud_signin_line
            }
        )
        binding.emptyAction.setText(
            if (where == Where.PHONE || signedIn) R.string.create_first_bot else R.string.go_to_settings
        )

        binding.footnote.setText(
            when (where) {
                Where.PHONE -> R.string.footnote_phone
                Where.SELF -> R.string.footnote_self
                Where.CLOUD -> R.string.footnote_cloud
            }
        )
    }

    override fun onResume() {
        super.onResume()
        // A first run that was sent to the welcome screen has nothing to render.
        if (!Bots.onboarded(this)) return
        if (!::binding.isInitialized) {
            // Onboarding finished while this instance was finishing itself.
            startActivity(Intent(this, MainActivity::class.java))
            finish()
            return
        }
        // The engine may have restarted while a settings screen was open.
        BotService.start(this)
        EngineLink.hello()
        EngineLink.cloudBots()
    }
}
