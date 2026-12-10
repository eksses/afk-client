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
import kotlinx.coroutines.launch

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
    private val store: BotStore by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        binding.back.setOnClickListener { finish() }
        binding.batteryButton.setOnClickListener { Power.openBatterySettings(this) }
        binding.notificationButton.setOnClickListener { Power.openNotificationSettings(this) }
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

    private fun render(ui: BotStore.Ui) {
        // One line that answers "am I connected anywhere?" without opening it.
        val cloud = ui.cloud
        val parts = buildList {
            if (cloud.officialSignedIn) add(getString(R.string.official_server))
            if (cloud.selfSignedIn) add(getString(R.string.my_server))
        }
        binding.serversLine.text = when {
            parts.isEmpty() -> getString(R.string.empty_cloud_signin_line)
            else -> getString(R.string.signed_in_as, parts.joinToString(", "))
        }
    }
}
