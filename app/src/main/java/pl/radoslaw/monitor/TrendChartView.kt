package pl.radoslaw.monitor

import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Dwuosiowy wykres liniowy „spożyte kcal vs zmiana wagi" — androidowy odpowiednik
 * wykresu 3-dniowej średniej kroczącej z aplikacji webowej
 * (C:\git\Monitor\js\charts.js: `drawCaloriesVsWeight` / `renderCaloriesVsWeight3`).
 *
 * Lewa oś to zmiana wagi w kg względem pierwszego punktu zakresu, prawa —
 * średnie dzienne spożycie kalorii. Serie liczy [WeightActivity]; widok tylko rysuje.
 * Dotknięcie wykresu ustawia pionowy znacznik z odczytem wartości wybranego dnia.
 */
class TrendChartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : View(context, attrs) {

    /**
     * Jeden dzień wykresu. `null` w [weightDelta]/[calories] oznacza brak danych —
     * linia przechodzi nad taką luką, tak jak `spanGaps: true` w wersji webowej.
     */
    data class Point(
        val label: String,
        val weightDelta: Float?,
        val calories: Float?
    )

    private var points: List<Point> = emptyList()
    private var markedIndex = -1

    /** Krawędzie obszaru rysowania z ostatniego [onDraw] — do trafiania palcem w punkt. */
    private var plotLeftPx = 0f
    private var plotRightPx = 0f

    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var scrubbing = false

    private val ink = ContextCompat.getColor(context, R.color.ink)
    private val inkSoft = ContextCompat.getColor(context, R.color.ink_soft)
    private val ruleColor = ContextCompat.getColor(context, R.color.rule_soft)
    private val weightColor = ContextCompat.getColor(context, R.color.terracotta)
    private val caloriesColor = ContextCompat.getColor(context, R.color.ochre_deep)
    private val markerBg = ContextCompat.getColor(context, R.color.bone)

