package app.afkstudio.android

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.Power
import app.afkstudio.android.databinding.ActivitySettingsBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.ui.Motion
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import android.text.format.DateUtils

/**
 * Settings: the two decisions Android makes for you, and a way into servers.
 *
 * Deliberately short. There is no "cloud address" field here any more: servers
 * have their own screen, because the official one is published and read-only and
 * a field for it was an invitation to break the app.
 *
 * A row that is already true is quiet: an icon, its name, a sentence that says it
 * is fine. A row that needs a decision says so in one word next to it — "Fix" —
 * and tapping it goes straight to the one Android screen that resolves it.
 */
class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding

    /** The pending "did the check answer?" timeout, so two taps cannot race. */
    private var checkJob: kotlinx.coroutines.Job? = null
    private val store: BotStore by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        binding.back.setOnClickListener { finish() }
        binding.batteryButton.setOnClickListener { Power.openBatterySettings(this) }
        binding.notificationButton.setOnClickListener { Power.openNotificationSettings(this) }
        binding.configRow.setOnClickListener { checkConfig() }

        binding.serversRow.setOnClickListener {
            Chrome.tick(this)
            startActivity(Intent(this, ServersActivity::class.java))
        }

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
        Motion.enter(binding.configRow, from = 10f)
        refreshSystemRows()
        app.afkstudio.android.bot.EngineLink.hello()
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
     * row says which file, when it was last read, and how often it is read; the
     * Check button is the manual override. It reports the outcome in the same
     * line rather than a toast, so the answer is where the question was.
     *
     * The progress bar is determinate because the request has a timeout: it
     * fills on a short schedule and is removed when the answer arrives. Nothing
     * spins.
     */
    private fun checkConfig() {
        Chrome.tick(this)
        binding.configCheck.isEnabled = false
        binding.configCheck.setText(R.string.config_checking)
        val done = { message: Int ->
            checkJob?.cancel()
            binding.configCheck.isEnabled = true
            binding.configCheck.setText(R.string.check_now)
            binding.configLine.setText(message)
            Motion.fill(binding.configProgress, 0f)
        }
        Motion.fill(binding.configProgress, 0.45f)
        // The engine answers with a 'defaults' event when it succeeds; if it
        // cannot reach the repository it stays silent and keeps the last copy.
        // So the timeout is the failure path, not a guess at the latency.
        checkJob?.cancel()
        checkJob = lifecycleScope.launch {
            delay(6_000)
            if (binding.configCheck.isEnabled) return@launch
            done(R.string.config_failed)
        }
        EngineLink.refreshDefaults()
    }

    private fun render(ui: BotStore.Ui) {
        val defaults = ui.defaults
        val lastRead = defaults.checkedAt?.let { relative(it) }
        binding.configLine.text = if (lastRead == null) {
            getString(R.string.config_never)
        } else {
            getString(R.string.config_line, lastRead, defaults.refreshHours.config)
        }
        // One line that answers "am I connected anywhere?" without opening it.
        val cloud = ui.cloud
        val parts = buildList {
            if (cloud.officialSignedIn) add(getString(R.string.official_server))
            if (cloud.selfSignedIn) add(getString(R.string.my_server))
        }
        // A read that just happened replaces "last read" with the outcome, and
        // cancels the timeout that was waiting to call it a failure.
        if (defaults.fetchedFromRepo && !binding.configCheck.isEnabled) {
            checkJob?.cancel()
            binding.configCheck.isEnabled = true
            binding.configCheck.setText(R.string.check_now)
            binding.configLine.text = getString(R.string.config_checked)
            Motion.fill(binding.configProgress, 0f)
        }
        binding.serversLine.text = when {
            parts.isEmpty() -> getString(R.string.empty_cloud_signin_line)
            else -> getString(R.string.signed_in_as, parts.joinToString(", "))
        }
    }

    /** "4 hours ago", "just now": the same wording the servers screen uses. */
    private fun relative(stamp: String): String {
        val at = runCatching { java.time.Instant.parse(stamp).toEpochMilli() }.getOrNull()
        return if (at == null) {
            "recently"
        } else {
            DateUtils.getRelativeTimeSpanString(at, System.currentTimeMillis(), DateUtils.MINUTE_IN_MILLIS)
                .toString().lowercase()
        }
    }
}
