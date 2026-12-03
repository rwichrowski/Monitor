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
        renderWeeklyPlan();
        renderRolling7Plan();
        renderRolling28Plan();
        if (typeof lucide !== 'undefined') lucide.createIcons();
    } catch (e) {
        btns.forEach(b => { b.disabled = false; b.textContent = 'Załaduj pełną historię'; });
        console.error(e);
    } finally {
        fullHistoryLoading = false;
    }
}
window.loadFullHistory = loadFullHistory;

// ── Plan tygodniowy i postęp aktywności (Score, seria, historia) ──────────
// Plan to dwa progi na tydzień kalendarzowy (poniedziałek–niedziela):
//   minimum — tydzień zaliczony, cel — tydzień bardzo dobry.
// Puste minimum = aktywność bez planu (nie wlicza się do "minimum X/Y").
// Plany żyją w Firestore (settings/activityPlans, patrz firebase.js) — wspólne dla urządzeń.
//
// Konfiguracja 6 aktywności: pole w Firestore, etykieta, jednostka, kolor.
// Aktywność bez zapisanego planu jest "bez planu" — plan ustawia się w karcie "Postęp i cele".
const PROGRESS_ACTIVITIES = [
    { field: 'trucht_km',     label: 'Trucht',        unit: 'km',   color: '#60a5fa' },
    { field: 'rower_km',      label: 'Rower',         unit: 'km',   color: '#4ade80' },
    { field: 'silownia_min',  label: 'Siłownia',      unit: 'min',  color: '#c084fc' },
    { field: 'podciagniecia', label: 'Podciągnięcia', unit: 'szt.', color: '#fbbf24' },
    { field: 'pompki',        label: 'Pompki',        unit: 'szt.', color: '#fb7185' },
    { field: 'roller_ab',     label: 'Roller AB',     unit: 'szt.', color: '#22d3ee' },
];

// Kolory statusu tygodnia: poniżej minimum / minimum / cel.
const PLAN_STATUS_COLORS = { below: '#f87171', min: '#fbbf24', goal: '#4ade80' };

// Długie okno planu (karta "Plan — ostatnie 4 tygodnie"): 28 dni = progi tygodniowe ×4.
// 28 dni mieści się w 30-dniowym oknie startSync(), więc karta jest kompletna bez pełnej historii.
const LONG_PLAN_WEEKS = 4;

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

// Plan aktywności znormalizowany do liczb: min/goal = 0 oznacza brak progu.
// Cel nie większy od minimum jest ignorowany (liczy się tylko minimum).
function getActivityPlan(field) {
    const raw = activityPlans[field] || {};
    const min = raw.min > 0 ? raw.min : 0;
    const goal = raw.goal > min ? raw.goal : 0;
    return { min, goal, hasPlan: min > 0 };
}

// Status sumy tygodnia względem planu: none | below | min | goal.
function planStatus(sum, plan) {
    if (!plan.hasPlan) return 'none';
    const s = round1(sum);
    if (plan.goal && s >= plan.goal) return 'goal';
    if (s >= plan.min) return 'min';
    return 'below';
}

// Zapis planu z pól karty "Postęp i cele". UI odświeża się od razu z pamięci,
// a zapis do Firestore jest opóźniony (debounce per aktywność), żeby nie pisać przy każdym znaku.
const planSaveTimers = {};
window.saveActivityPlanInputs = () => {
    const field = progressActivity;
    const min = parseFloat(document.getElementById('progressWeeklyMin').value);
    const goal = parseFloat(document.getElementById('progressWeeklyGoal').value);
    const plan = { min: min > 0 ? min : null, goal: goal > 0 ? goal : null };
    activityPlans = { ...activityPlans, [field]: plan };

    renderWeeklyPlan();
    renderRolling7Plan();
    renderRolling28Plan();
    renderActivityCalendar();
    renderActivityProgress();
    if (typeof lucide !== 'undefined') lucide.createIcons();

    clearTimeout(planSaveTimers[field]);
    planSaveTimers[field] = setTimeout(() => {
        saveActivityPlan(field, plan).catch(e => {
            console.error(e);
            showToast("Błąd zapisu planu");
        });
    }, 700);
};

window.selectProgressActivity = (field) => {
    progressActivity = field;
    renderActivityProgress();
};