    private val gridPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = ruleColor
        strokeWidth = dp(1f)
    }

    private val zeroPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = inkSoft
        strokeWidth = dp(1f)
        pathEffect = DashPathEffect(floatArrayOf(dp(4f), dp(4f)), 0f)
    }

    private val markerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = ink
        strokeWidth = dp(1f)
        pathEffect = DashPathEffect(floatArrayOf(dp(3f), dp(3f)), 0f)
    }

    private val linePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = dp(2f)
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }

    private val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    private val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = ResourcesCompat.getFont(context, R.font.dm_mono)
        color = inkSoft
        textSize = sp(9f)
    }

    private val readoutPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = ResourcesCompat.getFont(context, R.font.dm_mono_medium)
        textSize = sp(11f)
    }

    private val emptyPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        typeface = ResourcesCompat.getFont(context, R.font.fraunces_italic)
        color = inkSoft
        textSize = sp(15f)
        textAlign = Paint.Align.CENTER
    }

    private val boxPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val boxStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = ink
        strokeWidth = dp(1.5f)
    }

    private val path = Path()
    private val boxRect = RectF()

    fun setData(data: List<Point>) {
        points = data
        markedIndex = -1
        invalidate()
    }

    // ---------- Rysowanie ----------

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)

        val weights = points.mapNotNull { it.weightDelta }
        val calories = points.mapNotNull { it.calories }
        if (points.size < 2 || (weights.isEmpty() && calories.isEmpty())) {
            canvas.drawText(
                context.getString(R.string.trend_empty),
                width / 2f,
                height / 2f,
                emptyPaint
            )
            return
        }

        // Zakresy osi. Zmiana wagi zawsze zawiera zero (punkt bazowy), a że skok
        // siatki jest wielokrotnością KG_STEP, zero wypada dokładnie na linii siatki.
        val (wLo, wHi) = niceRange(weights, KG_STEP)
        val (cLo, cHi) = niceRange(calories, KCAL_STEP)

        val leftLabels = (0..GRID_INTERVALS).map { i ->
            formatKg(wHi - (wHi - wLo) * i / GRID_INTERVALS)
        }
        val rightLabels = (0..GRID_INTERVALS).map { i ->
            (cHi - (cHi - cLo) * i / GRID_INTERVALS).roundToInt().toString()
        }

        val labelGap = dp(6f)
        val plotLeft = (leftLabels.maxOf { labelPaint.measureText(it) }) + labelGap
        val plotRight = width - (rightLabels.maxOf { labelPaint.measureText(it) }) - labelGap
        val plotTop = dp(10f)
        val plotBottom = height - labelPaint.textSize - dp(8f)
        if (plotRight - plotLeft < dp(40f) || plotBottom - plotTop < dp(40f)) return
        plotLeftPx = plotLeft
        plotRightPx = plotRight

        val xOf = { i: Int -> plotLeft + (plotRight - plotLeft) * i / (points.size - 1f) }
        val yOf = { v: Float, lo: Float, hi: Float ->
            plotBottom - (plotBottom - plotTop) * (v - lo) / (hi - lo)
        }

        // Siatka + etykiety obu osi
        labelPaint.textAlign = Paint.Align.RIGHT
        val labelBaseline = -(labelPaint.ascent() + labelPaint.descent()) / 2f
        for (i in 0..GRID_INTERVALS) {
            val y = plotTop + (plotBottom - plotTop) * i / GRID_INTERVALS
            canvas.drawLine(plotLeft, y, plotRight, y, gridPaint)
            labelPaint.color = weightColor
            canvas.drawText(leftLabels[i], plotLeft - labelGap, y + labelBaseline, labelPaint)
            labelPaint.textAlign = Paint.Align.LEFT
            labelPaint.color = caloriesColor
            canvas.drawText(rightLabels[i], plotRight + labelGap, y + labelBaseline, labelPaint)
            labelPaint.textAlign = Paint.Align.RIGHT
        }
        labelPaint.color = inkSoft

        // Poziom "bez zmian" — punkt odniesienia dla linii wagi
        if (wLo < 0f && wHi > 0f) {
            val yZero = yOf(0f, wLo, wHi)
            canvas.drawLine(plotLeft, yZero, plotRight, yZero, zeroPaint)
        }

        drawSeries(canvas, caloriesColor, cLo, cHi, xOf, yOf) { it.calories }
        drawSeries(canvas, weightColor, wLo, wHi, xOf, yOf) { it.weightDelta }

        drawDateLabels(canvas, plotLeft, plotRight, xOf)

        if (markedIndex in points.indices) {
            drawMarker(canvas, markedIndex, plotLeft, plotRight, plotTop, plotBottom,
                wLo, wHi, cLo, cHi, xOf, yOf)
        }
    }

    private inline fun drawSeries(
        canvas: Canvas,
        color: Int,
        lo: Float,
        hi: Float,
        xOf: (Int) -> Float,
        yOf: (Float, Float, Float) -> Float,
        value: (Point) -> Float?
    ) {
        path.reset()
        var started = false
        points.forEachIndexed { i, p ->
            val v = value(p) ?: return@forEachIndexed
            val x = xOf(i)
            val y = yOf(v, lo, hi)
            if (started) path.lineTo(x, y) else { path.moveTo(x, y); started = true }
        }
        if (!started) return

        linePaint.color = color
        canvas.drawPath(path, linePaint)

        dotPaint.color = color
        points.forEachIndexed { i, p ->
            val v = value(p) ?: return@forEachIndexed
            canvas.drawCircle(xOf(i), yOf(v, lo, hi), dp(2.5f), dotPaint)
        }
    }

    /** Podpisów dat jest 30 — pokazujemy co n-tą, żeby się nie zlewały. */
    private fun drawDateLabels(canvas: Canvas, plotLeft: Float, plotRight: Float, xOf: (Int) -> Float) {
        val widest = points.maxOf { labelPaint.measureText(it.label) }
        val fit = ((plotRight - plotLeft) / (widest + dp(12f))).toInt().coerceAtLeast(1)
        val stride = ((points.size - 1) / fit + 1).coerceAtLeast(1)

        labelPaint.textAlign = Paint.Align.CENTER
        labelPaint.color = inkSoft
        val y = height - labelPaint.descent()
        for (i in points.indices.reversed() step stride) {
            val x = xOf(i).coerceIn(
                plotLeft + labelPaint.measureText(points[i].label) / 2f,
                plotRight - labelPaint.measureText(points[i].label) / 2f
            )
            canvas.drawText(points[i].label, x, y, labelPaint)
        }
    }

    private fun drawMarker(
        canvas: Canvas,
        index: Int,
        plotLeft: Float,
        plotRight: Float,
        plotTop: Float,
        plotBottom: Float,
        wLo: Float, wHi: Float,
        cLo: Float, cHi: Float,
        xOf: (Int) -> Float,
        yOf: (Float, Float, Float) -> Float
    ) {
        val p = points[index]
        val x = xOf(index)
        canvas.drawLine(x, plotTop, x, plotBottom, markerPaint)

        p.weightDelta?.let {
            dotPaint.color = weightColor
            canvas.drawCircle(x, yOf(it, wLo, wHi), dp(4.5f), dotPaint)
        }
        p.calories?.let {
            dotPaint.color = caloriesColor
            canvas.drawCircle(x, yOf(it, cLo, cHi), dp(4.5f), dotPaint)
        }

        val lines = buildList {
            add(p.label to ink)
            p.weightDelta?.let { add(context.getString(R.string.trend_readout_kg, formatKg(it)) to weightColor) }
            p.calories?.let { add(context.getString(R.string.trend_readout_kcal, it.roundToInt()) to caloriesColor) }
        }
        val lineHeight = readoutPaint.textSize * 1.45f
        val boxW = lines.maxOf { readoutPaint.measureText(it.first) } + dp(20f)
        val boxH = lineHeight * lines.size + dp(10f)

        // Ramka ucieka na przeciwną stronę znacznika, żeby go nie zasłaniać.
        val boxLeft = if (x > (plotLeft + plotRight) / 2f) {
            (x - dp(12f) - boxW).coerceAtLeast(plotLeft)
        } else {
            (x + dp(12f)).coerceAtMost(plotRight - boxW)
        }
        boxRect.set(boxLeft, plotTop, boxLeft + boxW, plotTop + boxH)

        boxPaint.color = markerBg
        canvas.drawRoundRect(boxRect, dp(3f), dp(3f), boxPaint)
        canvas.drawRoundRect(boxRect, dp(3f), dp(3f), boxStroke)

        readoutPaint.textAlign = Paint.Align.LEFT
        lines.forEachIndexed { i, (text, color) ->
            readoutPaint.color = color
            canvas.drawText(
                text,
                boxRect.left + dp(10f),
                boxRect.top + dp(5f) + lineHeight * (i + 0.75f),
                readoutPaint
            )
        }
    }

    // ---------- Interakcja ----------

    /**
     * Wykres nie zawłaszcza gestu od razu — dopiero gdy palec pojedzie wyraźnie
     * w poziomie, blokuje przechwycenie przez listę. Ruch w pionie zostawia
     * przewijaniu strony: rodzic przejmuje zdarzenia i wykres dostaje CANCEL.
     */
    override fun onTouchEvent(event: MotionEvent): Boolean {
        if (points.size < 2 || plotRightPx <= plotLeftPx) return false
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                scrubbing = false
                markAt(event.x)
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                if (!scrubbing) {
                    val dx = abs(event.x - downX)
                    val dy = abs(event.y - downY)
                    if (dy > touchSlop && dy >= dx) return true  // to przewijanie — nie nasza sprawa
                    if (dx <= touchSlop) return true
                    scrubbing = true
                    parent?.requestDisallowInterceptTouchEvent(true)
                }
                markAt(event.x)
                return true
            }
            MotionEvent.ACTION_UP -> {
                parent?.requestDisallowInterceptTouchEvent(false)
                performClick()
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                // Gest przejęła lista — odczyt znika, żeby nie wisiał nad wykresem.
                parent?.requestDisallowInterceptTouchEvent(false)
                markedIndex = -1
                invalidate()
                return true
            }
        }
        return super.onTouchEvent(event)
    }

    private fun markAt(x: Float) {
        val ratio = ((x - plotLeftPx) / (plotRightPx - plotLeftPx)).coerceIn(0f, 1f)
        val index = (ratio * (points.size - 1)).roundToInt().coerceIn(points.indices)
        if (index != markedIndex) {
            markedIndex = index
            invalidate()
        }
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    // ---------- Pomocnicze ----------

    /**
     * Zakres osi rozciągnięty na [GRID_INTERVALS] przedziałów o skoku będącym
     * wielokrotnością [baseStep] — dzięki temu podpisy siatki są okrągłe.
     * Warunek `> GRID_INTERVALS − 1` zostawia zapas, który gwarantuje, że
     * zaokrąglone `lo` wciąż mieści całą serię.
     */
    private fun niceRange(values: List<Float>, baseStep: Float): Pair<Float, Float> {
        if (values.isEmpty()) return 0f to baseStep * GRID_INTERVALS
        val min = values.min()
        val max = values.max()
        var step = baseStep
        while ((max - min) / step > GRID_INTERVALS - 1) step += baseStep
        val lo = kotlin.math.floor(min / step) * step
        return lo to lo + step * GRID_INTERVALS
    }

    private fun formatKg(value: Float): String =
        (if (value > 0f) "+" else "") + "%.1f".format(value)

    private fun dp(value: Float) = value * resources.displayMetrics.density

    private fun sp(value: Float) = value * resources.displayMetrics.scaledDensity

    private companion object {
        const val GRID_INTERVALS = 4

        /** Bazowe skoki siatki: 0,5 kg na lewej osi i 50 kcal na prawej. */
        const val KG_STEP = 0.5f
        const val KCAL_STEP = 50f
    }
}
