package app.afkstudio.android

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Power
import app.afkstudio.android.databinding.ActivitySettingsBinding
import app.afkstudio.android.ui.Chrome
import androidx.core.widget.doAfterTextChanged
import kotlinx.coroutines.launch

/**
 * The three questions people actually have: is it allowed to stay awake, where
 * does the cloud address come from, and what is stored here.
 *
 * The address row is the one this app is built around: it is read from the
 * repository, so the server can move without a new download.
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
        }

        binding.cloudUrl.doAfterTextChanged { urlEdited = true }
        binding.signIn.setOnClickListener { signIn() }
        binding.signOut.setOnClickListener {
            EngineLink.signOut()
            binding.password.setText("")
        }
        binding.selfHost.setOnClickListener {
            val link = store.state.value.defaults.links["selfHost"] ?: return@setOnClickListener
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link)))
        }

        // A fresh look at the published address, without a restart.
        binding.cloudUrl.setOnLongClickListener {
            EngineLink.refreshDefaults()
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
        refreshSystemState()
        EngineLink.hello()
        EngineLink.cloudBots()
    }

    private fun refreshSystemState() {
        val unrestricted = Power.unrestricted(this)
        binding.batteryLine.setText(if (unrestricted) R.string.stay_awake_on else R.string.stay_awake_off)
        binding.batteryButton.visibility = if (unrestricted) View.GONE else View.VISIBLE

        val notifications = Power.notificationsAllowed(this)
        binding.notificationLine.setText(
            if (notifications) R.string.notifications_on else R.string.notifications_off
        )
        binding.notificationButton.visibility = if (notifications) View.GONE else View.VISIBLE
    }

    private fun render(ui: BotStore.Ui) {
        val shown = ui.cloud.url ?: ui.defaults.cloudUrl
        if (!urlEdited && binding.cloudUrl.text?.toString() != shown) {
            binding.cloudUrl.setText(shown.orEmpty())
        }
        binding.cloudIntro.text = ui.defaults.cloudLabel?.let { getString(R.string.cloud_intro) }
            ?: getString(R.string.cloud_intro)
        binding.cloudSource.setText(
            if (ui.defaults.fetchedFromRepo) R.string.cloud_from_repo else R.string.cloud_shipped
        )
        binding.cloudSource.visibility = if (shown.isNullOrEmpty()) View.GONE else View.VISIBLE

        binding.signedOut.visibility = if (ui.cloud.signedIn) View.GONE else View.VISIBLE
        binding.signedIn.visibility = if (ui.cloud.signedIn) View.VISIBLE else View.GONE
        binding.signedInAs.text = ui.cloud.email ?: ui.cloud.url.orEmpty()
    }

    private fun signIn() {
        val url = binding.cloudUrl.text?.toString()?.trim().orEmpty()
        val email = binding.email.text?.toString()?.trim().orEmpty()
        val password = binding.password.text?.toString().orEmpty()
        if (url.isEmpty() || email.isEmpty() || password.isEmpty()) return
        binding.signIn.isEnabled = false
        binding.signIn.text = getString(R.string.signing_in)
        EngineLink.signIn(url, email, password)
        // The engine answers with an error event if this fails, and the notice
        // on the list screen says why.
        binding.signIn.postDelayed({
            binding.signIn.isEnabled = true
            binding.signIn.setText(R.string.sign_in)
        }, 4000)
    }
}