// Klik w wiersz planu tygodnia — wybiera aktywność i przewija do karty postępu (tam edycja planu).
window.openActivityPlan = (field) => {
    progressActivity = field;
    renderActivityProgress();
    document.getElementById('progressCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

// Suma `days` kolejnych dni od daty `from` (włącznie).
function rangeSum(byDate, from, days) {
    let sum = 0;
    const d = new Date(from);
    for (let i = 0; i < days; i++, d.setDate(d.getDate() + 1)) sum += byDate[toYMD(d)] || 0;
    return sum;
}

// Seria tygodni z wykonanym minimum. Bieżący (niedokończony) tydzień wydłuża serię,
// gdy minimum jest już zrobione, ale jej nie przerywa, gdy jeszcze nie jest.
// Uwaga: przeszłe tygodnie oceniane są według bieżącego planu.
function computeStreak(byDate, first, plan) {
    if (!plan.hasPlan || !first) return { current: 0, best: 0 };
    const thisMon = mondayOf(new Date());
    let run = 0, best = 0;
    for (let w = mondayOf(parseYMD(first)); w <= thisMon; w.setDate(w.getDate() + 7)) {
        const ok = planStatus(rangeSum(byDate, w, 7), plan) !== 'below';
        if (ok) { run++; best = Math.max(best, run); }
        else if (w.getTime() !== thisMon.getTime()) run = 0;
    }
    return { current: run, best };
}

// Ciągła seria dzienna Score (0–100): EMA stopnia realizacji planu tygodniowego,
// liczonego dla każdego dnia z kroczącej sumy 7 dni (ucięta do 1). Odniesieniem jest
// cel (lub minimum, gdy celu brak); bez planu dzień liczy się binarnie (suma 7 dni > 0).
function computeScoreSeries(byDate, first, plan) {
    if (!first) return { labels: [], scores: [] };
    const target = plan.goal || plan.min;
    const start = parseYMD(first);
    const end = new Date(); end.setHours(0, 0, 0, 0);
    const labels = [], scores = [], last7 = [];
    let score = 0, rolling = 0;
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const v = byDate[toYMD(d)] || 0;
        last7.push(v);
        rolling += v;
        if (last7.length > 7) rolling -= last7.shift();
        const frac = target > 0 ? Math.min(rolling / target, 1) : (rolling > 0 ? 1 : 0);
        score = frac * (1 - SCORE_MULT) + score * SCORE_MULT;
        labels.push(toYMD(d));
        scores.push(+(score * 100).toFixed(1));
    }
    return { labels, scores };
}

// Agregacja historii do słupków wg wybranego okresu (day/week/month/year).
// Progi planu skalowane są do długości słupka: tydzień / 7 × liczba dni.
// `current` oznacza słupek bieżącego, jeszcze niezakończonego okresu.
function computeHistory(byDate, first, period, plan) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const labels = [], values = [], days = [], current = [];
    if (!first) return { labels, values, mins: [], goals: [], current };

    if (period === 'day') {
        const cfg = PROGRESS_PERIODS.find(p => p.id === 'day');
        const from = new Date(today); from.setDate(from.getDate() - (cfg.days - 1));
        const firstD = parseYMD(first);
        if (from < firstD) from.setTime(firstD.getTime());
        for (let d = new Date(from); d <= today; d.setDate(d.getDate() + 1)) {
            labels.push(dayLabel(d));
            values.push(round1(byDate[toYMD(d)] || 0));
            days.push(1);
            current.push(d.getTime() === today.getTime());
        }
    } else if (period === 'week') {
        const cfg = PROGRESS_PERIODS.find(p => p.id === 'week');
        const thisMon = mondayOf(today);
        const from = new Date(thisMon); from.setDate(from.getDate() - 7 * (cfg.weeks - 1));
        const firstMon = mondayOf(parseYMD(first));
        if (from < firstMon) from.setTime(firstMon.getTime());
        for (let w = new Date(from); w <= today; w.setDate(w.getDate() + 7)) {
            labels.push(dayLabel(w));
            values.push(round1(rangeSum(byDate, w, 7)));
            days.push(7);
            current.push(w.getTime() === thisMon.getTime());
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
            days.push(daysInMonth(+y, +m));
            current.push(k === nowYM);
        });
    } else { // year
        const firstY = +first.slice(0, 4), nowY = today.getFullYear();
        const sums = {};
        Object.keys(byDate).forEach(dt => { const k = dt.slice(0, 4); sums[k] = (sums[k] || 0) + byDate[dt]; });
        for (let y = firstY; y <= nowY; y++) {
            labels.push(String(y));
            values.push(round1(sums[y] || 0));
            days.push(daysInYear(y));
            current.push(y === nowY);
        }
    }
    const scale = (weekly) => days.map(n => weekly ? round1(weekly * n / 7) : 0);
    return { labels, values, mins: scale(plan.min), goals: scale(plan.goal), current };
}

