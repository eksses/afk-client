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
import kotlinx.coroutines.launch

/**
 * Servers: the two places a bot can live that are not this phone.
 *
 * The screen exists because "where does the cloud address come from?" is a fair
 * question and the answer should not be a mystery. The official card shows the
 * address, says it is published in this repository, and shows when it was last
 * checked. It is not editable, and the card says why: a mistyped address would
 * look exactly like the app being broken.
 *
 * The second card is the person's own server, and it is deliberately the same
 * shape as the first — an address and an account — because that is all the
 * difference there is.
 */
class ServersActivity : AppCompatActivity() {

    private lateinit var binding: ActivityServersBinding
    private val store: BotStore by viewModels()

    /** Which card the app should open scrolled to and focused. */
    private var focus: String? = null

    /** Whether the official card is in "create account" mode rather than "sign in". */
    private var signingUp = false
    private var selfUrlEdited = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityServersBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        focus = intent.getStringExtra(EXTRA_FOCUS)

        binding.back.setOnClickListener { finish() }

        // Official: one form, two modes. The extra field for a name is the only
        // difference, and it stays hidden until it is needed.
        binding.officialPrimary.setOnClickListener { submitOfficial() }
        binding.officialToggle.setOnClickListener { toggleMode() }
        binding.officialSignOut.setOnClickListener {
            Chrome.tick(this)
            EngineLink.signOut("official")
            binding.officialPassword.setText("")
        }
        binding.officialPassword.setOnEditorActionListener { _, action, _ ->
            if (action == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) {
                submitOfficial()
                true
            } else {
                false
            }
        }

        // Checking the address is a deliberate act, so it is a tap on the line
        // that says when it was last checked, not something hidden in a menu.
        binding.officialFresh.setOnClickListener {
            Chrome.tick(this)
            EngineLink.refreshDefaults()
            binding.officialFresh.setText(R.string.cloud_tap_to_check)
        }

        // Own server: save the address, then sign in to it.
        binding.selfUrl.doAfterTextChanged { selfUrlEdited = true }
        binding.selfSave.setOnClickListener {
            val url = binding.selfUrl.text?.toString()?.trim().orEmpty()
            if (url.isNotEmpty()) {
                Chrome.tick(this)
                EngineLink.setSelfHost(url)
            }
        }
        binding.selfPrimary.setOnClickListener { submitSelf() }
        binding.selfPassword.setOnEditorActionListener { _, action, _ ->
            if (action == android.view.inputmethod.EditorInfo.IME_ACTION_DONE) {
                submitSelf()
                true
            } else {
                false
            }
        }
        binding.selfSignOut.setOnClickListener {
            Chrome.tick(this)
            EngineLink.signOut("self")
        }

        // Where to get one, and the exact command, in the README.
        binding.selfHelp.setOnClickListener {
            val link = store.state.value.defaults.links["selfHost"]
                ?: "https://github.com/eksses/afk-client#self-hosting"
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
        EngineLink.cloudBots()
        if (focus == "self") {
            binding.selfUrl.requestFocus()
        }
    }

    private fun toggleMode() {
        signingUp = !signingUp
        binding.officialName.visibility = if (signingUp) View.VISIBLE else View.GONE
        binding.officialPrimary.setText(if (signingUp) R.string.create_account else R.string.sign_in)
        binding.officialToggle.setText(
            if (signingUp) R.string.sign_in_instead else R.string.sign_up_instead
        )
        if (signingUp) binding.officialName.requestFocus()
        Chrome.tick(this)
    }

    private fun submitOfficial() {
        val email = binding.officialEmail.text?.toString()?.trim().orEmpty()
        val password = binding.officialPassword.text?.toString().orEmpty()
        val name = binding.officialName.text?.toString()?.trim().orEmpty()
        if (email.isEmpty() || (signingUp && password.length < 8) || (!signingUp && password.isEmpty())) {
            val target = if (email.isEmpty()) binding.officialEmail else binding.officialPassword
            target.requestFocus()
            binding.officialSource.setText(R.string.err_signup_fields)
            return
        }
        Chrome.tick(this)
        if (signingUp) {
            EngineLink.signUp("official", email, password, name.ifEmpty { email.substringBefore('@') })
        } else {
            EngineLink.signIn("official", email, password)
        }
        binding.officialPassword.setText("")
    }

