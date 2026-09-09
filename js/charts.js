// Wykresy (Chart.js).

function renderChart() {
    const canvas = document.getElementById('weightChart');
    const ctx = canvas.getContext('2d');
    if (chartInstance) chartInstance.destroy();

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tickColor = isDark ? '#94a3b8' : '#64748b';

    const weights = weightEntries.map(e => e.weight).filter(Boolean);
    const pad = 2;
    const yMin = weights.length ? Math.floor(Math.min(...weights) - pad) : 0;
    const yMax = weights.length ? Math.ceil(Math.max(...weights) + pad) : 120;

    chartInstance = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: weightEntries.map(e => e.date),
            datasets: [{
                type: 'line',
                label: 'Waga (kg)',
                data: weightEntries.map(e => e.weight),
                borderColor: '#3b82f6',
                backgroundColor: 'rgba(59, 130, 246, 0.1)',
                fill: true,
                tension: 0.3,
                yAxisID: 'y',
                order: 1
            }, {
                type: 'bar',
                label: 'Netto (kcal)',
                data: weightEntries.map(e => e.calories ? e.calories - (e.burnedCalories || 0) : null),
                backgroundColor: 'rgba(16, 185, 129, 0.55)',
                borderColor: '#10b981',
                borderWidth: 1,
                yAxisID: 'y1',
                stack: 'cal',
                order: 2
            }, {
                type: 'bar',
                label: 'Spalone (kcal)',
                data: weightEntries.map(e => e.burnedCalories || null),
                backgroundColor: 'rgba(110, 231, 183, 0.55)',
                borderColor: '#6ee7b7',
                borderWidth: 1,
                yAxisID: 'y1',
                stack: 'cal',
                order: 3
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    type: 'linear',
                    position: 'left',
                    min: yMin,
                    max: yMax,
                    ticks: { color: tickColor }
                },
                y1: {
                    type: 'linear',
                    position: 'right',
                    stacked: true,
                    ticks: { color: tickColor },
                    grid: { drawOnChartArea: false }
                },
                x: { ticks: { color: tickColor } }
            }
        }
    });
}

let fullHistoryLoading = false;

async function loadFullHistory() {
    // Wejście na zakładkę „Aktywność" woła to automatycznie — nie dubluj odczytu,
    // gdy użytkownik w międzyczasie kliknie przycisk albo przełączy zakładki.
    if (fullHistoryLoading) return;
    fullHistoryLoading = true;

    const btns = ['loadHistoryBtn', 'loadHistoryBtn2']
        .map(id => document.getElementById(id)).filter(Boolean);
    btns.forEach(b => { b.disabled = true; b.textContent = 'Ładowanie…'; });
    try {
        const uid = (typeof userId !== 'undefined') ? userId : currentUser.uid;
        const snap = await db.collection('artifacts').doc(appId)
            .collection('users').doc(uid)
            .collection('weights')
            .orderBy('date')
            .get();
        allHistoryEntries = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        btns.forEach(b => { b.textContent = `Załadowano (${allHistoryEntries.length} wpisów)`; });
        renderCaloriesVsWeight();
        renderCaloriesVsWeight3();
        renderActivityProgress();
    } catch (e) {
        btns.forEach(b => { b.disabled = false; b.textContent = 'Załaduj pełną historię'; });
        console.error(e);
    } finally {
        fullHistoryLoading = false;
    }
}
window.loadFullHistory = loadFullHistory;

// ── Postęp aktywności: Score (siła nawyku) + historia ─────────────────────
// Inspiracja: Loop Habit Tracker. Aktywności są ilościowe (km/min/powt.), więc
// "dzień zrobiony" to proporcja dziennego celu (ucięta do 1), a Score to jej
// wygładzona średnia wykładnicza (rośnie przy regularności, opada przy przerwach).
//
// Konfiguracja 6 aktywności: pole w Firestore, etykieta, jednostka, kolor,
// domyślny cel dzienny (nadpisywalny przez użytkownika, per aktywność).
const PROGRESS_ACTIVITIES = [
    { field: 'trucht_km',     label: 'Trucht',        unit: 'km',   color: '#60a5fa', defaultDailyGoal: 5 },
    { field: 'rower_km',      label: 'Rower',         unit: 'km',   color: '#4ade80', defaultDailyGoal: 15 },
    { field: 'silownia_min',  label: 'Siłownia',      unit: 'min',  color: '#c084fc', defaultDailyGoal: 45 },
    { field: 'podciagniecia', label: 'Podciągnięcia', unit: 'szt.', color: '#fbbf24', defaultDailyGoal: 20 },
    { field: 'pompki',        label: 'Pompki',        unit: 'szt.', color: '#fb7185', defaultDailyGoal: 50 },
    { field: 'roller_ab',     label: 'Roller AB',     unit: 'szt.', color: '#22d3ee', defaultDailyGoal: 20 },
];

