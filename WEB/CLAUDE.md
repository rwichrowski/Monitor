# CLAUDE.md

Plik z wytycznymi dla Claude Code przy pracy w tym repozytorium.

## Kontekst domenowy

Aplikacja służy do **osobistego monitorowania redukcji masy ciała** — użytkownik codziennie wpisuje wagę, kalorie spożyte i spalone, a system pokazuje trendy i bilans energetyczny w czasie. Głównym problemem biznesowym jest brak widoczności: bez historii liczb trudno ocenić, czy dieta i aktywność fizyczna faktycznie działają. Aplikacja rozwiązuje to przez dzienne utrwalanie danych i wizualizację zależności między kaloriami a zmianami wagi.

Śledzone aktywności fizyczne: trucht (km), rower (km), siłownia (min). Kalorie spalane są szacowane przez kalkulator MET na podstawie bieżącej wagi użytkownika.

## Struktura projektu

Brak procesu budowania — `weight_tracker_cloud.html` otwiera się bezpośrednio w przeglądarce (`file://`). Kod jest rozbity na zewnętrzne pliki ładowane jako **zwykłe skrypty** (nie moduły ES — te są blokowane z `file://`), więc dzielą globalny scope, a **kolejność ładowania w `<head>` ma znaczenie**:

- `weight_tracker_cloud.html` — tylko markup + tagi `<script>`/`<link>`.
- `styles.css` — style. Zawiera też `:root { --page-zoom: 1.25; zoom: var(--page-zoom) }` — całościowe powiększenie interfejsu o 25%; zmiana tej jednej wartości skaluje stronę w górę lub w dół.
- `config.js` — klucze Firebase + `userId` (ignorowany przez git).
- `js/state.js` — globalny stan (zmienne współdzielone); ładowany pierwszy.
- `js/firebase.js` — `initFirebase`, `startSync`, `addEntry`, `saveActivity`, `deleteEntry`, `getUid`.
- `js/ui.js` — formularz, dashboard, tabele, `showToast`.
- `js/charts.js` — wykresy Chart.js + `loadFullHistory`.
- `js/activity.js` — kalkulator MET.
- `js/archive.js` — archiwum miesięczne.
- `js/main.js` — `saveTDEE`, `switchTab`, `window.onload`; ładowany ostatni.

Funkcje wywoływane z inline'owych `onclick=` w HTML muszą być globalne — deklaracje `function foo()` i przypisania `window.foo = ...` to zapewniają.

## Konfiguracja Firebase

Aplikacja wymaga pliku `config.js` (pomijanego przez `.gitignore`) z danymi dostępowymi:

```js
const firebaseConfig = {
    apiKey: "...",
    authDomain: "...",
    projectId: "...",
    ...
};

// Stały identyfikator użytkownika — ten sam na każdym urządzeniu
const userId = "twoje-imie-lub-dowolny-string";
```

Skopiuj `config.example.js` do `config.js` i uzupełnij wartości z Firebase Console. Aplikacja loguje się do Firebase **anonimowo** (żeby reguły Firestore wymagające uwierzytelnienia przepuściły zapisy), ale dane zapisuje pod **stałym `userId`** z `config.js`. Dzięki temu nie ma progu rejestracji, a jednocześnie te same wpisy są widoczne na każdym urządzeniu. Jeśli `userId` nie zostanie zdefiniowany, dane lądują pod anonimowym `uid` danej przeglądarki (osobne na każdym urządzeniu) — patrz wzorzec `(typeof userId !== 'undefined') ? userId : currentUser.uid` powtarzany przy każdym dostępie do Firestore.

## Architektura i kluczowe metody

### Synchronizacja danych

- **`initFirebase()`** — inicjuje połączenie z Firebase, loguje użytkownika anonimowo (`signInAnonymously`) i w callbacku `onAuthStateChanged` uruchamia `startSync()`. Anonimowe auth to celowy wybór: spełnia reguły Firestore wymagające uwierzytelnienia, a jednocześnie nie wymaga rejestracji. Tożsamością danych nie jest jednak anonimowy `uid`, lecz stały `userId` z `config.js` — patrz "Konfiguracja Firebase".

