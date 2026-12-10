package app.afkstudio.android.ui

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import app.afkstudio.android.R

/**
 * The one line the app says after something happened, and the one thing to do
 * about it.
 *
 * Builds itself, because a snackbar inflated from a layout would need a file
 * that says "this is a snackbar" and a theme attribute that another snackbar
 * could disagree with. This is three views and a timer.
 *
 * Rules it keeps:
 *   - It never covers the action that caused it: it sits above the floating
 *     button, measured from the parent's bottom padding.
 *   - It leaves the same way it arrived, in [Motion.QUICK], and a new message
 *     replaces the old one instead of stacking — a queue of stale messages is
 *     the fastest way to make an app feel like it is not paying attention.
 *   - Tapping the action dismisses it immediately, so an undo never has two
 *     chances to fire.
 */
object Snack {

    private const val DURATION_MS = 4_000L

    fun show(root: ViewGroup, message: String, action: String? = null, onAction: (() -> Unit)? = null) {
        // One at a time: find the previous one by tag and take it away at once.
        (root.findViewWithTag<View>(TAG) as? View)?.let { previous ->
            root.removeView(previous)
        }

        val context = root.context
        val density = context.resources.displayMetrics.density
        fun dp(value: Int) = (value * density).toInt()

        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(R.drawable.bg_snack)
            setPadding(dp(16), dp(12), dp(8), dp(12))
            tag = TAG
            elevation = dp(6).toFloat()
        }

        bar.addView(
            TextView(context).apply {
                text = message
                setTextColor(context.getColor(R.color.on_brand))
                textSize = 13.5f
                maxLines = 2
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }
        )
        if (action != null && onAction != null) {
            bar.addView(
                TextView(context).apply {
                    text = action
                    setTextColor(context.getColor(R.color.on_brand))
                    textSize = 13.5f
                    setTypeface(typeface, android.graphics.Typeface.BOLD)
                    setPadding(dp(14), dp(6), dp(14), dp(6))
                    setBackgroundResource(R.drawable.bg_icon_button)
                    isClickable = true
                    isFocusable = true
                    setOnClickListener {
                        // Dismiss first: the action may finish the activity.
                        bar.animate().alpha(0f).setDuration(Motion.QUICK).start()
                        root.removeView(bar)
                        onAction()
                    }
                    layoutParams = LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                }
            )
        }

        val params = FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply {
            gravity = Gravity.BOTTOM
            marginStart = dp(16)
            marginEnd = dp(16)
            bottomMargin = dp(88)
        }
        root.addView(bar, params)

        bar.alpha = 0f
        bar.translationY = dp(10).toFloat()
        bar.animate()
            .alpha(1f)
            .translationY(0f)
            .setDuration(Motion.ENTER)
            .start()
        bar.postDelayed({ dismiss(root, bar) }, DURATION_MS)
    }

    private fun dismiss(root: ViewGroup, bar: View) {
        if (bar.parent !== root) return
        bar.animate()
            .alpha(0f)
            .translationY(8f * root.resources.displayMetrics.density)
            .setDuration(Motion.QUICK)
            .withEndAction { if (bar.parent === root) root.removeView(bar) }
            .start()
    }

    private const val TAG = "afk-snack"
}
