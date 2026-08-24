package pl.radoslaw.monitor

import android.app.DatePickerDialog
import android.content.res.ColorStateList
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.res.ResourcesCompat
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.google.firebase.firestore.SetOptions
import pl.radoslaw.monitor.databinding.ActivityExerciseBinding
import java.time.LocalDate
import java.util.Calendar

class ExerciseActivity : AppCompatActivity() {

    private lateinit var binding: ActivityExerciseBinding

    private val auth by lazy { FirebaseAuth.getInstance() }
    private val db by lazy { FirebaseFirestore.getInstance() }

    private val userId = "radek"
    private val appId = "weight-tracker-cloud"

    /** One trackable exercise: persisted [key], display [label]/[unit], stepper [step] and graphic. */
    private data class Exercise(
        val key: String,
        val label: String,
        val unit: String,
        val step: Int,
        val iconRes: Int,
        val colorRes: Int
    )

    // Klucze i kroki muszą odpowiadać polom zapisywanym przez aplikację webową
    // (C:\git\Monitor\js\firebase.js: saveActivity) — inaczej wpisy z Androida i weba
    // trafiają w różne miejsca i się nie synchronizują.
    private val exercises = listOf(
        Exercise("podciagniecia", "Drążek", "powt.", 5, R.drawable.ic_pullup, R.color.verdigris),
        Exercise("silownia_min", "Siłownia", "min", 15, R.drawable.ic_stopwatch, R.color.terracotta),
        Exercise("pompki", "Pompki", "powt.", 25, R.drawable.ic_pushup, R.color.ochre_deep),
        Exercise("roller_ab", "Roller AB", "powt.", 5, R.drawable.ic_abwheel, R.color.verdigris_dark)
    )

    private val values = HashMap<String, Int>()
    private val valueViews = HashMap<String, TextView>()

    private var cachedEntries: List<Pair<String, Map<String, Long>>> = emptyList()
    private var initialPrefillDone = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityExerciseBinding.inflate(layoutInflater)
        setContentView(binding.root)
        setSupportActionBar(binding.toolbar)
        binding.toolbar.setNavigationOnClickListener { finish() }

        binding.etDate.setText(LocalDate.now().toString())
        binding.etDate.setOnClickListener { showDatePicker() }
        binding.btnSave.setOnClickListener { saveEntry() }

