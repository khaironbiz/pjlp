<script>
  import { untrack } from 'svelte';
  import { computeShiftDurations, formatHoursID } from '../../services/adminService.js';
  import { canViewAllSupervisors } from '../../services/authService.js';
  import { getYearlyRosters, normalizeShiftSlots } from '../../services/rosterService.js';
  import { getMonthNameID } from '../../utils/format.js';
  import {
    applyCustomUserOrder,
    downloadWorkHoursCsv,
    readSavedOrderForRole
  } from './rosterHelpers.js';

  let {
    currentUser,
    rosterRole,
    roleMeta,
    roleUsers = [],
    year,
    month,
    activeShifts = [],
    rosterMap = {},
    userNameByUid = {},
    callbacks
  } = $props();

  let hoursPeriod = $state('monthly'); // 'monthly' | 'yearly'
  let sortMode = $state('matrix'); // 'matrix' | 'hours_desc'
  let hoursFilterUid = $state(
    untrack(() => (canViewAllSupervisors(currentUser) ? 'ALL' : currentUser?.uid || ''))
  );
  let yearlyRosterMap = $state({});
  let loadingYearly = $state(false);

  let canSeeAll = $derived(canViewAllSupervisors(currentUser));
  let isYearly = $derived(hoursPeriod === 'yearly');

  $effect(() => {
    void rosterRole;
    hoursFilterUid = canSeeAll ? 'ALL' : currentUser?.uid || '';
  });

  $effect(() => {
    if (isYearly) {
      const y = year;
      const r = rosterRole;
      loadingYearly = true;
      getYearlyRosters(y, r)
        .then((res) => {
          yearlyRosterMap = res || {};
        })
        .catch(() => {
          yearlyRosterMap = {};
        })
        .finally(() => {
          loadingYearly = false;
        });
    }
  });

  let computed = $derived.by(() => {
    const sourceMap = isYearly ? yearlyRosterMap : rosterMap;
    const durMap = Object.fromEntries(activeShifts.map((sh) => [sh.code, computeShiftDurations(sh)]));
    const makeEmptyCounts = () => Object.fromEntries(activeShifts.map((sh) => [sh.code, 0]));
    const makeEmptyMonthly = () =>
      Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      }));

    const byPerson = {};
    for (const staff of roleUsers) {
      byPerson[staff.uid] = {
        uid: staff.uid,
        name: staff.name,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0,
        monthly: makeEmptyMonthly()
      };
    }

    for (const [dateKey, docData] of Object.entries(sourceMap || {})) {
      const mNum = Number(docData.month || String(dateKey).split('-')[1]);
      for (const sh of activeShifts) {
        const slots = normalizeShiftSlots(docData?.shifts?.[sh.code]);
        const d = durMap[sh.code];
        for (const slot of slots) {
          if (!byPerson[slot.uid]) {
            byPerson[slot.uid] = {
              uid: slot.uid,
              name: userNameByUid[slot.uid] || slot.name || slot.uid,
              counts: makeEmptyCounts(),
              totalShifts: 0,
              grossHours: 0,
              breakHours: 0,
              effectiveHours: 0,
              monthly: makeEmptyMonthly()
            };
          }
          const rec = byPerson[slot.uid];
          rec.counts[sh.code] = (rec.counts[sh.code] || 0) + 1;
          rec.totalShifts += 1;
          rec.grossHours += d.grossHours;
          rec.breakHours += d.breakHours;
          rec.effectiveHours += d.effectiveHours;

          if (mNum >= 1 && mNum <= 12) {
            const mb = rec.monthly[mNum - 1];
            mb.counts[sh.code] = (mb.counts[sh.code] || 0) + 1;
            mb.totalShifts += 1;
            mb.grossHours += d.grossHours;
            mb.breakHours += d.breakHours;
            mb.effectiveHours += d.effectiveHours;
          }
        }
      }
    }

    const savedOrderUids = readSavedOrderForRole(rosterRole);
    const peopleList = Object.values(byPerson);
    const allPeople =
      sortMode === 'hours_desc'
        ? peopleList.sort(
            (a, b) => b.effectiveHours - a.effectiveHours || a.name.localeCompare(b.name, 'id')
          )
        : savedOrderUids.length > 0
          ? applyCustomUserOrder(peopleList, savedOrderUids)
          : peopleList.sort((a, b) => a.name.localeCompare(b.name, 'id'));

    const visiblePeople = !canSeeAll
      ? allPeople.filter((p) => p.uid === currentUser?.uid)
      : hoursFilterUid === 'ALL'
        ? allPeople
        : allPeople.filter((p) => p.uid === hoursFilterUid);

    const totals = visiblePeople.reduce(
      (acc, p) => {
        for (const sh of activeShifts) {
          acc.counts[sh.code] = (acc.counts[sh.code] || 0) + (p.counts[sh.code] || 0);
        }
        acc.totalShifts += p.totalShifts;
        acc.grossHours += p.grossHours;
        acc.breakHours += p.breakHours;
        acc.effectiveHours += p.effectiveHours;
        return acc;
      },
      {
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      }
    );

    const monthlyAggregate = Array.from({ length: 12 }, (_, idx) => {
      const mRow = {
        month: idx + 1,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      };
      for (const p of visiblePeople) {
        const pm = p.monthly[idx];
        for (const sh of activeShifts) {
          mRow.counts[sh.code] = (mRow.counts[sh.code] || 0) + (pm.counts[sh.code] || 0);
        }
        mRow.totalShifts += pm.totalShifts;
        mRow.grossHours += pm.grossHours;
        mRow.breakHours += pm.breakHours;
        mRow.effectiveHours += pm.effectiveHours;
      }
      return mRow;
    });

    return { allPeople, visiblePeople, totals, monthlyAggregate };
  });

  let periodTitle = $derived(isYearly ? `Tahun ${year}` : `${getMonthNameID(month)} ${year}`);
  let totalBreakdownText = $derived(
    activeShifts.map((sh) => `${sh.code}: ${computed.totals.counts[sh.code] || 0}`).join(' • ')
  );

  function handleDownloadCsv() {
    downloadWorkHoursCsv({
      roleMeta,
      periodTitle,
      isYearly,
      year,
      month,
      activeShifts,
      visiblePeople: computed.visiblePeople,
      monthlyAggregate: computed.monthlyAggregate
    });
    callbacks.onToast('CSV Laporan Jam Kerja berhasil diunduh.', 'success');
  }
