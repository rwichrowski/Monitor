// Renderowanie UI: formularz, dashboard, tabele i powiadomienia.

function fillFormForDate(date) {
    const entry = weightEntries.find(e => e.date === date);
    const weightInput = document.getElementById('weightValue');
    const caloriesInput = document.getElementById('caloriesValue');
    const btn = document.getElementById('addBtn');
    if (entry) {
        weightInput.value = entry.weight ?? '';
        caloriesInput.value = entry.calories ?? '';
        btn.textContent = 'Zaktualizuj wpis';
    } else {
        weightInput.value = '';
        caloriesInput.value = '';
        btn.textContent = 'Dodaj do bazy';
    }
}

// Formularz aktywności (zakładka 2) — niezależny od formularza wagi.
function fillActivityFormForDate(date) {
    const entry = weightEntries.find(e => e.date === date);
    const burnedInput = document.getElementById('burnedCaloriesValue');
    const truchtInput = document.getElementById('truchtValue');
    const rowerInput = document.getElementById('rowerValue');
    const silowniaInput = document.getElementById('silowniaValue');
    const pullupsInput = document.getElementById('pullupsValue');
    const pushupsInput = document.getElementById('pushupsValue');
    const rollerAbInput = document.getElementById('rollerAbValue');
    const btn = document.getElementById('saveActivityBtn');
    activityAcc = { trucht: 0, rower: 0, silownia: 0 };
    if (entry) {
        burnedInput.value = entry.burnedCalories ?? '';
        truchtInput.value = entry.trucht_km ?? '';
        rowerInput.value = entry.rower_km ?? '';
        silowniaInput.value = entry.silownia_min ?? '';
        pullupsInput.value = entry.podciagniecia ?? '';
        pushupsInput.value = entry.pompki ?? '';
        rollerAbInput.value = entry.roller_ab ?? '';
        activityAcc.trucht = entry.trucht_km || 0;
        activityAcc.rower = entry.rower_km || 0;
        activityAcc.silownia = entry.silownia_min || 0;
        if (btn) btn.textContent = 'Zaktualizuj aktywność';
    } else {
        burnedInput.value = '';
        truchtInput.value = '';
        rowerInput.value = '';
        silowniaInput.value = '';
        pullupsInput.value = '';
        pushupsInput.value = '';
        rollerAbInput.value = '';
        if (btn) btn.textContent = 'Zapisz aktywność';
    }
}

