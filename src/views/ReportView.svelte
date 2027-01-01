<script>
  import {
    BarController,
    BarElement,
    CategoryScale,
    Chart,
    Legend,
    LineController,
    LineElement,
    LinearScale,
    PointElement,
    Tooltip
  } from 'chart.js';
  import {
    formatUnitLocation,
    getDynamicLocationConfig,
    normalizeBuildingId,
    normalizeFloor
  } from '../data/defaultUnits.js';
  import { isFullAccessRole } from '../services/authService.js';
  import { queryShiftBriefings } from '../services/briefingService.js';
  import { queryShiftIncidents } from '../services/incidentService.js';
  import { queryFieldInspections } from '../services/inspectionService.js';
  import { getDynamicPjlpServiceRoles } from '../services/roleService.js';
  import {
    downloadV2InspectionsCsv,
    downloadV2YearlyRecapCsv
  } from '../utils/exporters.js';
  import {
    MONTH_NAMES_ID,
    MONTH_SHORT_ID,
    formatDateID,
    formatPct,
    getMonthNameID
  } from '../utils/format.js';

  Chart.register(
    BarController,
    BarElement,
    LineController,
    LineElement,
    PointElement,
    CategoryScale,
    LinearScale,
    Tooltip,
    Legend
  );

  let { state: appState, callbacks } = $props();

  const now = new Date();
  const curYear = now.getFullYear();
  const yearOpts = [curYear - 2, curYear - 1, curYear, curYear + 1];

  let fullAccess = $derived(isFullAccessRole(appState.currentUser?.role));
  let units = $derived(appState.units || []);
  let installations = $derived(appState.installations || []);
  let institutionProfile = $derived(appState.institutionProfile || {});
  let installationsMap = $derived(
    Object.fromEntries(installations.map((i) => [i.installationId, i]))
  );
  let allowedUnits = $derived(
    fullAccess
      ? units
      : units.filter((u) => (appState.currentUser?.units || []).includes(u.unitId))
  );
  let unitsMap = $derived(Object.fromEntries(units.map((u) => [u.unitId, u])));
  let dynamicRoles = $derived(getDynamicPjlpServiceRoles());

  let mode = $state('monthly'); // 'monthly' | 'yearly'
  let year = $state(curYear);
  let month = $state(now.getMonth() + 1);
  let installationId = $state('ALL');
  let unitId = $state('ALL');

  let initializedUnit = false;
  $effect(() => {
    if (initializedUnit) return;
    initializedUnit = true;
    if (!fullAccess && allowedUnits[0]?.unitId) {
      unitId = allowedUnits[0].unitId;
    }
  });

  let scopedUnits = $derived.by(() => {
    if (!fullAccess || installationId === 'ALL') return allowedUnits;
    if (installationId === 'NONE') return allowedUnits.filter((u) => !u.installationId);
    return allowedUnits.filter((u) => u.installationId === installationId);
  });

  let groupedScopedUnits = $derived.by(() => {
    const locCfg = getDynamicLocationConfig();
    const bOrderMap = new Map(locCfg.buildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(locCfg.floors.map((f, i) => [f.code, i]));
    const groups = new Map();
    for (const u of scopedUnits) {
      const bId = normalizeBuildingId(u?.building);
      const fCode = normalizeFloor(u?.floor);
      const hasLoc = Boolean(bId && fCode);
      const bIdx = hasLoc ? (bOrderMap.has(bId) ? bOrderMap.get(bId) : 900) : 999;
      const fIdx = hasLoc ? (fOrderMap.has(fCode) ? fOrderMap.get(fCode) : 900) : 999;
      const key = hasLoc
        ? `${String(bIdx).padStart(4, '0')}|${bId}|${String(fIdx).padStart(4, '0')}|${fCode}`
        : '9999|zz|9999|zz';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(u);
    }
    return [...groups.keys()].sort().map((key) => {
      const list = groups.get(key);
      return {
        label: key.startsWith('9999|') ? 'Lokasi belum diatur' : formatUnitLocation(list[0]),
        units: list
      };
    });
  });

  let scopeLabel = $derived.by(() => {
    const instLabel =
      installationId === 'ALL'
        ? ''
        : installationId === 'NONE'
          ? 'Tanpa Instalasi'
          : installationsMap[installationId]?.name || installationId;

    if (unitId !== 'ALL') return unitsMap[unitId]?.name || unitId;
    if (instLabel) {
      return `${instLabel} (${scopedUnits.filter((u) => u.active !== false).length} Ruangan)`;
    }
    return fullAccess
      ? `Semua Ruangan (${units.filter((u) => u.active !== false).length} Unit)`
      : `Ruangan Akses (${allowedUnits.filter((u) => u.active !== false).length} Unit)`;
  });

  let periodLabel = $derived(
    mode === 'monthly' ? `${getMonthNameID(month)} ${year}` : `Tahun ${year}`
  );

  let loading = $state(true);
  let loadError = $state('');
  let loadedBriefings = $state([]);
  let loadedInspections = $state([]);
  let loadedIncidents = $state([]);

  let mainCanvasEl = $state(null);
  let secCanvasEl = $state(null);

  function aggregateBriefingMetrics(briefings = []) {
    let totalScheduled = 0;
    let totalPresent = 0;
    let totalHadir = 0;
    let totalRapi = 0;
    let totalLengkap = 0;
    let lockedCount = 0;

    for (const b of briefings) {
      if (b?.handoverValidation?.locked || b?.status === 'verified') lockedCount += 1;
      const m = b?.metrics;
      if (!m) continue;
      totalScheduled += Number(m.totalScheduled || 0);
      totalPresent += Number(m.totalPresent || 0);
      totalHadir += Number(m.totalHadir || 0);
      totalRapi += Number(m.totalRapi || 0);
      totalLengkap += Number(m.totalLengkap || 0);
    }

    return {
      totalBriefings: briefings.length,
      lockedBriefings: lockedCount,
      totalScheduled,
      totalPresent,
      pctKehadiran: totalScheduled > 0 ? Math.round((totalPresent / totalScheduled) * 1000) / 10 : null,
      pctTepatWaktu: totalScheduled > 0 ? Math.round((totalHadir / totalScheduled) * 1000) / 10 : null,
      pctGrooming: totalPresent > 0 ? Math.round((totalRapi / totalPresent) * 1000) / 10 : null,
      pctAtribut: totalPresent > 0 ? Math.round((totalLengkap / totalPresent) * 1000) / 10 : null
    };
  }

  function aggregateInspectionMetrics(inspections = []) {
    let completed = 0;
    let locked = 0;
    let scoreSum = 0;
    let scoreCount = 0;
    let totalCriticals = 0;

    for (const insp of inspections) {
      if (insp.status === 'completed' || insp.validation?.locked) completed += 1;
      if (insp.validation?.locked) locked += 1;
      totalCriticals += Number(insp.totalCriticalIssues || 0);
      if (insp.overallScorePct !== null && insp.overallScorePct !== undefined) {
        scoreSum += Number(insp.overallScorePct);
        scoreCount += 1;
      }
    }

    return {
      totalInspections: inspections.length,
      completedInspections: completed,
      lockedInspections: locked,
      avgScorePct: scoreCount > 0 ? Math.round((scoreSum / scoreCount) * 10) / 10 : null,
      totalCriticals
    };
  }

  function scoreColorClass(score) {
    if (score === null || score === undefined) return 'text-slate-400';
    if (score >= 90) return 'text-emerald-700';
    if (score >= 75) return 'text-amber-600';
    return 'text-rose-700';
  }

  $effect(() => {
    const qMode = mode;
    const qYear = year;
    const qMonth = qMode === 'monthly' ? month : null;
    const qUnit = unitId !== 'ALL' ? unitId : 'ALL';
    const scopedIds = new Set(scopedUnits.map((u) => u.unitId));
    const qInst = installationId;
    const qFull = fullAccess;

    let cancelled = false;
    loading = true;
    loadError = '';

    Promise.all([
      queryShiftBriefings({ year: qYear, month: qMonth }).catch(() => []),
      queryFieldInspections({ year: qYear, month: qMonth, unitId: qUnit }).catch(() => []),
      queryShiftIncidents({ year: qYear, month: qMonth, unitId: qUnit }).catch(() => [])
    ])
      .then(([briefings, inspections, incidents]) => {
        if (cancelled) return;
        const filterByScope = (list) => {
          if (qUnit !== 'ALL') return list.filter((x) => x.unitId === qUnit);
          if (!qFull || qInst !== 'ALL') return list.filter((x) => scopedIds.has(x.unitId));
          return list;
        };
        loadedBriefings = briefings;
        loadedInspections = filterByScope(inspections);
        loadedIncidents = filterByScope(incidents);
      })
      .catch((err) => {
        if (!cancelled) loadError = err?.message || 'Gagal memuat rekap v2.';
      })
      .finally(() => {
        if (!cancelled) loading = false;
      });

    return () => {
      cancelled = true;
    };
  });

  let bAgg = $derived(aggregateBriefingMetrics(loadedBriefings));
  let iAgg = $derived(aggregateInspectionMetrics(loadedInspections));
  let closedIncidents = $derived(loadedIncidents.filter((inc) => inc.status === 'Closed').length);
  let openIncidents = $derived(loadedIncidents.length - closedIncidents);

  let roleAvgs = $derived.by(() => {
    const out = {};
    for (const r of dynamicRoles) {
      out[r.roleId] = { roomsCount: 0, scoreSum: 0, scoreCount: 0, criticals: 0, avgScorePct: null };
    }
    for (const insp of loadedInspections) {
      const evals = insp.serviceEvaluations || {};
      for (const r of dynamicRoles) {
        const ev = evals[r.roleId];
        if (!ev?.applicable) continue;
        const bucket = out[r.roleId];
        bucket.roomsCount += 1;
        bucket.criticals += Number(ev.criticalIssuesCount || 0);
        if (ev.scorePct !== null && ev.scorePct !== undefined) {
          bucket.scoreSum += Number(ev.scorePct);
          bucket.scoreCount += 1;
        }
      }
    }
    for (const r of dynamicRoles) {
      const b = out[r.roleId];
      b.avgScorePct = b.scoreCount > 0 ? Math.round((b.scoreSum / b.scoreCount) * 10) / 10 : null;
    }
    return out;
  });

  let unitRanking = $derived.by(() => {
    const byUnit = new Map();
    for (const insp of loadedInspections) {
      const cur = byUnit.get(insp.unitId) || {
        unitId: insp.unitId,
        unitName: unitsMap[insp.unitId]?.name || insp.unitName || insp.unitId,
        count: 0,
        locked: 0,
        scoreSum: 0,
        scoreCount: 0,
        criticals: 0,
        incidents: 0
      };
      cur.count += 1;
      if (insp.validation?.locked) cur.locked += 1;
      cur.criticals += Number(insp.totalCriticalIssues || 0);
      if (insp.overallScorePct !== null && insp.overallScorePct !== undefined) {
        cur.scoreSum += Number(insp.overallScorePct);
        cur.scoreCount += 1;
      }
      byUnit.set(insp.unitId, cur);
    }
    for (const inc of loadedIncidents) {
      if (!inc.unitId) continue;
      const cur = byUnit.get(inc.unitId) || {
        unitId: inc.unitId,
        unitName: unitsMap[inc.unitId]?.name || inc.unitName || inc.unitId,
        count: 0,
        locked: 0,
        scoreSum: 0,
        scoreCount: 0,
        criticals: 0,
        incidents: 0
      };
      cur.incidents += 1;
      byUnit.set(inc.unitId, cur);
    }
    return [...byUnit.values()]
      .map((u) => ({
        ...u,
        avgScore: u.scoreCount > 0 ? Math.round((u.scoreSum / u.scoreCount) * 10) / 10 : null
      }))
      .sort((a, b) => (b.avgScore ?? -1) - (a.avgScore ?? -1) || b.count - a.count);
  });

  let spvRanking = $derived.by(() => {
    const bySpv = new Map();
    for (const insp of loadedInspections) {
      const uid = insp.inspector?.uid || 'unknown';
      const cur = bySpv.get(uid) || {
        uid,
        name: insp.inspector?.name || 'Supervisor',
        total: 0,
        completed: 0,
        locked: 0,
        scoreSum: 0,
        scoreCount: 0,
        criticals: 0
      };
      cur.total += 1;
      if (insp.status === 'completed' || insp.validation?.locked) cur.completed += 1;
      if (insp.validation?.locked) cur.locked += 1;
      cur.criticals += Number(insp.totalCriticalIssues || 0);
      if (insp.overallScorePct !== null && insp.overallScorePct !== undefined) {
        cur.scoreSum += Number(insp.overallScorePct);
        cur.scoreCount += 1;
      }
      bySpv.set(uid, cur);
    }
    return [...bySpv.values()]
      .map((s) => ({
        ...s,
        avgScore: s.scoreCount > 0 ? Math.round((s.scoreSum / s.scoreCount) * 10) / 10 : null
      }))
      .sort((a, b) => b.completed - a.completed || (b.avgScore ?? -1) - (a.avgScore ?? -1));
  });

  let latestMonthlyRows = $derived.by(() => {
    if (mode !== 'yearly') return [];
    const rows = [];
    for (let m = 1; m <= 12; m += 1) {
      const mBriefings = loadedBriefings.filter((b) => Number(b.month) === m);
      const mInspections = loadedInspections.filter((i) => Number(i.month) === m);
      const mIncidents = loadedIncidents.filter((inc) => Number(inc.month) === m);
      const mb = aggregateBriefingMetrics(mBriefings);
      const mi = aggregateInspectionMetrics(mInspections);
      const closed = mIncidents.filter((inc) => inc.status === 'Closed').length;
      rows.push({
        month: m,
        totalBriefings: mb.totalBriefings,
        totalInspections: mi.totalInspections,
        lockedInspections: mi.lockedInspections,
        pctKehadiran: mb.pctKehadiran,
        pctGrooming: mb.pctGrooming,
        pctAtribut: mb.pctAtribut,
        avgScorePct: mi.avgScorePct,
        totalCriticals: mi.totalCriticals,
        totalIncidents: mIncidents.length,
        closedIncidents: closed,
        openIncidents: mIncidents.length - closed
      });
    }
    return rows;
  });

  // Main Chart lifecycle
  $effect(() => {
    if (!mainCanvasEl || loading) return;
    const chartMode = mode;
    const rows = latestMonthlyRows;
    const roles = dynamicRoles;
    const avgs = roleAvgs;

    const chart =
      chartMode === 'yearly'
        ? new Chart(mainCanvasEl, {
            type: 'line',
            data: {
              labels: MONTH_SHORT_ID,
              datasets: [
                {
                  label: 'Skor Pelayanan (%)',
                  data: rows.map((m) => m.avgScorePct),
                  borderColor: '#0d9488',
                  backgroundColor: 'rgba(13, 148, 136, 0.12)',
                  tension: 0.25,
                  spanGaps: true
                },
                {
                  label: 'Kehadiran (%)',
                  data: rows.map((m) => m.pctKehadiran),
                  borderColor: '#4f46e5',
                  backgroundColor: 'rgba(79, 70, 229, 0.1)',
                  tension: 0.25,
                  spanGaps: true
                },
                {
                  label: 'Grooming Rapi (%)',
                  data: rows.map((m) => m.pctGrooming),
                  borderColor: '#059669',
                  borderDash: [4, 4],
                  tension: 0.25,
                  spanGaps: true
                },
                {
                  label: 'Atribut Lengkap (%)',
                  data: rows.map((m) => m.pctAtribut),
                  borderColor: '#d97706',
                  borderDash: [4, 4],
                  tension: 0.25,
                  spanGaps: true
                }
              ]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: { y: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
              plugins: { legend: { position: 'bottom' } }
            }
          })
        : new Chart(mainCanvasEl, {
            type: 'bar',
            data: {
              labels: roles.map((r) => r.label),
              datasets: [
                {
                  label: 'Rata-rata Skor (%)',
                  data: roles.map((r) => avgs[r.roleId]?.avgScorePct ?? 0),
                  backgroundColor: '#0d9488',
                  borderRadius: 6
                }
              ]
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              scales: { y: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
              plugins: { legend: { display: false } }
            }
          });

    return () => chart.destroy();
  });

  // Secondary Chart lifecycle
  $effect(() => {
    if (!secCanvasEl || loading || mode !== 'monthly' || unitRanking.length === 0) return;
    const topUnits = unitRanking.slice(0, 10);
    const chart = new Chart(secCanvasEl, {
      type: 'bar',
      data: {
        labels: topUnits.map((u) => u.unitName),
        datasets: [
          {
            label: 'Skor (%)',
            data: topUnits.map((u) => u.avgScore ?? 0),
            backgroundColor: '#4f46e5',
            borderRadius: 6
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        scales: { x: { min: 0, max: 100, ticks: { callback: (v) => `${v}%` } } },
        plugins: { legend: { display: false } }
      }
    });
    return () => chart.destroy();
  });

  function handleExportCsv() {
    if (mode === 'yearly') {
      downloadV2YearlyRecapCsv(latestMonthlyRows, year, scopeLabel);
      callbacks.onToast(`Rekap shift tahunan ${year} (CSV) berhasil diunduh.`, 'success');
    } else {
      const fname = `rekap-inspeksi-v2_${year}-${String(month).padStart(2, '0')}.csv`;
      downloadV2InspectionsCsv(loadedInspections, dynamicRoles, fname);
      callbacks.onToast(
        `${loadedInspections.length} data inspeksi bulanan (CSV) berhasil diunduh.`,
        'success'
      );
    }
  }

  let coord = $derived(institutionProfile?.pjlpCoordinator || {});
  let instName = $derived(institutionProfile?.institutionName || 'Instansi Layanan Kesehatan');
  const todayISO = now.toISOString().slice(0, 10);
</script>

<div class="space-y-4">
  <!-- Filter Bar -->
  <div class="card p-4 space-y-3 no-print">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-100 pb-3">
      <div class="grid grid-cols-2 sm:inline-flex gap-1.5 bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
        <button
          type="button"
          onclick={() => (mode = 'monthly')}
          class="touch-manipulation px-3 py-2 sm:py-1.5 rounded-lg text-xs font-semibold {mode === 'monthly'
            ? 'bg-teal-700 text-white shadow-sm'
            : 'text-slate-600'}"
        >
          Rekap Bulanan
        </button>
        <button
          type="button"
          onclick={() => (mode = 'yearly')}
          class="touch-manipulation px-3 py-2 sm:py-1.5 rounded-lg text-xs font-semibold {mode === 'yearly'
            ? 'bg-teal-700 text-white shadow-sm'
            : 'text-slate-600'}"
        >
          Rekap Tahunan
        </button>
      </div>
      <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
        <button
          type="button"
          onclick={handleExportCsv}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
        >
          Unduh CSV
        </button>
        <button
          type="button"
          onclick={() => window.print()}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
        >
          Cetak / Simpan PDF
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {#if mode === 'monthly'}
        <div>
          <label class="label-field" for="rep-month">Bulan</label>
          <select id="rep-month" bind:value={month} class="input-field w-full">
            {#each MONTH_NAMES_ID as mName, idx (mName)}
              <option value={idx + 1}>{mName}</option>
            {/each}
          </select>
        </div>
      {/if}
      <div>
        <label class="label-field" for="rep-year">Tahun</label>
        <select id="rep-year" bind:value={year} class="input-field w-full">
          {#each yearOpts as y (y)}
            <option value={y}>{y}</option>
          {/each}
        </select>
      </div>
      {#if fullAccess}
        <div>
          <label class="label-field" for="rep-installation">Instalasi</label>
          <select
            id="rep-installation"
            bind:value={installationId}
            onchange={() => (unitId = 'ALL')}
            class="input-field w-full"
          >
            <option value="ALL">Semua Instalasi</option>
            {#each installations.filter((i) => i.active !== false) as inst (inst.installationId)}
              <option value={inst.installationId}>{inst.name}</option>
            {/each}
            <option value="NONE">Belum Ada Instalasi</option>
          </select>
        </div>
      {/if}
      <div>
        <label class="label-field" for="rep-unit">Ruangan</label>
        <select id="rep-unit" bind:value={unitId} class="input-field w-full">
          <option value="ALL">Semua Ruangan</option>
          {#each groupedScopedUnits as grp (grp.label)}
            <optgroup label={grp.label}>
              {#each grp.units as u (u.unitId)}
                <option value={u.unitId}>{u.name}</option>
              {/each}
            </optgroup>
          {/each}
        </select>
      </div>
    </div>
  </div>

  <!-- Body -->
  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">
      Memuat rekap operasional shift (v2)...
    </div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700 bg-rose-50">{loadError}</div>
  {:else}
    <div class="space-y-4">
      <!-- Header Cetak PDF -->
      <div class="card p-4 border-l-4 border-l-teal-600">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div class="text-[11px] font-semibold uppercase tracking-wide text-teal-700">{instName}</div>
            <h2 class="text-base sm:text-lg font-bold text-slate-800">
              Rekap Operasional Shift {mode === 'monthly' ? 'Bulanan' : 'Tahunan'} (v2) — {periodLabel}
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">Cakupan: <strong>{scopeLabel}</strong></p>
          </div>
          <div class="text-xs text-slate-500 sm:text-right">
            <div>Dicetak: {formatDateID(todayISO)}</div>
            <div>Sumber: Briefing, Inspeksi Lapangan &amp; Insiden v2</div>
          </div>
        </div>
      </div>

      <!-- Ringkasan KPI Utama -->
      <div class="grid grid-cols-2 lg:grid-cols-6 gap-2.5 sm:gap-3">
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Shift Briefing</div>
          <div class="text-xl sm:text-2xl font-extrabold text-slate-800 mt-1">{bAgg.totalBriefings}</div>
          <div class="text-[11px] text-slate-500">{bAgg.lockedBriefings} kunci koordinator</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Inspeksi Ruangan</div>
          <div class="text-xl sm:text-2xl font-extrabold text-teal-700 mt-1">{iAgg.totalInspections}</div>
          <div class="text-[11px] text-slate-500">{iAgg.lockedInspections} disetujui Ka.Ru</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Skor Pelayanan</div>
          <div class="text-xl sm:text-2xl font-extrabold {scoreColorClass(iAgg.avgScorePct)} mt-1">
            {iAgg.avgScorePct !== null ? formatPct(iAgg.avgScorePct) : '-'}
          </div>
          <div class="text-[11px] text-slate-500">{iAgg.totalCriticals} temuan kritis</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Kehadiran SDM</div>
          <div class="text-xl sm:text-2xl font-extrabold {scoreColorClass(bAgg.pctKehadiran)} mt-1">
            {bAgg.pctKehadiran !== null ? formatPct(bAgg.pctKehadiran) : '-'}
          </div>
          <div class="text-[11px] text-slate-500">{bAgg.totalPresent}/{bAgg.totalScheduled} personil</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Grooming &amp; Atribut</div>
          <div class="text-lg sm:text-xl font-extrabold text-indigo-700 mt-1">
            {bAgg.pctGrooming !== null ? formatPct(bAgg.pctGrooming) : '-'} /
            {bAgg.pctAtribut !== null ? formatPct(bAgg.pctAtribut) : '-'}
          </div>
          <div class="text-[11px] text-slate-500">Rapi / Lengkap</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] font-semibold uppercase text-slate-500">Insiden 5W1H</div>
          <div class="text-xl sm:text-2xl font-extrabold {openIncidents > 0 ? 'text-rose-700' : 'text-emerald-700'} mt-1">
            {loadedIncidents.length}
          </div>
          <div class="text-[11px] text-slate-500">{closedIncidents} closed • {openIncidents} open</div>
        </div>
      </div>

      <!-- Rata-rata Skor Kualitas Pelayanan per Jenis PJLP -->
      <div class="card p-4 space-y-2.5">
        <div>
          <h3 class="text-sm font-bold text-slate-800">
            Kualitas Pelayanan per Jenis PJLP (Sesuai Ploting Ruangan)
          </h3>
          <p class="text-[11px] text-slate-500">
            Hanya menghitung ruangan yang memiliki ploting aktif untuk masing-masing jenis tenaga.
          </p>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {#each dynamicRoles as r (r.roleId)}
            <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div class="text-xs font-semibold text-slate-700 truncate">{r.label}</div>
              <div class="text-xl font-extrabold {scoreColorClass(roleAvgs[r.roleId]?.avgScorePct ?? null)} mt-1">
                {roleAvgs[r.roleId]?.avgScorePct !== null && roleAvgs[r.roleId]?.avgScorePct !== undefined
                  ? formatPct(roleAvgs[r.roleId].avgScorePct)
                  : '-'}
              </div>
              <div class="text-[11px] text-slate-500 mt-0.5">
                {roleAvgs[r.roleId]?.roomsCount || 0} inspeksi{#if (roleAvgs[r.roleId]?.criticals || 0) > 0} • <span class="text-rose-600 font-semibold">{roleAvgs[r.roleId].criticals} kritis</span>{/if}
              </div>
            </div>
          {/each}
        </div>
      </div>

      <!-- Grafik -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="card p-4 {mode === 'yearly' ? 'lg:col-span-12' : 'lg:col-span-7'} space-y-2">
          <h3 class="text-sm font-bold text-slate-800">
            {mode === 'yearly'
              ? `Grafik Tren Kinerja 12 Bulan — ${year}`
              : 'Grafik Skor Kualitas Pelayanan per Jenis PJLP'}
          </h3>
          <div class="relative h-64 sm:h-72 w-full">
            <canvas bind:this={mainCanvasEl}></canvas>
          </div>
        </div>
        {#if mode === 'monthly'}
          <div class="card p-4 lg:col-span-5 space-y-2">
            <h3 class="text-sm font-bold text-slate-800">Skor Rata-rata Ruangan (Top 10)</h3>
            {#if unitRanking.length === 0}
              <div class="py-12 text-center text-xs text-slate-500">
                Belum ada data inspeksi ruangan pada periode ini.
              </div>
            {:else}
              <div class="relative h-64 sm:h-72 w-full">
                <canvas bind:this={secCanvasEl}></canvas>
              </div>
            {/if}
          </div>
        {/if}
      </div>

      <!-- Tabel / Card Rekap 12 Bulan -->
      {#if mode === 'yearly'}
        <div class="card p-4 space-y-3">
          <h3 class="text-sm font-bold text-slate-800">Rincian Rekap Bulanan Tahun {year}</h3>

          <div class="space-y-2 md:hidden">
            {#each latestMonthlyRows as m (m.month)}
              <div class="rounded-xl border border-slate-200 p-3 space-y-1.5 text-xs">
                <div class="flex items-center justify-between">
                  <span class="font-bold text-slate-800">{getMonthNameID(m.month)}</span>
                  <span class="font-extrabold {scoreColorClass(m.avgScorePct)}">
                    {m.avgScorePct !== null ? formatPct(m.avgScorePct) : '-'}
                  </span>
                </div>
                <div class="grid grid-cols-2 gap-1 text-[11px] text-slate-600">
                  <div>Briefing: <strong>{m.totalBriefings}</strong></div>
                  <div>Inspeksi: <strong>{m.totalInspections}</strong> ({m.lockedInspections} kunci)</div>
                  <div>Kehadiran: <strong>{m.pctKehadiran !== null ? formatPct(m.pctKehadiran) : '-'}</strong></div>
                  <div>Grooming: <strong>{m.pctGrooming !== null ? formatPct(m.pctGrooming) : '-'}</strong></div>
                  <div>Kritis: <strong class={m.totalCriticals > 0 ? 'text-rose-600' : ''}>{m.totalCriticals}</strong></div>
                  <div>Insiden: <strong>{m.totalIncidents}</strong> ({m.openIncidents} open)</div>
                </div>
              </div>
            {/each}
          </div>

          <div class="hidden md:block overflow-x-auto">
            <table class="w-full text-xs">
              <thead>
                <tr class="border-b border-slate-200 uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Bulan</th>
                  <th class="py-2 px-2 text-center">Briefing</th>
                  <th class="py-2 px-2 text-center">Inspeksi</th>
                  <th class="py-2 px-2 text-center">Kunci Ka.Ru</th>
                  <th class="py-2 px-2 text-center">% Hadir</th>
                  <th class="py-2 px-2 text-center">% Grooming</th>
                  <th class="py-2 px-2 text-center">% Atribut</th>
                  <th class="py-2 px-2 text-center">Skor Layanan</th>
                  <th class="py-2 px-2 text-center">Kritis</th>
                  <th class="py-2 px-2 text-center">Insiden (Open)</th>
                </tr>
              </thead>
              <tbody>
                {#each latestMonthlyRows as m (m.month)}
                  <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                    <td class="py-2 px-2 font-semibold text-slate-800">{getMonthNameID(m.month)}</td>
                    <td class="py-2 px-2 text-center">{m.totalBriefings}</td>
                    <td class="py-2 px-2 text-center font-medium text-teal-700">{m.totalInspections}</td>
                    <td class="py-2 px-2 text-center text-emerald-700">{m.lockedInspections}</td>
                    <td class="py-2 px-2 text-center">{m.pctKehadiran !== null ? formatPct(m.pctKehadiran) : '-'}</td>
                    <td class="py-2 px-2 text-center">{m.pctGrooming !== null ? formatPct(m.pctGrooming) : '-'}</td>
                    <td class="py-2 px-2 text-center">{m.pctAtribut !== null ? formatPct(m.pctAtribut) : '-'}</td>
                    <td class="py-2 px-2 text-center font-bold {scoreColorClass(m.avgScorePct)}">
                      {m.avgScorePct !== null ? formatPct(m.avgScorePct) : '-'}
                    </td>
                    <td class="py-2 px-2 text-center {m.totalCriticals > 0 ? 'font-bold text-rose-600' : 'text-slate-500'}">
                      {m.totalCriticals}
                    </td>
                    <td class="py-2 px-2 text-center">
                      {m.totalIncidents}{#if m.openIncidents > 0} <span class="text-rose-600 font-semibold">({m.openIncidents})</span>{/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      {/if}

      <!-- Peringkat Ruangan & Kinerja Supervisor -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="card p-4 lg:col-span-7 space-y-3">
          <h3 class="text-sm font-bold text-slate-800">Peringkat Kinerja Antar Ruangan ({unitRanking.length})</h3>
          {#if unitRanking.length === 0}
            <div class="py-6 text-center text-xs text-slate-500">
              Belum ada data inspeksi ruangan pada periode ini.
            </div>
          {:else}
            <div class="space-y-2 md:hidden">
              {#each unitRanking as u, idx (u.unitId)}
                <div class="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-slate-800 truncate">#{idx + 1} {u.unitName}</div>
                    <div class="text-[11px] text-slate-500">
                      {u.count} inspeksi • {u.locked} kunci Ka.Ru{#if u.criticals > 0} • <span class="text-rose-600">{u.criticals} kritis</span>{/if}{#if u.incidents > 0} • {u.incidents} insiden{/if}
                    </div>
                  </div>
                  <div class="text-base font-extrabold shrink-0 {scoreColorClass(u.avgScore)}">
                    {u.avgScore !== null ? formatPct(u.avgScore) : '-'}
                  </div>
                </div>
              {/each}
            </div>
            <div class="hidden md:block overflow-x-auto">
              <table class="w-full text-xs">
                <thead>
                  <tr class="border-b border-slate-200 uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">#</th>
                    <th class="py-2 px-2 text-left">Ruangan</th>
                    <th class="py-2 px-2 text-center">Inspeksi</th>
                    <th class="py-2 px-2 text-center">Kunci Ka.Ru</th>
                    <th class="py-2 px-2 text-center">Skor Rata-rata</th>
                    <th class="py-2 px-2 text-center">Kritis</th>
                    <th class="py-2 px-2 text-center">Insiden</th>
                  </tr>
                </thead>
                <tbody>
                  {#each unitRanking as u, idx (u.unitId)}
                    <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                      <td class="py-2 px-2 text-slate-400 font-semibold">{idx + 1}</td>
                      <td class="py-2 px-2 font-semibold text-slate-800">{u.unitName}</td>
                      <td class="py-2 px-2 text-center">{u.count}</td>
                      <td class="py-2 px-2 text-center text-emerald-700">{u.locked}</td>
                      <td class="py-2 px-2 text-center font-bold {scoreColorClass(u.avgScore)}">
                        {u.avgScore !== null ? formatPct(u.avgScore) : '-'}
                      </td>
                      <td class="py-2 px-2 text-center {u.criticals > 0 ? 'font-bold text-rose-600' : 'text-slate-500'}">
                        {u.criticals}
                      </td>
                      <td class="py-2 px-2 text-center">{u.incidents}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </div>

        <div class="card p-4 lg:col-span-5 space-y-3">
          <h3 class="text-sm font-bold text-slate-800">Rekap Kinerja Supervisor ({spvRanking.length})</h3>
          {#if spvRanking.length === 0}
            <div class="py-6 text-center text-xs text-slate-500">
              Belum ada aktivitas inspeksi supervisor pada periode ini.
            </div>
          {:else}
            <div class="space-y-2">
              {#each spvRanking as s (s.uid)}
                <div class="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 text-xs">
                  <div class="min-w-0">
                    <div class="font-bold text-slate-800 truncate">{s.name}</div>
                    <div class="text-[11px] text-slate-500">
                      {s.completed}/{s.total} selesai • {s.locked} kunci Ka.Ru{#if s.criticals > 0} • <span class="text-rose-600">{s.criticals} kritis</span>{/if}
                    </div>
                  </div>
                  <div class="text-right shrink-0">
                    <div class="text-sm font-extrabold {scoreColorClass(s.avgScore)}">
                      {s.avgScore !== null ? formatPct(s.avgScore) : '-'}
                    </div>
                    <div class="text-[10px] text-slate-400">rata-rata</div>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      </div>

      <!-- Blok Pengesahan Cetak PDF -->
      <div class="hidden print:block pt-6">
        <div class="grid grid-cols-2 gap-8 text-xs text-slate-800">
          <div></div>
          <div class="text-center space-y-14">
            <div>
              <div>Mengetahui,</div>
              <div class="font-bold">{coord.title || 'Koordinator PJLP'}</div>
            </div>
            <div>
              <div class="font-bold underline">{coord.name || '........................................'}</div>
              {#if coord.nip}
                <div>NIP. {coord.nip}</div>
              {/if}
            </div>
          </div>
        </div>
      </div>
    </div>
  {/if}
</div>
