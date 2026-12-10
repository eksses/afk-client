package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.inputmethod.EditorInfo
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.CloudState
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.databinding.ActivityAccountBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Account — sign in, create an account, or see who you are.
 *
 * This screen exists because the sign-in used to be a card inside a card inside
 * Settings, which is not where anyone looks for a login. It is a top-level
 * destination now, reached from Settings and from any screen that needs an
 * account, and it takes one parameter: which server.
 *
 * One form, two intents. Signing in and creating an account differ by a name
 * field and one word on the button, so they are the same screen with a toggle
 * rather than two screens that drift apart. The field order follows the way the
 * server validates them (name, then email, then password), and the button knows
 * what it will do before it is pressed.
 *
 * What went wrong is never a generic sentence: the engine forwards the server's
 * own wording ("That email and password do not match.", "New accounts are closed
 * on this server.") and it lands under the button, where the thumb already is.
 */
class AccountActivity : AppCompatActivity() {

    private lateinit var binding: ActivityAccountBinding
    private val store: BotStore by viewModels()

    /** Which server this form signs in to: "official" or "self". */
    private var server = "official"

    /** Creating rather than signing in. */
    private var signingUp = false

    /** Whether the password is readable. */
    private var revealed = false

    /** The pending "did the server answer?" timeout, so submissions cannot race. */
    private var pending: Job? = null

    /** What the server said about itself, once it has been asked. */
    private var info: Map<String, Any?>? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityAccountBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        server = intent.getStringExtra(EXTRA_SERVER)?.takeIf { it == "self" } ?: "official"

        binding.back.setOnClickListener { finish() }
        binding.toggle.setOnClickListener {
            signingUp = !signingUp
            Chrome.tick(this)
            paintMode()
        }
        binding.reveal.setOnClickListener {
            revealed = !revealed
            Chrome.tick(this)
            paintReveal()
        }
        binding.submit.setOnClickListener { submit() }
        binding.signOut.setOnClickListener {
            Chrome.tick(this)
            EngineLink.signOut(server)
            store.clearProblem()
        }
        binding.password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) {
                submit()
                true
            } else {
                false
            }
        }
        binding.email.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_NEXT) {
                binding.password.requestFocus()
                true
            } else {
                false
            }
        }

        // Typing again is the answer to a complaint, so the complaint goes away
        // as soon as they do. It comes back if the server refuses again.
        listOf(binding.email, binding.password, binding.name).forEach { field ->
            field.doAfterTextChanged {
                if (binding.error.visibility == View.VISIBLE) binding.error.visibility = View.GONE
            }
        }

        paintMode()
        paintReveal()

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect(::render)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        EngineLink.hello()
        // Ask the server what it allows before anyone types. A server with
        // signups closed should not offer a "create an account" button that
        // fails; one that could not be reached keeps the button, because being
        // wrong in that direction locks nobody out of an account they have.
        EngineLink.serverInfo(server)
    }

    // ---------------------------------------------------------------- mode

    /** Sign in or create: the only difference is a field and three words. */
    private fun paintMode() {
        val canSignUp = info?.get("allowSignups") as? Boolean ?: true
        if (signingUp && !canSignUp) signingUp = false

        binding.name.visibility = if (signingUp) View.VISIBLE else View.GONE
        binding.title.setText(if (signingUp) R.string.sign_up_title else R.string.sign_in_title)
        binding.line.setText(if (signingUp) R.string.sign_up_line else R.string.sign_in_line)
        binding.submit.setText(if (signingUp) R.string.create_account else R.string.sign_in)
        binding.toggle.setText(if (signingUp) R.string.have_one else R.string.create_one)
        // A closed server says so instead of offering the toggle and failing.
        binding.toggle.visibility = if (canSignUp || signingUp) View.VISIBLE else View.GONE
        binding.hint.visibility = if (signingUp) View.VISIBLE else View.INVISIBLE
        if (signingUp) binding.name.requestFocus()
    }

    private fun paintReveal() {
        binding.password.inputType = if (revealed) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        } else {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        binding.password.setSelection(binding.password.text?.length ?: 0)
        binding.reveal.setText(if (revealed) R.string.hide else R.string.show)
    }

    // ------------------------------------------------------------- submit

    private fun submit() {
        val email = binding.email.text?.toString()?.trim().orEmpty()
        val password = binding.password.text?.toString().orEmpty()
        val name = binding.name.text?.toString()?.trim().orEmpty()

        // Validate the way the server will, so a round trip is not spent on an
        // empty field. Same words on both sides.
        if (email.isEmpty()) return fail(getString(R.string.err_email_empty), binding.email)
        if (password.isEmpty()) return fail(getString(R.string.err_password_empty), binding.password)
        if (signingUp && password.length < 8) {
            return fail(getString(R.string.err_password_short), binding.password)
        }

        Chrome.press(binding.submit)
        binding.error.visibility = View.GONE
        waiting(true)
        store.clearProblem()

        if (signingUp) {
            EngineLink.signUp(server, email, password, name.ifEmpty { email.substringBefore('@') })
        } else {
            EngineLink.signIn(server, email, password)
        }

        // The engine answers with a `problem` event when refused, and with new
        // cloud state when it works. Either one cancels this timeout; if neither
        // arrives, the server did not answer and that is worth saying too.
        pending?.cancel()
        pending = lifecycleScope.launch {
            delay(if (signingUp) 12_000 else 10_000)
            waiting(false)
            showError(getString(R.string.err_no_answer))
        }
    }

    private fun fail(message: String, field: View) {
        Chrome.tick(this)
        showError(message)
        field.requestFocus()
    }

    private fun showError(message: String) {
        binding.error.text = message
        binding.error.visibility = View.VISIBLE
        Motion.enter(binding.error, from = 4f)
    }

    private fun waiting(running: Boolean) {
        binding.submit.isEnabled = !running
        binding.progress.visibility = if (running) View.VISIBLE else View.INVISIBLE
        binding.submit.setText(
            when {
                running && signingUp -> R.string.creating
                running -> R.string.signing_in
                signingUp -> R.string.create_account
                else -> R.string.sign_in
            }
        )
        if (running) {
            // A short, honest sweep: the request has a timeout, so the line has
            // somewhere to get to. Nothing loops.
            Motion.fill(binding.progress, 0f)
            Motion.fill(binding.progress, 0.7f)
        } else {
            Motion.fill(binding.progress, 0f)
        }
    }

    // ------------------------------------------------------------- render

    private fun render(ui: BotStore.Ui) {
        val cloud: CloudState = ui.cloud
        val signedIn = if (server == "self") cloud.selfSignedIn else cloud.officialSignedIn
        val email = if (server == "self") cloud.selfEmail else cloud.email
        val address = if (server == "self") cloud.selfHostUrl else (cloud.officialUrl ?: ui.defaults.cloudUrl)

        binding.scope.text = when {
            server == "self" && address.isNullOrBlank() -> getString(R.string.account_scope_none)
            server == "self" -> getString(R.string.account_scope_self, address)
            else -> getString(R.string.account_scope_official, address ?: "—")
        }
        // No address, nothing to sign in to.
        val hasAddress = server != "self" || !address.isNullOrBlank()
        binding.submit.alpha = if (hasAddress) 1f else 0.4f
        binding.submit.isEnabled = hasAddress && binding.submit.isEnabled

        if (signedIn) {
            pending?.cancel()
            waiting(false)
            binding.signedOut.visibility = View.GONE
            binding.signedIn.visibility = View.VISIBLE
            val who = email ?: address.orEmpty()
            binding.who.text = who.substringBefore('@')
            binding.whereLine.text = getString(R.string.signed_in_as, who)
            binding.initials.text = who.take(2).uppercase()
            binding.serverAddress.text = address ?: "—"
            binding.serverWord.text = getString(R.string.in_use)
        } else {
            binding.signedIn.visibility = View.GONE
            binding.signedOut.visibility = View.VISIBLE
        }

        // A refusal, routed to the form it belongs to.
        val problem = ui.problem
        if (problem != null && problem.server == server) {
            pending?.cancel()
            waiting(false)
            showError(problem.message)
            store.clearProblem()
        }

        // The server's own answer about what it allows. `serverInfo` arrives as
        // a plain event, so the store keeps the last one on the defaults-free
        // path; a null answer (unreachable) deliberately leaves the form open.
        info = ui.serverInfo[server]
        if (info != null) paintMode()
    }

    companion object {
        private const val EXTRA_SERVER = "server"

        fun open(context: Context, server: String = "official") {
            context.startActivity(
                Intent(context, AccountActivity::class.java).putExtra(EXTRA_SERVER, server)
            )
        }
    }
}