// Polska forma "zostało N dni" (licząc dzisiaj).
function daysLeftText(n) {
    if (n === 1) return 'został dziś';
    return n <= 4 ? `zostały ${n} dni` : `zostało ${n} dni`;
}
// Plan tygodniowy przeskalowany na dłuższe okno (np. ×4 dla 28 dni).
function scalePlan(plan, factor) {
    return factor === 1 ? plan
        : { min: round1(plan.min * factor), goal: round1(plan.goal * factor), hasPlan: plan.hasPlan };
}

// Karta planu: pasek realizacji dla wszystkich aktywności w zadanym oknie.
// `from` — pierwszy dzień okna; `days` — jego długość (domyślnie 7);
// `weeks` — ile tygodni planu mieści okno, czyli mnożnik progów (domyślnie 1);
// `ids` — identyfikatory elementów karty; `metaFor(ctx)` — dodatkowy tekst po prawej w stopce wiersza.
function renderPlanCard({ ids, from, days = 7, weeks = 1, rangeText, metaFor }) {
    const listEl = document.getElementById(ids.list);
    if (!listEl) return;

    const source = allHistoryEntries ?? weightEntries;
    const rangeEl = document.getElementById(ids.range);
    if (rangeEl) rangeEl.textContent = rangeText;

    let planned = 0, minDone = 0, goalPlanned = 0, goalDone = 0;
    listEl.innerHTML = PROGRESS_ACTIVITIES.map(a => {
        // weekPlan — progi tygodniowe (do serii tygodni), plan — te same progi na całe okno.
        const weekPlan = getActivityPlan(a.field);
        const plan = scalePlan(weekPlan, weeks);
        const { byDate, first } = dailyTotals(source, a.field);
        const sum = round1(rangeSum(byDate, from, days));
        const status = planStatus(sum, plan);
        const icon = CALENDAR_ACTIVITIES.find(c => c.field === a.field);
        const iconHtml = icon ? `<i data-lucide="${icon.icon}" class="w-4 h-4 ${icon.color}"></i>` : '';

        if (!plan.hasPlan) {
            return `<div class="plan-row no-plan" onclick="openActivityPlan('${a.field}')">
                <div class="plan-head">
                    <span class="plan-name">${iconHtml}${a.label}</span>
                    <span class="plan-vals">${calFmt(sum)} ${a.unit}</span>
                </div>
                <div class="plan-foot"><span>bez planu — kliknij, żeby ustawić</span></div>
            </div>`;
        }

        planned++;
        if (status !== 'below') minDone++;
        if (plan.goal) { goalPlanned++; if (status === 'goal') goalDone++; }

        const color = PLAN_STATUS_COLORS[status];
        const top = plan.goal || plan.min;
        const fillPct = Math.min(sum / top, 1) * 100;
        const statusText = status === 'goal' ? '★ cel osiągnięty'
            : status === 'min' ? (plan.goal ? `✓ minimum · do celu ${calFmt(round1(plan.goal - sum))} ${a.unit}` : '✓ minimum')
            : `brakuje ${calFmt(round1(plan.min - sum))} ${a.unit} do minimum`;
        const streak = computeStreak(byDate, first, weekPlan).current;
        const marker = plan.goal
            ? `<div class="plan-marker" style="left:${plan.min / plan.goal * 100}%" title="minimum"></div>`
            : '';
        const meta = metaFor({ activity: a, byDate, sum });

        return `<div class="plan-row" onclick="openActivityPlan('${a.field}')">
            <div class="plan-head">
                <span class="plan-name">${iconHtml}${a.label}</span>
                <span class="plan-vals"><b style="color:${color}">${calFmt(sum)}</b> / ${calFmt(plan.min)}${plan.goal ? ` / ${calFmt(plan.goal)}` : ''} ${a.unit}</span>
            </div>
            <div class="plan-bar"><div class="plan-fill" style="width:${fillPct}%;background:${color}"></div>${marker}</div>
            <div class="plan-foot">
                <span style="color:${color}">${statusText}</span>
                <span class="plan-meta">${meta}${streak ? ` · <i data-lucide="flame" class="w-3 h-3 text-orange-400"></i>${streak} tyg.` : ''}</span>
            </div>
        </div>`;
    }).join('');

    const summaryEl = document.getElementById(ids.summary);
    if (summaryEl) {
        const chip = (label, done, total, color) => total
            ? `<span class="plan-summary-chip" style="color:${done === total ? color : '#94a3b8'}">${label} ${done}/${total}</span>`
            : '';
        summaryEl.innerHTML = planned
            ? chip('minimum', minDone, planned, PLAN_STATUS_COLORS.min) + chip('cel', goalDone, goalPlanned, PLAN_STATUS_COLORS.goal)
            : '<span class="plan-summary-chip">brak planu</span>';
    }
}

