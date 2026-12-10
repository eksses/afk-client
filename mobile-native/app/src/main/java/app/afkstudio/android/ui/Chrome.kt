package app.afkstudio.android.ui

import android.app.Activity
import android.content.Context
import android.graphics.Color
import android.util.Log
import android.view.View
import android.view.WindowInsetsController
import android.os.Build
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding

/**
 * The small amount of chrome every screen shares.
 *
 * Insets are applied by hand rather than with `fitsSystemWindows`, so the list
 * scrolls under the status bar while its content stays clear of it.
 */
object Chrome {

    fun edgeToEdge(activity: Activity, root: View) {
        WindowCompat.setDecorFitsSystemWindows(activity.window, false)
        activity.window.statusBarColor = Color.TRANSPARENT
        activity.window.navigationBarColor = Color.TRANSPARENT

        val isNight = (activity.resources.configuration.uiMode and
            android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
            android.content.res.Configuration.UI_MODE_NIGHT_YES
        val controller = WindowCompat.getInsetsController(activity.window, root)
        controller.isAppearanceLightStatusBars = !isNight
        controller.isAppearanceLightNavigationBars = !isNight

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.updatePadding(top = bars.top, bottom = bars.bottom, left = bars.left, right = bars.right)
            WindowInsetsCompat.CONSUMED
        }
    }

    /** Put the keyboard away. Safe when no field has focus. */
    fun hideKeyboard(activity: Activity) {
        val view = activity.currentFocus ?: return
        val manager = activity.getSystemService(Context.INPUT_METHOD_SERVICE)
            as? android.view.inputmethod.InputMethodManager ?: return
        manager.hideSoftInputFromWindow(view.windowToken, 0)
        view.clearFocus()
    }

    /**
     * Ask for the keyboard on a field that was just focused.
     *
     * Delayed by one frame: a request made in the same pass as a focus change is
     * dropped on several versions of Android, and the field stays focused with
     * no keyboard — which looks like a screen that will not accept typing.
     */
    fun showKeyboard(activity: Activity, view: View) {
        view.postDelayed({
            val manager = activity.getSystemService(Context.INPUT_METHOD_SERVICE)
                as? android.view.inputmethod.InputMethodManager ?: return@postDelayed
            manager.showSoftInput(view, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT)
        }, 120)
    }

    /**
     * Press feedback that is felt before it is seen.
     *
     * A tap target that only changes colour tells you it worked about a frame
     * after the network answered. This shrinks it 4% for the length of a tap,
     * which is the smallest movement the eye accepts as "I pressed that", and
     * ticks once. No ripple bloom, no bounce.
     */
    fun press(view: View) {
        if (!app.afkstudio.android.ui.Motion.enabled(view)) return
        view.animate().cancel()
        view.animate()
            .scaleX(0.96f)
            .scaleY(0.96f)
            .setDuration(app.afkstudio.android.ui.Motion.QUICK / 2)
            .withEndAction {
                view.animate()
                    .scaleX(1f)
                    .scaleY(1f)
                    .setDuration(app.afkstudio.android.ui.Motion.QUICK)
                    .start()
            }
            .start()
        tick(view.context)
    }

    /**
     * Short, quiet haptic: used when a state changes, never on scroll.
     *
     * Never throws. A missing VIBRATE permission, a phone with haptics disabled
     * and an OS that refuses the effect are all the same thing from here: no
     * tick. A button that does its job silently is correct; a button that
     * crashes the screen because it could not buzz is not.
     */
    fun tick(context: Context) {
        try {
            val vibrator = context.getSystemService(android.os.Vibrator::class.java)
                ?: return
            if (!vibrator.hasVibrator()) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                vibrator.vibrate(
                    android.os.VibrationEffect.createPredefined(
                        android.os.VibrationEffect.EFFECT_TICK
                    )
                )
            }
        } catch (error: Throwable) {
            // Deliberately swallowed: this is decoration.
            Log.d("AFKChrome", "No haptic: ${error.javaClass.simpleName}")
        }
    }
}
