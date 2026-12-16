package pl.radoslaw.monitor

import android.app.AlarmManager
import android.app.DatePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.widget.TooltipCompat
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import androidx.core.widget.doOnTextChanged
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.Source
import pl.radoslaw.monitor.databinding.ActivityWeightBinding
import java.time.LocalDate
import java.util.Calendar
import java.util.Locale
import kotlin.math.roundToInt

class WeightActivity : SwipeNavActivity() {

    private lateinit var binding: ActivityWeightBinding

    private val auth by lazy { FirebaseAuth.getInstance() }
    private val db by lazy { FirebaseFirestore.getInstance() }

    private val userId = "radek"
    private val appId = "weight-tracker-cloud"

    private val prefs by lazy { getSharedPreferences("prefs", MODE_PRIVATE) }

    /**
     * Jeden dzień dziennika. Waga bywa pusta — ten sam dokument zapisuje też
     * ekran ćwiczeń, a kalorie można wpisać w dniu bez pomiaru wagi.
     */
    private data class DayEntry(val date: String, val weight: Double?, val calories: Long?) {
        val isEmpty get() = weight == null && calories == null
    }

    private var cachedEntries: List<DayEntry> = emptyList()

    /** Użytkownik ruszył pola formularza — świeże dane z bazy go już nie nadpiszą. */
    private var formDirty = false

    /** Aktywny listener Firestore — odpinany w onStop, wpinany z powrotem w onStart. */
    private var registration: ListenerRegistration? = null

    /** Data wpisana automatycznie; pozwala odróżnić ją od daty wybranej ręcznie. */
    private var autoFilledDate: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityWeightBinding.inflate(layoutInflater)
        setContentView(binding.root)
        setSupportActionBar(binding.toolbar)

        setDate(LocalDate.now().toString(), auto = true)
        binding.etDate.setOnClickListener { showDatePicker() }
        binding.btnSave.setOnClickListener { saveEntry() }

        binding.etWeight.doOnTextChanged { _, _, _, _ -> formDirty = true }
        binding.etCalories.doOnTextChanged { _, _, _, _ -> formDirty = true }

        binding.swipeRefresh.setColorSchemeColors(ContextCompat.getColor(this, R.color.verdigris))
        binding.swipeRefresh.setProgressBackgroundColorSchemeColor(
            ContextCompat.getColor(this, R.color.bone)
        )
        binding.swipeRefresh.setOnRefreshListener { refreshFromServer() }

        // Wykres sam czyta poziome przesunięcia — nawigacja gestem musi go omijać.
        guardFromSwipeNav(binding.trendChart)