// Karta "Plan tygodnia": tydzień kalendarzowy (pn–nd).
function renderWeeklyPlan() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const monday = mondayOf(today);
    const sunday = new Date(monday); sunday.setDate(sunday.getDate() + 6);
    const last7From = new Date(today); last7From.setDate(last7From.getDate() - 6);
    const daysLeft = 7 - ((today.getDay() + 6) % 7);

    renderPlanCard({
        ids: { list: 'weeklyPlanList', range: 'weeklyPlanRange', summary: 'weeklyPlanSummary' },
        from: monday,
        rangeText: `${dayLabel(monday)} – ${dayLabel(sunday)} · ${daysLeftText(daysLeft)}`,
        metaFor: ({ activity, byDate }) => `ost. 7 dni: ${calFmt(round1(rangeSum(byDate, last7From, 7)))} ${activity.unit}`
    });
}
window.renderWeeklyPlan = renderWeeklyPlan;

// Karta "Plan — ostatnie 7 dni": te same progi, ale okno kroczące kończące się dziś.
function renderRolling7Plan() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const from = new Date(today); from.setDate(from.getDate() - 6);
    const monday = mondayOf(today);

    renderPlanCard({
        ids: { list: 'rolling7PlanList', range: 'rolling7PlanRange', summary: 'rolling7PlanSummary' },
        from,
        rangeText: `${dayLabel(from)} – ${dayLabel(today)} · okno kroczące`,
        metaFor: ({ activity, byDate }) => `tydzień kal.: ${calFmt(round1(rangeSum(byDate, monday, 7)))} ${activity.unit}`
    });
}
window.renderRolling7Plan = renderRolling7Plan;

// Karta "Plan — ostatnie 4 tygodnie": okno kroczące 28 dni, progi ×4 względem planu tygodnia.
function renderRolling28Plan() {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const days = LONG_PLAN_WEEKS * 7;
    const from = new Date(today); from.setDate(from.getDate() - (days - 1));

    renderPlanCard({
        ids: { list: 'rolling28PlanList', range: 'rolling28PlanRange', summary: 'rolling28PlanSummary' },
        from,
        days,
        weeks: LONG_PLAN_WEEKS,
        rangeText: `${dayLabel(from)} – ${dayLabel(today)} · okno kroczące ${days} dni`,
        metaFor: ({ activity, sum }) => `śr./tydz.: ${calFmt(round1(sum / LONG_PLAN_WEEKS))} ${activity.unit}`
    });
}
window.renderRolling28Plan = renderRolling28Plan;

// Plakietka statusu tygodnia w kalendarzu (kolumna po niedzieli).
// `entryByDate` — mapa data → wpis dnia; `monday` — poniedziałek danego wiersza.
function weekPlanBadge(monday, entryByDate) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    if (monday > today) return '<div class="cal-week-badge future"></div>';
    const isCurrent = monday.getTime() === mondayOf(today).getTime();

    let planned = 0, minDone = 0, goalPlanned = 0, goalDone = 0;
    const details = [];
    PROGRESS_ACTIVITIES.forEach(a => {
        const plan = getActivityPlan(a.field);
        if (!plan.hasPlan) return;
        let sum = 0;
        const d = new Date(monday);
        for (let i = 0; i < 7; i++, d.setDate(d.getDate() + 1)) sum += entryByDate[toYMD(d)]?.[a.field] || 0;
        const status = planStatus(sum, plan);
        planned++;
        if (status !== 'below') minDone++;
        if (plan.goal) { goalPlanned++; if (status === 'goal') goalDone++; }
        const mark = status === 'goal' ? '★' : status === 'min' ? '✓' : '✗';
        details.push(`${a.label}: ${calFmt(round1(sum))} / ${calFmt(plan.min)} ${a.unit} ${mark}`);
    });
    if (!planned) return '<div class="cal-week-badge"></div>';

    let text, color;
    if (minDone === planned && goalPlanned && goalDone === goalPlanned) { text = '★'; color = PLAN_STATUS_COLORS.goal; }
    else if (minDone === planned) { text = '✓'; color = PLAN_STATUS_COLORS.min; }
    else { text = `${minDone}/${planned}`; color = isCurrent ? '#94a3b8' : PLAN_STATUS_COLORS.below; }

    const title = `Minimum ${minDone}/${planned}${goalPlanned ? `, cel ${goalDone}/${goalPlanned}` : ''}\n${details.join('\n')}`;
    return `<div class="cal-week-badge${isCurrent ? ' current' : ''}" style="color:${color};border-color:${color}55" title="${title}">${text}</div>`;
}

