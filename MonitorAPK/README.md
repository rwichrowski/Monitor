# Monitor — Android

Androidowy klient trackera redukcji masy ciała **Monitor** — tego samego, który działa jako
aplikacja webowa. Obie wersje zapisują dane do **wspólnej bazy Firestore**, więc wagę wpisaną
rano na telefonie zobaczysz wieczorem w przeglądarce i odwrotnie.

Aplikacja powstała po to, żeby codzienne wpisy dało się zrobić w kilka sekund, kciukiem, bez
otwierania laptopa — stąd nacisk na steppery zamiast klawiatury, nawigację gestem i przypomnienia.

## Funkcje

- **Dziennik wagi** — waga (kg) i kalorie spożyte (kcal) na wybrany dzień. Ponowne wejście na
  zapisany dzień wypełnia formularz istniejącymi wartościami, a przycisk zmienia się na
  „Zaktualizuj wpis" — jeden dzień to zawsze jeden wpis, bez duplikatów.
- **Dziennik aktywności** — sześć śledzonych aktywności: trucht (km), rower (km), siłownia (min),
  drążek, pompki i roller AB (powtórzenia). Każda ma stepper `[–] [+]` z krokiem dobranym do
  typowej serii; dotknięcie samej liczby otwiera okienko do wpisania dokładnej wartości, co
  przydaje się przy dystansach.
- **Kalkulator spalonych kalorii** — przy zapisie treningu aplikacja liczy `burnedCalories`
  metodą MET (trucht 8.7, rower 7.5, siłownia 4.0) na podstawie ostatniej zapisanej wagi,
  identycznie jak wersja webowa.
- **Nawigacja gestem** — przesunięcie w lewo otwiera dziennik aktywności, przesunięcie w prawo
  wraca do wagi.
- **Odświeżanie gestem w dół** — wymusza odczyt prosto z serwera, z pominięciem lokalnej pamięci
  podręcznej Firestore.
- **Codzienne przypomnienia** — powiadomienie o wadze o **7:00** i o kaloriach o **20:05**,
  przeplanowywane po każdym wyświetleniu i odtwarzane po restarcie telefonu.
- **Historia 30 dni** — lista ostatnich wpisów pod formularzem, aktualizowana na żywo przez
  nasłuch Firestore.
- **Podsumowanie (3 i 7 dni)** — karta ze średnią kroczącą wagi (z odniesieniem do dnia
  poprzedniego) oraz średnim dziennym spożyciem kalorii (z przesunięciem okna na wczoraj,
  jeśli dzisiejsze kalorie nie są jeszcze wpisane) — odpowiednik kafelków dashboardu z wersji
  webowej.
- **Wykres trendu** — 3-dniowa średnia krocząca wagi i spożytych kalorii na wspólnej osi czasu
  (odpowiednik wykresu z aplikacji webowej). Dotknięcie wykresu pokazuje odczyt wybranego dnia,
  a pod spodem pojawia się ostrzeżenie o dniach bez pomiaru wagi.

## Stack

- **Kotlin** + View Binding, bez frameworka UI — widoki list i steppery budowane programowo.
- **Material 3** (`Theme.Material3.DayNight.NoActionBar`) z własną paletą.
- **Firebase** — Authentication (logowanie anonimowe) + Cloud Firestore.
- `minSdk 26`, `targetSdk 34`, Gradle 8.6, AGP 8.2.2, Kotlin 1.9.22.

Interfejs korzysta z palety **„Almanach"** (pergamin, atrament sosnowy, terakota / ochra /
grynszpan) i pary krojów Fraunces + DM Mono — tej samej, co pozostałe moje aplikacje domowe.

## Uruchomienie

Repozytorium nie zawiera konfiguracji Firebase — trzeba ją dodać samemu.

1. **Załóż projekt w [Firebase Console](https://console.firebase.google.com/)** (albo użyj
   istniejącego, wspólnego z aplikacją webową).

