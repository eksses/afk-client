package app.afkstudio.android.bot

import app.afkstudio.android.ui.SwipeBridge
import app.afkstudio.android.ui.Velocity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The swipe-to-delete decision, tested away from the view.
 *
 * Every one of these is a bug that would otherwise only appear in someone's
 * hand: a row that deletes on a scroll, a flick that refuses to delete, a slow
 * drag that refuses to delete.
 */
class VelocityTest {

    @Test
    fun `a flick is a dismiss`() {
        // 12dp of travel, thrown at 1000dp/s: this is a flick, not a drag.
        assertTrue(SwipeBridge.isDismiss(distancePx = -40f, speedDp = -1000f, distanceDp = 140f, speedThresholdDp = 900f))
    }

    @Test
    fun `a slow long drag is a dismiss`() {
        // Half a row width, barely moving: deliberate, and should delete.
        assertTrue(SwipeBridge.isDismiss(distancePx = -180f, speedDp = -40f, distanceDp = 140f, speedThresholdDp = 900f))
    }

    @Test
    fun `a small drift is not a dismiss`() {
        assertFalse(SwipeBridge.isDismiss(distancePx = -30f, speedDp = -200f, distanceDp = 140f, speedThresholdDp = 900f))
    }

    @Test
    fun `a rightward swipe is never a dismiss`() {
        // Delete is leftward. A rightward drag of a full screen, at speed, must
        // not remove anything.
        assertFalse(SwipeBridge.isDismiss(distancePx = 400f, speedDp = 2000f, distanceDp = 140f, speedThresholdDp = 900f))
    }

    @Test
    fun `speed is measured in dp, not pixels`() {
        // Touch on a 3x phone: 90dp in 100ms is 2700px/s, which is 900dp/s, and
        // that is exactly the threshold rather than three times it.
        val velocity = Velocity()
        velocity.down(0f, 0f, 1000L)
        val (px, _) = velocity.perSecond(270f, 0f, 1100L)
        assertEquals(2700f, px, 1f)
        assertEquals(900f, px / 3f, 1f)
    }

    @Test
    fun `a pause before the flick does not count as speed`() {
        val velocity = Velocity()
        velocity.down(0f, 0f, 1000L)
        // The finger rested for a second, then moved 10px in 10ms. A tracker with
        // no window would average the pause in and report a crawl.
        val (px, _) = velocity.perSecond(10f, 0f, 2000L)
        assertEquals(0f, px, 0.01f)
        // The next sample is measured from the restart, so the flick registers.
        val (after, _) = velocity.perSecond(30f, 0f, 2010L)
        assertEquals(2000f, after, 1f)
    }

    @Test
    fun `the first sample carries no velocity`() {
        val velocity = Velocity()
        velocity.down(5f, 5f, 100L)
        val (vx, vy) = velocity.perSecond(500f, 900f, 100L)
        assertEquals(0f, vx, 0.01f)
        assertEquals(0f, vy, 0.01f)
    }
}