- **`startSync()`** — zakłada nasłuchiwacz `onSnapshot` na kolekcję Firestore ograniczoną do ostatnich 30 dni (`where('date', '>=', cutoff)`). Każda zmiana w bazie (lokalnie lub z innego urządzenia) automatycznie odświeża UI bez konieczności odświeżania strony. Jeśli `allHistoryEntries` jest załadowane (pełna historia), migawka **wsiąka też w nie**: wpisy z zakresu `>= cutoffDate` są zastępowane świeżym oknem 30 dni (co łapie również usunięcia dnia), dzięki czemu karta „Postęp i cele" odświeża się na żywo także w trybie pełnej historii.
  - Ścieżka danych: `artifacts/weight-tracker-cloud/users/{uid}/weights/{date}`, gdzie `{uid}` to `userId` z configu (lub anonimowy `uid` jako fallback).
  - `{date}` jest ID dokumentu (format `YYYY-MM-DD`), co umożliwia upsert przez `.set()` — ten sam dzień zawsze nadpisuje poprzedni wpis.

### Zarządzanie wpisami

- **`addEntry()`** (zakładka „Waga i kalorie") — zapisuje dzienny pomiar: wagę i kalorie spożyte. Używa `.set(..., { merge: true })` (nie `.add()`), żeby ponowne zapisanie tego samego dnia zaktualizowało istniejący wpis **bez kasowania aktywności** zapisanej osobno w zakładce 2. Po zapisie formularz nie jest czyszczony ręcznie — `onSnapshot` odpala się sam i `fillFormForDate` uzupełnia pola świeżymi danymi.

- **`saveActivity()`** (zakładka „Aktywność") — zapisuje aktywność dnia: kalorie spalone, `trucht_km`, `rower_km`, `silownia_min` oraz liczbę podciągnięć (`podciagniecia`), pompek (`pompki`) i Roller AB (`roller_ab`). Również `.set(..., { merge: true })`, więc nie nadpisuje wagi/kalorii z zakładki 1 i można zapisać aktywność dla dnia bez wpisu wagi. Ma własny selektor daty (`#activityDate`), niezależny od daty pomiaru wagi. Kalorie spalone pochodzą **tylko** z truchtu/roweru/siłowni — podciągnięcia, pompki i Roller AB nie zwiększają `burnedCalories`. Pola powtórzeniowe mają `step` doliczający pełną serię strzałką w górę (Pompki 25, Podciągnięcia/Roller AB 5, Siłownia 15 min).

- **`deleteEntry(id)`** — usuwa wpis po dacie (`id` = data dokumentu). Wymaga potwierdzenia, bo operacja jest nieodwracalna.

### Stan formularza

- **`weightEntries`** — tablica w pamięci, posortowana rosnąco po dacie, przebudowywana przy każdym snapshocie. To jedyne źródło prawdy dla całego UI.

- **`fillFormForDate(date)`** (zakładka 1) — wyszukuje wpis w `weightEntries` dla wybranej daty i uzupełnia pola wagi/kalorii. Jeśli wpis istnieje, zmienia przycisk na "Zaktualizuj wpis"; jeśli nie — na "Dodaj do bazy".

- **`fillActivityFormForDate(date)`** (zakładka 2) — odpowiednik dla formularza aktywności: uzupełnia spalone kalorie, trucht/rower/siłownię, podciągnięcia, pompki i Roller AB oraz resetuje `activityAcc` do wartości z istniejącego wpisu dla daty z `#activityDate`. Przełącza etykietę przycisku między „Zapisz aktywność" a „Zaktualizuj aktywność". Oba `fill*` są wołane z `updateUI()` po każdym snapshocie.

- **`activityAcc`** — obiekt `{ trucht, rower, silownia }` akumulujący aktywności dodane kalkulatorem w trakcie sesji edycji danego dnia (zakładka 2). Przy zmianie daty aktywności jest resetowany. Przy zapisie jego wartości trafiają do Firestore jako oddzielne pola. Podciągnięcia/pompki nie są w `activityAcc` — to bezpośrednie pola liczbowe czytane przy zapisie.

### Kalkulator aktywności

- **`recalcBurned()`** — czyta trzy pola liczbowe (`#truchtValue` km, `#rowerValue` km, `#silowniaValue` min), przelicza je metodą MET × waga × czas i wpisuje **sumę** do pola "Spalone kalorie" w zakładce 2. Wołana z `oninput` każdego z trzech pól, więc spalone kalorie aktualizują się na żywo podczas pisania. Jednocześnie ustawia `activityAcc` na bieżące wartości pól (nadpisuje, nie akumuluje), żeby przy zapisie Firestore wiedział ile km trucht/rower i ile minut siłowni było danego dnia. Obsługuje tylko trucht/rower/siłownię — podciągnięcia i pompki nie liczą kalorii.

- **`calcBurnedCalories(activity, quantity)`** — silnik kalkulatora MET. Wartości MET: trucht = 8.7, rower = 7.5, siłownia = 4.0. Jako wagę bazową bierze ostatni wpis z `weightEntries` (domyślnie 117 kg jeśli brak danych) — dlatego szacunki są bardziej trafne w miarę uzupełniania danych.

### Renderowanie UI

- **`updateUI()`** — wywoływana po każdym snapshocie; orkiestruje przerenderowanie tabeli historii, tabeli aktywności, wykresu postępów oraz obu wykresów zależności kalorie–waga. Jeden punkt wejścia dla całego odświeżenia UI.

- **`renderTable()`** — tabela historii wpisów posortowana od najnowszego. Pokazuje wagę, kalorie spożyte i spalone.

- **`renderActivityTable()`** — tabela aktywności fizycznych w zakładce "Aktywność". Pokazuje wszystkie dni (dni bez aktywności są wyszarzone), liczy sumy za 30 dni (trucht km, rower km, siłownia min, podciągnięcia szt., pompki szt., Roller AB szt.) i wyświetla je w kafelkach podsumowania umieszczonych na górze strony, pod dashboardem (poza zakładkami — widoczne na każdej karcie).

- **`renderActivityCalendar()`** — kalendarz **ostatnich 4 pełnych tygodni** (stała `CALENDAR_WEEKS`) w zakładce "Aktywność" — ciągła siatka 7 kolumn, poniedziałek pierwszy, ostatni wiersz to bieżący tydzień. Każdy kafelek dnia pokazuje **zawsze wszystkie 6 aktywności w stałej kolejności** (ikona + wartość) na podstawie stałej `CALENDAR_ACTIVITIES`; brak danej aktywności renderuje się jako wyszarzone „–" (klasa `.cal-chip.empty`). Klik w dzień (`selectActivityDay(date)`) wczytuje ten dzień do formularza aktywności u góry zakładki. Ikony renderują się przez `lucide.createIcons()` wołane po każdym renderze `updateUI`.
  - Zakres 4 tygodni (28 dni) **mieści się w 30-dniowym oknie `startSync()`**, więc kalendarz jest kompletny bez `loadFullHistory()` — źródło `allHistoryEntries ?? weightEntries` daje tu te same wartości niezależnie od tego, czy pełna historia jest załadowana.
  - Daty składa `calDateStr(dt)` z **lokalnych** pól `Date` — `toISOString()` liczy w UTC i w polskiej strefie przed 02:00 wskazywałby wczorajszy dzień jako „dziś". Pierwszy dzień miesiąca dostaje w kafelku etykietę typu „1 wrz", bo w ciągłym paśmie tygodni nie ma nagłówka miesiąca. Dni przyszłe bieżącego tygodnia renderują się jako `.cal-cell.future` — przerywana ramka, bez chipów i bez `onclick`.
  - Siatka ma **8. kolumnę** (klasa `.cal-weeks`): po każdej niedzieli `weekPlanBadge(monday, byDate)` wstawia plakietkę statusu planu tygodnia — `★` (wszystkie zaplanowane aktywności ≥ minimum i wszystkie cele osiągnięte), `✓` (wszystkie ≥ minimum), inaczej `X/Y` (ile aktywności z minimum; czerwone dla zakończonych tygodni, szare dla bieżącego). Szczegóły per aktywność w `title`.

- **Plan tygodniowy** — każda aktywność ma dwa progi na **tydzień kalendarzowy (pn–nd)**: **minimum** (tydzień zaliczony) i **cel** (tydzień bardzo dobry). Tydzień kalendarzowy zamiast kroczących 7 dni celowo: ma termin i status nie „miga" przy wypadaniu dni z okna.
  - Plany w Firestore: `artifacts/weight-tracker-cloud/users/{uid}/settings/activityPlans` — jeden dokument `{ [field]: { min, goal } }`, nasłuchiwany `onSnapshot` w `startSync()` (zmienna `activityPlans` w `state.js`), więc wspólny dla wszystkich urządzeń. Zapis `saveActivityPlan(field, plan)` z `merge: true`.
  - `getActivityPlan(field)` normalizuje plan: `min`/`goal` = 0 to brak progu, cel ≤ minimum jest ignorowany, `hasPlan = min > 0`. **Brak minimum = aktywność bez planu** — nie wlicza się do liczników „minimum X/Y" ani plakietek; domyślnych planów nie ma.
  - `planStatus(sum, plan)` → `none | below | min | goal`; kolory w `PLAN_STATUS_COLORS` (czerwony / bursztynowy / zielony).
  - `computeStreak(byDate, first, plan)` — seria kolejnych tygodni z minimum (+ rekord). Bieżący tydzień wydłuża serię po zrobieniu minimum, ale jej nie przerywa. Przeszłe tygodnie oceniane są **bieżącym** planem (historia planów nie jest przechowywana).
  - Migracja: gdy dokumentu planów nie ma, `migrateLegacyDailyGoals()` przenosi dawne cele dzienne z `localStorage` (`activityDailyGoals`) jako cel = dzienny × 7, minimum = połowa celu, i usuwa klucz z `localStorage`.

- **`renderPlanCard({ ids, from, days, weeks, rangeText, metaFor })`** — wspólny silnik kart planu. Renderuje dla każdej aktywności wiersz z paskiem realizacji okna **`days` dni zaczynającego się `from`** (domyślnie 7; koniec paska = cel, pionowy znacznik = minimum), tekstem statusu („brakuje X do minimum", „✓ minimum · do celu X", „★ cel osiągnięty"), metadanymi z `metaFor({ activity, byDate, sum })` i serią tygodni, a w nagłówku liczniki „minimum X/Y", „cel X/Y". Klik w wiersz (`openActivityPlan(field)`) wybiera aktywność i przewija do karty „Postęp i cele", gdzie edytuje się plan. Progi pochodzą z jednego planu tygodniowego (`getActivityPlan`) dla wszystkich kart — różni je początek i długość okna.
  - `weeks` (domyślnie 1) to mnożnik progów: `scalePlan()` przelicza minimum i cel na całe okno, żeby okno dłuższe niż tydzień porównywać z odpowiednio wyższym progiem. **Seria tygodni liczy się zawsze planem tygodniowym**, nie przeskalowanym — `computeStreak` dostaje `weekPlan`.

- **`renderWeeklyPlan()`** — karta „Plan tygodnia" (zakładka „Aktywność", pod „Planem — ostatnie 7 dni", nad kalendarzem): okno od poniedziałku bieżącego tygodnia. W nagłówku zakres pn–nd i liczba pozostałych dni; w stopce wiersza suma z ostatnich 7 dni (informacyjnie).

- **`renderRolling7Plan()`** — karta „Plan — ostatnie 7 dni" (zakładka „Aktywność", między „Planem — ostatnie 4 tygodnie" a „Planem tygodnia"): to samo, ale okno **kroczące**, kończące się dziś (`from = dziś − 6 dni`). W stopce wiersza suma bieżącego tygodnia kalendarzowego (informacyjnie). Kalendarzowa plakietka tygodnia (`weekPlanBadge`) i Score nie zmieniają się — liczą dalej po tygodniach kalendarzowych.

- **`renderRolling28Plan()`** — karta „Plan — ostatnie 4 tygodnie" (zakładka „Aktywność", pierwsza z trzech kart planu): okno **kroczące `LONG_PLAN_WEEKS * 7` = 28 dni** kończące się dziś, progi ×4 (`weeks: LONG_PLAN_WEEKS`). W stopce wiersza średnia tygodniowa z okna (`suma / 4`) — do porównania wprost z progiem tygodniowym. 28 dni mieści się w 30-dniowym oknie `startSync()`, więc karta jest kompletna bez `loadFullHistory()`.

  Wszystkie trzy karty wołane są razem z `updateUI()`, po `loadFullHistory()` i po `saveActivityPlanInputs()`.

- **`renderActivityProgress()`** — karta „Postęp i cele" (zakładka „Aktywność", `#progressCard`), inspirowana **Loop Habit Tracker**. Dla wybranej aktywności (`progressActivity`, zakładki z `PROGRESS_ACTIVITIES`) rysuje dwa wykresy: **Score** oraz **Historię** z przełącznikiem okresu (`progressPeriod`: `day`/`week`/`month`/`year`, stała `PROGRESS_PERIODS`). Kafelki: plan tygodnia (inputy `#progressWeeklyMin` i `#progressWeeklyGoal`), Score (`%` + delta pp/30 dni), seria tygodni (+ rekord), suma bieżącego miesiąca. Źródło danych: `allHistoryEntries ?? weightEntries`. Orkiestruje pomocnicze funkcje `dailyTotals`, `rangeSum`, `computeScoreSeries`, `computeStreak`, `computeHistory`. Wołana z `updateUI()` i po `loadFullHistory()`.
  - **Score** = wygładzona średnia wykładnicza (EMA, `SCORE_MULT = 0.5^(1/13)`, półtrwanie ~13 dni) dziennego **stopnia realizacji planu tygodniowego**: dla każdego dnia `frac = min(suma z kroczących 7 dni / cel, 1)` (gdy celu brak — względem minimum; bez planu binarnie `suma 7 dni > 0 → 1`). Krocząca suma 7 dni sprawia, że aktywności robione 2–3 razy w tygodniu nie są karane za dni przerwy. Pełna seria liczona jest po **ciągłym** zakresie dni (luki = 0), więc bez `loadFullHistory()` (30 dni) najwcześniejsze punkty są rozgrzewką EMA od 0.
  - **Edycja planu**: oba inputy wołają `saveActivityPlanInputs()` — stan w pamięci i UI (plan tygodnia, kalendarz, karta postępu) odświeżają się od razu, a zapis do Firestore jest opóźniony o 700 ms (debounce per aktywność w `planSaveTimers`). Render nie nadpisuje aktualnie edytowanego pola. Zmiana widoku okresu: `selectProgressPeriod`; zmiana aktywności: `selectProgressActivity`.
  - **Historia** (`computeHistory`) agreguje sumy per okres i dokłada dwie przerywane linie — **minimum** i **cel** — przeskalowane do długości słupka: `próg tygodniowy / 7 × liczba dni` (dzień = 1, tydzień = 7, miesiąc = dni miesiąca, rok = dni roku). Słupki tygodni/miesięcy/lat są kolorowane statusem planu; widok `day` zostaje w kolorze aktywności, a bieżący niezakończony okres dostaje kolor statusu dopiero po osiągnięciu minimum (flaga `current`). `day` pokazuje ostatnie 90 dni, `week` ostatnie 26 tygodni (poniedziałek pierwszy), `month`/`year` pełny ciągły zakres.
  - Dwie instancje Chart.js: `scoreChartInstance` (linia Score, canvas `#activityScoreChart`) i `activityProgressInstance` (słupki historii, canvas `#activityProgressChart`) — obie niszczone i tworzone od nowa przy każdym renderze.


