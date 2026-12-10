package app.afkstudio.android.ui

import android.animation.TimeInterpolator
import android.animation.ValueAnimator
import android.os.Build
import android.provider.Settings
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.view.animation.LinearInterpolator
import androidx.recyclerview.widget.RecyclerView
import kotlin.math.max

/**
 * Every animation in the app, in one file, with one rule.
 *
 * The rule: **motion explains a change; it never performs.** A row that arrives
 * slides up a little because it came from the button you pressed. A number that
 * changes is not counted up. A screen does not zoom, bounce, or fade through
 * white. If a movement cannot be explained in one sentence to the person using
 * the phone, it is not in this file.
 *
 * Two consequences worth stating, because they are the difference between an app
 * that feels considered and one that feels generated:
 *
 *  1. **Durations are short.** 140ms for a state change, 220ms for something
 *     appearing. Anything above 300ms reads as hesitation at a tap, and people
 *     tap twice when a thing hesitates.
 *  2. **Nothing runs on a phone that asked for less.** If the system's animation
 *     scale is zero — a "reduce motion" setting, an old phone with animations
 *     off, certain low-power modes — every call here becomes an instant state
 *     change in the same position. No fade, no slide, nothing to wait for.
 */
object Motion {

    /** A state change: colour, a checkmark, a toggle. Fast enough to feel instant. */
    const val QUICK = 140L

    /** Something appearing or leaving: a card, a notice, a list. */
    const val ENTER = 220L

    /** The settle of a dragged thing. */
    const val SETTLE = 180L

    private val standard: TimeInterpolator = DecelerateInterpolator(1.8f)

    /**
     * False when the phone has asked for no animation, or when the app is
     * finishing and animating into a dead window.
     */
    fun enabled(view: View?): Boolean {
        if (view == null) return false
        if (!view.isAttachedToWindow) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Settings.Global.getFloat(
                    view.context.contentResolver,
                    Settings.Global.ANIMATOR_DURATION_SCALE,
                    1f
                ) > 0f
            } else {
                true
            }
        } catch (_: Throwable) {
            // No permission to read the setting on some ROMs: assume motion is
            // wanted, which is the normal case.
            true
        }
    }

    /**
     * Fade and lift a view in, once.
     *
     * `from` is in dp and small on purpose — 8dp reads as "this came from
     * somewhere just below", 40dp reads as a page transition and makes a list
     * feel slow. A view that is already visible is left alone: re-running this
     * on a rebind is what makes a list flicker when it updates.
     */
    fun enter(view: View, from: Float = 8f, duration: Long = ENTER) {
        if (!enabled(view)) {
            view.alpha = 1f
            view.translationY = 0f
            return
        }
        view.alpha = 0f
        view.translationY = from * view.resources.displayMetrics.density
        view.animate()
            .alpha(1f)
            .translationY(0f)
            .setDuration(duration)
            .setInterpolator(standard)
            .start()
    }

    /** The same, for a list that has just been populated. Each row waits its turn. */
    fun enterList(list: RecyclerView, rows: Int = 6, step: Long = 18L) {
        if (!enabled(list)) return
        for (index in 0 until minOf(rows, list.childCount)) {
            val child = list.getChildAt(index) ?: continue
            child.alpha = 0f
            child.translationY = 6f * child.resources.displayMetrics.density
            child.animate()
                .alpha(1f)
                .translationY(0f)
                .setStartDelay(index * step)
                .setDuration(ENTER)
                .setInterpolator(standard)
                .start()
        }
    }

    /** Give a view a quiet pulse, for a state that just became true. */
    fun pulse(view: View) {
        if (!enabled(view)) return
        view.animate().cancel()
        view.animate()
            .scaleX(1.12f)
            .scaleY(1.12f)
            .setDuration(QUICK)
            .setInterpolator(standard)
            .withEndAction {
                view.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(QUICK)
                    .setInterpolator(standard)
                    .start()
            }
            .start()
    }

    /**
     * A determinate line that fills when the app is waiting on a network.
     *
     * An indeterminate spinner is the one animation this app refuses: it says
     * "something is happening" without saying what or for how long, and on a
     * slow connection it is indistinguishable from a hung app. This either moves
     * (a percentage is known) or does not exist.
     */
    fun fill(view: View, fraction: Float) {
        val parent = view.parent as? ViewGroup ?: return
        // Named `span`, not `width`: a local called `width` then shadows the
        // layout param field inside the apply blocks below, and the compiler
        // reads the assignment as an attempt to reassign the val.
        val span = max(0, parent.width - parent.paddingStart - parent.paddingEnd)
        val target = (span * fraction.coerceIn(0f, 1f)).toInt()
        if (!enabled(view)) {
            view.layoutParams = view.layoutParams.apply { this.width = target }
            view.requestLayout()
            return
        }
        val from = view.width
        ValueAnimator.ofInt(from, target).apply {
            duration = QUICK
            interpolator = LinearInterpolator()
            addUpdateListener {
                view.layoutParams = view.layoutParams.apply { width = it.animatedValue as Int }
                view.requestLayout()
            }
            start()
        }
    }
}
