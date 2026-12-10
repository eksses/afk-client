package app.afkstudio.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Status
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityMainBinding
import app.afkstudio.android.ui.BotAdapter
import app.afkstudio.android.ui.Chrome
import kotlinx.coroutines.launch

/**
 * The list. One question — are my bots up? — and one way forward.
 *
 * Everything here comes from [BotStore]; this class decides what to show, never
 * what is true. That separation is why a status change repaints one row and one
 * sentence rather than kicking off a reload.
 *
 * Three things are read before anything else on this screen: the dot, the
 * headline, and the word above them. If a person only glances at those, they
 * know the state of every bot they own.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val store: BotStore by viewModels()
    private lateinit var adapter: BotAdapter
    private var where: Where = Where.PHONE

    private val askNotifications = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Either answer is fine: bots run without the notification. */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        adapter = BotAdapter(
            onToggle = { bot ->
                if (bot.where == Where.CLOUD) {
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

        binding.addButton.setOnClickListener {
            Chrome.tick(this)
            AddBotActivity.open(this, where)
        }
        binding.emptyAction.setOnClickListener { openAddOrSettings() }
        binding.startAll.setOnClickListener { EngineLink.startAll() }
        binding.stopAll.setOnClickListener { EngineLink.stopAll() }
        binding.notice.setOnClickListener { store.dismissNotice() }
        binding.navSettings.setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java))
        }
        binding.navBots.setOnClickListener {
            binding.botList.smoothScrollToPosition(0)
        }

        // The engine belongs to the service; this only makes sure it is up.
        BotService.start(this)
        askNotificationPermission()

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect(::render)
            }
        }
    }

    private fun setWhere(next: Where) {
        where = next
        val isPhone = next == Where.PHONE
        binding.whereLabel.setText(if (isPhone) R.string.this_phone else R.string.cloud_server)
        // The selected half is a surface on a sunken track; the other half is the
        // track. One background, one text colour, no border.
        binding.tabPhone.background = getDrawable(if (isPhone) R.drawable.bg_surface else R.drawable.bg_button_quiet)
        binding.tabCloud.background = getDrawable(if (isPhone) R.drawable.bg_button_quiet else R.drawable.bg_surface)
        binding.tabPhone.setTextColor(ContextCompat.getColor(this, if (isPhone) R.color.ink else R.color.muted))
        binding.tabCloud.setTextColor(ContextCompat.getColor(this, if (isPhone) R.color.muted else R.color.ink))
        if (!isPhone) EngineLink.cloudBots()
        render(store.state.value)
    }

    private fun openAddOrSettings() {
        if (where == Where.CLOUD && !store.state.value.cloud.signedIn) {
            startActivity(Intent(this, SettingsActivity::class.java))
        } else {
            AddBotActivity.open(this, where)
        }
    }

    private fun render(ui: BotStore.Ui) {
        val bots = if (where == Where.PHONE) ui.bots else ui.cloudBots
        val online = bots.count { it.status == Status.ONLINE }
        val running = bots.count { it.isRunning }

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
            ColorStateList.valueOf(ContextCompat.getColor(this, tone))

        binding.notice.visibility = if (ui.notice != null) View.VISIBLE else View.GONE
        ui.notice?.let { binding.notice.text = it }

        adapter.submitList(bots)

        val empty = ui.ready && bots.isEmpty()
        binding.empty.visibility = if (empty) View.VISIBLE else View.GONE
        binding.botList.visibility = if (empty) View.GONE else View.VISIBLE
        binding.whereSwitch.visibility = if (bots.isEmpty() && !ui.cloud.signedIn) View.GONE else View.VISIBLE
        binding.bulkActions.visibility =
            if (!empty && where == Where.PHONE && bots.size > 1) View.VISIBLE else View.GONE

        // The empty state says different things on each side. On the cloud side
        // the honest first step is signing in, not creating a bot.
        val signedIn = ui.cloud.signedIn
        binding.emptyTitle.setText(
            when {
                where == Where.PHONE -> R.string.empty_title
                signedIn -> R.string.empty_cloud_title
                else -> R.string.empty_cloud_signin_title
            }
        )
        binding.emptyLine.setText(
            when {
                where == Where.PHONE -> R.string.empty_line
                signedIn -> R.string.empty_cloud_line
                else -> R.string.empty_cloud_signin_line
            }
        )
        binding.emptyAction.setText(
            when {
                where == Where.PHONE -> R.string.create_first_bot
                signedIn -> R.string.create_first_bot
                else -> R.string.go_to_settings
            }
        )

        binding.footnote.setText(
            if (where == Where.PHONE) R.string.footnote_phone else R.string.footnote_cloud
        )
    }

    override fun onResume() {
        super.onResume()
        // The engine may have restarted while a settings screen was open.
        BotService.start(this)
        EngineLink.hello()
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