- **`renderChart()`** — wykres słupkowo-liniowy (Chart.js) z podwójną osią Y: waga na lewej (`y`), kalorie netto i spalone na prawej (`y1`). Skala wagi jest przycinana do zakresu danych ±2 kg, żeby zmiany były czytelne.

- **`drawCaloriesVsWeight({ canvasId, warnId, windowDays, prevInstance })`** — wspólny silnik wykresu "Spożyte kcal vs zmiana wagi" oparty o **średnią kroczącą** o oknie `windowDays`, z punktem na każdy dzień kalendarzowy (a nie kubełkowanie tygodniowe). Niszczy `prevInstance` i zwraca nową instancję Chart.js (lub `null`, gdy brak canvasu/danych).
  - Waga dnia `D` = średnia z dostępnych pomiarów w oknie `[D−(windowDays−1) … D]`; spożyte kcal dnia `D` = średnia z okna `[D−windowDays … D−1]`. Okno kcal jest **przesunięte o jeden dzień**, bo kalorie bieżącego dnia wpisuje się zwykle wieczorem lub nazajutrz.
  - Zmiana wagi liczona względem pierwszej policzalnej średniej kroczącej (baseline). Luki nie wywracają średniej (uśrednianie po dostępnych wpisach, `spanGaps: true`).
  - Źródłem jest `allHistoryEntries ?? weightEntries` — domyślnie tylko 30 dni, a po kliknięciu "Załaduj pełną historię" pełen zakres (patrz `loadFullHistory()`). Bez pełnej historii najwcześniejsze ~`windowDays−1` punktów liczy się z niepełnego okna.
  - Gdy w ostatnich 30 dniach brakuje pomiarów wagi, nad wykresem pojawia się ostrzeżenie (`warnId`) z listą brakujących dni.

