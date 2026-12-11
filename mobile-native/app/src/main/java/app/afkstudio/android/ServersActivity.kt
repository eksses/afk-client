package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.format.DateUtils
import android.view.View
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.CloudState
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.databinding.ActivityServersBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion
import kotlinx.coroutines.launch

/**
 * Servers — the two addresses a bot can live at that are not this phone.
 *
 * One job: where the servers are. Not who you are on them. The sign-in forms
 * used to live here, sharing a screen and a title with the address fields, which
 * made both harder to find and gave "Servers" two meanings. They are on
 * [AccountActivity] now, and each card has one row that says who is signed in and
 * opens it.
 *
 * The official address is shown as text, never as a field. It is published in
 * [`defaults.json`](../defaults.json), it is the same for everybody, and it is
 * refreshed on a schedule: a field for it would only be a way to break the app in
 * a way that looks like the app's fault.
 */
class ServersActivity : AppCompatActivity() {

    private lateinit var binding: ActivityServersBinding
    private val store: BotStore by viewModels()

    /** Which card the app should open focused: "self" from onboarding, or null. */
    private var focus: String? = null

    /** The field is a field, so track whether what it holds came from the engine. */
    private var selfUrlEdited = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityServersBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        focus = intent.getStringExtra(EXTRA_FOCUS)

        binding.back.setOnClickListener { finish() }

        // Checking the published address is a deliberate act: a tap on the line
        // that says when it was last checked, not something in a menu.
        binding.officialFresh.setOnClickListener {
            Chrome.tick(this)
            EngineLink.refreshDefaults()
            binding.officialFresh.setText(R.string.cloud_tap_to_check)
        }

        binding.officialAccount.setOnClickListener {
            Chrome.tick(this)
            AccountActivity.open(this, "official")
        }

        binding.selfUrl.doAfterTextChanged { selfUrlEdited = true }
        binding.selfSave.setOnClickListener {
            val url = binding.selfUrl.text?.toString()?.trim().orEmpty()
            if (url.isEmpty()) {
                binding.selfUrl.requestFocus()
                return@setOnClickListener
            }
            Chrome.press(binding.selfSave)
            EngineLink.setSelfHost(url)
            // The keyboard was only there to type an address; take it away.
            Chrome.hideKeyboard(this)
        }

        binding.selfAccount.setOnClickListener {
            if (store.state.value.cloud.selfHostUrl.isNullOrBlank()) {
                // Nothing to sign in to yet: the address is the first step, and
                // the field is right above this row.
                Chrome.tick(this)
                binding.selfUrl.requestFocus()
                return@setOnClickListener
            }
            Chrome.tick(this)
            AccountActivity.open(this, "self")
        }

        binding.selfHelp.setOnClickListener {
            Chrome.tick(this)
            val link = store.state.value.defaults.links["selfHost"]
                ?: "https://github.com/eksses/afk-client/blob/main/docs/SELF-HOSTING.md"
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link))) }
        }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect(::render)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        EngineLink.hello()
        val cloud = store.state.value.cloud
        if (cloud.officialSignedIn && !cloud.officialUrl.isNullOrBlank()) {
            EngineLink.cloudBots("official")
        }
        if (cloud.selfSignedIn && !cloud.selfHostUrl.isNullOrBlank()) {
            EngineLink.cloudBots("self")
        }
        if (focus == "self") {
            binding.selfUrl.requestFocus()
            Chrome.showKeyboard(this, binding.selfUrl)
            focus = null
        }
        Motion.enter(binding.officialCard, from = 8f)
    }

    private fun render(ui: BotStore.Ui) {
        val cloud: CloudState = ui.cloud

        // --- the published server ------------------------------------------
        val official = cloud.officialUrl ?: ui.defaults.cloudUrl
        binding.officialUrl.text = official ?: getString(R.string.cloud_tap_to_check)
        binding.officialBadge.visibility =
            if (cloud.activeServer == "official") View.VISIBLE else View.GONE
        binding.officialSource.setText(
            if (ui.defaults.fetchedFromRepo) R.string.official_server_source else R.string.cloud_shipped
        )
        binding.officialFresh.setText(freshness(ui.defaults.checkedAt))

        // One row that answers "am I signed in here?" without opening anything.
        binding.officialAccountTitle.setText(
            if (cloud.officialSignedIn) R.string.account else R.string.sign_in
        )
        binding.officialAccountLine.text = when {
            cloud.officialSignedIn -> getString(R.string.account_line_signed_in, cloud.email ?: "")
            else -> getString(R.string.account_line_signed_out)
        }

        // --- the person's own server ---------------------------------------
        val self = cloud.selfHostUrl
        if (!selfUrlEdited && binding.selfUrl.text?.toString() != self.orEmpty()) {
            // Only write into the field when it has not been touched: overwriting
            // what somebody is halfway through typing is the classic form bug.
            binding.selfUrl.setText(self.orEmpty())
        }
        binding.selfBadge.visibility = if (cloud.activeServer == "self") View.VISIBLE else View.GONE
        binding.selfSave.setText(if (self.isNullOrEmpty()) R.string.my_server_add else R.string.update_address)

        val ready = !self.isNullOrEmpty()
        binding.selfAccount.isEnabled = true
        binding.selfAccount.alpha = if (ready) 1f else 0.75f
        binding.selfAccountTitle.setText(
            when {
                !ready -> R.string.add_address
                cloud.selfSignedIn -> R.string.account
                else -> R.string.sign_in
            }
        )
        binding.selfAccountLine.text = when {
            !ready -> getString(R.string.account_line_no_address)
            cloud.selfSignedIn -> getString(R.string.account_line_signed_in, cloud.selfEmail ?: "")
            else -> getString(R.string.account_line_signed_out)
        }
    }

    /**
     * "Checked just now", or "4 hours ago". A relative time is the useful one:
     * the question is whether the address is current, not what year it is.
     */
    private fun freshness(stamp: String?): CharSequence {
        val at = stamp?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() }
        if (at == null) return getString(R.string.cloud_checked_last)
        val relative = DateUtils.getRelativeTimeSpanString(
            at,
            System.currentTimeMillis(),
            DateUtils.MINUTE_IN_MILLIS
        )
        return getString(R.string.official_server_cached, relative)
    }

    companion object {
        const val EXTRA_FOCUS = "focus"

        /** Open with the person's own server ready to edit. */
        fun openSelfHost(context: Context) {
            context.startActivity(
                Intent(context, ServersActivity::class.java).putExtra(EXTRA_FOCUS, "self")
            )
        }
    }
}
