package app.afkstudio.android.ui

import kotlin.math.abs

/**
 * How fast a finger is moving, in dp per second, with almost no code.
 *
 * `VelocityTracker` is the usual answer and it is a fine one, but this needs one
 * number for one gesture: which way a swipe went, and whether it went far enough
 * to count. A short window of samples is smaller, has no allocation per move
 * event, and — unlike the framework class — behaves identically in a JVM test,
 * which matters because the throw distance is the kind of thing that is wrong
 * silently.
 *
 * Samples older than [windowMs] are ignored rather than discarded, so a finger
 * that rests on the screen and then flicks does not inherit the pause.
 */
class Velocity(private val windowMs: Long = 90L) {

    private var startX = 0f
    private var startY = 0f
    private var lastAt = 0L

    fun down(x: Float, y: Float, now: Long) {
        startX = x
        startY = y
        lastAt = now
    }

    /** Pixels per second along each axis, or zero when the sample is too old. */
    fun perSecond(x: Float, y: Float, now: Long): Pair<Float, Float> {
        val elapsed = now - lastAt
        if (elapsed <= 0L || elapsed > windowMs) {
            // Still moving, but too slowly for the window: treat the current
            // position as a new start so a slow drag does not accumulate into a
            // fast one.
            startX = x
            startY = y
            lastAt = now
            return 0f to 0f
        }
        val vx = (x - startX) / elapsed * 1000f
        val vy = (y - startY) / elapsed * 1000f
        return vx to vy
    }

    /**
     * The decision a throw gesture needs, in dp.
     *
     * A swipe counts when it is farther than `minDistanceDp` **or** faster than
     * `minSpeedDp`. Both, because a deliberate slow drag of 40dp and a quick
     * flick of 12dp are the same intent, and one threshold alone always excludes
     * one of them.
     */
    fun isDismiss(distanceDp: Float, speedDp: Float, minDistanceDp: Float = 96f, minSpeedDp: Float = 520f): Boolean =
        abs(distanceDp) > minDistanceDp || abs(speedDp) > minSpeedDp
}
