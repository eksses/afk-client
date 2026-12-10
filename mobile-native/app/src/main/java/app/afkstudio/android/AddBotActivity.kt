package app.afkstudio.android

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.widget.LinearLayout
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.afkstudio.android.bot.BotStore
import app.afkstudio.android.bot.EngineLink
import app.afkstudio.android.bot.Preset
import app.afkstudio.android.bot.Server
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityAddBinding
import app.afkstudio.android.databinding.ItemPresetBinding
import app.afkstudio.android.ui.Chrome
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Adding a bot is two decisions and four fields.
 *
 * The address comes first because it is the one thing a person cannot guess, and
 * the published suggestions sit directly under it. Everything else has a
 * sensible default, so the common case is: pick a server, type a name, done.
 */
class AddBotActivity : AppCompatActivity() {

    private lateinit var binding: ActivityAddBinding
    private val store: BotStore by viewModels()

    private var where: Where = Where.PHONE
    private var preset = "gentle"
    private var presetRows = mutableListOf<Pair<String, ItemPresetBinding>>()
    private var builtFor: Int = -1

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityAddBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        where = intent.getStringExtra(EXTRA_WHERE)
            ?.let { if (it == Where.CLOUD.name) Where.CLOUD else Where.PHONE } ?: Where.PHONE
        binding.whereHint.setText(if (where == Where.PHONE) R.string.this_phone else R.string.cloud_server)
        binding.submit.setText(if (where == Where.PHONE) R.string.add_and_run else R.string.add_to_cloud)

        binding.back.setOnClickListener { finish() }
        binding.submit.setOnClickListener { submit() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                store.state.collect { ui ->
                    if (ui.presets.size != builtFor) {
                        builtFor = ui.presets.size
                        buildPresets(if (ui.presets.isEmpty()) listOf(fallbackPreset) else ui.presets)
                    }
                    buildSuggestions(ui.servers)
                }
            }
        }
    }

    private fun buildPresets(presets: List<Preset>) {
        binding.presets.removeAllViews()
        presetRows.clear()
        if (presets.none { it.id == preset }) preset = presets.first().id

        for (item in presets) {
            val row = ItemPresetBinding.inflate(LayoutInflater.from(this), binding.presets, true)
            row.presetName.text = item.name
            row.presetHint.text = item.description
            row.presetHint.visibility = if (item.description.isEmpty()) View.GONE else View.VISIBLE
            row.root.setOnClickListener {
                preset = item.id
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
            row.radio.isSelected = selected
            row.presetName.setTextColor(getColor(if (selected) R.color.brand else R.color.ink))
        }
    }

    /** Suggestions come from the repository; they are a shortcut, not a limit. */
    private fun buildSuggestions(servers: List<Server>) {
        val suggestions = servers.take(6)
        if (suggestions.isEmpty() || binding.suggestions.childCount == suggestions.size) return
        binding.suggestions.removeAllViews()
        for (server in suggestions) {
            val chip = LayoutInflater.from(this).inflate(R.layout.item_chip, binding.suggestions, false)
            (chip as android.widget.TextView).text = server.name
            chip.setOnClickListener {
                binding.address.setText(server.address)
                binding.addressWrap.error = null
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
            binding.addressWrap.error = getString(R.string.err_address)
            return
        }
        binding.addressWrap.error = null
        if (username.isEmpty()) {
            binding.username.error = getString(R.string.err_username)
            binding.username.requestFocus()
            return
        }
        binding.username.error = null

        val bot = JSONObject().apply {
            put("address", address)
            put("username", username)
            put("name", name.ifEmpty { username })
            put("preset", preset)
            if (password.isNotEmpty()) put("password", password)
        }

        if (where == Where.CLOUD) {
            // The cloud API takes host and port separately, and its preset list
            // is its own. Sending an id it does not know would be rejected, so
            // anything unrecognised is left to the server's default.
            val (host, port) = hostAndPort(address)
            EngineLink.cloudAdd(Bundle().apply {
                putString("host", host)
                putInt("port", port)
                putString("username", username)
                putString("name", name.ifEmpty { username })
                putString("edition", "bedrock")
                putString("runMode", "cloud")
                if (preset in CLOUD_PRESETS) putString("afkPreset", preset)
                if (password.isNotEmpty()) putString("password", password)
            })
        } else {
            EngineLink.add(bot)
        }
        // The engine starts a new bot by itself; going back shows it connecting.
        finish()
    }

    private fun hostAndPort(address: String): Pair<String, Int> {
        val clean = address.trim().removePrefix("minecraft://").trimEnd('/')
        val colon = clean.lastIndexOf(':')
        // A single colon means host:port. More than one means a bare IPv6
        // address, which has no port to split off.
        if (colon > 0 && clean.indexOf(':') == colon) {
            clean.substring(colon + 1).toIntOrNull()?.let { port ->
                if (port in 1..65535) return clean.substring(0, colon) to port
            }
        }
        return clean to 25565
    }

    private val fallbackPreset = Preset("gentle", "Gentle", "Small movements now and then.")

    companion object {
        private const val EXTRA_WHERE = "where"

        /** The presets the cloud server accepts. */
        private val CLOUD_PRESETS = setOf("look_jump", "sneak_walk", "auto_swing", "still")

        fun open(context: Context, where: Where) {
            context.startActivity(Intent(context, AddBotActivity::class.java).putExtra(EXTRA_WHERE, where.name))
        }
    }
}
