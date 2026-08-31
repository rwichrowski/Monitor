package pl.radoslaw.monitor

import com.google.firebase.firestore.FirebaseFirestore

/**
 * Po dłuższym pobycie w tle (Doze, uśpiony ekran) strumień Firestore bywa martwy,
 * choć klient wciąż uważa go za żywy — świeżo wpięty nasłuch oddaje wtedy tylko
 * dane z pamięci podręcznej i ekran pokazuje nieaktualne wpisy. Krótkie
 * przełączenie sieci zmusza SDK do zestawienia połączenia od nowa.
 *
 * Stan jest wspólny dla całego procesu, więc przejście między ekranami
 * (Waga ↔ Ćwiczenia) nie wywołuje zbędnego przełączania.
 */
object FirestoreSync {

    /** Po tylu milisekundach w tle traktujemy połączenie jako podejrzane. */
    private const val STALE_AFTER_MS = 30_000L

    private var backgroundedAt = 0L

    /** Wołane z onStop — od tej chwili liczymy czas spędzony w tle. */
    fun markBackgrounded() {
        backgroundedAt = System.currentTimeMillis()
    }

    /**
     * Przygotowuje klienta do odczytu i woła [onReady]. Parametr `wasStale` mówi,
     * czy połączenie trzeba było zestawić od nowa — wtedy warto dodatkowo
     * wymusić odczyt z serwera, zamiast czekać na synchronizację nasłuchu.
     */
    fun prepare(db: FirebaseFirestore, onReady: (wasStale: Boolean) -> Unit) {
        val since = backgroundedAt
        if (since == 0L || System.currentTimeMillis() - since < STALE_AFTER_MS) {
            onReady(false)
            return
        }
        backgroundedAt = 0L
        db.disableNetwork()
            .continueWithTask { db.enableNetwork() }
            .addOnCompleteListener { onReady(true) }
    }
}