</script>

<div class="space-y-4 print-container">
  <div class="card p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3 no-print">
    <div class="flex flex-wrap items-end gap-3">
      <div>
        <span class="label-field">Periode Laporan</span>
        <div class="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-slate-50">
          <button
            type="button"
            onclick={() => (hoursPeriod = 'monthly')}
            class="px-3.5 py-2 text-xs font-semibold touch-manipulation {!isYearly
              ? 'bg-teal-600 text-white'
              : 'text-slate-600 hover:bg-slate-100'}"
          >
            Bulanan
          </button>
          <button
            type="button"
            onclick={() => (hoursPeriod = 'yearly')}
            class="px-3.5 py-2 text-xs font-semibold touch-manipulation {isYearly
              ? 'bg-teal-600 text-white'
              : 'text-slate-600 hover:bg-slate-100'}"
          >
            Tahunan
          </button>
        </div>
      </div>

      {#if canSeeAll}
        <div>
          <span class="label-field">Urutan Nama</span>
          <div class="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-slate-50">
            <button
              type="button"
              onclick={() => (sortMode = 'matrix')}
              class="px-3 py-2 text-xs font-semibold touch-manipulation whitespace-nowrap {sortMode === 'matrix'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Urutan Matriks
            </button>
            <button
              type="button"
              onclick={() => (sortMode = 'hours_desc')}
              class="px-3 py-2 text-xs font-semibold touch-manipulation whitespace-nowrap {sortMode === 'hours_desc'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Jam Kerja ↓
            </button>
          </div>
        </div>

        <div class="w-full sm:w-auto">
          <label class="label-field" for="hrs-filter-spv">Filter {roleMeta.label}</label>
          <select id="hrs-filter-spv" class="input-field w-full sm:w-52" bind:value={hoursFilterUid}>
            <option value="ALL">Semua {roleMeta.label}</option>
            {#each computed.allPeople as p (p.uid)}
              <option value={p.uid}>{p.name}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>

    <div class="grid grid-cols-2 sm:flex gap-2">
      <button
        type="button"
        onclick={handleDownloadCsv}
        class="btn-secondary touch-manipulation py-2.5 sm:py-2 text-xs"
      >
        Unduh CSV Jam Kerja
      </button>
      <button
        type="button"
        onclick={() => window.print()}
        class="btn-primary touch-manipulation py-2.5 sm:py-2 text-xs"
      >
        Cetak PDF
      </button>
    </div>
  </div>

  {#if loadingYearly}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat data tahunan {year}...</div>
  {:else}
    <!-- 4 Kartu Ringkasan Jam Kerja -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Total Shift ({periodTitle})</div>
        <div class="text-2xl font-bold text-slate-800 mt-1">{computed.totals.totalShifts}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">{totalBreakdownText}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
        <div class="text-2xl font-bold text-indigo-700 mt-1">{formatHoursID(computed.totals.grossHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Sebelum dikurangi istirahat</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Istirahat</div>
        <div class="text-2xl font-bold text-amber-600 mt-1">{formatHoursID(computed.totals.breakHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Pengurang jam kerja</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja Efektif</div>
        <div class="text-2xl font-bold text-teal-700 mt-1">{formatHoursID(computed.totals.effectiveHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Jam Kerja − Istirahat</div>
      </div>
    </div>

    <!-- Laporan Jam Kerja per Orang -->
    <div class="card p-4 space-y-3">
      <h3 class="text-sm font-bold text-slate-800">
        Laporan Jam Kerja &amp; Jam Kerja Efektif {roleMeta.label} — {periodTitle}
      </h3>

      {#if computed.visiblePeople.length === 0}
        <div class="py-6 text-center text-sm text-slate-500">
          Belum ada data jadwal jaga pada periode ini.
        </div>
      {:else}
        <!-- Card Mobile -->
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each computed.visiblePeople as p (p.uid)}
            <div class="px-2 py-3 space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-sm font-bold text-slate-800">{p.name}</span>
                <span class="badge-green">{p.totalShifts} shift</span>
              </div>
              <div class="text-[11px] text-slate-500 flex flex-wrap gap-2">
                {#each activeShifts as sh (sh.code)}
                  <span>{sh.code}: <strong>{p.counts[sh.code] || 0}</strong></span>
                {/each}
              </div>
              <div class="grid grid-cols-3 gap-2 pt-1 text-xs">
                <div class="rounded-lg bg-slate-50 p-2">
                  <div class="text-[10px] text-slate-500">Jam Kerja</div>
                  <div class="font-semibold text-indigo-700">{formatHoursID(p.grossHours)}</div>
                </div>
                <div class="rounded-lg bg-slate-50 p-2">
                  <div class="text-[10px] text-slate-500">Istirahat</div>
                  <div class="font-semibold text-amber-700">{formatHoursID(p.breakHours)}</div>
                </div>
                <div class="rounded-lg bg-teal-50 p-2">
                  <div class="text-[10px] text-teal-700">Efektif</div>
                  <div class="font-bold text-teal-800">{formatHoursID(p.effectiveHours)}</div>
                </div>
              </div>
            </div>
          {/each}
        </div>

        <!-- Tabel Desktop -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Nama {roleMeta.label}</th>
                {#each activeShifts as sh (sh.code)}
                  <th class="py-2 px-1.5 text-center">{sh.code}</th>
                {/each}
                <th class="py-2 px-1.5 text-center">Total Shift</th>
                <th class="py-2 px-2 text-right">Jam Kerja</th>
                <th class="py-2 px-2 text-right">Istirahat</th>
                <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
              </tr>
            </thead>
            <tbody>
              {#each computed.visiblePeople as p (p.uid)}
                <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                  <td class="py-2 px-2 font-semibold text-slate-800">{p.name}</td>
                  {#each activeShifts as sh (sh.code)}
                    <td class="py-2 px-1.5 text-center">{p.counts[sh.code] || 0}</td>
                  {/each}
                  <td class="py-2 px-1.5 text-center font-semibold">{p.totalShifts}</td>
                  <td class="py-2 px-2 text-right text-indigo-700 font-medium">{formatHoursID(p.grossHours)}</td>
                  <td class="py-2 px-2 text-right text-amber-700">{formatHoursID(p.breakHours)}</td>
                  <td class="py-2 px-2 text-right text-teal-800 font-bold">{formatHoursID(p.effectiveHours)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    {#if isYearly}
      <!-- Rincian 12 Bulan (Jan - Des) -->
      <div class="card p-4 space-y-3">
        <h3 class="text-sm font-bold text-slate-800">
          Rincian Jam Kerja Bulanan {roleMeta.label} (Jan–Des {year}){computed.visiblePeople.length === 1
            ? ` — ${computed.visiblePeople[0].name}`
            : ''}
        </h3>

        <!-- Card Mobile -->
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each computed.monthlyAggregate as m (m.month)}
            <div class="px-2 py-2.5 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-800">{getMonthNameID(m.month)}</span>
                <span class="text-xs font-semibold text-slate-600">{m.totalShifts} shift</span>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="text-indigo-700">Kerja: <strong>{formatHoursID(m.grossHours)}</strong></span>
                <span class="text-amber-700">Istirahat: <strong>{formatHoursID(m.breakHours)}</strong></span>
                <span class="text-teal-800 font-bold">Efektif: {formatHoursID(m.effectiveHours)}</span>
              </div>
            </div>
          {/each}
        </div>

        <!-- Tabel Desktop -->
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Bulan</th>
                {#each activeShifts as sh (sh.code)}
                  <th class="py-2 px-1.5 text-center">{sh.code}</th>
                {/each}
                <th class="py-2 px-1.5 text-center">Total Shift</th>
                <th class="py-2 px-2 text-right">Jam Kerja</th>
                <th class="py-2 px-2 text-right">Istirahat</th>
                <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
              </tr>
            </thead>
            <tbody>
              {#each computed.monthlyAggregate as m (m.month)}
                <tr class="border-b border-slate-100">
                  <td class="py-2 px-2 font-medium text-slate-800">{getMonthNameID(m.month)}</td>
                  {#each activeShifts as sh (sh.code)}
                    <td class="py-2 px-1.5 text-center">{m.counts[sh.code] || 0}</td>
                  {/each}
                  <td class="py-2 px-1.5 text-center font-semibold">{m.totalShifts}</td>
                  <td class="py-2 px-2 text-right text-indigo-700">{formatHoursID(m.grossHours)}</td>
                  <td class="py-2 px-2 text-right text-amber-700">{formatHoursID(m.breakHours)}</td>
                  <td class="py-2 px-2 text-right font-bold text-teal-800">{formatHoursID(m.effectiveHours)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>
    {/if}
  {/if}
</div>
