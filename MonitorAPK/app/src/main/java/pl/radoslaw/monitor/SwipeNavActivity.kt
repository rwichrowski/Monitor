package pl.radoslaw.monitor

import android.os.Bundle
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import kotlin.math.abs

/**
 * Ekrany dziennika przełącza się poziomym machnięciem palcem zamiast przyciskiem
 * w toolbarze. Gest jest tylko podsłuchiwany w [dispatchTouchEvent] — zdarzenia
 * lecą dalej do listy i do SwipeRefreshLayout, więc przewijanie i odświeżanie
 * w pionie działają bez zmian.
 */
abstract class SwipeNavActivity : AppCompatActivity() {

    private lateinit var gestureDetector: GestureDetector

    /** Widoki obsługujące własny poziomy gest (wykres) — nawigacja ich nie podsłuchuje. */
    private val gestureGuards = mutableListOf<View>()
    private var touchStartedOnGuard = false
    private val guardLocation = IntArray(2)

    /** Machnięcie w lewo — kolejny ekran w prawo. */
    protected open fun onSwipeLeft() = Unit

    /** Machnięcie w prawo — powrót. */
    protected open fun onSwipeRight() = Unit

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val density = resources.displayMetrics.density
        val minDistance = MIN_DISTANCE_DP * density
        val minVelocity = MIN_VELOCITY_DP * density

        gestureDetector = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent) = true

            override fun onFling(
                e1: MotionEvent?,
                e2: MotionEvent,
                velocityX: Float,
                velocityY: Float
            ): Boolean {
                val start = e1 ?: return false
                val dx = e2.x - start.x
                val dy = e2.y - start.y
                // Gest musi być wyraźnie poziomy, żeby nie kolidował z przewijaniem.
                if (abs(dx) < minDistance || abs(dx) < abs(dy) * 2 || abs(velocityX) < minVelocity) {
                    return false
                }
                if (dx < 0) onSwipeLeft() else onSwipeRight()
                return true
            }
        })
    }

    /**
     * Rejestruje widok, który sam czyta poziome przesunięcia palca. Gest zaczęty
     * w jego obrębie nie przełącza ekranu — inaczej przeciągnięcie po wykresie
     * wyrzucałoby użytkownika na sąsiednią kartę.
     */
    protected fun guardFromSwipeNav(view: View) {
        gestureGuards += view
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            touchStartedOnGuard = gestureGuards.any { it.isShown && it.containsTouch(ev) }
        }
        if (!touchStartedOnGuard) gestureDetector.onTouchEvent(ev)

        val handled = super.dispatchTouchEvent(ev)
        if (ev.actionMasked == MotionEvent.ACTION_UP || ev.actionMasked == MotionEvent.ACTION_CANCEL) {
            touchStartedOnGuard = false
        }
        return handled
    }

    private fun View.containsTouch(ev: MotionEvent): Boolean {
        getLocationOnScreen(guardLocation)
        return ev.rawX >= guardLocation[0] && ev.rawX <= guardLocation[0] + width &&
            ev.rawY >= guardLocation[1] && ev.rawY <= guardLocation[1] + height
    }

    private companion object {
        const val MIN_DISTANCE_DP = 90f
        const val MIN_VELOCITY_DP = 180f
    }
}