    private fun submitSelf() {
        val url = binding.selfUrl.text?.toString()?.trim().orEmpty()
        val email = binding.selfEmail.text?.toString()?.trim().orEmpty()
        val password = binding.selfPassword.text?.toString().orEmpty()
        if (url.isEmpty()) {
            binding.selfUrl.requestFocus()
            return
        }
        if (email.isEmpty() || password.isEmpty()) {
            (if (email.isEmpty()) binding.selfEmail else binding.selfPassword).requestFocus()
            return
        }
        Chrome.tick(this)
        // Save first: the sign-in goes to whichever address is stored.
        EngineLink.setSelfHost(url)
        EngineLink.signIn("self", email, password)
        binding.selfPassword.setText("")
    }

    private fun render(ui: BotStore.Ui) {
        val cloud: CloudState = ui.cloud

        // --- official ------------------------------------------------------
        val official = cloud.officialUrl ?: ui.defaults.cloudUrl
        binding.officialUrl.text = official ?: getString(R.string.cloud_tap_to_check)
        binding.officialBadge.visibility =
            if (cloud.activeServer == "official") View.VISIBLE else View.GONE

        // Where the address came from, honestly: the engine says whether the
        // last read was a fetch or the copy on disk.
        binding.officialSource.setText(
            if (ui.defaults.fetchedFromRepo) R.string.official_server_source else R.string.cloud_shipped
        )
        binding.officialFresh.setText(freshness(ui.defaults.checkedAt, ui.defaults.fetchedFromRepo))

        binding.officialSignedOut.visibility = if (cloud.officialSignedIn) View.GONE else View.VISIBLE
        binding.officialSignedIn.visibility = if (cloud.officialSignedIn) View.VISIBLE else View.GONE
        binding.officialAs.text = getString(R.string.signed_in_as, cloud.email ?: official.orEmpty())

        // --- own server ----------------------------------------------------
        val self = cloud.selfHostUrl
        if (!selfUrlEdited && binding.selfUrl.text?.toString() != self.orEmpty()) {
            binding.selfUrl.setText(self.orEmpty())
        }
        binding.selfBadge.visibility = if (cloud.activeServer == "self") View.VISIBLE else View.GONE
        binding.selfSave.setText(if (self.isNullOrEmpty()) R.string.my_server_add else R.string.my_server_change)

        // Signing in to a server that has no address is not a thing to offer.
        val selfReady = !self.isNullOrEmpty()
        binding.selfPrimary.isEnabled = selfReady
        binding.selfPrimary.alpha = if (selfReady) 1f else 0.4f
        listOf(binding.selfEmail, binding.selfPassword).forEach {
            it.isEnabled = selfReady
        }

        binding.selfSignedIn.visibility = if (cloud.selfSignedIn) View.VISIBLE else View.GONE
        binding.selfAs.text = getString(R.string.signed_in_as, cloud.selfEmail ?: "")

        // Once signed in, the form is noise: who it is and a way out is enough.
        val showSelfForm = !cloud.selfSignedIn
        binding.selfEmail.visibility = if (showSelfForm) View.VISIBLE else View.GONE
        binding.selfPassword.visibility = if (showSelfForm) View.VISIBLE else View.GONE
        binding.selfPrimary.visibility = if (showSelfForm) View.VISIBLE else View.GONE
    }

    /**
     * "Checked just now", or "checked 4 hours ago". A relative time is more
     * useful than a timestamp: what the person wants to know is whether the
     * address is current, not what year it is.
     */
    private fun freshness(stamp: String?, fetched: Boolean): CharSequence {
        if (stamp.isNullOrEmpty()) {
            return getString(if (fetched) R.string.official_server_fresh else R.string.cloud_checked_last)
        }
        val at = runCatching { java.time.Instant.parse(stamp).toEpochMilli() }.getOrNull()
            ?: return getString(R.string.cloud_checked_last)
        val relative = DateUtils.getRelativeTimeSpanString(
            at,
            System.currentTimeMillis(),
            DateUtils.MINUTE_IN_MILLIS
        )
        return if (fetched) {
            getString(R.string.official_server_fresh)
        } else {
            getString(R.string.official_server_cached, relative)
        }
    }

    companion object {
        const val EXTRA_FOCUS = "focus"

        /** Open the screen with the person's own server ready to edit. */
        fun openSelfHost(context: Context) {
            context.startActivity(
                Intent(context, ServersActivity::class.java).putExtra(EXTRA_FOCUS, "self")
            )
        }
    }
}
