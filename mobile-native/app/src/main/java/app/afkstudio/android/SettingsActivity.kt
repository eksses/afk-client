package app.afkstudio.android

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Power
import app.afkstudio.android.databinding.ActivitySettingsBinding
import app.afkstudio.android.ui.Chrome
import kotlinx.coroutines.launch

/**
 * The three questions people actually have, as rows.
 *
 * A row that is already true is quiet: an icon, its name, and a sentence that
 * says it is fine. A row that needs a decision says so in one word next to it —
 * "Fix" — and tapping it goes straight to the one Android screen that resolves
 * it. No paragraph, no warning colour on something harmless.
 *
 * The cloud address is read from this repository. That is why it is here and not
 * baked into the build: the server can move without anyone downloading an app
 * again, and the row says where the value came from so it is not a mystery.
 */
class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding
    private val store: BotStore by viewModels()
    private var urlEdited = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        binding.back.setOnClickListener { finish() }
        binding.batteryButton.setOnClickListener { Power.openBatterySettings(this) }
        binding.notificationButton.setOnClickListener { Power.openNotificationSettings(this) }

        binding.startOnBoot.isChecked = Bots.startOnBoot(this)
        binding.startOnBoot.setOnCheckedChangeListener { _, checked ->
            Bots.setStartOnBoot(this, checked)
            Chrome.tick(this)
        }

        binding.cloudUrl.doAfterTextChanged { urlEdited = true }
        binding.signIn.setOnClickListener { signIn() }
        binding.signOut.setOnClickListener {
            EngineLink.signOut()
            binding.password.setText("")
        }
        binding.selfHost.setOnClickListener {
            val link = store.state.value.defaults.links["selfHost"] ?: return@setOnClickListener
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }
        }

        // A long press on the address re-reads it from GitHub: the quiet way to
        // pick up a move without waiting for the next launch.
        binding.cloudUrl.setOnLongClickListener {
            EngineLink.refreshDefaults()
            binding.cloudUpdated.setText(R.string.cloud_tap_to_check)
            Chrome.tick(this)
            true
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
        EngineLink.hello()
        EngineLink.cloudBots()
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

    private fun render(ui: BotStore.Ui) {
        val published = ui.cloud.url ?: ui.defaults.cloudUrl
        if (!urlEdited && binding.cloudUrl.text?.toString() != published) {
            binding.cloudUrl.setText(published.orEmpty())
        }

        // Where the address came from, in one line. "Checked against GitHub" is a
        // promise; the engine tells us whether it actually was fetched or read
        // from the copy on disk.
        binding.cloudSource.setText(if (ui.defaults.fetchedFromRepo) R.string.cloud_from_repo else R.string.cloud_shipped)
        binding.cloudSource.visibility = if (published.isNullOrEmpty()) View.GONE else View.VISIBLE
        binding.cloudUpdated.setText(
            if (ui.defaults.fetchedFromRepo) R.string.cloud_checked_now else R.string.cloud_checked_last
        )

        val signedIn = ui.cloud.signedIn
        binding.signedOut.visibility = if (signedIn) View.GONE else View.VISIBLE
        binding.signedIn.visibility = if (signedIn) View.VISIBLE else View.GONE
        binding.signedInAs.text = ui.cloud.email ?: ui.cloud.url.orEmpty()
    }

    private fun signIn() {
        val url = binding.cloudUrl.text?.toString()?.trim().orEmpty()
        val email = binding.email.text?.toString()?.trim().orEmpty()
        val password = binding.password.text?.toString().orEmpty()
        if (email.isEmpty() || password.isEmpty()) {
            binding.email.requestFocus()
            return
        }
        // An empty address is fine: the engine falls back to the published one.
        binding.signIn.isEnabled = false
        binding.signIn.setText(R.string.signing_in)
        EngineLink.signIn(url, email, password)
        // The engine answers with an error event if this fails, and the notice
        // on the list screen says why. The button comes back either way.
        binding.signIn.postDelayed({
            binding.signIn.isEnabled = true
            binding.signIn.setText(R.string.sign_in)
        }, 4000)
    }
}