const PROGRESS_MONTHS_SHORT = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze',
    'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

const PROGRESS_PERIODS = [
    { id: 'day',   label: 'Dzień',   days: 90 },   // ostatnie 90 dni
    { id: 'week',  label: 'Tydzień', weeks: 26 },  // ostatnie 26 tygodni
    { id: 'month', label: 'Miesiąc' },             // pełny zakres
    { id: 'year',  label: 'Rok' },                 // pełny zakres
];

// Współczynnik wygładzania EMA — okres półtrwania ~13 dni (jak w Loop Habit Tracker).
const SCORE_MULT = Math.pow(0.5, 1 / 13);

// Przybliżenie miesiąca dla przeliczania cel dzienny ↔ miesięczny w polach formularza.
const GOAL_MONTH_DAYS = 30;

function getActivityDailyGoals() {
    try { return JSON.parse(localStorage.getItem('activityDailyGoals')) || {}; }
    catch { return {}; }
}

function getActivityDailyGoal(field) {
    const goals = getActivityDailyGoals();
    if (goals[field] != null) return goals[field];
    const cfg = PROGRESS_ACTIVITIES.find(a => a.field === field);
    return cfg ? cfg.defaultDailyGoal : 0;
}

// Zapis celu do localStorage (źródłem prawdy jest cel dzienny). Wywoływane z obu
// pól — dziennego (wartość wprost) i miesięcznego (dzielone przez ~30 dni).
function persistDailyGoal(dailyVal) {
    const goals = getActivityDailyGoals();
    if (!isNaN(dailyVal) && dailyVal > 0) goals[progressActivity] = dailyVal;
    else delete goals[progressActivity];
    localStorage.setItem('activityDailyGoals', JSON.stringify(goals));
    renderActivityProgress();
}

window.saveActivityDailyGoal = () => {
    persistDailyGoal(parseFloat(document.getElementById('progressGoal').value));
};

window.saveActivityMonthlyGoal = () => {
    const monthlyVal = parseFloat(document.getElementById('progressMonthlyGoal').value);
    persistDailyGoal(monthlyVal / GOAL_MONTH_DAYS);
};

window.selectProgressActivity = (field) => {
    progressActivity = field;
    renderActivityProgress();
};

window.selectProgressPeriod = (period) => {
    progressPeriod = period;
    renderActivityProgress();
};