        buildStepperRows()
        signInAndListen()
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
            values[ex.key] = 0

            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(if (index == 0) 0 else 14), 0, dp(14))
            }

            // Graphic badge
            ImageView(this).apply {
                setImageResource(ex.iconRes)
                background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.badge_circle)
                backgroundTintList = ColorStateList.valueOf(ContextCompat.getColor(this@ExerciseActivity, ex.colorRes))
                val pad = dp(11)
                setPadding(pad, pad, pad, pad)
                layoutParams = LinearLayout.LayoutParams(dp(46), dp(46))
                row.addView(this)
            }

            // Label + step caption
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    .apply { marginStart = dp(14) }

                TextView(this@ExerciseActivity).apply {
                    text = ex.label
                    typeface = fraunces
                    setTextColor(ink)
                    textSize = 15f
                    addView(this)
                }

                row.addView(this)
            }

            // [-] stepper
            row.addView(stepperKey("–", ink, fraunces) { adjust(ex.key, -ex.step) })

            // Value readout
            val valueView = TextView(this).apply {
                text = "0"
                typeface = monoMed
                setTextColor(ink)
                textSize = 22f
                gravity = Gravity.CENTER
                layoutParams = LinearLayout.LayoutParams(dp(56), LinearLayout.LayoutParams.WRAP_CONTENT)
            }
            valueViews[ex.key] = valueView
            row.addView(valueView)

            // [+] stepper — adds a full set at once
            row.addView(stepperKey("+", ink, fraunces) { adjust(ex.key, ex.step) })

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
        layoutParams = LinearLayout.LayoutParams(dp(46), dp(46))
        setOnClickListener { onTap() }
    }

    private fun adjust(key: String, delta: Int) {
        val next = ((values[key] ?: 0) + delta).coerceAtLeast(0)
        values[key] = next
        valueViews[key]?.text = next.toString()
    }

    private fun setValue(key: String, value: Int) {
        val v = value.coerceAtLeast(0)
        values[key] = v
        valueViews[key]?.text = v.toString()
    }

    // ---------- Form ----------

    private fun showDatePicker() {
        val current = binding.etDate.text.toString().let {
            runCatching { LocalDate.parse(it) }.getOrDefault(LocalDate.now())
        }
        val cal = Calendar.getInstance().apply {
            set(current.year, current.monthValue - 1, current.dayOfMonth)
        }
        DatePickerDialog(this, { _, y, m, d ->
            val picked = LocalDate.of(y, m + 1, d).toString()
            binding.etDate.setText(picked)
            prefillFormForDate(picked)
        }, cal.get(Calendar.YEAR), cal.get(Calendar.MONTH), cal.get(Calendar.DAY_OF_MONTH)).show()
    }

    private fun prefillFormForDate(dateStr: String) {
        val entry = cachedEntries.find { it.first == dateStr }
        exercises.forEach { ex ->
            setValue(ex.key, (entry?.second?.get(ex.key) ?: 0L).toInt())
        }
        binding.btnSave.text = getString(
            if (entry != null) R.string.exercise_update else R.string.exercise_save
        )
    }

    // ---------- Firebase ----------

    private fun signInAndListen() {
        if (auth.currentUser != null) {
            listenToEntries()
            return
        }
        auth.signInAnonymously()
            .addOnSuccessListener { listenToEntries() }
            .addOnFailureListener { showToast("Błąd połączenia z Firebase") }
    }

    private fun saveEntry() {
        val date = binding.etDate.text.toString().trim()
        if (date.isEmpty()) {
            showToast("Wybierz datę")
            return
        }
        if (exercises.all { (values[it.key] ?: 0) == 0 }) {
            showToast("Dodaj choć jedno ćwiczenie")
            return
        }

        val data = mutableMapOf<String, Any>(
            "date" to date,
            "timestamp" to System.currentTimeMillis()
        )
        exercises.forEach { data[it.key] = (values[it.key] ?: 0).toLong() }

        activitiesRef().document(date).set(data, SetOptions.merge())
            .addOnSuccessListener { showToast("Zapisano!") }
            .addOnFailureListener { showToast("Błąd zapisu") }
    }

    private fun listenToEntries() {
        val cutoff = LocalDate.now().minusDays(30).toString()
        activitiesRef()
            .whereGreaterThanOrEqualTo("date", cutoff)
            .orderBy("date", Query.Direction.DESCENDING)
            .addSnapshotListener { snapshot, _ ->
                cachedEntries = snapshot?.documents?.mapNotNull { doc ->
                    val date = doc.getString("date") ?: return@mapNotNull null
                    val map = exercises.associate { it.key to (doc.getLong(it.key) ?: 0L) }
                    date to map
                } ?: emptyList()

                if (!initialPrefillDone && snapshot != null) {
                    initialPrefillDone = true
                    prefillFormForDate(binding.etDate.text.toString())
                }
                renderList(cachedEntries)
            }
    }

    private fun renderList(entries: List<Pair<String, Map<String, Long>>>) {
        val container = binding.listContainer
        container.removeAllViews()

        val inkSoft = ContextCompat.getColor(this, R.color.ink_soft)
        val ochreDeep = ContextCompat.getColor(this, R.color.ochre_deep)
        val mono = ResourcesCompat.getFont(this, R.font.dm_mono)
        val monoMed = ResourcesCompat.getFont(this, R.font.dm_mono_medium)
        val italic = ResourcesCompat.getFont(this, R.font.fraunces_italic)

        val visible = entries.filter { (_, map) -> map.values.any { it > 0L } }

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

            val chips = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(8), 0, 0)
                // wrap not supported by LinearLayout; rows are short enough to stay on one line
            }
            exercises.forEach { ex ->
                val v = map[ex.key] ?: 0L
                if (v > 0L) {
                    TextView(this).apply {
                        text = "${ex.label} $v"
                        typeface = monoMed
                        setTextColor(ochreDeep)
                        textSize = 11f
                        background = ContextCompat.getDrawable(this@ExerciseActivity, R.drawable.pill_ochre)
                        setPadding(dp(10), dp(4), dp(10), dp(5))
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.WRAP_CONTENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { marginEnd = dp(8) }
                        chips.addView(this)
                    }
                }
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
}
