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

async function loadFullHistory() {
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
    }
}
window.loadFullHistory = loadFullHistory;

// ── Postęp aktywności i cele ──────────────────────────────────────────────
// Konfiguracja 6 śledzonych aktywności: pole w Firestore, etykieta, jednostka,
// kolor wykresu i domyślny cel miesięczny (nadpisywalny przez użytkownika).
const PROGRESS_ACTIVITIES = [
    { field: 'trucht_km',     label: 'Trucht',        unit: 'km',   color: '#60a5fa', defaultGoal: 40 },
    { field: 'rower_km',      label: 'Rower',         unit: 'km',   color: '#4ade80', defaultGoal: 100 },
    { field: 'silownia_min',  label: 'Siłownia',      unit: 'min',  color: '#c084fc', defaultGoal: 600 },
    { field: 'podciagniecia', label: 'Podciągnięcia', unit: 'szt.', color: '#fbbf24', defaultGoal: 300 },
    { field: 'pompki',        label: 'Pompki',        unit: 'szt.', color: '#fb7185', defaultGoal: 1000 },
    { field: 'roller_ab',     label: 'Roller AB',     unit: 'szt.', color: '#22d3ee', defaultGoal: 300 },
];

const PROGRESS_MONTHS_SHORT = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze',
    'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

function getActivityGoals() {
    try { return JSON.parse(localStorage.getItem('activityGoals')) || {}; }
    catch { return {}; }
}

function getActivityGoal(field) {
    const goals = getActivityGoals();
    if (goals[field] != null) return goals[field];
    const cfg = PROGRESS_ACTIVITIES.find(a => a.field === field);
    return cfg ? cfg.defaultGoal : 0;
}

// Zapis celu miesięcznego dla aktualnie wybranej aktywności do localStorage.
window.saveActivityGoal = () => {
    const input = document.getElementById('progressGoal');
    const val = parseFloat(input.value);
    const goals = getActivityGoals();
    if (!isNaN(val) && val > 0) goals[progressActivity] = val;
    else delete goals[progressActivity];
    localStorage.setItem('activityGoals', JSON.stringify(goals));
    renderActivityProgress();
};

window.selectProgressActivity = (field) => {
    progressActivity = field;
    renderActivityProgress();
};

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