// ── Pomocnicze daty ──
function parseYMD(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
function toYMD(dt) {
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function mondayOf(dt) {
    const d = new Date(dt);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 0 = poniedziałek
    d.setHours(0, 0, 0, 0);
    return d;
}
function dayLabel(dt) {
    return `${String(dt.getDate()).padStart(2, '0')}.${String(dt.getMonth() + 1).padStart(2, '0')}`;
}
function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function daysInYear(y) { return ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 366 : 365; }
function round1(v) { return Math.round(v * 10) / 10; }

// Ciągły zakres miesięcy 'YYYY-MM' od startYM do endYM włącznie (z zerami w lukach).
function monthRange(startYM, endYM) {
    const res = [];
    let [y, m] = startYM.split('-').map(Number);
    const [ey, em] = endYM.split('-').map(Number);
    while (y < ey || (y === ey && m <= em)) {
        res.push(`${y}-${String(m).padStart(2, '0')}`);
        if (++m > 12) { m = 1; y++; }
    }
    return res;
}

// Suma dzienna aktywności po dacie 'YYYY-MM-DD' + najwcześniejsza data.
function dailyTotals(source, field) {
    const byDate = {};
    let first = null;
    source.forEach(e => {
        if (!e.date) return;
        if (!first || e.date < first) first = e.date;
        byDate[e.date] = (byDate[e.date] || 0) + (e[field] || 0);
    });
    return { byDate, first };
}

// Ciągła seria dzienna Score (0–100): EMA proporcji dziennego celu (uciętej do 1).
function computeScoreSeries(byDate, first, dailyGoal) {
    if (!first) return { labels: [], scores: [] };
    const start = parseYMD(first);
    const end = new Date(); end.setHours(0, 0, 0, 0);
    const labels = [], scores = [];
    let score = 0;
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const v = byDate[toYMD(d)] || 0;
        const frac = dailyGoal > 0 ? Math.min(v / dailyGoal, 1) : (v > 0 ? 1 : 0);
        score = frac * (1 - SCORE_MULT) + score * SCORE_MULT;
        labels.push(toYMD(d));
        scores.push(+(score * 100).toFixed(1));
    }
    return { labels, scores };
}

// Agregacja historii do słupków wg wybranego okresu (day/week/month/year).
// Zwraca etykiety, wartości (sumy) i wartość celu na słupek (linia odniesienia).
function computeHistory(byDate, first, period, dailyGoal) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const labels = [], values = [], targets = [];
    if (!first) return { labels, values, targets };

    if (period === 'day') {
        const cfg = PROGRESS_PERIODS.find(p => p.id === 'day');
        const from = new Date(today); from.setDate(from.getDate() - (cfg.days - 1));
        const firstD = parseYMD(first);
        if (from < firstD) from.setTime(firstD.getTime());
        for (let d = new Date(from); d <= today; d.setDate(d.getDate() + 1)) {
            labels.push(dayLabel(d));
            values.push(round1(byDate[toYMD(d)] || 0));
            targets.push(dailyGoal || 0);
        }
    } else if (period === 'week') {
        const cfg = PROGRESS_PERIODS.find(p => p.id === 'week');
        const from = mondayOf(today); from.setDate(from.getDate() - 7 * (cfg.weeks - 1));
        const firstMon = mondayOf(parseYMD(first));
        if (from < firstMon) from.setTime(firstMon.getTime());
        for (let w = new Date(from); w <= today; w.setDate(w.getDate() + 7)) {
            let sum = 0;
            for (let i = 0; i < 7; i++) {
                const dd = new Date(w); dd.setDate(dd.getDate() + i);
                sum += byDate[toYMD(dd)] || 0;
            }
            labels.push(dayLabel(w));
            values.push(round1(sum));
            targets.push(dailyGoal ? dailyGoal * 7 : 0);
        }
    } else if (period === 'month') {
        const nowYM = toYMD(today).slice(0, 7);
        const startYM = first.slice(0, 7);
        const keys = monthRange(startYM < nowYM ? startYM : nowYM, nowYM);
        const sums = {};
        Object.keys(byDate).forEach(dt => { const k = dt.slice(0, 7); sums[k] = (sums[k] || 0) + byDate[dt]; });
        keys.forEach(k => {
            const [y, m] = k.split('-');
            labels.push(`${PROGRESS_MONTHS_SHORT[+m - 1]} ${y.slice(2)}`);
            values.push(round1(sums[k] || 0));
            targets.push(dailyGoal ? dailyGoal * daysInMonth(+y, +m) : 0);
        });
    } else { // year
        const firstY = +first.slice(0, 4), nowY = today.getFullYear();
        const sums = {};
        Object.keys(byDate).forEach(dt => { const k = dt.slice(0, 4); sums[k] = (sums[k] || 0) + byDate[dt]; });
        for (let y = firstY; y <= nowY; y++) {
            labels.push(String(y));
            values.push(round1(sums[y] || 0));
            targets.push(dailyGoal ? dailyGoal * daysInYear(y) : 0);
        }
    }
    return { labels, values, targets };
}

