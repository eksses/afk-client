package app.afkstudio.android

import android.content.Intent
import android.os.Bundle
import android.text.format.DateUtils
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Power
import app.afkstudio.android.databinding.ActivitySettingsBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Settings — what the app is allowed to do, who you are, and where it is
 * configured from.
 *
 * The order is the order people arrive in. The two Android permissions come
 * first because they are the only rows here that change whether a bot survives
 * the night; everything after them is identity and information.
 *
 * There is no login form on this screen any more. The account has a screen of
 * its own ([AccountActivity]) and this is just the row that opens it, carrying
 * enough state to answer "am I signed in?" at a glance. That was the specific
 * thing wrong with the old page: a login you had to already know about, two
 * levels into a settings screen, under a heading about servers.
 */
class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding
    private val store: BotStore by viewModels()

    /** The pending "did the check answer?" timeout, so two taps cannot race. */
    private var checkJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        binding.back.setOnClickListener { finish() }
        binding.batteryButton.setOnClickListener {
            Chrome.tick(this)
            Power.openBatterySettings(this)
        }
        binding.notificationButton.setOnClickListener {
            Chrome.tick(this)
            Power.openNotificationSettings(this)
        }
        binding.accountRow.setOnClickListener {
            Chrome.tick(this)
            // The server the person is most likely to mean: the one in use.
            val server = store.state.value.cloud.activeServer
            AccountActivity.open(this, server)
        }
        binding.serversRow.setOnClickListener {
            Chrome.tick(this)
            startActivity(Intent(this, ServersActivity::class.java))
        }
        binding.configRow.setOnClickListener { checkConfig() }

        binding.startOnBoot.isChecked = Bots.startOnBoot(this)
        binding.startOnBoot.setOnCheckedChangeListener { _, checked ->
            Bots.setStartOnBoot(this, checked)
            Chrome.tick(this)
        }

        binding.version.text = getString(R.string.version_line, BuildConfig.VERSION_NAME)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect(::render)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshSystemRows()
        // Rows that describe another screen can be stale if it changed behind
        // this one, so ask the engine rather than trusting the last event.
        EngineLink.hello()
        Motion.enter(binding.accountRow, from = 6f)
    }

    /** Battery and notification rows: quiet when true, "Fix" when not. */
    private fun refreshSystemRows() {
        val unrestricted = Power.unrestricted(this)
        binding.batteryLine.setText(if (unrestricted) R.string.battery_ok else R.string.battery_hint)
        binding.batteryButton.visibility = if (unrestricted) View.GONE else View.VISIBLE
        binding.batteryIcon.imageTintList = tint(if (unrestricted) R.color.live else R.color.wait)

        val notifications = Power.notificationsAllowed(this)
        binding.notificationLine.setText(if (notifications) R.string.notifications_ok else R.string.notifications_hint)
        binding.notificationButton.visibility = if (notifications) View.GONE else View.VISIBLE
        binding.notificationIcon.imageTintList = tint(if (notifications) R.color.live else R.color.wait)
    }

    private fun tint(color: Int) = ContextCompat.getColorStateList(this, color)

    /**
     * Read the published file again, now.
     *
     * This is the visible half of "the app is configured from a repository": the
     * row names the file, says when it was last read and how often it will be
     * read again, and Check is the manual override. The outcome replaces the same
     * line, so the answer is where the question was rather than in a toast.
     *
     * The engine answers with a `defaults` event when it succeeds and stays quiet
     * when it cannot reach the repository, so the timeout is the failure path
     * rather than a guess at the latency.
     */
    private fun checkConfig() {
        if (!binding.configCheck.isEnabled) return
        Chrome.press(binding.configRow)
        binding.configCheck.isEnabled = false
        binding.configCheck.setText(R.string.config_checking)
        binding.configProgress.visibility = View.VISIBLE
        Motion.fill(binding.configProgress, 0.6f)

        checkJob?.cancel()
        checkJob = lifecycleScope.launch {
            delay(6_000)
            finishCheck(getString(R.string.config_failed))
        }
        EngineLink.refreshDefaults()
    }

    private fun finishCheck(message: CharSequence) {
        checkJob?.cancel()
        binding.configCheck.isEnabled = true
        binding.configCheck.setText(R.string.check_now)
        binding.configLine.text = message
        binding.configProgress.visibility = View.INVISIBLE
        Motion.fill(binding.configProgress, 0f)
    }

    private fun render(ui: BotStore.Ui) {
        val cloud = ui.cloud
        val defaults = ui.defaults

        // --- account -------------------------------------------------------
        val signedIn = cloud.officialSignedIn || cloud.selfSignedIn
        binding.accountTitle.setText(
            if (signedIn) R.string.account else R.string.sign_in
        )
        binding.accountLine.text = when {
            cloud.officialSignedIn && cloud.selfSignedIn ->
                getString(R.string.account_on_both, cloud.email ?: "", cloud.selfEmail ?: "")
            cloud.officialSignedIn -> getString(R.string.account_on_official, cloud.email ?: "")
            cloud.selfSignedIn -> getString(R.string.account_on_self, cloud.selfEmail ?: "")
            else -> getString(R.string.account_signed_out)
        }

        // --- servers -------------------------------------------------------
        binding.serversLine.text = when {
            cloud.selfHostUrl != null -> getString(R.string.servers_line_both)
            else -> getString(R.string.servers_line_official)
        }

        // --- config --------------------------------------------------------
        val lastRead = defaults.checkedAt?.let { relative(it) }
        if (binding.configCheck.isEnabled) {
            binding.configLine.text = if (lastRead == null) {
                getString(R.string.config_never)
            } else {
                getString(R.string.config_line, lastRead, defaults.refreshHours.config)
            }
        }
        // A read that just happened cancels the timeout that was waiting to call
        // it a failure, and says so in the same line.
        if (defaults.fetchedFromRepo && !binding.configCheck.isEnabled) {
            finishCheck(getString(R.string.config_checked))
        }
    }

    /** "4 hours ago", "just now": the same wording the servers screen uses. */
    private fun relative(stamp: String): String {
        val at = runCatching { java.time.Instant.parse(stamp).toEpochMilli() }.getOrNull()
            ?: return getString(R.string.config_never)
        return DateUtils.getRelativeTimeSpanString(
            at,
            System.currentTimeMillis(),
            DateUtils.MINUTE_IN_MILLIS
        ).toString().lowercase()
    }
}
