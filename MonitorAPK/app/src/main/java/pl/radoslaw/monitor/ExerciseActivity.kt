package pl.radoslaw.monitor

import android.app.DatePickerDialog
import android.content.res.ColorStateList
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import com.google.android.material.chip.ChipGroup
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import com.google.firebase.firestore.Source
import pl.radoslaw.monitor.databinding.ActivityExerciseBinding
import java.time.LocalDate
import java.util.Calendar
import kotlin.math.roundToLong

class ExerciseActivity : SwipeNavActivity() {

    private lateinit var binding: ActivityExerciseBinding

    private val auth by lazy { FirebaseAuth.getInstance() }
    private val db by lazy { FirebaseFirestore.getInstance() }

    private val userId = "radek"
    private val appId = "weight-tracker-cloud"

    /**
     * Jedno śledzone ćwiczenie: pole [key] w Firestore, etykieta [label]/[unit],
     * krok steppera [step] i liczba miejsc po przecinku [decimals] (dystanse w km
     * zapisujemy ułamkowo, powtórzenia i minuty całkowicie).
     */
    private data class Exercise(
        val key: String,
        val label: String,
        val unit: String,
        val step: Double,
        val decimals: Int,
        val iconRes: Int,
        val colorRes: Int
    )

    // Klucze i kroki muszą odpowiadać polom zapisywanym przez aplikację webową
    // (C:\git\Monitor\js\firebase.js: saveActivity) — inaczej wpisy z Androida i weba
    // trafiają w różne miejsca i się nie synchronizują.
    private val exercises = listOf(
        Exercise("trucht_km", "Trucht", "km", 1.0, 1, R.drawable.ic_run, R.color.terracotta_dark),
        Exercise("rower_km", "Rower", "km", 1.0, 1, R.drawable.ic_bike, R.color.ochre),
        Exercise("silownia_min", "Siłownia", "min", 15.0, 0, R.drawable.ic_stopwatch, R.color.terracotta),
        Exercise("podciagniecia", "Drążek", "powt.", 1.0, 0, R.drawable.ic_pullup, R.color.verdigris),
        Exercise("pompki", "Pompki", "powt.", 25.0, 0, R.drawable.ic_pushup, R.color.ochre_deep),
        Exercise("roller_ab", "Roller AB", "powt.", 10.0, 0, R.drawable.ic_abwheel, R.color.verdigris_dark)
    )

    private val values = HashMap<String, Double>()
    private val valueViews = HashMap<String, TextView>()

    private var cachedEntries: List<Pair<String, Map<String, Double>>> = emptyList()

    /** Ostatnia zapisana waga — podstawa wyliczenia spalonych kalorii metodą MET. */
    private var latestWeight: Double? = null

    /** Użytkownik ruszył steppery — świeże dane z bazy go już nie nadpiszą. */
    private var formDirty = false

    private var registration: ListenerRegistration? = null
    private var autoFilledDate: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityExerciseBinding.inflate(layoutInflater)
        setContentView(binding.root)
        setSupportActionBar(binding.toolbar)
        binding.toolbar.setNavigationOnClickListener { goBack() }

        setDate(LocalDate.now().toString(), auto = true)
        binding.etDate.setOnClickListener { showDatePicker() }
        binding.btnSave.setOnClickListener { saveEntry() }

        binding.swipeRefresh.setColorSchemeColors(ContextCompat.getColor(this, R.color.verdigris))
        binding.swipeRefresh.setProgressBackgroundColorSchemeColor(
            ContextCompat.getColor(this, R.color.bone)
        )
        binding.swipeRefresh.setOnRefreshListener { refreshFromServer() }

