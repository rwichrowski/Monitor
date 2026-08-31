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
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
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

class WeightActivity : SwipeNavActivity() {

    private lateinit var binding: ActivityWeightBinding

    private val auth by lazy { FirebaseAuth.getInstance() }
    private val db by lazy { FirebaseFirestore.getInstance() }

    private val userId = "radek"
    private val appId = "weight-tracker-cloud"

    private val prefs by lazy { getSharedPreferences("prefs", MODE_PRIVATE) }

    private var cachedEntries: List<Triple<String, Double, Long?>> = emptyList()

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
        val entry = cachedEntries.find { it.first == dateStr }
        if (entry != null) {
            binding.etWeight.setText("%.1f".format(entry.second))
            binding.etCalories.setText(entry.third?.toString() ?: "")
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

    private fun entriesQuery(): Query {
        val cutoff = LocalDate.now().minusDays(30).toString()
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
            val weight = doc.getDouble("weight") ?: return@mapNotNull null
            Triple(date, weight, doc.getLong("calories"))
        }

        // Formularz podąża za bazą, dopóki użytkownik sam czegoś nie wpisał.
        if (!formDirty) prefillFormForDate(binding.etDate.text.toString())
        renderList(cachedEntries)
    }

    private fun renderList(entries: List<Triple<String, Double, Long?>>) {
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

        entries.forEach { (date, weight, calories) ->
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