// Orkiestracja karty "Postęp i cele": zakładki, plan, kafelki, wykres Score i historia.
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

    // Pola planu (nie nadpisuj tego, które jest właśnie edytowane) + jednostka.
    // Pola pokazują zapisane wartości wprost (np. cel ≤ minimum), a nie znormalizowany plan.
    const plan = getActivityPlan(cfg.field);
    const rawPlan = activityPlans[cfg.field] || {};
    const minInput = document.getElementById('progressWeeklyMin');
    if (minInput && document.activeElement !== minInput) minInput.value = rawPlan.min > 0 ? rawPlan.min : '';
    const goalInput = document.getElementById('progressWeeklyGoal');
    if (goalInput && document.activeElement !== goalInput) goalInput.value = rawPlan.goal > 0 ? rawPlan.goal : '';
    const unitEl = document.getElementById('progressUnit');
    if (unitEl) unitEl.textContent = cfg.unit;

    const source = allHistoryEntries ?? weightEntries;
    const { byDate, first } = dailyTotals(source, cfg.field);

    const isDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const tickColor = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(100,116,139,0.15)';

    // ── Kafelki ──
    const { labels: scoreLabels, scores } = computeScoreSeries(byDate, first, plan);
    const scoreNow = scores.length ? scores[scores.length - 1] : 0;
    const scorePrev = scores.length > 30 ? scores[scores.length - 1 - 30] : (scores.length ? scores[0] : 0);
    const scoreDelta = Math.round(scoreNow - scorePrev);

    const scoreEl = document.getElementById('progressScore');
    const scoreSubEl = document.getElementById('progressScoreSub');
    if (scoreEl) scoreEl.textContent = `${Math.round(scoreNow)}%`;
    if (scoreSubEl) scoreSubEl.textContent = scores.length
        ? `${scoreDelta >= 0 ? '+' : ''}${scoreDelta} pp / 30 dni`
        : 'brak danych';

    const streak = computeStreak(byDate, first, plan);
    const streakEl = document.getElementById('progressStreak');
    const streakSubEl = document.getElementById('progressStreakSub');
    if (streakEl) streakEl.textContent = plan.hasPlan ? `${streak.current} tyg.` : '-';
    if (streakSubEl) streakSubEl.textContent = plan.hasPlan
        ? `rekord: ${streak.best} tyg.${allHistoryEntries ? '' : ' (30 dni)'}`
        : 'ustaw minimum';

    const nowYM = toYMD(new Date()).slice(0, 7);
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

    // ── Wykres historii (słupki + linie minimum i celu) ──
    const canvas = document.getElementById('activityProgressChart');
    if (canvas) {
        if (activityProgressInstance) activityProgressInstance.destroy();
        const hist = computeHistory(byDate, first, progressPeriod, plan);
        if (hist.labels.length) {
            // Słupki tygodni/miesięcy/lat kolorowane statusem planu. Dzień zostaje w kolorze
            // aktywności (dzienny ułamek planu nic nie mówi), a bieżący okres dostaje kolor
            // statusu dopiero po osiągnięciu minimum — w trakcie nie jest jeszcze "porażką".
            const barColor = hist.values.map((v, i) => {
                if (progressPeriod === 'day' || !plan.hasPlan) return cfg.color;
                const status = planStatus(v, { min: hist.mins[i], goal: hist.goals[i], hasPlan: true });
                if (hist.current[i] && status === 'below') return cfg.color;
                return PLAN_STATUS_COLORS[status];
            });
            const datasets = [{
                type: 'bar',
                label: `Suma (${cfg.unit})`,
                data: hist.values,
                backgroundColor: barColor.map(c => c + '99'),
                borderColor: barColor,
                borderWidth: 1,
                order: 3
            }];
            const line = (label, data, color) => ({
                type: 'line', label, data,
                borderColor: color, borderDash: [6, 4], borderWidth: 2, pointRadius: 0
            });
            if (plan.hasPlan) datasets.push({ ...line('Minimum', hist.mins, PLAN_STATUS_COLORS.min), order: 2 });
            if (plan.goal) datasets.push({ ...line('Cel', hist.goals, PLAN_STATUS_COLORS.goal), order: 1 });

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
