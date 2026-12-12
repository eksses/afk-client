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
import app.afkstudio.android.bot.Bot
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Status
import app.afkstudio.android.bot.toBundle
import app.afkstudio.android.bot.toJson
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityMainBinding
import app.afkstudio.android.ui.BotAdapter
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion
import app.afkstudio.android.ui.Snack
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

    /** Which segments have already played their entrance this session. */
    private val shownFor = mutableSetOf<Where>()

    /** The last colour the summary dot had, so a change can be animated once. */
    private var lastTone = 0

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
        val initialWhere = intent.getStringExtra(EXTRA_START_WHERE)
            ?.let { name -> Where.values().firstOrNull { it.name == name } }
            ?: Where.PHONE

        adapter = BotAdapter(
            onToggle = { bot ->
                if (bot.where == Where.CLOUD || bot.where == Where.SELF) {
                    if (bot.isRunning) EngineLink.cloudStop(bot.id, bot.where.server)
                    else EngineLink.cloudStart(bot.id, bot.where.server)
                } else {
                    if (bot.isRunning) EngineLink.stop(bot.id) else EngineLink.start(bot.id)
                }
            },
            onOpen = { bot -> DetailActivity.open(this, bot.id, bot.where) },
            onDelete = { bot -> delete(bot) }
        )

        // The list is the whole scroll surface; the header above it is fixed.
        // No item animator: cards change colour in place, and sliding rows
        // around on a status update is noise, not information.
        binding.botList.layoutManager = LinearLayoutManager(this)
        binding.botList.adapter = adapter
        binding.botList.itemAnimator = null
        binding.botList.setHasFixedSize(true)

        binding.tabPhone.setOnClickListener { if (where != Where.PHONE) { Chrome.tick(this); setWhere(Where.PHONE) } }
        binding.tabCloud.setOnClickListener { if (where != Where.CLOUD) { Chrome.tick(this); setWhere(Where.CLOUD) } }
        binding.tabSelf.setOnClickListener { if (where != Where.SELF) { Chrome.tick(this); setWhere(Where.SELF) } }

        binding.addButton.setOnClickListener { view ->
            Chrome.press(view)
            openAddOrServers()
        }
        binding.emptyAction.setOnClickListener { view ->
            Chrome.press(view)
            openAddOrServers()
        }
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
        if (initialWhere != Where.PHONE) setWhere(initialWhere)

        // The screen must follow the engine: without collecting this state, a
        // successful save appears to leave the list empty until another action
        // happens to call render(). This also paints the saved list on launch.
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect(::render)
            }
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
            // A cross-fade rather than an instant swap: the eye reads "this
            // moved" instead of "this is a different screen", which is the
            // truth — it is the same list, filtered.
            view.animate().cancel()
            view.animate().alpha(0.72f).setDuration(Motion.QUICK / 2).withEndAction {
                view.background = getDrawable(
                    if (selected) R.drawable.bg_surface else R.drawable.bg_button_quiet
                )
                view.setTextColor(
                    ContextCompat.getColor(this, if (selected) R.color.ink else R.color.muted)
                )
                view.animate().alpha(1f).setDuration(Motion.QUICK / 2).start()
            }.start()
        }

        // Only switch to a server that can actually be addressed. Selecting
        // Mine without a saved URL keeps the person here and shows a setup state;
        // the explicit button is what opens server settings.
        if (next.isCloud) {
            val cloud = store.state.value.cloud
            if (next != Where.SELF || !cloud.selfHostUrl.isNullOrBlank()) {
                EngineLink.useServer(next.server)
            }
        }
        render(store.state.value)
    }

    /**
     * Swipe left: remove, then say so, and offer the way back.
     *
     * A delete with no undo is the same as a delete with a confirmation dialog,
     * except one of them makes you read a dialog every time you already meant it.
     * This asks after, once, with the name in it — and the undo re-creates the
     * bot from what is still in memory, so nothing is lost by swiping by mistake.
     *
     * The row leaves before the engine hears about it. Waiting for a round trip
     * to decide whether to animate is how a list ends up feeling laggy on the
     * one gesture people repeat.
     */
    private fun delete(bot: Bot) {
        Chrome.tick(this)
        if (bot.where.isCloud) EngineLink.cloudRemove(bot.id, bot.where.server) else EngineLink.remove(bot.id)
        motionSettle()
        Snack.show(
            binding.root,
            getString(R.string.deleted, bot.name),
            getString(R.string.undo)
        ) {
            if (bot.where.isCloud) {
                // Creating it again is the honest undo on a server that owns the
                // record: the same name, address and preset.
                EngineLink.cloudAdd(bot.toBundle(), bot.where.server)
            } else {
                EngineLink.add(bot.toJson())
            }
        }
    }

    /** Re-run the entrance on the rows still standing, so the list keeps its rhythm. */
    private fun motionSettle() {
        if (::adapter.isInitialized) Motion.enterList(binding.botList)
    }

    /**
     * The empty state's one button, in the order the problem has to be solved.
     *
     * On a cloud segment with no session, the first thing you need is an
     * account, so that is what opens. The account screen is a destination of its
     * own now; it used to be a card two levels into Settings, which is why
     * nobody found it.
     */
    private fun openAddOrServers() {
        val cloud = store.state.value.cloud
        when {
            where == Where.PHONE -> AddBotActivity.open(this, where)
            where == Where.SELF && cloud.selfHostUrl.isNullOrBlank() ->
                ServersActivity.openSelfHost(this)
            where == Where.CLOUD && !cloud.officialSignedIn ->
                AccountActivity.open(this, "official")
            where == Where.SELF && !cloud.selfSignedIn ->
                AccountActivity.open(this, "self")
            else -> AddBotActivity.open(this, where)
        }
    }

    private fun render(ui: BotStore.Ui) {
        val bots = ui.botsFor(where)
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
        // The dot is the only thing that moves when a bot comes up, so the
        // change is noticed without a toast, a sound or a banner.
        if (tone == R.color.live && lastTone != R.color.live) Motion.pulse(binding.headlineDot)
        lastTone = tone

        binding.notice.visibility = if (ui.notice != null) View.VISIBLE else View.GONE
        ui.notice?.let { binding.notice.text = it }

        // Animate in once per segment change, not on every status update: rows
        // that fade on a heart-rate tick are rows that look nervous.
        if (bots.isNotEmpty() && !shownFor.contains(where)) {
            shownFor += where
            binding.botList.post { Motion.enterList(binding.botList) }
        }
        adapter.submitList(bots)

        val empty = ui.ready && bots.isEmpty()
        binding.empty.visibility = if (empty) View.VISIBLE else View.GONE
        binding.botList.visibility = if (empty) View.GONE else View.VISIBLE
        // Keep all destinations reachable while signed out. Hiding the segment
        // control on the logged-out empty state trapped people on that screen.
        binding.segments.visibility = View.VISIBLE
        binding.bulkActions.visibility =
            if (!empty && where == Where.PHONE && bots.size > 1) View.VISIBLE else View.GONE

        // Each server has a real signed-out / not-configured state, not a blank
        // list that takes people somewhere unrelated. Login belongs to that
        // server; phone bots never need an account.
        val cloud = ui.cloud
        val emptyTitle = when (where) {
            Where.PHONE -> R.string.empty_title
            Where.CLOUD -> if (cloud.officialSignedIn) R.string.empty_cloud_title else R.string.official_not_signed_in_title
            Where.SELF -> when {
                cloud.selfHostUrl.isNullOrBlank() -> R.string.self_not_configured_title
                cloud.selfSignedIn -> R.string.empty_self_title
                else -> R.string.self_not_signed_in_title
            }
        }
        val emptyLine = when (where) {
            Where.PHONE -> R.string.empty_line
            Where.CLOUD -> if (cloud.officialSignedIn) R.string.empty_cloud_line else R.string.official_not_signed_in_line
            Where.SELF -> when {
                cloud.selfHostUrl.isNullOrBlank() -> R.string.self_not_configured_line
                cloud.selfSignedIn -> R.string.empty_self_line
                else -> R.string.self_not_signed_in_line
            }
        }
        val emptyAction = when (where) {
            Where.PHONE -> R.string.create_first_bot
            Where.CLOUD -> if (cloud.officialSignedIn) R.string.create_first_bot else R.string.sign_in
            Where.SELF -> when {
                cloud.selfHostUrl.isNullOrBlank() -> R.string.add_server_address
                cloud.selfSignedIn -> R.string.create_first_bot
                else -> R.string.sign_in
            }
        }
        binding.emptyTitle.setText(emptyTitle)
        binding.emptyLine.setText(emptyLine)
        binding.emptyAction.setText(emptyAction)
        val addAction = when {
            where == Where.PHONE -> R.string.new_bot
            where == Where.CLOUD && !cloud.officialSignedIn -> R.string.sign_in
            where == Where.SELF && cloud.selfHostUrl.isNullOrBlank() -> R.string.add_server_address
            where == Where.SELF && !cloud.selfSignedIn -> R.string.sign_in
            else -> R.string.new_bot
        }
        binding.addButton.contentDescription = getString(addAction)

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
        val cloud = store.state.value.cloud
        if (where.isCloud) {
            if (where != Where.SELF || !cloud.selfHostUrl.isNullOrBlank()) {
                EngineLink.useServer(where.server)
            }
        } else if (cloud.activeSignedIn) {
            EngineLink.cloudBots(cloud.activeServer)
        }
    }

    companion object {
        const val EXTRA_START_WHERE = "start_where"
    }
}
