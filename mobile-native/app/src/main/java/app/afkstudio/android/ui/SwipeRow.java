package app.afkstudio.android.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.AttributeSet;
import android.view.MotionEvent;
import android.view.View;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;
import app.afkstudio.android.R;

/**
 * A swipe-to-delete built from one finger and no library.
 *
 * ItemTouchHelper plus a callback plus a background drawable is about the same
 * amount of code, and it drags in an attachment to the RecyclerView that has to
 * be undone correctly on every rebind. This does the one gesture the list needs:
 *
 *   - horizontal movement is the row's, vertical is the list's, decided once per
 *     gesture by whichever direction the finger committed to first. Without that
 *     decision a row steals the scroll, which is the most common way a custom row
 *     gets this wrong.
 *   - past 38% of the width, or thrown faster than 900dp/s, the row leaves and
 *     the listener is called. Short of that it settles back.
 *   - the row under the finger is the row that moves; nothing survives a
 *     rebind, so recycling cannot produce a half-swiped row.
 *
 * Java rather than Kotlin: it overrides onTouchEvent and onInterceptTouchEvent,
 * where Kotlin's platform types make the override signatures awkward for no
 * benefit. The decision logic is in SwipeBridge, which is tested.
 */
public class SwipeRow extends FrameLayout {

    public interface Listener {
        /** Called once, after the row has left the screen. */
        void onDelete();
    }

    private static final float COMMIT_FRACTION = 0.38f;
    private static final float COMMIT_SPEED_DP = 900f;
    private static final long SETTLE_MS = 180L;

    private final Velocity velocity = new Velocity();
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final RectF backdrop = new RectF();

    private Listener listener;
    private float downX;
    private float downY;
    private boolean decided;
    private boolean horizontal;
    private float offset;

    public SwipeRow(@NonNull Context context) {
        this(context, null);
    }

    public SwipeRow(@NonNull Context context, @Nullable AttributeSet attrs) {
        super(context, attrs);
        setWillNotDraw(false);
        paint.setColor(ContextCompat.getColor(context, R.color.stop));
    }

    public void setListener(@Nullable Listener listener) {
        this.listener = listener;
    }

    @Override
    public boolean onInterceptTouchEvent(MotionEvent event) {
        if (!isEnabled()) return false;
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                begin(event);
                // Do not intercept yet: a tap must reach the row's children.
                return false;
            case MotionEvent.ACTION_MOVE:
                if (!decided) decide(event);
                return horizontal;
            default:
                return false;
        }
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        if (!isEnabled()) return super.onTouchEvent(event);
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                begin(event);
                return true;

            case MotionEvent.ACTION_MOVE: {
                if (!decided) decide(event);
                if (!horizontal) return true;
                SwipeBridge.INSTANCE.judge(this, velocity, event);
                // Left only. This gesture means delete; a rightward swipe that
                // did nothing would be a gesture that exists but is not one.
                offset = Math.min(0f, event.getX() - downX);
                setTranslationX(offset);
                invalidate();
                return true;
            }

            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                if (!horizontal) {
                    offset = 0f;
                    setTranslationX(0f);
                    return true;
                }
                float speed = SwipeBridge.INSTANCE.speedX(this, velocity, event);
                boolean committed = SwipeBridge.INSTANCE.isDismiss(
                        offset, speed, getWidth() * COMMIT_FRACTION, COMMIT_SPEED_DP);
                if (committed) leave();
                else settle();
                return true;
            }
            default:
                return super.onTouchEvent(event);
        }
    }

    private void begin(MotionEvent event) {
        downX = event.getX();
        downY = event.getY();
        decided = false;
        horizontal = false;
        velocity.down(downX, downY, event.getEventTime());
    }

    private void decide(MotionEvent event) {
        float dx = Math.abs(event.getX() - downX);
        float dy = Math.abs(event.getY() - downY);
        // 8dp before committing to a direction: below that a finger is resting,
        // and choosing a side there makes taps feel sticky.
        float slop = 8f * getResources().getDisplayMetrics().density;
        if (dx < slop && dy < slop) return;
        decided = true;
        horizontal = dx > dy;
    }

    /** The red it is being pulled towards, deepening as it goes. */
    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        if (offset >= 0f) return;
        float radius = 14f * getResources().getDisplayMetrics().density;
        float grip = Math.min(1f, Math.abs(offset) / (getWidth() * COMMIT_FRACTION));
        paint.setAlpha((int) (255 * (0.2f + 0.6f * grip)));
        backdrop.set(0f, 0f, Math.abs(offset), getHeight());
        canvas.drawRoundRect(backdrop, radius, radius, paint);
    }

    private void settle() {
        animate().translationX(0f)
                .setDuration(SETTLE_MS)
                .setInterpolator(new DecelerateInterpolator(1.6f))
                .withEndAction(() -> { offset = 0f; invalidate(); })
                .start();
    }

    private void leave() {
        animate().translationX(-getWidth())
                .alpha(0f)
                .setDuration(SETTLE_MS)
                .setInterpolator(new AccelerateInterpolator(1.6f))
                .withEndAction(() -> {
                    Listener target = listener;
                    // Reset before the callback so the row is reusable the
                    // moment it is recycled into a new list position.
                    setTranslationX(0f);
                    setAlpha(1f);
                    offset = 0f;
                    invalidate();
                    if (target != null) target.onDelete();
                })
                .start();
    }

    /** Whatever the row was doing, forget it: it is about to show another bot. */
    public void reset() {
        animate().cancel();
        offset = 0f;
        decided = false;
        horizontal = false;
        setTranslationX(0f);
        setAlpha(1f);
        invalidate();
    }

    @SuppressWarnings("unused")
    private View self() {
        return this;
    }
}