function updateUI() {
    renderTable();
    renderActivityTable();
    renderWeeklyPlan();
    renderRolling7Plan();
    renderRolling28Plan();
    renderActivityCalendar();
    renderActivityProgress();
    renderChart();
    renderCaloriesVsWeight();
    renderCaloriesVsWeight3();
    renderDashboard();
    fillFormForDate(document.getElementById('weightDate').value);
    fillActivityFormForDate(document.getElementById('activityDate').value);
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

function renderDashboard() {
    const el = document.getElementById('dashboardSummary');
    if (!el || !weightEntries.length) return;

    const latest = weightEntries[weightEntries.length - 1];

    // Tile 1: Aktualna waga — średnia krocząca 3-dniowa i 7-dniowa (te same
    // wartości, które pokazują wykresy 3- i 7-dniowy dla dziś); pod spodem
    // odpowiadająca średnia z dnia poprzedniego (okno cofnięte o 1 dzień).
    const weightSource = allHistoryEntries ?? weightEntries;
    const byWeightDate = {};
    weightSource.forEach(e => { if (e.weight) byWeightDate[e.date] = e.weight; });

    const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const fmtDM = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

    // Średnia z dostępnych pomiarów w oknie [anchor−(daysCount−1) … anchor], jak w wykresach.
    const avgWeightWindow = (anchor, daysCount) => {
        let sum = 0, n = 0;
        let firstDate = null, lastDate = null;
        for (let k = daysCount - 1; k >= 0; k--) {
            const d = new Date(anchor);
            d.setDate(d.getDate() - k);
            const iso = isoOf(d);
            if (!firstDate) firstDate = iso;
            lastDate = iso;
            const w = byWeightDate[iso];
            if (w) { sum += w; n++; }
        }
        return n ? { avg: sum / n, count: n, daysCount, firstDate, lastDate } : null;
    };

    const now = new Date(); now.setHours(0, 0, 0, 0);
    const yesterday = new Date(now); yesterday.setDate(yesterday.getDate() - 1);

    const renderWeightSlot = (daysCount, valId, subId, wrapId) => {
        const valEl = document.getElementById(valId);
        const subEl = document.getElementById(subId);
        const wrapEl = document.getElementById(wrapId);
        if (!valEl || !subEl) return;

        const current = avgWeightWindow(now, daysCount);
        const prev = avgWeightWindow(yesterday, daysCount);

        if (current) {
            valEl.textContent = current.avg.toFixed(1);
            valEl.className = 'text-2xl font-bold text-blue-400';
            if (prev) {
                const diff = Number(current.avg.toFixed(1)) - Number(prev.avg.toFixed(1));
                const sign = diff > 0 ? '+' : '';
                const color = diff < 0 ? 'text-green-400' : diff > 0 ? 'text-red-400' : 'text-slate-400';
                subEl.textContent = `wczoraj: ${prev.avg.toFixed(1)} kg`;
                subEl.className = `text-[11px] mt-1 ${color}`;
                if (wrapEl) {
                    wrapEl.title = `Średnia z ${current.count}/${daysCount} dni (${current.firstDate} – ${current.lastDate}): ${current.avg.toFixed(1)} kg · dzień wcześniej (${prev.firstDate} – ${prev.lastDate}): ${prev.avg.toFixed(1)} kg (${sign}${diff.toFixed(1)} kg)`;
                }
            } else {
                const range = `${fmtDM(current.firstDate)}–${fmtDM(current.lastDate)}`;
                subEl.textContent = current.count < daysCount
                    ? `${range} (${current.count}/${daysCount})`
                    : range;
                subEl.className = 'text-[11px] mt-1 opacity-60';
                if (wrapEl) {
                    wrapEl.title = `Średnia z ${current.count}/${daysCount} dni (${current.firstDate} – ${current.lastDate}): ${current.avg.toFixed(1)} kg`;
                }
            }
        } else {
            valEl.textContent = 'brak';
            valEl.className = 'text-2xl font-bold text-slate-400';
            subEl.textContent = 'brak danych';
            subEl.className = 'text-[11px] mt-1 opacity-40';
            if (wrapEl) wrapEl.title = `Brak pomiarów wagi w ostatnich ${daysCount} dniach`;
        }
    };

    renderWeightSlot(3, 'dash-weight-3', 'dash-weight-3-sub', 'dash-weight-3-wrap');
    renderWeightSlot(7, 'dash-weight-7', 'dash-weight-7-sub', 'dash-weight-7-wrap');

    // Tile 2: Trend tygodniowy
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const sevenDaysAgoStr = sevenDaysAgo.toISOString().split('T')[0];
    const weekOldEntries = weightEntries.filter(e => e.date <= sevenDaysAgoStr && e.weight);
    const weekOldEntry = weekOldEntries.length ? weekOldEntries[weekOldEntries.length - 1] : null;

    const trendEl = document.getElementById('dash-trend');
    const trendBarEl = document.getElementById('dash-trend-bar');
    const trendSubEl = document.getElementById('dash-trend-sub');
    const trendIconEl = document.getElementById('dash-trend-icon');

    if (weekOldEntry) {
        const trend = latest.weight - weekOldEntry.weight;
        const sign = trend > 0 ? '+' : '';
        const isGood = trend <= 0;
        trendEl.textContent = `${sign}${trend.toFixed(1)}`;
        trendEl.className = `text-3xl font-bold ${isGood ? 'text-green-400' : 'text-red-400'}`;
        trendBarEl.className = `absolute top-0 left-0 right-0 h-0.5 ${isGood ? 'bg-green-500' : 'bg-red-500'}`;
        trendSubEl.textContent = `${weekOldEntry.weight.toFixed(1)} → ${latest.weight.toFixed(1)} kg (od ${weekOldEntry.date})`;
        if (trendIconEl) {
            trendIconEl.setAttribute('data-lucide', trend < 0 ? 'trending-down' : trend > 0 ? 'trending-up' : 'minus');
            trendIconEl.className = `w-4 h-4 ${isGood ? 'text-green-400' : 'text-red-400'}`;
        }
    } else {
        trendEl.textContent = 'brak';
        trendEl.className = 'text-3xl font-bold text-slate-400';
        trendSubEl.textContent = 'zbyt mało danych';
    }

    // Tile 3: Średnie spożycie kcal — ostatnie 3 dni i ostatnie 7 dni.
    // Jeśli dzisiejsze kalorie nie są jeszcze wpisane, okno kończy się na wczoraj
    // (tak jak na wykresach średniej kroczącej), żeby bieżący dzień nie ucinał okna.
    const byEntryDate = {};
    weightSource.forEach(e => { byEntryDate[e.date] = e; });

    const todayIso = isoOf(now);
    const kcalAnchor = new Date(now);
    if (!(byEntryDate[todayIso] && byEntryDate[todayIso].calories)) {
        kcalAnchor.setDate(kcalAnchor.getDate() - 1);
    }

    const avgIntakeWindow = (daysCount) => {
        let sumCal = 0, n = 0;
        let firstDate = null, lastDate = null;
        for (let k = daysCount - 1; k >= 0; k--) {
            const d = new Date(kcalAnchor);
            d.setDate(d.getDate() - k);
            const iso = isoOf(d);
            if (!firstDate) firstDate = iso;
            lastDate = iso;
            const e = byEntryDate[iso];
            if (e && e.calories) {
                sumCal += e.calories;
                n++;
            }
        }
        if (!n) return null;
        return {
            avgCal: Math.round(sumCal / n),
            count: n,
            daysCount,
            firstDate,
            lastDate,
        };
    };

    const INTAKE_TARGET = 2500;

    const renderKcalSlot = (stat, valId, subId, wrapId, daysCount) => {
        const valEl = document.getElementById(valId);
        const subEl = document.getElementById(subId);
        const wrapEl = document.getElementById(wrapId);
        if (!valEl || !subEl) return;
        if (stat) {
            const isBelow = stat.avgCal < INTAKE_TARGET;
            valEl.textContent = `${stat.avgCal}`;
            valEl.className = `text-2xl font-bold ${isBelow ? 'text-green-400' : 'text-orange-400'}`;
            const range = `${fmtDM(stat.firstDate)}–${fmtDM(stat.lastDate)}`;
            subEl.textContent = stat.count < stat.daysCount
                ? `${range} (${stat.count}/${stat.daysCount})`
                : range;
            if (wrapEl) {
                wrapEl.title = `Średnie spożycie z ${stat.count}/${stat.daysCount} dni (${stat.firstDate} – ${stat.lastDate}): ${stat.avgCal} kcal/dzień`;
            }
        } else {
            valEl.textContent = 'brak';
            valEl.className = 'text-2xl font-bold text-slate-400';
            subEl.textContent = 'brak danych';
            if (wrapEl) wrapEl.title = `Brak wpisów z kaloriami w ostatnich ${daysCount} dniach`;
        }
    };

    const avg3 = avgIntakeWindow(3);
    const avg7 = avgIntakeWindow(7);
    renderKcalSlot(avg3, 'dash-kcal-3', 'dash-kcal-3-sub', 'dash-kcal-3-wrap', 3);
    renderKcalSlot(avg7, 'dash-kcal-7', 'dash-kcal-7-sub', 'dash-kcal-7-wrap', 7);

    const kcalBarEl = document.getElementById('dash-kcal-bar');
    if (kcalBarEl) {
        let barColor = 'bg-slate-600';
        if (avg3 && avg7) {
            const g3 = avg3.avgCal < INTAKE_TARGET;
            const g7 = avg7.avgCal < INTAKE_TARGET;
            if (g3 && g7) barColor = 'bg-green-500';
            else if (!g3 && !g7) barColor = 'bg-orange-500';
            else barColor = g3 ? 'bg-gradient-to-r from-green-500 to-orange-500' : 'bg-gradient-to-r from-orange-500 to-green-500';
        } else if (avg3 || avg7) {
            barColor = (avg3 ?? avg7).avgCal < INTAKE_TARGET ? 'bg-green-500' : 'bg-orange-500';
        }
        kcalBarEl.className = `absolute top-0 left-0 right-0 h-0.5 ${barColor}`;
    }

    el.classList.remove('opacity-0');
}

function renderTable() {
    const historyBody = document.getElementById('historyBody');
    const sorted = [...weightEntries].sort((a, b) => new Date(b.date) - new Date(a.date));
    historyBody.innerHTML = sorted.map(e => `
        <tr class="border-b border-slate-700/50 hover:bg-slate-700/20 transition-colors">
            <td class="py-3 px-4">${e.date}</td>
            <td class="py-3 px-4 font-bold text-blue-400">${e.weight.toFixed(1)} kg</td>
            <td class="py-3 px-4 font-bold text-green-400">${e.calories ? e.calories + ' kcal' : '-'}</td>
            <td class="py-3 px-4 font-bold text-orange-400">${e.burnedCalories ? e.burnedCalories + ' kcal' : '-'}</td>
            <td class="py-3 px-4 text-right">
                <button onclick="deleteEntry('${e.id}')" class="text-red-400 hover:scale-110 transition-transform">
                     <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
            </td>
        </tr>
    `).join('');
}

function renderActivityTable() {
    const body = document.getElementById('activityBody');
    if (!body) return;
    const sorted = [...weightEntries].sort((a, b) => new Date(b.date) - new Date(a.date));
    const rows = sorted; // pokazuj wszystkie dni, nie tylko z aktywnością

    const totalTrucht = weightEntries.reduce((s, e) => s + (e.trucht_km || 0), 0);
    const totalRower = weightEntries.reduce((s, e) => s + (e.rower_km || 0), 0);
    const totalSilownia = weightEntries.reduce((s, e) => s + (e.silownia_min || 0), 0);
    const totalPullups = weightEntries.reduce((s, e) => s + (e.podciagniecia || 0), 0);
    const totalPushups = weightEntries.reduce((s, e) => s + (e.pompki || 0), 0);
    const totalRollerAb = weightEntries.reduce((s, e) => s + (e.roller_ab || 0), 0);

    document.getElementById('sumTrucht').textContent = totalTrucht > 0 ? totalTrucht.toFixed(1) + ' km' : '-';
    document.getElementById('sumRower').textContent = totalRower > 0 ? totalRower.toFixed(1) + ' km' : '-';
    document.getElementById('sumSilownia').textContent = totalSilownia > 0 ? totalSilownia + ' min' : '-';
    document.getElementById('sumPullups').textContent = totalPullups > 0 ? totalPullups + ' szt.' : '-';
    document.getElementById('sumPushups').textContent = totalPushups > 0 ? totalPushups + ' szt.' : '-';
    document.getElementById('sumRollerAb').textContent = totalRollerAb > 0 ? totalRollerAb + ' szt.' : '-';

    if (!rows.length) {
        body.innerHTML = `<tr><td colspan="8" class="py-8 text-center opacity-40 text-sm">Brak danych — dodaj wpisy w zakładce Waga</td></tr>`;
        return;
    }
    body.innerHTML = rows.map(e => {
        const hasActivity = e.trucht_km || e.rower_km || e.silownia_min || e.podciagniecia || e.pompki || e.roller_ab;
        const rowClass = hasActivity
            ? 'border-b border-slate-700/50 hover:bg-slate-700/20 transition-colors'
            : 'border-b border-slate-700/30 hover:bg-slate-700/10 transition-colors opacity-40';
        return `
        <tr class="${rowClass}">
            <td class="py-3 px-4 text-slate-300">${e.date}</td>
            <td class="py-3 px-4 font-bold text-blue-400">${e.trucht_km ? e.trucht_km + ' km' : '-'}</td>
            <td class="py-3 px-4 font-bold text-green-400">${e.rower_km ? e.rower_km + ' km' : '-'}</td>
            <td class="py-3 px-4 font-bold text-purple-400">${e.silownia_min ? e.silownia_min + ' min' : '-'}</td>
            <td class="py-3 px-4 font-bold text-amber-400">${e.podciagniecia ? e.podciagniecia + ' szt.' : '-'}</td>
            <td class="py-3 px-4 font-bold text-rose-400">${e.pompki ? e.pompki + ' szt.' : '-'}</td>
            <td class="py-3 px-4 font-bold text-cyan-400">${e.roller_ab ? e.roller_ab + ' szt.' : '-'}</td>
            <td class="py-3 px-4 font-bold text-orange-400">${e.burnedCalories ? e.burnedCalories + ' kcal' : '-'}</td>
        </tr>`;
    }).join('');
}

// Kalendarz aktywności (zakładka 2) — kafelek dnia z miniaturkami wszystkich 6 aktywności.
const CALENDAR_ACTIVITIES = [
    { field: 'trucht_km',     icon: 'footprints',   color: 'text-blue-400' },
    { field: 'rower_km',      icon: 'bike',         color: 'text-green-400' },
    { field: 'silownia_min',  icon: 'timer',        color: 'text-purple-400' },
    { field: 'podciagniecia', icon: 'chevrons-up',  color: 'text-amber-400' },
    { field: 'pompki',        icon: 'chevrons-down', color: 'text-rose-400' },
    { field: 'roller_ab',     icon: 'circle-dot',   color: 'text-cyan-400' },
];

const CALENDAR_MONTH_SHORT = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze',
    'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

// Ile pełnych tygodni (poniedziałek–niedziela) pokazuje kalendarz, licząc wstecz od bieżącego.
// 4 tygodnie (28 dni) mieszczą się w 30-dniowym oknie `startSync()`, więc kalendarz jest
// kompletny bez pełnej historii.
const CALENDAR_WEEKS = 4;

// Data lokalna w formacie YYYY-MM-DD — toISOString() liczy w UTC i przed 02:00 dałby wczorajszy dzień.
function calDateStr(dt) {
    const pad = n => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
}

// Krótki format liczby: całkowite bez miejsc po przecinku, ułamki do 1 miejsca.
function calFmt(v) {
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 10) / 10);
}

