package app.afkstudio.android.ui

import android.content.res.ColorStateList
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import app.afkstudio.android.R
import app.afkstudio.android.bot.Bot
import app.afkstudio.android.bot.Status
import app.afkstudio.android.databinding.ItemBotBinding

/**
 * The list of bots.
 *
 * A `ListAdapter`, so a status change repaints one row instead of the list. With
 * a dozen bots that is the difference between a smooth screen and a stuttery
 * one on a cheap phone.
 */
class BotAdapter(
    private val onToggle: (Bot) -> Unit,
    private val onOpen: (Bot) -> Unit
) : ListAdapter<Bot, BotAdapter.Row>(Diff) {

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Row {
        val binding = ItemBotBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return Row(binding)
    }

    override fun onBindViewHolder(holder: Row, position: Int) = holder.bind(getItem(position))

    inner class Row(private val binding: ItemBotBinding) : RecyclerView.ViewHolder(binding.root) {

        fun bind(bot: Bot) {
            val context = binding.root.context
            binding.name.text = bot.name
            binding.address.text =
                if (bot.where == app.afkstudio.android.bot.Where.CLOUD) "${bot.address}  ·  Cloud" else bot.address

            val tone = Tone.of(bot.status)
            binding.status.setText(tone.label)
            binding.status.setTextColor(ContextCompat.getColor(context, tone.ink))
            binding.dot.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(context, tone.ink))
            binding.pill.backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(context, tone.wash))

            if (bot.detail.isNullOrEmpty()) {
                binding.detail.visibility = View.GONE
            } else {
                binding.detail.visibility = View.VISIBLE
                binding.detail.text = bot.detail
                binding.detail.setTextColor(ContextCompat.getColor(context, tone.ink))
            }

            val vitals = buildList {
                bot.health?.let { add("Health $it") }
                bot.food?.let { add("Food $it") }
                bot.ping?.let { add("$it ms") }
            }
            if (bot.status == Status.ONLINE && vitals.isNotEmpty()) {
                binding.vitals.visibility = View.VISIBLE
                binding.vitals.text = vitals.joinToString("  ·  ")
            } else {
                binding.vitals.visibility = View.GONE
            }

            // Running bots offer Stop in the danger wash; stopped ones offer Start
            // in the action colour. One button, one obvious meaning.
            if (bot.isRunning) {
                binding.toggle.setText(R.string.stop)
                binding.toggle.backgroundTintList =
                    ColorStateList.valueOf(ContextCompat.getColor(context, R.color.stop_wash))
                binding.toggle.setTextColor(ContextCompat.getColor(context, R.color.stop))
            } else {
                binding.toggle.setText(R.string.start)
                binding.toggle.backgroundTintList =
                    ColorStateList.valueOf(ContextCompat.getColor(context, R.color.brand))
                binding.toggle.setTextColor(ContextCompat.getColor(context, R.color.on_brand))
            }

            binding.toggle.setOnClickListener {
                Chrome.tick(context)
                onToggle(bot)
            }
            binding.open.setOnClickListener { onOpen(bot) }
            binding.root.setOnClickListener { onOpen(bot) }
        }
    }

    private data class Tone(val label: Int, val ink: Int, val wash: Int) {
        companion object {
            fun of(status: Status): Tone = when (status) {
                Status.ONLINE -> Tone(R.string.status_online, R.color.live_ink, R.color.live_wash)
                Status.CONNECTING, Status.RECONNECTING ->
                    Tone(
                        if (status == Status.CONNECTING) R.string.status_connecting else R.string.status_reconnecting,
                        R.color.wait,
                        R.color.wait_wash
                    )
                Status.NEEDS_ATTENTION -> Tone(R.string.status_needs_attention, R.color.stop, R.color.stop_wash)
                Status.OFFLINE -> Tone(R.string.status_offline, R.color.muted, R.color.surface_sunken)
            }
        }
    }

    private object Diff : DiffUtil.ItemCallback<Bot>() {
        override fun areItemsTheSame(old: Bot, new: Bot) = old.id == new.id
        override fun areContentsTheSame(old: Bot, new: Bot) = old == new
    }
}
