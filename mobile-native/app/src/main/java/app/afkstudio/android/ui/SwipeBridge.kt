package app.afkstudio.android.ui

import android.view.MotionEvent
import android.view.View

/**
 * The JVM-testable half of the swipe gesture.
 *
 * `SwipeRow` is a view: it cannot be built in a unit test without an Android
 * runtime, and the decision it makes — "does this count as a delete?" — is the
 * part worth testing precisely because it is invisible when it is wrong. A row
 * that deletes on an 80dp drift is a bug that only shows up in the hand.
 *
 * So the maths lives here, in plain Kotlin, and the view calls it.
 */
object SwipeBridge {

    /**
     * Record the current sample and return the finger's horizontal speed in dp/s.
     *
     * Pixels are converted before the threshold is applied: 900 px/s on a 3×
     * phone is 300dp/s, which should not be a delete, and the same gesture on a
     * 1× phone is.
     */
    fun speedX(view: View, velocity: Velocity, event: MotionEvent): Float {
        val (px, _) = velocity.perSecond(event.x, event.y, event.eventTime)
        return px / view.resources.displayMetrics.density
    }

    /** Record the sample. Split out so a test can call it directly. */
    fun judge(view: View, velocity: Velocity, event: MotionEvent) {
        velocity.perSecond(event.x, event.y, event.eventTime)
    }

    /**
     * A leftward drag counts when it has gone far enough **or** fast enough.
     *
     * Both thresholds, because the two gestures people actually make are a slow
     * deliberate drag and a quick flick, and a single threshold always fails one
     * of them.
     */
    fun isDismiss(
        distancePx: Float,
        speedDp: Float,
        distanceDp: Float,
        speedThresholdDp: Float
    ): Boolean = distancePx <= -distanceDp || speedDp <= -speedThresholdDp
}
