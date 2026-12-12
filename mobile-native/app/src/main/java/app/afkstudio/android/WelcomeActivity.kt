package app.afkstudio.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.view.View
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import app.afkstudio.android.bot.Bots
import app.afkstudio.android.bot.Power
import app.afkstudio.android.bot.Where
import app.afkstudio.android.databinding.ActivityWelcomeBinding
import app.afkstudio.android.ui.Chrome
import app.afkstudio.android.ui.Motion

/**
 * The first thing a new user sees, and the only place the app explains itself.
 *
 * The design problem is that this app has three ways to run a bot and a person
 * arriving for the first time knows none of them. The answer is not a wizard: it
 * is one screen that (a) clears the permission that would otherwise stop the bot
 * an hour later, (b) says what the three modes are in one line each, and (c)
 * starts. Everything after this is one tap away and reversible.
 *
 * The permission row is first because it is the only thing here that is a
 * *problem* rather than a choice. Battery optimisation is what kills a bot
 * overnight; asking for it before the user has a bot to lose is the difference
 * between "allow" and "why is this asking me".
 */
class WelcomeActivity : AppCompatActivity() {

    private lateinit var binding: ActivityWelcomeBinding
    private var choice: Where = Where.PHONE

    private val askNotifications = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* Either answer is fine; bots run without the notification. */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityWelcomeBinding.inflate(layoutInflater)
        setContentView(binding.root)
        Chrome.edgeToEdge(this, binding.root)

        // The first screen anyone sees, so it is the one place a staggered
        // entrance is worth it: the headline, then the reason, then the three
        // choices, each 40ms after the one above. It reads as an explanation
        // being laid out rather than a screen loading.
        listOf(binding.welcomeWhy, binding.setupWhere).forEachIndexed { index, view ->
            view.alpha = 0f
            view.translationY = 8f * resources.displayMetrics.density
            view.animate()
                .alpha(1f)
                .translationY(0f)
                .setStartDelay(index * 40L)
                .setDuration(Motion.ENTER)
                .start()
        }

        binding.pickPhone.setOnClickListener { choose(Where.PHONE) }
        binding.pickCloud.setOnClickListener { choose(Where.CLOUD) }
        binding.pickSelf.setOnClickListener { choose(Where.SELF) }

        binding.batteryButton.setOnClickListener {
            Chrome.tick(this)
            Power.openBatterySettings(this)
        }

        binding.continueButton.setOnClickListener {
            Chrome.tick(this)
            Bots.setOnboarded(this, true)
            // Keep the bot list underneath setup so Back returns to a usable
            // app, even when the welcome screen was opened from a first launch.
            startActivity(
                Intent(this, MainActivity::class.java)
                    .putExtra(MainActivity.EXTRA_START_WHERE, choice.name)
            )
            when (choice) {
                Where.PHONE -> AddBotActivity.open(this, Where.PHONE)
                // Both of the other two start with a sign-in or an address. The
                // Servers screen is exactly that, and it is the same screen they
                // will use later, so nothing here is a one-off.
                Where.CLOUD -> startActivity(Intent(this, ServersActivity::class.java))
                Where.SELF -> ServersActivity.openSelfHost(this)
            }
            finish()
        }

        askNotificationPermission()
        choose(Where.PHONE)
    }

    override fun onResume() {
        super.onResume()
        // Coming back from the battery screen, the row should already say the
        // new truth rather than making the person tap it again to find out.
        paintBattery()
    }

    private fun choose(next: Where) {
        choice = next
        paintChoice(binding.pickPhone, binding.phoneCheck, next == Where.PHONE)
        paintChoice(binding.pickCloud, binding.cloudCheck, next == Where.CLOUD)
        paintChoice(binding.pickSelf, binding.selfCheck, next == Where.SELF)
        binding.continueButton.setText(
            when (next) {
                Where.PHONE -> R.string.setup_start
                Where.CLOUD -> R.string.setup_start_cloud
                Where.SELF -> R.string.setup_start_self
            }
        )
        Chrome.tick(this)
    }

    private fun paintChoice(row: View, check: View, selected: Boolean) {
        row.isSelected = selected
        check.visibility = if (selected) View.VISIBLE else View.INVISIBLE
    }

    private fun paintBattery() {
        val free = Power.unrestricted(this)
        binding.batteryLine.setText(
            if (free) R.string.setup_battery_done else R.string.setup_battery_line
        )
        binding.batteryButton.visibility = if (free) View.GONE else View.VISIBLE
        binding.batteryIcon.imageTintList =
            ContextCompat.getColorStateList(this, if (free) R.color.live else R.color.wait)
    }

    private fun askNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
        if (!granted) askNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    companion object {
        fun open(context: android.content.Context) {
            context.startActivity(
                Intent(context, WelcomeActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }
}