- **`renderCaloriesVsWeight()`** / **`renderCaloriesVsWeight3()`** — cienkie wrappery na `drawCaloriesVsWeight()`: pierwszy rysuje wariant **7-dniowy** (`#caloriesWeightChart`, `caloriesWeightInstance`), drugi **3-dniowy** (`#caloriesWeight3Chart`, `caloriesWeight3Instance`). Oba czytają z tego samego źródła danych, więc "Załaduj pełną historię" odświeża je naraz.

- **`loadFullHistory()`** — jednorazowo pobiera całą kolekcję `weights` (bez limitu 30 dni), zapisuje do `allHistoryEntries` i przerysowuje oba wykresy średniej kroczącej (`renderCaloriesVsWeight()` + `renderCaloriesVsWeight3()`)oraz kartę postępu. Wołana z przycisków w kartach wykresów **oraz automatycznie przy pierwszym wejściu na zakładkę „Aktywność"** (patrz `switchTab`), bo Score i historia miesięczna/roczna potrzebują więcej niż 30 dni. Flaga `fullHistoryLoading` blokuje równoległe wywołania — bez niej kliknięcie przycisku w trakcie automatycznego ładowania dublowałoby odczyt całej kolekcji.

- **`allHistoryEntries`** — pełna historia wpisów ładowana na żądanie; `null` dopóki użytkownik nie kliknie "Załaduj pełną historię". Domyślnie wykresy korzystają z 30-dniowego `weightEntries`. Gdy jest już załadowane, `onSnapshot` w `startSync()` utrzymuje je aktualnym scalając świeże okno 30 dni przy każdej zmianie (patrz `startSync()`), więc nie starzeje się po nowych zapisach.