function renderActivityCalendar() {
    const grid = document.getElementById('calendarGrid');
    if (!grid) return;

    // Ostatnie CALENDAR_WEEKS pełnych tygodni, ostatni to bieżący (poniedziałek pierwszy).
    const now = new Date();
    const todayStr = calDateStr(now);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    start.setDate(start.getDate() - ((now.getDay() + 6) % 7) - (CALENDAR_WEEKS - 1) * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + CALENDAR_WEEKS * 7 - 1);

    const label = document.getElementById('calendarMonthLabel');
    if (label) {
        // Rok przy dacie początkowej tylko gdy zakres przechodzi przez sylwestra.
        const startYear = start.getFullYear() !== end.getFullYear() ? ` ${start.getFullYear()}` : '';
        label.textContent = `${start.getDate()} ${CALENDAR_MONTH_SHORT[start.getMonth()]}${startYear}` +
            ` – ${end.getDate()} ${CALENDAR_MONTH_SHORT[end.getMonth()]} ${end.getFullYear()}`;
    }

    // Kalendarz pokazuje wszystko co jest w pamięci: domyślnie 30 dni z bieżącej synchronizacji.
    const source = allHistoryEntries ?? weightEntries;
    const byDate = {};
    source.forEach(e => { byDate[e.date] = e; });

    let cells = '';
    const cursor = new Date(start);
    for (let i = 0; i < CALENDAR_WEEKS * 7; i++, cursor.setDate(cursor.getDate() + 1)) {
        // Po każdej niedzieli (8. kolumna siatki) plakietka statusu planu tygodnia.
        if (i > 0 && i % 7 === 0) {
            const monday = new Date(cursor);
            monday.setDate(monday.getDate() - 7);
            cells += weekPlanBadge(monday, byDate);
        }
        const dateStr = calDateStr(cursor);
        // Pierwszy dzień miesiąca dostaje nazwę miesiąca — inaczej ciąg tygodni traci orientację.
        const dayLabel = cursor.getDate() === 1
            ? `1 ${CALENDAR_MONTH_SHORT[cursor.getMonth()]}`
            : cursor.getDate();

        if (dateStr > todayStr) {
            cells += `<div class="cal-cell future"><div class="cal-day">${dayLabel}</div></div>`;
            continue;
        }

        const entry = byDate[dateStr];
        let hasAny = false;
        // Wszystkie ikony zawsze widoczne, w stałej kolejności; brak wartości = „–".
        const chips = CALENDAR_ACTIVITIES.map(a => {
            const v = entry && entry[a.field] ? entry[a.field] : 0;
            const has = v > 0;
            if (has) hasAny = true;
            return `<span class="cal-chip${has ? '' : ' empty'}"><i data-lucide="${a.icon}" class="w-3.5 h-3.5 ${a.color}"></i>${has ? calFmt(v) : '–'}</span>`;
        }).join('');

        const cls = ['cal-cell'];
        if (dateStr === todayStr) cls.push('today');
        if (!hasAny) cls.push('no-activity');
        cells += `<div class="${cls.join(' ')}" onclick="selectActivityDay('${dateStr}')">
            <div class="cal-day">${dayLabel}</div>
            <div class="cal-acts">${chips}</div>
        </div>`;
    }
    const lastMonday = new Date(cursor);
    lastMonday.setDate(lastMonday.getDate() - 7);
    cells += weekPlanBadge(lastMonday, byDate);
    grid.innerHTML = cells;
}

// Klik w dzień kalendarza — wczytuje ten dzień do formularza aktywności u góry zakładki.
window.selectActivityDay = (dateStr) => {
    const input = document.getElementById('activityDate');
    if (input) input.value = dateStr;
    fillActivityFormForDate(dateStr);
    showToast(`Wybrano ${dateStr}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
};

function showToast(msg) {
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').innerText = msg;
    toast.classList.remove('translate-y-20', 'opacity-0');
    setTimeout(() => toast.classList.add('translate-y-20', 'opacity-0'), 3000);
}
