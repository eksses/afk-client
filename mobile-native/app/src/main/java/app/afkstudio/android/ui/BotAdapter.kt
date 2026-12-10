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
 * A `ListAdapter`, so a status change repaints one row instead of the whole
 * list. With a dozen bots that is the difference between a smooth screen and a
 * stuttery one on a cheap phone.
 *
 * Rows are deliberately tall and sparse: a name, a state, an address, and one
 * round control. Everything a person might want next is one tap into the card,
 * not crowded onto it.
 */
class BotAdapter(
    private val onToggle: (Bot) -> Unit,
    private val onOpen: (Bot) -> Unit,
    /** Swiped left. The caller removes and offers an undo. */
    private val onDelete: (Bot) -> Unit
) : ListAdapter<Bot, BotAdapter.Row>(Diff) {

    init {
        setHasStableIds(true)
    }

    override fun getItemId(position: Int): Long = getItem(position).id.hashCode().toLong()

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Row {
        val binding = ItemBotBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        // The row sits inside a swipe container, so a card can be pulled aside
        // without the list item itself changing size.
        val context = parent.context
        val swipe = SwipeRow(context)
        swipe.layoutParams = RecyclerView.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        )
        swipe.clipChildren = true
        swipe.addView(
            binding.root,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        return Row(binding, swipe)
    }

    override fun onBindViewHolder(holder: Row, position: Int) = holder.bind(getItem(position))

    inner class Row(
        private val binding: ItemBotBinding,
        private val swipe: SwipeRow
    ) : RecyclerView.ViewHolder(swipe) {

        fun bind(bot: Bot) {
            // A recycled row must never arrive half-swiped.
            swipe.reset()
            swipe.setListener { onDelete(bot) }
            val context = binding.root.context
            val tone = Tone.of(bot.status)

            binding.name.text = bot.name
            binding.address.text = bot.address

            binding.status.setText(tone.label)
            binding.status.setTextColor(ContextCompat.getColor(context, tone.ink))

            val ink = ColorStateList.valueOf(ContextCompat.getColor(context, tone.ink))
            binding.dot.backgroundTintList = ink
            // The stripe is part of the card background, so a state change costs
            // one cached drawable lookup instead of a view being re-laid out.
            binding.root.setBackgroundResource(tone.card)

            if (bot.detail.isNullOrEmpty() || bot.status == Status.ONLINE) {
                binding.detail.visibility = View.GONE
            } else {
                binding.detail.visibility = View.VISIBLE
                binding.detail.text = bot.detail
            }

            // Health and food only while the bot is actually in the world; a
            // number that means "yesterday" is worse than no number. Words, not
            // glyphs: a heart and a drumstick render as tofu on some phones and
            // read as decoration on all of them.
            val vitals = buildList {
                bot.health?.let { add(context.getString(R.string.vitals_health, it)) }
                bot.food?.let { add(context.getString(R.string.vitals_food, it)) }
                bot.ping?.let { add(context.getString(R.string.vitals_ping, it)) }
            }
            if (bot.status == Status.ONLINE && vitals.isNotEmpty()) {
                binding.vitals.visibility = View.VISIBLE
                binding.vitals.text = vitals.joinToString("  ")
                binding.vitals.setTextColor(ContextCompat.getColor(context, R.color.muted))
            } else {
                binding.vitals.visibility = View.GONE
            }

            // One control that does the obvious thing. Stop is drawn as a square
            // on a soft rose disc; Start as a triangle on the action colour.
            if (bot.isRunning) {
                binding.toggle.setImageResource(R.drawable.ic_stop)
                binding.toggle.background =
                    ContextCompat.getDrawable(context, R.drawable.bg_icon_danger)
                binding.toggle.contentDescription = context.getString(R.string.stop)
                binding.toggle.imageTintList =
                    ColorStateList.valueOf(ContextCompat.getColor(context, R.color.stop))
            } else {
                binding.toggle.setImageResource(R.drawable.ic_play)
                binding.toggle.background =
                    ContextCompat.getDrawable(context, R.drawable.bg_icon_primary)
                binding.toggle.contentDescription = context.getString(R.string.start)
                binding.toggle.imageTintList =
                    ColorStateList.valueOf(ContextCompat.getColor(context, R.color.on_brand))
            }

            binding.toggle.setOnClickListener {
                Chrome.tick(context)
                onToggle(bot)
            }
            binding.root.setOnClickListener { onOpen(bot) }
        }
    }

    /** One state, three things it decides: the word, its ink, the card's edge. */
    private data class Tone(val label: Int, val ink: Int, val card: Int) {
        companion object {
            fun of(status: Status): Tone = when (status) {
                Status.ONLINE -> Tone(R.string.status_online, R.color.live, R.drawable.bg_card)
                Status.CONNECTING -> Tone(R.string.status_connecting, R.color.wait, R.drawable.bg_card_wait)
                Status.RECONNECTING -> Tone(R.string.status_reconnecting, R.color.wait, R.drawable.bg_card_wait)
                Status.NEEDS_ATTENTION -> Tone(R.string.status_needs_attention, R.color.stop, R.drawable.bg_card_stop)
                Status.OFFLINE -> Tone(R.string.status_offline, R.color.muted, R.drawable.bg_card_idle)
            }
        }
    }

    private object Diff : DiffUtil.ItemCallback<Bot>() {
        override fun areItemsTheSame(old: Bot, new: Bot) = old.id == new.id
        override fun areContentsTheSame(old: Bot, new: Bot) = old == new
    }
}