### Pozostałe

- **`switchTab(n)`** — przełącza między trzema zakładkami: "Waga i kalorie" (`#tab1`), "Aktywność" (`#tab2`), "Archiwum" (`#tab3`). Otwarcie zakładki Aktywność wywołuje `loadFullHistory()` (tylko gdy `allHistoryEntries === null`), a Archiwum — `loadMonthlyTab()`.

- **`saveTDEE(val)`** — zapisuje TDEE (dzienne zapotrzebowanie kaloryczne) do `localStorage`, żeby nie trzeba było wpisywać go przy każdym otwarciu. TDEE jest kluczowe dla wykresu postępów i kafelka dashboardu — bez niego nie wiadomo, ile kalorii to "za dużo". Pole `#tdeeValue` mieszka w nagłówku karty "Wykres postępów", a jego `onchange` woła `updateUI()`, żeby odświeżyć wszystkie zależne widoki.

- **`showToast(msg)`** — wyświetla krótkie powiadomienie na dole ekranu. Znika automatycznie po 3 sekundach.

### Archiwum miesięczne

Zakładka "Archiwum" pokazuje średnią wagę i aktywność fizyczną zagregowaną per miesiąc (`avg_weight`, trucht km, rower km, siłownia min, liczba dni). Dane są pre-agregowane w Firestore w kolekcji `monthly_summaries`, żeby uniknąć pobierania całej historii przy każdym otwarciu.

