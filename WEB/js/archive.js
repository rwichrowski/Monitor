// Archiwum miesięczne — agregaty wagi i aktywności pre-liczone w Firestore.

function monthlySummariesRef() {
    return db.collection('artifacts').doc(appId)
             .collection('users').doc(getUid())
             .collection('monthly_summaries');
}

function monthKeyFromDate(dateStr) {
    return dateStr.slice(0, 7);
}

function currentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function prevMonthKey() {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

function formatMonthLabel(mk) {
    const names = ['Styczeń','Luty','Marzec','Kwiecień','Maj','Czerwiec',
                   'Lipiec','Sierpień','Wrzesień','Październik','Listopad','Grudzień'];
    const [year, month] = mk.split('-');
    return `${names[parseInt(month) - 1]} ${year}`;
}

function summarizeMonthEntries(month, entries) {
    const weights = entries
        .map(e => e.weight)
        .filter(w => typeof w === 'number' && !isNaN(w) && w > 0);
    const avg_weight = weights.length > 0
        ? +(weights.reduce((s, w) => s + w, 0) / weights.length).toFixed(1)
        : null;
    return {
        month,
        avg_weight,
        trucht_km: +entries.reduce((s, e) => s + (e.trucht_km || 0), 0).toFixed(2),
        rower_km: +entries.reduce((s, e) => s + (e.rower_km || 0), 0).toFixed(2),
        silownia_min: entries.reduce((s, e) => s + (e.silownia_min || 0), 0),
        days_count: entries.length
    };
}

function computeMonthFromEntries(month) {
    const source = allHistoryEntries ?? weightEntries;
    const entries = source.filter(e => e.date.startsWith(month));
    return summarizeMonthEntries(month, entries);
}

async function backfillAllPastMonths(currentMonth) {
    const snap = await db.collection('artifacts').doc(appId)
                         .collection('users').doc(getUid())
                         .collection('weights')
                         .orderBy('date').get();
    const byMonth = {};
    snap.docs.forEach(doc => {
        const e = doc.data();
        if (!e.date) return;
        const mk = monthKeyFromDate(e.date);
        if (!byMonth[mk]) byMonth[mk] = [];
        byMonth[mk].push(e);
    });

    const batch = db.batch();
    const ref = monthlySummariesRef();
    const computed = {};
    Object.entries(byMonth).forEach(([month, entries]) => {
        if (month >= currentMonth) return; // aktualny miesiąc zawsze live
        const summary = {
            ...summarizeMonthEntries(month, entries),
            computed_at: Date.now()
        };
        computed[month] = summary;
        batch.set(ref.doc(month), summary);
    });
    await batch.commit();
    return computed;
}

async function loadMonthlyTab() {
    const body = document.getElementById('monthlyBody');
    body.innerHTML = `<tr><td colspan="6" class="py-8 text-center opacity-40 text-sm">Ładowanie...</td></tr>`;

    const currentMonth = currentMonthKey();
    const snap = await monthlySummariesRef().orderBy('month', 'desc').get();
    let summaries = {};
    snap.docs.forEach(doc => { summaries[doc.id] = doc.data(); });

    // Jeśli w istniejących agregatach brakuje pola `avg_weight`, przelicz automatycznie przeszłe miesiące z kolekcji `weights`
    const missingAvgWeight = snap.docs.some(doc => doc.data().avg_weight === undefined);
    if (missingAvgWeight) {
        try {
            const backfilled = await backfillAllPastMonths(currentMonth);
            summaries = { ...summaries, ...backfilled };
        } catch (e) {
            console.error('Błąd uzupełniania średniej wagi:', e);
        }
    }

    const live = computeMonthFromEntries(currentMonth);
    live.isLive = true;
    summaries[currentMonth] = live;

    renderMonthlyTable(summaries);
}

function renderMonthlyTable(summaries) {
    const body = document.getElementById('monthlyBody');
    const months = Object.keys(summaries).sort().reverse();

    const hasAny = months.some(m => {
        const s = summaries[m];
        return s.trucht_km > 0 || s.rower_km > 0 || s.silownia_min > 0 || (s.avg_weight != null && s.avg_weight > 0);
    });

    if (!hasAny) {
        body.innerHTML = `<tr><td colspan="6" class="py-8 text-center opacity-40 text-sm">Brak danych</td></tr>`;
        return;
    }

    body.innerHTML = months.map(m => {
        const s = summaries[m];
        const liveTag = s.isLive
            ? `<span class="text-[10px] bg-blue-900/50 text-blue-400 px-1.5 py-0.5 rounded ml-2">bieżący</span>`
            : '';
        const avgWeightLabel = s.avg_weight != null && s.avg_weight > 0
            ? `${Number(s.avg_weight).toFixed(1)} kg`
            : '-';
        return `
        <tr class="border-b border-slate-700/50 hover:bg-slate-700/20 transition-colors">
            <td class="py-3 px-4 font-semibold">${formatMonthLabel(m)}${liveTag}</td>
            <td class="py-3 px-4 font-bold text-amber-400">${avgWeightLabel}</td>
            <td class="py-3 px-4 font-bold text-blue-400">${s.trucht_km > 0 ? s.trucht_km.toFixed(1) + ' km' : '-'}</td>
            <td class="py-3 px-4 font-bold text-green-400">${s.rower_km > 0 ? s.rower_km.toFixed(1) + ' km' : '-'}</td>
            <td class="py-3 px-4 font-bold text-purple-400">${s.silownia_min > 0 ? s.silownia_min + ' min' : '-'}</td>
            <td class="py-3 px-4 text-slate-400 text-xs">${s.days_count || 0} dni</td>
        </tr>`;
    }).join('');
}

window.recomputeAllMonths = async () => {
    const btn = document.getElementById('recomputeBtn');
    btn.disabled = true;
    btn.textContent = 'Przeliczanie...';
    try {
        const existingSnap = await monthlySummariesRef().get();
        const hasCompleteHistory = existingSnap.size > 0 &&
            existingSnap.docs.every(doc => doc.data().avg_weight !== undefined);
        const currentMonth = currentMonthKey();

        if (hasCompleteHistory) {
            // Są kompletne dane historyczne — odśwież poprzedni miesiąc (w tym śr. wagę, km, minuty i dni)
            const prevMonth = prevMonthKey();
            const nextMk = currentMonth;

            const snap = await db.collection('artifacts').doc(appId)
                                 .collection('users').doc(getUid())
                                 .collection('weights')
                                 .where('date', '>=', prevMonth + '-01')
                                 .where('date', '<', nextMk + '-01')
                                 .get();
            if (!snap.empty) {
                const entries = snap.docs.map(d => d.data());
                await monthlySummariesRef().doc(prevMonth).set({
                    ...summarizeMonthEntries(prevMonth, entries),
                    computed_at: Date.now()
                });
            }
        } else {
            // Brak historii lub brak wyliczonej śr. wagi w starszych miesiącach — przelicz wszystkie przeszłe miesiące
            await backfillAllPastMonths(currentMonth);
        }

        showToast('Przeliczono!');
        await loadMonthlyTab();
    } catch (e) {
        showToast('Błąd przeliczania');
        console.error(e);
    } finally {
        btn.disabled = false;
        btn.textContent = 'Przelicz historię';
    }
};