        buildStepperRows()
    }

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

    override fun onSwipeRight() = goBack()

    private fun goBack() = finish()

    /** Powrót — gestem, strzałką czy przyciskiem systemowym — wysuwa ekran w prawo. */
    override fun finish() {
        super.finish()
        @Suppress("DEPRECATION")
        overridePendingTransition(R.anim.slide_in_left, R.anim.slide_out_right)
    }

    // ---------- Stepper rows ----------

    private fun buildStepperRows() {
        val container = binding.exerciseContainer
        val ink = ContextCompat.getColor(this, R.color.ink)
        val inkSoft = ContextCompat.getColor(this, R.color.ink_soft)
        val fraunces = ResourcesCompat.getFont(this, R.font.fraunces_semibold)
        val mono = ResourcesCompat.getFont(this, R.font.dm_mono)
        val monoMed = ResourcesCompat.getFont(this, R.font.dm_mono_medium)

        exercises.forEachIndexed { index, ex ->
            values[ex.key] = 0.0

            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(if (index == 0) 0 else 12), 0, dp(12))
            }

            // Graphic badge
            ImageView(this).apply {
                setImageResource(ex.iconRes)
                background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.badge_circle)
                backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this@ExerciseActivity, ex.colorRes))
                val pad = dp(9)
                setPadding(pad, pad, pad, pad)
                layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
                row.addView(this)
            }

            // Label + unit caption
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    .apply { marginStart = dp(12) }

                TextView(this@ExerciseActivity).apply {
                    text = ex.label
                    typeface = fraunces
                    setTextColor(ink)
                    textSize = 14f
                    addView(this)
                }

                TextView(this@ExerciseActivity).apply {
                    text = ex.unit
                    typeface = mono
                    setTextColor(inkSoft)
                    textSize = 10f
                    letterSpacing = 0.08f
                    addView(this)
                }

                row.addView(this)
            }

            // [-] stepper
            row.addView(stepperKey("–", ink, fraunces) { adjust(ex, -ex.step) })

            // Value readout — dotknięcie pozwala wpisać dokładną wartość
            val valueView = TextView(this).apply {
                text = format(0.0, ex.decimals)
                typeface = monoMed
                setTextColor(ink)
                textSize = 20f
                gravity = Gravity.CENTER
                isClickable = true
                isFocusable = true
                layoutParams = LinearLayout.LayoutParams(dp(62), LinearLayout.LayoutParams.WRAP_CONTENT)
                setOnClickListener { showValueDialog(ex) }
            }
            valueViews[ex.key] = valueView
            row.addView(valueView)

            // [+] stepper — adds a full set at once
            row.addView(stepperKey("+", ink, fraunces) { adjust(ex, ex.step) })

            container.addView(row)

            if (index < exercises.lastIndex) {
                container.addView(View(this).apply {
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, dp(1)
                    )
                    setBackgroundColor(ContextCompat.getColor(this@ExerciseActivity, R.color.rule_soft))
                })
            }
        }
    }

    private fun stepperKey(
        glyph: String,
        ink: Int,
        font: android.graphics.Typeface?,
        onTap: () -> Unit
    ): TextView = TextView(this).apply {
        text = glyph
        typeface = font
        setTextColor(ink)
        textSize = 18f
        gravity = Gravity.CENTER
        includeFontPadding = false
        background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.stepper_btn)
        isClickable = true
        isFocusable = true
        layoutParams = LinearLayout.LayoutParams(dp(42), dp(42))
        setOnClickListener { onTap() }
    }

    private fun adjust(ex: Exercise, delta: Double) {
        formDirty = true
        setValue(ex, (values[ex.key] ?: 0.0) + delta)
    }

    private fun setValue(ex: Exercise, value: Double) {
        val v = value.coerceAtLeast(0.0)
        values[ex.key] = v
        valueViews[ex.key]?.text = format(v, ex.decimals)
    }

    /** Ręczne wpisanie wartości — kroki nie wystarczają przy dystansach w km. */
    private fun showValueDialog(ex: Exercise) {
        val input = EditText(this).apply {
            inputType = if (ex.decimals > 0) {
                InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            } else {
                InputType.TYPE_CLASS_NUMBER
            }
            typeface = ResourcesCompat.getFont(this@ExerciseActivity, R.font.dm_mono)
            setText(format(values[ex.key] ?: 0.0, ex.decimals))
            setSelection(text.length)
            val pad = dp(20)
            setPadding(pad, dp(12), pad, dp(12))
        }
        AlertDialog.Builder(this)
            .setTitle(getString(R.string.exercise_value_dialog_title, ex.label, ex.unit))
            .setView(input)
            .setPositiveButton(R.string.dialog_ok) { _, _ ->
                val parsed = input.text.toString().replace(',', '.').toDoubleOrNull()
                if (parsed != null) {
                    formDirty = true
                    setValue(ex, parsed)
                }
            }
            .setNegativeButton(R.string.dialog_cancel, null)
            .show()
    }

    private fun format(value: Double, decimals: Int): String =
        if (decimals > 0) "%.${decimals}f".format(value) else value.roundToLong().toString()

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
        val entry = cachedEntries.find { it.first == dateStr }
        exercises.forEach { ex ->
            setValue(ex, entry?.second?.get(ex.key) ?: 0.0)
        }
        binding.btnSave.text = getString(
            if (entry != null) R.string.exercise_update else R.string.exercise_save
        )
        // Wypełnienie z bazy nie jest zmianą użytkownika.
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
        if (date.isEmpty()) {
            showToast("Wybierz datę")
            return
        }
        if (exercises.all { (values[it.key] ?: 0.0) <= 0.0 }) {
            showToast("Dodaj choć jedno ćwiczenie")
            return
        }

        val data = mutableMapOf<String, Any?>(
            "date" to date,
            "timestamp" to System.currentTimeMillis()
        )
        // Web zapisuje null dla pustych pól — trzymamy ten sam kształt dokumentu.
        exercises.forEach { ex ->
            val v = values[ex.key] ?: 0.0
            data[ex.key] = when {
                v <= 0.0 -> null
                ex.decimals > 0 -> v
                else -> v.roundToLong()
            }
        }
        val burned = burnedCalories()
        data["burnedCalories"] = if (burned > 0L) burned else null

        activitiesRef().document(date).set(data, SetOptions.merge())
            .addOnSuccessListener {
                // Formularz zgadza się z bazą — niech znów podąża za jej zmianami.
                formDirty = false
                showToast("Zapisano!")
            }
            .addOnFailureListener { showToast("Błąd zapisu") }
    }

    /**
     * Spalone kalorie metodą MET — ta sama formuła co w webowym `calcBurnedCalories`
     * (C:\git\Monitor\js\activity.js). Liczą się tylko trucht, rower i siłownia.
     */
    private fun burnedCalories(): Long {
        val weight = latestWeight ?: FALLBACK_WEIGHT_KG
        val trucht = values["trucht_km"] ?: 0.0
        val rower = values["rower_km"] ?: 0.0
        val silownia = values["silownia_min"] ?: 0.0

        var total = 0L
        if (trucht > 0.0) total += (MET_TRUCHT * weight * (trucht / (60.0 / 7.0))).roundToLong()
        if (rower > 0.0) total += (MET_ROWER * weight * (rower / 18.0)).roundToLong()
        if (silownia > 0.0) total += (MET_SILOWNIA * weight * (silownia / 60.0)).roundToLong()
        return total
    }

    private fun entriesQuery(): Query {
        val cutoff = LocalDate.now().minusDays(30).toString()
        return activitiesRef()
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
            val map = exercises.associate { it.key to (doc.getDouble(it.key) ?: 0.0) }
            date to map
        }
        // Zapytanie jest posortowane malejąco po dacie, więc pierwszy wpis z wagą
        // jest najświeższy — tak samo jak w webie (ostatni element rosnącej listy).
        latestWeight = documents.firstNotNullOfOrNull { it.getDouble("weight") }

        // Formularz podąża za bazą, dopóki użytkownik sam czegoś nie ustawił.
        if (!formDirty) prefillFormForDate(binding.etDate.text.toString())
        renderList(cachedEntries)
    }

    private fun renderList(entries: List<Pair<String, Map<String, Double>>>) {
        val container = binding.listContainer
        container.removeAllViews()

        val inkSoft = ContextCompat.getColor(this, R.color.ink_soft)
        val ochreDeep = ContextCompat.getColor(this, R.color.ochre_deep)
        val mono = ResourcesCompat.getFont(this, R.font.dm_mono)
        val monoMed = ResourcesCompat.getFont(this, R.font.dm_mono_medium)
        val italic = ResourcesCompat.getFont(this, R.font.fraunces_italic)

        val visible = entries.filter { (_, map) -> map.values.any { it > 0.0 } }

        if (visible.isEmpty()) {
            TextView(this).apply {
                text = getString(R.string.exercise_empty)
                typeface = italic
                setTextColor(inkSoft)
                textSize = 16f
                setPadding(0, dp(16), 0, dp(8))
                container.addView(this)
            }
            return
        }

        visible.forEach { (date, map) ->
            val block = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.row_rule)
                setPadding(0, dp(15), 0, dp(15))
            }

            TextView(this).apply {
                text = date
                typeface = mono
                setTextColor(inkSoft)
                textSize = 13f
                letterSpacing = 0.02f
                block.addView(this)
            }

            // Chipy z ikoną i wartością zawijają się dynamicznie w ChipGroup — żaden nie zostanie ściśnięty.
            val chips = ChipGroup(this).apply {
                isSingleLine = false
                chipSpacingHorizontal = dp(8)
                chipSpacingVertical = dp(6)
                setPadding(0, dp(8), 0, 0)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                )
            }

            exercises.forEach { ex ->
                val v = map[ex.key] ?: 0.0
                if (v <= 0.0) return@forEach

                val valueText = "${format(v, ex.decimals)} ${ex.unit}"
                val iconColorRes = if (ex.colorRes == R.color.ochre) R.color.ochre_deep else ex.colorRes

                val pill = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.pill_ochre)
                    setPadding(dp(9), dp(4), dp(10), dp(5))
                    contentDescription = "${ex.label} $valueText"
                    tooltipText = "${ex.label}: $valueText"
                    layoutParams = ChipGroup.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    )
                }

                ImageView(this).apply {
                    setImageResource(ex.iconRes)
                    imageTintList = ColorStateList.valueOf(
                        ContextCompat.getColor(this@ExerciseActivity, iconColorRes)
                    )
                    layoutParams = LinearLayout.LayoutParams(dp(14), dp(14)).apply {
                        marginEnd = dp(5)
                    }
                    pill.addView(this)
                }

                TextView(this).apply {
                    text = valueText
                    typeface = monoMed
                    setTextColor(ochreDeep)
                    textSize = 11f
                    maxLines = 1
                    setSingleLine(true)
                    pill.addView(this)
                }

                chips.addView(pill)
            }
            block.addView(chips)
            container.addView(block)
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    // Ten sam dokument co WeightActivity (kolekcja "weights") — merge:true w saveEntry()
    // dopisuje pola ćwiczeń bez nadpisywania wagi/kalorii, zgodnie ze schematem webu.
    private fun activitiesRef() = db
        .collection("artifacts").document(appId)
        .collection("users").document(userId)
        .collection("weights")

    private fun showToast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()

    private companion object {
        const val MET_TRUCHT = 8.7
        const val MET_ROWER = 7.5
        const val MET_SILOWNIA = 4.0
        const val FALLBACK_WEIGHT_KG = 117.0
    }
}