- **`loadMonthlyTab()`** — pobiera wszystkie dokumenty z `monthly_summaries` i renderuje tabelę. Jeśli w istniejących dokumentach brakuje pola `avg_weight`, automatycznie wykonuje jednorazowy backfill z kolekcji `weights` (`backfillAllPastMonths()`). Bieżący miesiąc jest zawsze wyliczany na żywo z `allHistoryEntries ?? weightEntries` (bez odczytu z Firestore) i oznaczony tagiem "bieżący".

- **`renderMonthlyTable(summaries)`** — renderuje tabelę miesięczną z danych przekazanych jako obiekt `{ 'YYYY-MM': { avg_weight, trucht_km, rower_km, silownia_min, days_count } }`.

- **`recomputeAllMonths()`** — logika lazy agregacji:
  - Jeśli `monthly_summaries` zawiera kompletne dokumenty (z wyliczonym `avg_weight`): pobiera i zapisuje tylko **poprzedni miesiąc** (wliczając średnią wagę, km, minuty i liczbę dni; aktualny miesiąc jest zawsze live).
  - Jeśli `monthly_summaries` jest pusta lub brakuje w niej `avg_weight`: pobiera całą historię jednym zapytaniem i agreguje wszystkie przeszłe miesiące naraz.

- **`summarizeMonthEntries(month, entries)`** / **`computeMonthFromEntries(month)`** — wylicza agregat dla podanego miesiąca (średnią wagę z dni z pomiarem > 0, sumy aktywności i liczbę dni).

