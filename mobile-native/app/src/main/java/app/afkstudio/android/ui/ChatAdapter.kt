package app.afkstudio.android.ui

import android.text.SpannableString
import android.text.Spanned
import android.text.style.StyleSpan
import android.view.LayoutInflater
import android.view.ViewGroup
import android.widget.TextView
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import app.afkstudio.android.bot.ChatLine
import app.afkstudio.android.bot.LogLine
import app.afkstudio.android.databinding.ItemChatBinding
import app.afkstudio.android.databinding.ItemLogBinding

/** Chat: the name in medium weight, the message after it. One TextView a line. */
class ChatAdapter : ListAdapter<ChatLine, ChatAdapter.Row>(Diff) {
    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
        Row(ItemChatBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun onBindViewHolder(holder: Row, position: Int) = holder.bind(getItem(position))

    class Row(private val binding: ItemChatBinding) : RecyclerView.ViewHolder(binding.root) {
        fun bind(line: ChatLine) {
            val text = SpannableString("${line.username}  ${line.message}")
            text.setSpan(
                StyleSpan(android.graphics.Typeface.BOLD),
                0,
                line.username.length.coerceAtMost(text.length),
                Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            binding.line.text = text
        }
    }

    private object Diff : DiffUtil.ItemCallback<ChatLine>() {
        override fun areItemsTheSame(old: ChatLine, new: ChatLine) = old.username == new.username && old.message == new.message
        override fun areContentsTheSame(old: ChatLine, new: ChatLine) = old == new
    }
}

/**
 * Logs. Raw protocol lines, monospaced, with the time kept short.
 *
 * This is the drawer the design rules put raw errors in: nowhere else in the app
 * shows a stack trace or a status code.
 */
class LogAdapter : ListAdapter<LogLine, LogAdapter.Row>(Diff) {
    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int) =
        Row(ItemLogBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun onBindViewHolder(holder: Row, position: Int) = holder.bind(getItem(position))

    class Row(private val binding: ItemLogBinding) : RecyclerView.ViewHolder(binding.root) {
        fun bind(entry: LogLine) {
            val time = entry.at.substringAfter('T', "").take(8)
            binding.line.text = if (time.length >= 5) "$time  ${entry.text}" else entry.text
        }
    }

    private object Diff : DiffUtil.ItemCallback<LogLine>() {
        override fun areItemsTheSame(old: LogLine, new: LogLine) = old.at == new.at && old.text == new.text
        override fun areContentsTheSame(old: LogLine, new: LogLine) = old == new
    }
}