        requestNotificationPermission()
    }

    /**
     * Wejście na ekran (także powrót z tła) wpina listener od nowa, więc aplikacja
     * nie wymaga restartu, żeby pokazać aktualne dane.
     */
    override fun onStart() {
        super.onStart()
        val today = LocalDate.now().toString()
        if (binding.etDate.text.toString() == autoFilledDate && autoFilledDate != today) {
            setDate(today, auto = true)
            prefillFormForDate(today)
        }
        signInAndListen()
    }

    override fun onStop() {
        super.onStop()
        FirestoreSync.markBackgrounded()
        registration?.remove()
        registration = null
    }

    // ---------- Nawigacja gestem ----------

    override fun onSwipeLeft() {
        startActivity(Intent(this, ExerciseActivity::class.java))
        @Suppress("DEPRECATION")
        overridePendingTransition(R.anim.slide_in_right, R.anim.slide_out_left)
    }

    // ---------- Daily reminders (weight / kcal) ----------

    private fun requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), RC_NOTIF)
                return
            }
        }
        checkExactAlarmAndSchedule()
    }

    private fun checkExactAlarmAndSchedule() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val am = getSystemService(ALARM_SERVICE) as AlarmManager
            if (!am.canScheduleExactAlarms() && !prefs.getBoolean("alarm_perm_asked", false)) {
                prefs.edit().putBoolean("alarm_perm_asked", true).apply()
                AlertDialog.Builder(this)
                    .setTitle("Uprawnienie do alarmów")
                    .setMessage("Aby powiadomienia (waga / kcal) były punktualne, zezwól aplikacji na planowanie dokładnych alarmów.")
                    .setPositiveButton("Ustawienia") { _, _ ->
                        startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:$packageName")))
                    }
                    .setNegativeButton("Pomiń", null)
                    .show()
                return
            }
        }
        NotificationScheduler.scheduleAll(this)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == RC_NOTIF && grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            checkExactAlarmAndSchedule()
        }
    }

    companion object {
        private const val RC_NOTIF = 42

        /** Długość historii pokazywanej na ekranie i szerokość wykresu (w dniach). */
        private const val HISTORY_DAYS = 30

        /** Okno średniej kroczącej — tak jak `renderCaloriesVsWeight3` w webie. */
        private const val TREND_WINDOW_DAYS = 3

        /** Ile brakujących dni wymieniamy z nazwy w ostrzeżeniu pod wykresem. */
        private const val WARNING_DAYS_SHOWN = 7

        /** Próg kolorowania średniego spożycia kalorii (tak jak `INTAKE_TARGET` w webie). */
        private const val INTAKE_TARGET_KCAL = 2500
    }

    // ---------- Form ----------

    private fun setDate(date: String, auto: Boolean) {
        binding.etDate.setText(date)
        autoFilledDate = if (auto) date else null
    }

    private fun showDatePicker() {
        val current = binding.etDate.text.toString().let {
            runCatching { LocalDate.parse(it) }.getOrDefault(LocalDate.now())
        }
        val cal = Calendar.getInstance().apply {
            set(current.year, current.monthValue - 1, current.dayOfMonth)
        }
        DatePickerDialog(this, { _, y, m, d ->
            val picked = LocalDate.of(y, m + 1, d).toString()
            setDate(picked, auto = false)
            prefillFormForDate(picked)
        }, cal.get(Calendar.YEAR), cal.get(Calendar.MONTH), cal.get(Calendar.DAY_OF_MONTH)).show()
    }

    private fun prefillFormForDate(dateStr: String) {
        val entry = cachedEntries.find { it.date == dateStr }?.takeUnless { it.isEmpty }
        if (entry != null) {
            binding.etWeight.setText(entry.weight?.let { "%.1f".format(it) } ?: "")
            binding.etCalories.setText(entry.calories?.toString() ?: "")
            binding.btnSave.text = getString(R.string.weight_update)
        } else {
            binding.etWeight.text?.clear()
            binding.etCalories.text?.clear()
            binding.btnSave.text = getString(R.string.weight_save)
        }
        // Wypełnienie z bazy nie jest zmianą użytkownika, mimo że odpaliło watchery.
        formDirty = false
    }

    // ---------- Firebase ----------

    private fun signInAndListen() {
        if (auth.currentUser != null) {
            startListening()
            return
        }
        auth.signInAnonymously()
            .addOnSuccessListener { startListening() }
            .addOnFailureListener {
                binding.swipeRefresh.isRefreshing = false
                showToast("Błąd połączenia z Firebase")
            }
    }

    /**
     * Po powrocie z dłuższego tła samo wpięcie nasłuchu potrafi oddać dane
     * z pamięci podręcznej, więc dokładamy wymuszony odczyt z serwera —
     * dzięki temu wpisy dodane w międzyczasie z weba widać od razu.
     */
    private fun startListening() {
        FirestoreSync.prepare(db) { wasStale ->
            if (isFinishing || isDestroyed) return@prepare
            listenToEntries()
            if (wasStale) refreshFromServer(manual = false)
        }
    }

    private fun saveEntry() {
        val date = binding.etDate.text.toString().trim()
        val weight = binding.etWeight.text.toString().replace(',', '.').toDoubleOrNull()
        val calories = binding.etCalories.text.toString().toLongOrNull()

        if (date.isEmpty() || weight == null) {
            showToast("Wprowadź datę i wagę")
            return
        }

        val data = mutableMapOf<String, Any>(
            "date" to date,
            "weight" to weight,
            "timestamp" to System.currentTimeMillis()
        )
        calories?.let { data["calories"] = it }

        weightsRef().document(date).set(data, com.google.firebase.firestore.SetOptions.merge())
            .addOnSuccessListener {
                // Formularz zgadza się z bazą — niech znów podąża za jej zmianami.
                formDirty = false
                showToast("Zapisano!")
            }
            .addOnFailureListener { showToast("Błąd zapisu") }
    }

    /**
     * Okno zapytania jest o [TREND_WINDOW_DAYS] dni szersze niż historia na ekranie —
     * dzięki temu najstarszy punkt wykresu ma komplet dni do średniej kroczącej.
     */
    private fun entriesQuery(): Query {
        val cutoff = LocalDate.now().minusDays((HISTORY_DAYS + TREND_WINDOW_DAYS).toLong()).toString()
        return weightsRef()
            .whereGreaterThanOrEqualTo("date", cutoff)
            .orderBy("date", Query.Direction.DESCENDING)
    }

    private fun listenToEntries() {
        registration?.remove()
        registration = entriesQuery().addSnapshotListener { snapshot, _ ->
            if (snapshot != null) applyDocuments(snapshot.documents)
            binding.swipeRefresh.isRefreshing = false
        }
    }

    /**
     * Gest w dół (a także powrót z tła, [manual] = false) — wymusza odczyt
     * z serwera, z pominięciem lokalnej pamięci podręcznej.
     */
    private fun refreshFromServer(manual: Boolean = true) {
        if (auth.currentUser == null) {
            signInAndListen()
            return
        }
        binding.swipeRefresh.isRefreshing = true
        entriesQuery().get(Source.SERVER)
            .addOnSuccessListener { snapshot ->
                binding.swipeRefresh.isRefreshing = false
                applyDocuments(snapshot.documents)
                if (manual) showToast(getString(R.string.refresh_done))
            }
            .addOnFailureListener {
                binding.swipeRefresh.isRefreshing = false
                if (manual) showToast(getString(R.string.refresh_failed))
            }
    }

    private fun applyDocuments(documents: List<DocumentSnapshot>) {
        cachedEntries = documents.mapNotNull { doc ->
            val date = doc.getString("date") ?: return@mapNotNull null
            DayEntry(date, doc.getDouble("weight"), doc.getLong("calories"))
        }

        // Formularz podąża za bazą, dopóki użytkownik sam czegoś nie wpisał.
        if (!formDirty) prefillFormForDate(binding.etDate.text.toString())

        // Lista pokazuje deklarowane 30 dni; nadmiarowe dni z zapytania służą wykresowi.
        val historyCutoff = LocalDate.now().minusDays(HISTORY_DAYS.toLong()).toString()
        renderSummary()
        renderList(cachedEntries.filter { it.weight != null && it.date >= historyCutoff })
        renderTrend()
    }

    // ---------- Podsumowanie (3 i 7 dni) ----------

    private data class WeightWindowStat(
        val avg: Double,
        val count: Int,
        val daysCount: Int,
        val firstDate: String,
        val lastDate: String
    )

    private data class IntakeWindowStat(
        val avgCal: Int,
        val count: Int,
        val daysCount: Int,
        val firstDate: String,
        val lastDate: String
    )

    /**
     * Androidowy odpowiednik kafelków dashboardu z wersji webowej (`renderDashboard`
     * w `WEB/js/ui.js`): średnia krocząca wagi (3 i 7 dni, z odniesieniem do dnia
     * poprzedniego) oraz średnie spożycie kalorii (3 i 7 dni; gdy dziś jeszcze brak
     * wpisu kalorii, okno kończy się na wczoraj).
     */
    private fun renderSummary() {
        val byDate = cachedEntries.associateBy { it.date }
        val today = LocalDate.now()
        val yesterday = today.minusDays(1)

        val ink = ContextCompat.getColor(this, R.color.ink)
        val inkSoft = ContextCompat.getColor(this, R.color.ink_soft)
        val verdigris = ContextCompat.getColor(this, R.color.verdigris)
        val terracotta = ContextCompat.getColor(this, R.color.terracotta)
        val ochreDeep = ContextCompat.getColor(this, R.color.ochre_deep)

        fun avgWeightWindow(anchor: LocalDate, daysCount: Int): WeightWindowStat? {
            var sum = 0.0
            var n = 0
            val firstDate = anchor.minusDays((daysCount - 1).toLong()).toString()
            val lastDate = anchor.toString()
            for (k in (daysCount - 1) downTo 0) {
                val iso = anchor.minusDays(k.toLong()).toString()
                val w = byDate[iso]?.weight ?: continue
                if (w > 0.0) {
                    sum += w
                    n++
                }
            }
            return if (n > 0) WeightWindowStat(sum / n, n, daysCount, firstDate, lastDate) else null
        }

        fun bindWeightSlot(
            daysCount: Int,
            valView: TextView,
            unitView: TextView,
            subView: TextView,
            wrapView: View
        ) {
            val current = avgWeightWindow(today, daysCount)
            val prev = avgWeightWindow(yesterday, daysCount)
            if (current != null) {
                val currentText = "%.1f".format(current.avg)
                valView.text = currentText
                valView.setTextColor(ink)
                unitView.visibility = View.VISIBLE
                if (prev != null) {
                    val prevText = "%.1f".format(prev.avg)
                    val currentTenths = ("%.1f".format(Locale.US, current.avg).toDouble() * 10).roundToInt()
                    val prevTenths = ("%.1f".format(Locale.US, prev.avg).toDouble() * 10).roundToInt()
                    val diffTenths = currentTenths - prevTenths
                    val diffText = (if (diffTenths > 0) "+" else "") + "%.1f".format(diffTenths / 10.0)
                    val subColor = when {
                        diffTenths < 0 -> verdigris
                        diffTenths > 0 -> terracotta
                        else -> inkSoft
                    }
                    subView.text = getString(R.string.summary_yesterday, prevText)
                    subView.setTextColor(subColor)
                    TooltipCompat.setTooltipText(
                        wrapView,
                        getString(
                            R.string.summary_weight_tooltip_prev,
                            current.count, daysCount, current.firstDate, current.lastDate, currentText,
                            prev.firstDate, prev.lastDate, prevText, diffText
                        )
                    )
                } else {
                    val range = "${dayLabel(current.firstDate)}–${dayLabel(current.lastDate)}"
                    subView.text = if (current.count < daysCount) {
                        getString(R.string.summary_range_partial, range, current.count, daysCount)
                    } else {
                        range
                    }
                    subView.setTextColor(inkSoft)
                    TooltipCompat.setTooltipText(
                        wrapView,
                        getString(
                            R.string.summary_weight_tooltip,
                            current.count, daysCount, current.firstDate, current.lastDate, currentText
                        )
                    )
                }
            } else {
                valView.text = getString(R.string.summary_missing)
                valView.setTextColor(inkSoft)
                unitView.visibility = View.GONE
                subView.text = getString(R.string.summary_no_data)
                subView.setTextColor(inkSoft)
                TooltipCompat.setTooltipText(
                    wrapView,
                    getString(R.string.summary_weight_tooltip_empty, daysCount)
                )
            }
        }

        bindWeightSlot(
            3,
            binding.summaryWeight3,
            binding.summaryWeight3Unit,
            binding.summaryWeight3Sub,
            binding.summaryWeight3Wrap
        )
        bindWeightSlot(
            7,
            binding.summaryWeight7,
            binding.summaryWeight7Unit,
            binding.summaryWeight7Sub,
            binding.summaryWeight7Wrap
        )

        val todayCal = byDate[today.toString()]?.calories
        val kcalAnchor = if (todayCal != null && todayCal > 0L) today else yesterday

        fun avgIntakeWindow(daysCount: Int): IntakeWindowStat? {
            var sumCal = 0L
            var n = 0
            val firstDate = kcalAnchor.minusDays((daysCount - 1).toLong()).toString()
            val lastDate = kcalAnchor.toString()
            for (k in (daysCount - 1) downTo 0) {
                val iso = kcalAnchor.minusDays(k.toLong()).toString()
                val cal = byDate[iso]?.calories ?: continue
                if (cal > 0L) {
                    sumCal += cal
                    n++
                }
            }
            if (n == 0) return null
            return IntakeWindowStat((sumCal.toDouble() / n).roundToInt(), n, daysCount, firstDate, lastDate)
        }

        fun bindIntakeSlot(
            daysCount: Int,
            valView: TextView,
            unitView: TextView,
            subView: TextView,
            wrapView: View
        ) {
            val stat = avgIntakeWindow(daysCount)
            if (stat != null) {
                val isBelow = stat.avgCal < INTAKE_TARGET_KCAL
                valView.text = stat.avgCal.toString()
                valView.setTextColor(if (isBelow) verdigris else ochreDeep)
                unitView.visibility = View.VISIBLE
                val range = "${dayLabel(stat.firstDate)}–${dayLabel(stat.lastDate)}"
                subView.text = if (stat.count < stat.daysCount) {
                    getString(R.string.summary_range_partial, range, stat.count, stat.daysCount)
                } else {
                    range
                }
                subView.setTextColor(inkSoft)
                TooltipCompat.setTooltipText(
                    wrapView,
                    getString(
                        R.string.summary_intake_tooltip,
                        stat.count, stat.daysCount, stat.firstDate, stat.lastDate, stat.avgCal
                    )
                )
            } else {
                valView.text = getString(R.string.summary_missing)
                valView.setTextColor(inkSoft)
                unitView.visibility = View.GONE
                subView.text = getString(R.string.summary_no_data)
                subView.setTextColor(inkSoft)
                TooltipCompat.setTooltipText(
                    wrapView,
                    getString(R.string.summary_intake_tooltip_empty, daysCount)
                )
            }
        }

        bindIntakeSlot(
            3,
            binding.summaryKcal3,
            binding.summaryKcal3Unit,
            binding.summaryKcal3Sub,
            binding.summaryKcal3Wrap
        )
        bindIntakeSlot(
            7,
            binding.summaryKcal7,
            binding.summaryKcal7Unit,
            binding.summaryKcal7Sub,
            binding.summaryKcal7Wrap
        )
    }

    // ---------- Wykres trendu ----------

    /**
     * Androidowy odpowiednik webowego `renderCaloriesVsWeight3`
     * (C:\git\Monitor\js\charts.js): 3-dniowa średnia krocząca liczona na
     * **ciągłej** osi dni kalendarzowych, nie tylko na dniach z wpisem.
     *
     * Waga dnia D to średnia z okna `[D−2 … D]`, a kalorie z okna przesuniętego
     * o dobę `[D−3 … D−1]` — kalorie danego dnia wpisuje się zwykle wieczorem
     * albo nazajutrz. Zmiana wagi liczona jest względem pierwszego widocznego
     * punktu, więc wykres pokazuje przebieg redukcji, a nie wartości bezwzględne.
     */
    private fun renderTrend() {
        val byDate = cachedEntries.associateBy { it.date }
        val oldest = cachedEntries.minByOrNull { it.date }?.date
        if (oldest == null) {
            binding.trendChart.setData(emptyList())
            binding.trendWarning.visibility = View.GONE
            return
        }

        val today = LocalDate.now()
        val days = generateSequence(LocalDate.parse(oldest)) { it.plusDays(1) }
            .takeWhile { !it.isAfter(today) }
            .map { it.toString() }
            .toList()

        /** Średnia pola w oknie `[anchor−back … anchor−front]` po dniach, które mają wartość. */
        fun average(anchor: Int, front: Int, back: Int, value: (DayEntry) -> Double?): Float? {
            var sum = 0.0
            var count = 0
            for (offset in front..back) {
                val index = anchor - offset
                if (index < 0) continue
                val v = byDate[days[index]]?.let(value) ?: continue
                if (v <= 0.0) continue
                sum += v
                count++
            }
            return if (count > 0) (sum / count).toFloat() else null
        }

        val weightAvg = days.indices.map { average(it, 0, TREND_WINDOW_DAYS - 1) { e -> e.weight } }
        val kcalAvg = days.indices.map {
            average(it, 1, TREND_WINDOW_DAYS) { e -> e.calories?.toDouble() }
        }

        // Średnie liczymy z pełnego pobranego zakresu, pokazujemy ostatnie 30 dni.
        val from = (days.size - HISTORY_DAYS).coerceAtLeast(0)
        val viewDays = days.subList(from, days.size)
        val viewWeight = weightAvg.subList(from, weightAvg.size)
        val viewKcal = kcalAvg.subList(from, kcalAvg.size)

        val baseline = viewWeight.firstOrNull { it != null }

        binding.trendChart.setData(
            viewDays.indices.map { i ->
                TrendChartView.Point(
                    label = dayLabel(viewDays[i]),
                    weightDelta = if (baseline == null) null else viewWeight[i]?.minus(baseline),
                    calories = viewKcal[i]
                )
            }
        )
        renderTrendWarning(viewDays, byDate)
    }

    /** Bez pomiarów wagi średnia krocząca kłamie — mówimy wprost, których dni brakuje. */
    private fun renderTrendWarning(viewDays: List<String>, byDate: Map<String, DayEntry>) {
        val missing = viewDays.filter { byDate[it]?.weight == null }
        if (missing.isEmpty()) {
            binding.trendWarning.visibility = View.GONE
            return
        }
        val shown = missing.takeLast(WARNING_DAYS_SHOWN).joinToString(", ") { dayLabel(it) }
        val listed = if (missing.size > WARNING_DAYS_SHOWN) {
            getString(R.string.trend_missing_more, shown, missing.size - WARNING_DAYS_SHOWN)
        } else {
            shown
        }
        binding.trendWarning.text = getString(R.string.trend_missing, missing.size, listed)
        binding.trendWarning.visibility = View.VISIBLE
    }

    /** "2026-08-31" → "31.08" — na osi X mieści się tylko dzień i miesiąc. */
    private fun dayLabel(date: String) = "${date.substring(8, 10)}.${date.substring(5, 7)}"

    private fun renderList(entries: List<DayEntry>) {
        val container = binding.listContainer
        container.removeAllViews()

        val ink = ContextCompat.getColor(this, R.color.ink)
        val inkSoft = ContextCompat.getColor(this, R.color.ink_soft)
        val ochreDeep = ContextCompat.getColor(this, R.color.ochre_deep)
        val fraunces = ResourcesCompat.getFont(this, R.font.fraunces_semibold)
        val italic = ResourcesCompat.getFont(this, R.font.fraunces_italic)
        val mono = ResourcesCompat.getFont(this, R.font.dm_mono)
        val monoMed = ResourcesCompat.getFont(this, R.font.dm_mono_medium)

        if (entries.isEmpty()) {
            TextView(this).apply {
                text = getString(R.string.weight_empty)
                typeface = italic
                setTextColor(inkSoft)
                textSize = 16f
                setPadding(0, dp(16), 0, dp(8))
                container.addView(this)
            }
            return
        }

        entries.forEach { (date, weightOrNull, calories) ->
            val weight = weightOrNull ?: return@forEach
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                background = ContextCompat.getDrawable(this@WeightActivity, R.drawable.row_rule)
                setPadding(0, dp(15), 0, dp(15))
            }

            TextView(this).apply {
                text = date
                typeface = mono
                setTextColor(inkSoft)
                textSize = 13f
                letterSpacing = 0.02f
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                row.addView(this)
            }

            TextView(this).apply {
                text = "%.1f".format(weight)
                typeface = fraunces
                setTextColor(ink)
                textSize = 23f
                row.addView(this)
            }

            TextView(this).apply {
                text = " kg"
                typeface = mono
                setTextColor(inkSoft)
                textSize = 12f
                row.addView(this)
            }

            if (calories != null) {
                TextView(this).apply {
                    text = "$calories kcal"
                    typeface = monoMed
                    setTextColor(ochreDeep)
                    textSize = 11f
                    background = ContextCompat.getDrawable(this@WeightActivity, R.drawable.pill_ochre)
                    setPadding(dp(10), dp(4), dp(10), dp(5))
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { marginStart = dp(12) }
                    row.addView(this)
                }
            }

            container.addView(row)
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun weightsRef() = db
        .collection("artifacts").document(appId)
        .collection("users").document(userId)
        .collection("weights")

    private fun showToast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
}