// Orkiestracja karty "Postęp i cele": zakładki, kafelki, wykres Score i historia.
// Źródło danych: allHistoryEntries (pełna historia) lub weightEntries (30 dni).
function renderActivityProgress() {
    const cfg = PROGRESS_ACTIVITIES.find(a => a.field === progressActivity) || PROGRESS_ACTIVITIES[0];

    // Zakładki wyboru aktywności — aktywna podświetlona kolorem aktywności.
    const tabsEl = document.getElementById('progressActivityTabs');
    if (tabsEl) {
        tabsEl.innerHTML = PROGRESS_ACTIVITIES.map(a => {
            const active = a.field === progressActivity;
            return `<button onclick="selectProgressActivity('${a.field}')"
                class="px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${active ? 'text-slate-900' : 'text-slate-400 bg-slate-800 hover:bg-slate-700'}"
                style="${active ? `background:${a.color}` : ''}">${a.label}</button>`;
        }).join('');
    }

    // Zakładki wyboru okresu historii.
    const periodEl = document.getElementById('progressPeriodTabs');
    if (periodEl) {
        periodEl.innerHTML = PROGRESS_PERIODS.map(p => {
            const active = p.id === progressPeriod;
            return `<button onclick="selectProgressPeriod('${p.id}')"
                class="px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${active ? 'bg-slate-200 text-slate-900' : 'text-slate-400 bg-slate-800 hover:bg-slate-700'}">${p.label}</button>`;
        }).join('');
    }

    // Pola celu (nie nadpisuj tego, które jest właśnie edytowane) + jednostka.
    // Cel dzienny to źródło prawdy; miesięczny = dzienny × ~30 dni.
    const dailyGoal = getActivityDailyGoal(cfg.field);
    const goalInput = document.getElementById('progressGoal');
    if (goalInput && document.activeElement !== goalInput) goalInput.value = dailyGoal ? round1(dailyGoal) : '';
    const monthlyInput = document.getElementById('progressMonthlyGoal');
    if (monthlyInput && document.activeElement !== monthlyInput) monthlyInput.value = dailyGoal ? Math.round(dailyGoal * GOAL_MONTH_DAYS) : '';
    const unitEl = document.getElementById('progressUnit');
    if (unitEl) unitEl.textContent = cfg.unit;

    const source = allHistoryEntries ?? weightEntries;
    const { byDate, first } = dailyTotals(source, cfg.field);

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tickColor = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.15)';

    // ── Kafelki ──
    const { labels: scoreLabels, scores } = computeScoreSeries(byDate, first, dailyGoal);
    const scoreNow = scores.length ? scores[scores.length - 1] : 0;
    const scorePrev = scores.length > 30 ? scores[scores.length - 1 - 30] : (scores.length ? scores[0] : 0);
    const scoreDelta = Math.round(scoreNow - scorePrev);

    const scoreEl = document.getElementById('progressScore');
    const scoreSubEl = document.getElementById('progressScoreSub');
    if (scoreEl) scoreEl.textContent = `${Math.round(scoreNow)}%`;
    if (scoreSubEl) scoreSubEl.textContent = scores.length
        ? `${scoreDelta >= 0 ? '+' : ''}${scoreDelta} pp / 30 dni`
        : 'brak danych';

    const nowYM = new Date().toISOString().slice(0, 7);
    let currSum = 0, currDays = 0;
    Object.keys(byDate).forEach(dt => {
        if (dt.slice(0, 7) === nowYM && byDate[dt] > 0) { currSum += byDate[dt]; currDays++; }
    });
    const currVal = document.getElementById('progressCurrentVal');
    const currSub = document.getElementById('progressCurrentSub');
    if (currVal) currVal.textContent = `${calFmt(round1(currSum))} ${cfg.unit}`;
    if (currSub) currSub.textContent = currDays
        ? `${currDays} ${currDays === 1 ? 'dzień' : 'dni'} aktywności`
        : 'brak treningów';

    // ── Wykres Score (linia 0–100%) ──
    const scoreCanvas = document.getElementById('activityScoreChart');
    if (scoreCanvas) {
        if (scoreChartInstance) scoreChartInstance.destroy();
        if (scores.length) {
            scoreChartInstance = new Chart(scoreCanvas.getContext('2d'), {
                type: 'line',
                data: {
                    labels: scoreLabels,
                    datasets: [{
                        label: 'Score',
                        data: scores,
                        borderColor: cfg.color,
                        backgroundColor: cfg.color + '22',
                        borderWidth: 2,
                        pointRadius: 0,
                        tension: 0.35,
                        fill: true
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            callbacks: {
                                title: (items) => items.length ? dayLabel(parseYMD(items[0].label)) : '',
                                label: (item) => `Score: ${item.parsed.y}%`
                            }
                        }
                    },
                    scales: {
                        y: {
                            beginAtZero: true, max: 100,
                            ticks: { color: tickColor, callback: (v) => `${v}%`, stepSize: 25 },
                            grid: { color: gridColor }
                        },
                        x: {
                            ticks: {
                                color: tickColor, maxTicksLimit: 6, maxRotation: 0, autoSkip: true,
                                callback(i) { return dayLabel(parseYMD(this.getLabelForValue(i))); }
                            },
                            grid: { display: false }
                        }
                    }
                }
            });
        } else {
            scoreChartInstance = null;
        }
    }

    // ── Wykres historii (słupki + linia celu) ──
    const canvas = document.getElementById('activityProgressChart');
    if (canvas) {
        if (activityProgressInstance) activityProgressInstance.destroy();
        const hist = computeHistory(byDate, first, progressPeriod, dailyGoal);
        if (hist.labels.length) {
            const datasets = [{
                type: 'bar',
                label: `Suma (${cfg.unit})`,
                data: hist.values,
                backgroundColor: cfg.color + '99',
                borderColor: cfg.color,
                borderWidth: 1,
                order: 2
            }];
            if (dailyGoal > 0) {
                datasets.push({
                    type: 'line',
                    label: 'Cel',
                    data: hist.targets,
                    borderColor: '#f59e0b',
                    borderDash: [6, 4],
                    borderWidth: 2,
                    pointRadius: 0,
                    order: 1
                });
            }
            activityProgressInstance = new Chart(canvas.getContext('2d'), {
                data: { labels: hist.labels, datasets },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: { mode: 'index', intersect: false },
                    plugins: { legend: { labels: { color: tickColor, boxWidth: 12 } } },
                    scales: {
                        y: {
                            beginAtZero: true,
                            title: { display: true, text: `Suma (${cfg.unit})`, color: tickColor },
                            ticks: { color: tickColor },
                            grid: { color: gridColor }
                        },
                        x: {
                            ticks: { color: tickColor, maxTicksLimit: 12, maxRotation: 0, autoSkip: true },
                            grid: { display: false }
                        }
                    }
                }
            });
        } else {
            activityProgressInstance = null;
        }
    }
}
window.renderActivityProgress = renderActivityProgress;

