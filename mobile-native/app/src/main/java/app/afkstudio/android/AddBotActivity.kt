package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.Address
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Preset
import app.afkstudio.android.bot.Server
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityAddBinding
import app.afkstudio.android.databinding.ItemPresetBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Add a bot, one question at a time.
 *
 * The screen is built around a single idea: a person who has never used this
 * should be able to get a bot running by typing one address and one name, and
 * should never see a field they do not understand. Optional things are folded
 * behind "More options", and the published servers are chips, not a dropdown.
 *
 * The submit button never becomes a spinner. The engine answers within a screen
 * transition, and a bot that fails to connect says so on the list, in the row it
 * belongs to — where a person will look next anyway.
 */
class AddBotActivity : AppCompatActivity() {

    private lateinit var binding: ActivityAddBinding
    private val store: BotStore by viewModels()

    private var where: Where = Where.PHONE
    private var preset = "gentle"

    /** "java" or "bedrock": what kind of server this bot joins. */
    private var edition = "java"
    private val presetRows = mutableListOf<Pair<String, ItemPresetBinding>>()
    private var builtFor = -1
    private var suggestionsBuiltFor = -1

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityAddBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        where = intent.getStringExtra(EXTRA_WHERE)
            ?.let { name -> Where.values().firstOrNull { it.name == name } }
            ?: Where.PHONE
        paintWhere()
        paintEdition()
        Motion.enter(binding.address, from = 6f)

        binding.back.setOnClickListener { finish() }
        binding.submit.setOnClickListener { submit() }
        binding.editionJava.setOnClickListener {
            if (edition != "java") {
                edition = "java"
                Chrome.tick(this)
                paintEdition()
            }
        }
        binding.editionBedrock.setOnClickListener {
            if (edition != "bedrock") {
                edition = "bedrock"
                Chrome.tick(this)
                paintEdition()
            }
        }
        binding.moreToggle.setOnClickListener { toggleMore() }