2. **Dodaj aplikację Android** o nazwie pakietu `pl.radoslaw.monitor`, pobierz wygenerowany
   `google-services.json` i wrzuć go do katalogu `app/`.

3. **W konsoli Firebase włącz:**
   - Authentication → metoda **Anonymous**,
   - **Firestore Database**.

4. **Zbuduj i zainstaluj:**

   ```sh
   ./gradlew installDebug
   ```

   Albo otwórz projekt w Android Studio i uruchom konfigurację `app`.

> `google-services.json` i `local.properties` są w `.gitignore`, więc nie trafią do repozytorium.
> Pamiętaj jednak, że klucz API Firebase **nie jest sekretem** — jest wbudowany w każdy APK.
> Danych broni wyłącznie poprawna konfiguracja reguł Firestore.

### Identyfikator użytkownika

Aplikacja loguje się **anonimowo**, ale dane zapisuje pod stałym `userId` (`"radek"`, zaszytym
w `WeightActivity` i `ExerciseActivity`) — dzięki temu telefon i przeglądarka widzą ten sam
zestaw wpisów mimo różnych anonimowych sesji. Jeśli forkujesz projekt, podmień tę wartość na
własną w obu plikach.

## Struktura danych w Firestore

```
artifacts/weight-tracker-cloud/users/{userId}/
└── weights/{YYYY-MM-DD}
```

Jeden dokument na dzień, o ID równym dacie — zapis idzie przez `set(..., SetOptions.merge())`,
więc ekran wagi i ekran aktywności dopisują swoje pola do tego samego dokumentu, nie kasując
się nawzajem.

| Pole | Typ | Źródło |
|------|-----|--------|
| `date` | `String` (`YYYY-MM-DD`) | oba ekrany |
| `weight` | `Double` | dziennik wagi |
| `calories` | `Long` | dziennik wagi |
| `trucht_km`, `rower_km` | `Double` | dziennik aktywności |
| `silownia_min`, `podciagniecia`, `pompki`, `roller_ab` | `Long` | dziennik aktywności |
| `burnedCalories` | `Long` | wyliczane metodą MET przy zapisie treningu |
| `timestamp` | `Long` | oba ekrany |

Nazwy pól muszą pozostać zgodne z aplikacją webową — inaczej wpisy z obu źródeł przestaną się
synchronizować. Puste aktywności zapisywane są jako `null`, tak samo jak robi to web.

Widok nasłuchuje tylko **ostatnich 30 dni**, żeby ograniczyć transfer.

## Struktura projektu

| Plik | Rola |
|------|------|
| `WeightActivity.kt` | Ekran startowy: formularz wagi i kalorii + historia. |
| `ExerciseActivity.kt` | Dziennik aktywności: steppery, kalkulator MET, historia. |
| `SwipeNavActivity.kt` | Klasa bazowa obsługująca poziome gesty nawigacyjne. |
| `TrendChartView.kt` | Dwuosiowy wykres liniowy średniej kroczącej, rysowany na `Canvas`. |
| `FirestoreSync.kt` | Wymuszenie ponownego połączenia Firestore po powrocie z tła. |
| `NotificationScheduler.kt` | Planowanie codziennych alarmów przez `AlarmManager`. |
| `NotificationReceiver.kt` | Wyświetlenie powiadomienia i przeplanowanie kolejnego. |
| `BootReceiver.kt` | Odtworzenie alarmów po restarcie telefonu. |
| `res/values/themes.xml` | Motyw, style typograficzne i widgetów. |

## Do zrobienia

- Zamiana logowania anonimowego na konto e-mail + hasło i domknięcie reguł Firestore na
  konkretny `uid`.
- Wersjonowanie reguł Firestore w repozytorium (`firestore.rules`) zamiast trzymania ich
  wyłącznie w konsoli.

Szczegóły i plan wdrożenia: [`TODO.md`](./TODO.md).