function renderCaloriesVsWeight() {
    caloriesWeightInstance = drawCaloriesVsWeight({
        canvasId: 'caloriesWeightChart',
        warnId: 'caloriesWeightWarning',
        windowDays: 7,
        prevInstance: caloriesWeightInstance
    });
}

function renderCaloriesVsWeight3() {
    caloriesWeight3Instance = drawCaloriesVsWeight({
        canvasId: 'caloriesWeight3Chart',
        warnId: 'caloriesWeight3Warning',
        windowDays: 3,
        displayDays: 30,
        prevInstance: caloriesWeight3Instance
    });
}

// Wspólny silnik wykresu "Spożyte kcal vs zmiana wagi" — średnia krocząca o
// konfigurowalnym oknie (windowDays). `displayDays` ogranicza widoczny zakres do
// ostatnich N dni (średnie liczone są nadal z pełnych danych, więc pierwsze
// widoczne punkty mają komplet okna). Zwraca instancję Chart.js (lub null).
function drawCaloriesVsWeight({ canvasId, warnId, windowDays, displayDays, prevInstance }) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (prevInstance) prevInstance.destroy();

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tickColor = isDark ? '#94a3b8' : '#64748b';

    const sourceEntries = allHistoryEntries ?? weightEntries;

    // Indeks wpisów po dacie (YYYY-MM-DD) — dla szybkiego wglądu po dniu
    const byDate = {};
    sourceEntries.forEach(e => { byDate[e.date] = e; });

    const datesPresent = Object.keys(byDate).sort();
    const warnDiv = document.getElementById(warnId);
    if (!datesPresent.length) {
        if (warnDiv) warnDiv.classList.add('hidden');
        return null;
    }

    // Ciągły zakres dni kalendarzowych: od najstarszego wpisu do dziś
    const toISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const startDay = new Date(datesPresent[0] + 'T00:00:00');
    const endDay = new Date(); endDay.setHours(0, 0, 0, 0);
    const days = [];
    for (let d = new Date(startDay); d <= endDay; d.setDate(d.getDate() + 1)) days.push(toISO(d));

    // Średnia pola w oknie [anchor−back ... anchor−front] (dni wstecz), z dostępnych wpisów
    const avgInWindow = (anchorIdx, front, back, field) => {
        let sum = 0, n = 0;
        for (let k = front; k <= back; k++) {
            const e = byDate[days[anchorIdx - k]];
            if (e && e[field]) { sum += e[field]; n++; }
        }
        return n ? sum / n : null;
    };

    // Waga: średnia z okna [D−(windowDays−1) … D]; kcal: okno przesunięte o dzień [D−windowDays … D−1]
    const weightAvgAll = days.map((_, i) => avgInWindow(i, 0, windowDays - 1, 'weight'));
    const kcalAvgAll = days.map((_, i) => avgInWindow(i, 1, windowDays, 'calories'));

    // Przycięcie do widocznego zakresu — baza zmiany wagi to początek tego zakresu
    const fromIdx = displayDays ? Math.max(0, days.length - displayDays) : 0;
    const viewDays = days.slice(fromIdx);
    const weightAvg = weightAvgAll.slice(fromIdx);
    const kcalAvg = kcalAvgAll.slice(fromIdx);

    const baseIdx = weightAvg.findIndex(v => v !== null);
    const baseWeight = baseIdx >= 0 ? weightAvg[baseIdx] : null;

    const labels = viewDays.map(d => `${d.slice(8, 10)}.${d.slice(5, 7)}`);
    const weightChanges = weightAvg.map(v =>
        (v === null || baseWeight === null) ? null : +((v - baseWeight).toFixed(2)));
    const avgCalories = kcalAvg.map(v => v === null ? null : Math.round(v));

    // Ostrzeżenie o brakujących pomiarach wagi w ostatnich 30 dniach
    if (warnDiv) {
        const missing = days.slice(-30).filter(d => !(byDate[d] && byDate[d].weight));
        if (missing.length) {
            const shown = missing.slice(-7).map(d => `${d.slice(8, 10)}.${d.slice(5, 7)}`);
            const more = missing.length > shown.length ? ` (+${missing.length - shown.length} wcześniej)` : '';
            warnDiv.textContent = `Brakuje wagi z ${missing.length} dni: ${shown.join(', ')}${more}. Uzupełnij, aby średnia krocząca była dokładna.`;
            warnDiv.classList.remove('hidden');
        } else {
            warnDiv.classList.add('hidden');
        }
    }

    return new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [
                {
                    label: 'Śr. spożyte kcal/dzień',
                    data: avgCalories,
                    borderColor: '#f2f54d',
                    backgroundColor: '#f2f54d',
                    yAxisID: 'y1',
                    tension: 0.3,
                    pointRadius: 4,
                    spanGaps: true
                },
                 {
                    label: 'Zmiana wagi (kg)',
                    data: weightChanges,
                    borderColor: '#f01066',
                    backgroundColor: '#f01066',
                    yAxisID: 'y',
                    tension: 0.3,
                    pointRadius: 4,
                    spanGaps: true
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            plugins: {
                tooltip: {
                    callbacks: {
                        label: (item) => {
                            if (item.datasetIndex === 0) return `Spożyte: ${item.raw} kcal/dzień`;
                            // Druga linia: zmiana wagi, trzecia: waga bazowa → średnia krocząca tego dnia
                            const lines = [`Zmiana wagi: ${item.raw > 0 ? '+' : ''}${item.raw}`];
                            const current = weightAvg[item.dataIndex];
                            if (baseWeight !== null && current !== null && current !== undefined) {
                                lines.push(`${baseWeight.toFixed(1)} → ${current.toFixed(1)} kg`);
                            }
                            return lines;
                        }
                    }
                }
            },
            scales: {
                y: {
                    type: 'linear',
                    position: 'left',
                    title: { display: true, text: 'Zmiana wagi (kg)', color: tickColor },
                    ticks: { color: tickColor }
                },
                y1: {
                    type: 'linear',
                    position: 'right',
                    title: { display: true, text: 'Śr. kcal spożyte/dzień', color: tickColor },
                    ticks: { color: tickColor },
                    grid: { drawOnChartArea: false }
                },
                x: { ticks: { color: tickColor } }
            }
        }
    });
}