        // Enter on the last field adds the bot: on a phone keyboard, reaching for
        // a button below a folded section is the slowest part of the flow.
        binding.password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) {
                submit()
                true
            } else {
                false
            }
        }

        // Clear the error the moment it stops being true.
        listOf(binding.address, binding.username).forEach { field: EditText ->
            field.doAfterTextChanged { binding.error.visibility = View.GONE }
        }

        // Cursor in the first field, keyboard up: no tap to begin.
        binding.address.requestFocus()

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect { ui ->
                    if (ui.presets.size != builtFor) {
                        builtFor = ui.presets.size
                        buildPresets(ui.presets.ifEmpty { listOf(FALLBACK_PRESET) })
                    }
                    if (ui.servers.size != suggestionsBuiltFor) {
                        suggestionsBuiltFor = ui.servers.size
                        buildSuggestions(ui.servers)
                    }
                }
            }
        }
    }

    /**
     * Java or Bedrock, as two chips that show their state.
     *
     * Not a dropdown: there are two options and both are common. Not a checkbox:
     * neither is the absence of the other. The selected one is a raised surface,
     * the same treatment as the segments on the main screen, so "chosen" looks
     * the same everywhere in the app.
     *
     * Bedrock on this phone is not possible — the Bedrock protocol needs a
     * persistent connection the local runtime does not provide — and the chip
     * says so instead of letting the submit fail a minute later.
     */
    private fun paintEdition() {
        val java = edition == "java"
        binding.editionJava.setBackgroundResource(if (java) R.drawable.bg_surface else R.drawable.bg_button_quiet)
        binding.editionBedrock.setBackgroundResource(if (java) R.drawable.bg_button_quiet else R.drawable.bg_surface)
        binding.editionJava.setTextColor(getColor(if (java) R.color.ink else R.color.muted))
        binding.editionBedrock.setTextColor(getColor(if (java) R.color.muted else R.color.ink))
        // The cloud always runs Bedrock, and the local side never does; showing
        // a choice that cannot be honoured would be worse than hiding it.
        binding.editionRow.visibility = if (where.isCloud) View.GONE else View.VISIBLE
        if (where.isCloud) edition = "bedrock"
        if (!where.isCloud && edition == "bedrock") binding.editionRow.visibility = View.VISIBLE
    }

    private fun paintWhere() {
        binding.whereHint.setText(
            when (where) {
                Where.PHONE -> R.string.this_phone
                Where.CLOUD -> R.string.official_server
                Where.SELF -> R.string.my_server
            }
        )
        binding.submit.setText(
            if (where.isCloud) R.string.add_to_cloud else R.string.add_and_run
        )
    }

    private fun toggleMore() {
        val open = binding.more.visibility != View.VISIBLE
        binding.more.visibility = if (open) View.VISIBLE else View.GONE
        binding.moreToggle.animate().rotationBy(if (open) 180f else -180f).setDuration(140).start()
        binding.moreToggle.contentDescription =
            getString(if (open) R.string.more_options else R.string.more_options)
    }

    /**
     * The behaviours, as rows with a glyph each.
     *
     * The hints come from the engine, so the words can be improved without
     * shipping a new APK. The icons are local, because a glyph is a design
     * decision, not data.
     */
    private fun buildPresets(presets: List<Preset>) {
        binding.presets.removeAllViews()
        presetRows.clear()
        if (presets.none { it.id == preset }) preset = presets.first().id

        for (item in presets) {
            val row = ItemPresetBinding.inflate(LayoutInflater.from(this), binding.presets, true)
            row.presetName.text = item.name
            row.presetHint.text = item.description
            row.presetHint.visibility = if (item.description.isEmpty()) View.GONE else View.VISIBLE
            row.presetIcon.setImageResource(iconFor(item.id))
            row.root.setOnClickListener {
                preset = item.id
                Chrome.tick(this)
                paintPresets()
            }
            presetRows += item.id to row
        }
        paintPresets()
    }

    private fun paintPresets() {
        for ((id, row) in presetRows) {
            val selected = id == preset
            row.root.isSelected = selected
            row.radio.visibility = if (selected) View.VISIBLE else View.INVISIBLE
            row.presetName.setTextColor(
                ContextCompat.getColor(this, if (selected) R.color.ink else R.color.ink_soft)
            )
            row.presetIcon.imageTintList = ContextCompat.getColorStateList(
                this,
                if (selected) R.color.brand else R.color.ink_soft
            )
        }
    }

    private fun iconFor(id: String): Int = when (id) {
        "look_jump" -> R.drawable.ic_preset_look_jump
        "sneak_walk" -> R.drawable.ic_preset_sneak_walk
        "auto_swing" -> R.drawable.ic_preset_auto_swing
        "still" -> R.drawable.ic_preset_still
        else -> R.drawable.ic_preset_gentle
    }

    /** Published servers, one tap each. A shortcut, not a limit. */
    private fun buildSuggestions(servers: List<Server>) {
        val suggestions = servers.take(6)
        binding.suggestions.removeAllViews()
        if (suggestions.isEmpty()) {
            binding.suggestionsScroll.visibility = View.GONE
            return
        }
        binding.suggestionsScroll.visibility = View.VISIBLE
        for (server in suggestions) {
            val chip = LayoutInflater.from(this).inflate(R.layout.item_chip, binding.suggestions, false) as TextView
            chip.text = server.name
            chip.setOnClickListener {
                binding.address.setText(server.address)
                binding.address.setSelection(binding.address.text.length)
                binding.error.visibility = View.GONE
                Chrome.tick(this)
            }
            binding.suggestions.addView(chip)
        }
    }

    private fun submit() {
        val address = binding.address.text?.toString()?.trim().orEmpty()
        val username = binding.username.text?.toString()?.trim().orEmpty()
        val name = binding.name.text?.toString()?.trim().orEmpty()
        val password = binding.password.text?.toString().orEmpty()

        if (address.isEmpty()) {
            showError(R.string.err_address, binding.address)
            return
        }
        if (username.isEmpty()) {
            showError(R.string.err_username, binding.username)
            return
        }

        if (where.isCloud) {
            // The cloud API takes host and port separately, and knows four of
            // the five local behaviours. Anything else is left to its default.
            val target = Address.split(address)
            EngineLink.cloudAdd(Bundle().apply {
                putString("host", target.host)
                putInt("port", target.port)
                putString("username", username)
                putString("name", name.ifEmpty { username })
                putString("edition", edition)
                putString("runMode", "cloud")
                if (preset in CLOUD_PRESETS) putString("afkPreset", preset)
                if (password.isNotEmpty()) putString("password", password)
            })
        } else {
            val bot = JSONObject().apply {
                put("address", address)
                put("username", username)
                put("name", name.ifEmpty { username })
                put("preset", preset)
                put("edition", edition)
                if (password.isNotEmpty()) put("password", password)
            }
            EngineLink.add(bot)
        }
        // The engine starts a new bot by itself; going back shows it connecting.
        Chrome.tick(this)
        finish()
    }

    private fun showError(message: Int, field: EditText) {
        binding.error.setText(message)
        binding.error.visibility = View.VISIBLE
        field.requestFocus()
        Chrome.tick(this)
    }

    companion object {
        private const val EXTRA_WHERE = "where"

        /** The behaviours the cloud server accepts. */
        private val CLOUD_PRESETS = setOf("look_jump", "sneak_walk", "auto_swing", "still")

        private val FALLBACK_PRESET =
            Preset("gentle", "Gentle", "Looks around now and then. Lowest battery use.")

        fun open(context: Context, where: Where) {
            context.startActivity(
                Intent(context, AddBotActivity::class.java).putExtra(EXTRA_WHERE, where.name)
            )
        }
    }
}