- **Ścieżka danych**: `artifacts/weight-tracker-cloud/users/{uid}/monthly_summaries/{YYYY-MM}`
  - Dokument zawiera: `month`, `avg_weight`, `trucht_km`, `rower_km`, `silownia_min`, `days_count`, `computed_at`.
  - Klucz dokumentu to `YYYY-MM`, co umożliwia upsert przez `.set()`.

## Kluczowe zachowania — pułapki

- `.set(..., { merge: true })` zamiast `.add()` to celowe — każda data jest unikalna, ponowny zapis tego samego dnia to aktualizacja, nie nowy dokument. **Merge jest kluczowy**, bo waga/kalorie (zakładka 1, `addEntry`) i aktywność (zakładka 2, `saveActivity`) zapisują się do **tego samego dokumentu dnia osobnymi zapisami** — bez merge jeden nadpisałby pola drugiego.
- Formularz po zapisie uzupełnia się danymi z bazy (przez `onSnapshot → fillFormForDate` / `fillActivityFormForDate`), a nie zostaje wyczyszczony — użytkownik widzi co faktycznie wylądowało w Firestore.
- Dane są ograniczone do ostatnich 30 dni w `startSync()` — celowe ograniczenie, żeby nie ładować całej historii przy każdym otwarciu. Zakładka „Waga i kalorie" zostaje przy tym oknie do czasu kliknięcia „Załaduj pełną historię"; zakładka „Aktywność" dociąga pełną historię sama przy pierwszym wejściu, bo karta „Postęp i cele" bez tego liczyłaby Score i historię tylko z 30 dni.
- `activityAcc` musi być zsynchronizowany z datą aktywności (`#activityDate`) — przy każdej zmianie daty (`fillActivityFormForDate`) jest resetowany do wartości z istniejącego wpisu.
- Tożsamością danych w Firestore jest stały `userId` z `config.js`, a nie anonimowy `uid` — każdy dostęp do bazy używa wzorca `(typeof userId !== 'undefined') ? userId : currentUser.uid`. Zmiana `userId` = inny zestaw danych.
- `renderCaloriesVsWeight()` używa średniej kroczącej 7 dni, więc pełne okno dla najwcześniejszego punktu wymaga danych z ~6 dni przed nim. Przy domyślnym 30-dniowym `weightEntries` pierwsze punkty są liczone z niepełnego okna — dopiero `loadFullHistory()` daje komplet.