// Wykres postępu wybranej aktywności: słupki = suma miesięczna (ilość),
// linia = średnia na trening (intensywność), przerywana linia = cel miesięczny.
// Źródło: allHistoryEntries (pełna historia) lub weightEntries (30 dni).
function renderActivityProgress() {
    const canvas = document.getElementById('activityProgressChart');
    if (!canvas) return;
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

    // Pole celu (nie nadpisuj podczas edycji) + jednostka.
    const goal = getActivityGoal(cfg.field);
    const goalInput = document.getElementById('progressGoal');
    if (goalInput && document.activeElement !== goalInput) goalInput.value = goal || '';
    const unitEl = document.getElementById('progressUnit');
    if (unitEl) unitEl.textContent = cfg.unit;

    // Agregacja miesięczna: suma i liczba dni z aktywnością (dla średniej).
    const source = allHistoryEntries ?? weightEntries;
    const months = {};
    const dates = [];
    source.forEach(e => {
        if (!e.date) return;
        dates.push(e.date);
        const v = e[cfg.field] || 0;
        if (v <= 0) return;
        const m = e.date.slice(0, 7);
        if (!months[m]) months[m] = { sum: 0, days: 0 };
        months[m].sum += v;
        months[m].days += 1;
    });

    const ctx = canvas.getContext('2d');
    if (activityProgressInstance) activityProgressInstance.destroy();

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tickColor = isDark ? '#94a3b8' : '#64748b';

    const nowYM = new Date().toISOString().slice(0, 7);

    // Aktualizacja kafelków bieżącego miesiąca.
    const curr = months[nowYM];
    const currSum = curr ? curr.sum : 0;
    const currVal = document.getElementById('progressCurrentVal');
    const currSub = document.getElementById('progressCurrentSub');
    const pctEl = document.getElementById('progressPct');
    const barEl = document.getElementById('progressBar');
    if (currVal) currVal.textContent = `${calFmt(currSum)} ${cfg.unit}`;
    if (currSub) currSub.textContent = curr ? `${curr.days} ${curr.days === 1 ? 'trening' : 'treningi/-ów'}` : 'brak treningów';
    if (pctEl && barEl) {
        if (goal > 0) {
            const pct = Math.round((currSum / goal) * 100);
            pctEl.textContent = `${pct}%`;
            barEl.style.width = `${Math.min(pct, 100)}%`;
            const reached = pct >= 100;
            pctEl.className = `text-lg font-bold leading-tight ${reached ? 'text-green-400' : 'text-amber-400'}`;
            barEl.className = `h-full rounded-full transition-all ${reached ? 'bg-green-500' : 'bg-amber-500'}`;
        } else {
            pctEl.textContent = '—';
            pctEl.className = 'text-lg font-bold leading-tight text-slate-400';
            barEl.style.width = '0%';
        }
    }

    if (!dates.length) {
        activityProgressInstance = null;
        return;
    }

    // Ciągły zakres miesięcy od najstarszego wpisu do bieżącego miesiąca.
    dates.sort();
    const startYM = dates[0].slice(0, 7);
    const keys = monthRange(startYM < nowYM ? startYM : nowYM, nowYM);

    const labels = keys.map(k => {
        const [y, m] = k.split('-');
        return `${PROGRESS_MONTHS_SHORT[+m - 1]} ${y.slice(2)}`;
    });
    const totals = keys.map(k => months[k] ? +months[k].sum.toFixed(1) : 0);

    const datasets = [
        {
            type: 'bar',
            label: `Suma / mies. (${cfg.unit})`,
            data: totals,
            backgroundColor: cfg.color + '99',
            borderColor: cfg.color,
            borderWidth: 1,
            yAxisID: 'y',
            order: 3
        }
    ];
    if (goal > 0) {
        datasets.push({
            type: 'line',
            label: `Cel (${calFmt(goal)} ${cfg.unit})`,
            data: labels.map(() => goal),
            borderColor: '#f59e0b',
            borderDash: [6, 4],
            borderWidth: 2,
            pointRadius: 0,
            yAxisID: 'y',
            order: 2
        });
    }

    activityProgressInstance = new Chart(ctx, {
        data: { labels, datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: { mode: 'index', intersect: false },
            scales: {
                y: {
                    type: 'linear',
                    position: 'left',
                    beginAtZero: true,
                    title: { display: true, text: `Suma (${cfg.unit})`, color: tickColor },
                    ticks: { color: tickColor }
                },
                x: { ticks: { color: tickColor } }
            }
        }
    });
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
        prevInstance: caloriesWeight3Instance
    });
}

// Wspólny silnik wykresu "Spożyte kcal vs zmiana wagi" — średnia krocząca o
// konfigurowalnym oknie (windowDays). Zwraca utworzoną instancję Chart.js (lub null).
function drawCaloriesVsWeight({ canvasId, warnId, windowDays, prevInstance }) {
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
    const weightAvg = days.map((_, i) => avgInWindow(i, 0, windowDays - 1, 'weight'));
    const kcalAvg = days.map((_, i) => avgInWindow(i, 1, windowDays, 'calories'));

    const baseIdx = weightAvg.findIndex(v => v !== null);
    const baseWeight = baseIdx >= 0 ? weightAvg[baseIdx] : null;

    const labels = days.map(d => `${d.slice(8, 10)}.${d.slice(5, 7)}`);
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
                        label: (item) => item.datasetIndex === 0
                            ? `Spożyte: ${item.raw} kcal/dzień`
                            : `Waga: ${item.raw > 0 ? '+' : ''}${item.raw} kg`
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
