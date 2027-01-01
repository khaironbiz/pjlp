<script>
  import { untrack } from 'svelte';
  import { getDynamicLocationConfig } from '../data/defaultUnits.js';
  import {
    buildBuildingFloorRecapCsvRows,
    computeBuildingFloorRecap,
    formatBuildingFloorRecapWhatsApp,
    getCleanerPlacementsByDate,
    getCleanerPlacementsByMonth,
    getCleanerPlacementsByYear
  } from '../services/cleanerPlacementService.js';
  import { MONTH_NAMES_ID, formatDateID, getTodayISO } from '../utils/format.js';

  let {
    activeUnits = [],
    shiftsCfg = [],
    initialDate = '',
    callbacks
  } = $props();

  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);
  const years = [initY - 1, initY, initY + 1];
  const shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

  let periodMode = $state('daily'); // 'daily' | 'monthly' | 'yearly'
  let date = $state(untrack(() => initialDate || todayISO));
  let month = $state(initM);
  let year = $state(initY);
  let selectedBuildingId = $state('ALL');

  let loading = $state(true);
  let placements = $state([]);

  async function loadRecapData() {
    loading = true;
    try {
      if (periodMode === 'daily') {
        placements = await getCleanerPlacementsByDate(date, null);
      } else if (periodMode === 'monthly') {
        placements = await getCleanerPlacementsByMonth(year, month);
      } else {
        placements = await getCleanerPlacementsByYear(year);
      }
    } catch (err) {
      callbacks?.onToast?.(err?.message || 'Gagal memuat rekap Gedung & Lantai.', 'error');
      placements = [];
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void periodMode;
    void date;
    void month;
    void year;
    untrack(() => loadRecapData());
  });

  let recap = $derived(
    computeBuildingFloorRecap({
      placements,
      activeUnits,
      locationConfig: getDynamicLocationConfig(),
      shiftsCfg
    })
  );

  let visibleBuildings = $derived(
    selectedBuildingId === 'ALL'
      ? recap.buildings
      : recap.buildings.filter((b) => b.id === selectedBuildingId)
  );

  let periodLabel = $derived(
    periodMode === 'daily'
      ? formatDateID(date)
      : periodMode === 'monthly'
        ? `${MONTH_NAMES_ID[month - 1] || month} ${year}`
        : `Tahun ${year}`
  );

  function shiftBadgeClass(code) {
    if (code === 'P') return 'bg-sky-50 text-sky-800 border-sky-200';
    if (code === 'S') return 'bg-amber-50 text-amber-800 border-amber-200';
    if (code === 'M') return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  }

  async function handleCopyWa() {
    const text = formatBuildingFloorRecapWhatsApp({
      periodLabel,
      recap: { ...recap, buildings: visibleBuildings },
      periodMode
    });
    try {
      await navigator.clipboard.writeText(text);
      callbacks?.onToast?.('Rekap Gedung & Lantai disalin (siap tempel WA).', 'success');
    } catch {
      callbacks?.onToast?.('Gagal menyalin ke clipboard.', 'error');
    }
  }

  function handleDownloadCsv() {
    const rows = buildBuildingFloorRecapCsvRows({
      recap: { ...recap, buildings: visibleBuildings },
      periodMode
    });
    const esc = (v) => {
      const s = String(v ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix =
      periodMode === 'daily'
        ? date
        : periodMode === 'monthly'
          ? `${year}-${String(month).padStart(2, '0')}`
          : `${year}`;
    a.download = `rekap-cleaner-gedung-lantai_${periodMode}_${suffix}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
</script>

<div class="space-y-4">
  <!-- Filter Periode & Aksi Ekspor -->
  <div class="card p-4 bg-white border-slate-200 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div class="flex gap-1.5 overflow-x-auto flex-nowrap pb-0.5">
        <button
          type="button"
          onclick={() => (periodMode = 'daily')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors {periodMode === 'daily'
            ? 'bg-teal-700 text-white shadow-sm'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
        >
          Rekap Harian
        </button>
        <button
          type="button"
          onclick={() => (periodMode = 'monthly')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors {periodMode === 'monthly'
            ? 'bg-teal-700 text-white shadow-sm'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
        >
          Rekap Bulanan
        </button>
        <button
          type="button"
          onclick={() => (periodMode = 'yearly')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors {periodMode === 'yearly'
            ? 'bg-teal-700 text-white shadow-sm'
            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
        >
          Rekap Tahunan
        </button>
      </div>

      <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
        <button
          type="button"
          onclick={handleCopyWa}
          class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-3 py-2 text-xs font-semibold touch-manipulation"
        >
          Salin Rekap WA
        </button>
        <button
          type="button"
          onclick={handleDownloadCsv}
          class="w-full sm:w-auto rounded-lg border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-800 px-3 py-2 text-xs font-semibold touch-manipulation"
        >
          Unduh CSV
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
      {#if periodMode === 'daily'}
        <div>
          <label for="recap-date" class="block text-[11px] font-semibold text-slate-600 mb-1">
            Pilih Tanggal
          </label>
          <input id="recap-date" type="date" bind:value={date} class="input-field" />
        </div>
      {:else if periodMode === 'monthly'}
        <div>
          <label for="recap-month" class="block text-[11px] font-semibold text-slate-600 mb-1">
            Bulan
          </label>
          <select id="recap-month" bind:value={month} class="input-field">
            {#each MONTH_NAMES_ID as name, idx (idx)}
              <option value={idx + 1}>{name}</option>
            {/each}
          </select>
        </div>
        <div>
          <label for="recap-year-m" class="block text-[11px] font-semibold text-slate-600 mb-1">
            Tahun
          </label>
          <select id="recap-year-m" bind:value={year} class="input-field">
            {#each years as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      {:else}
        <div>
          <label for="recap-year-y" class="block text-[11px] font-semibold text-slate-600 mb-1">
            Tahun
          </label>
          <select id="recap-year-y" bind:value={year} class="input-field">
            {#each years as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      {/if}

      <div>
        <label for="recap-building" class="block text-[11px] font-semibold text-slate-600 mb-1">
          Filter Gedung
        </label>
        <select id="recap-building" bind:value={selectedBuildingId} class="input-field">
          <option value="ALL">Semua Gedung ({recap.buildings.length})</option>
          {#each recap.buildings as b (b.id)}
            <option value={b.id}>{b.label}</option>
          {/each}
        </select>
      </div>
    </div>
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500 bg-white">
      Memuat rekap Gedung &amp; Lantai ({periodLabel})...
    </div>
  {:else}
    <!-- Kartu Ringkasan per Gedung (Klik untuk Filter) -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
      <button
        type="button"
        onclick={() => (selectedBuildingId = 'ALL')}
        class="card p-3.5 text-left transition-all touch-manipulation {selectedBuildingId === 'ALL'
          ? 'border-2 border-teal-600 bg-teal-50/50'
          : 'bg-white border-slate-200 hover:bg-slate-50'}"
      >
        <div class="text-[11px] font-semibold text-teal-800 uppercase">Semua Gedung</div>
        <div class="flex items-baseline gap-1.5 mt-1">
          <span class="text-2xl font-extrabold text-slate-900">
            {periodMode === 'daily' ? recap.totals.uniqueCleanersCount : recap.totals.totalPersonShifts}
          </span>
          <span class="text-[11px] text-slate-500">
            {periodMode === 'daily' ? 'Cleaner Unik' : 'Total Shift-Orang'}
          </span>
        </div>
        <div class="flex flex-wrap gap-1 mt-2">
          {#each recap.shifts as sh (sh.code)}
            <span class="rounded-md border px-2 py-0.5 text-[11px] font-bold {shiftBadgeClass(sh.code)}">
              {sh.label}: {recap.totals.shiftCounts[sh.code] || 0}
            </span>
          {/each}
        </div>
      </button>

      {#each recap.buildings as b (b.id)}
        <button
          type="button"
          onclick={() => (selectedBuildingId = selectedBuildingId === b.id ? 'ALL' : b.id)}
          class="card p-3.5 text-left transition-all touch-manipulation {selectedBuildingId === b.id
            ? 'border-2 border-teal-600 bg-teal-50/50'
            : 'bg-white border-slate-200 hover:bg-slate-50'}"
        >
          <div class="flex items-center justify-between gap-1">
            <span class="text-xs font-bold text-slate-800 truncate">{b.label}</span>
            <span class="text-[10px] font-semibold text-slate-500 shrink-0">
              {b.coveredUnitsCount}/{b.totalUnitsCount} ruang
            </span>
          </div>
          <div class="flex items-baseline gap-1.5 mt-1">
            <span class="text-2xl font-extrabold text-teal-800">
              {periodMode === 'daily' ? b.uniqueCleanersCount : b.totalPersonShifts}
            </span>
            <span class="text-[11px] text-slate-500">
              {periodMode === 'daily' ? 'Cleaner' : `(${b.avgPerDay}/hr)`}
            </span>
          </div>
          <div class="flex flex-wrap gap-1 mt-2">
            {#each recap.shifts as sh (sh.code)}
              <span class="rounded-md border px-1.5 py-0.5 text-[10px] font-bold {shiftBadgeClass(sh.code)}">
                {sh.code}: {b.shiftCounts[sh.code] || 0}
              </span>
            {/each}
          </div>
        </button>
      {/each}
    </div>

    <!-- Catatan Cleaner Lintas Gedung -->
    {#if (recap.multiBuildingNotes || []).length > 0}
      <div class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
        <strong>Catatan Lintas Gedung ({recap.multiBuildingNotes.length} Cleaner):</strong>
        {#each recap.multiBuildingNotes as n, idx (n.uid)}
          <span>{idx > 0 ? '; ' : ' '}<strong>{n.name}</strong> ({n.buildings.join(', ')})</span>
        {/each}.
        Total keseluruhan tetap dihitung unik tanpa ganda.
      </div>
    {/if}

    <!-- Rincian per Gedung -> Lantai -->
    {#if visibleBuildings.length === 0}
      <div class="card p-8 text-center text-sm text-slate-400 bg-white">
        Belum ada data gedung/ruangan untuk ditampilkan.
      </div>
    {:else}
      <div class="space-y-4">
        {#each visibleBuildings as b (b.id)}
          <div class="card p-4 bg-white border-slate-200 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div>
                <h3 class="text-sm sm:text-base font-bold text-slate-800">{b.label}</h3>
                <p class="text-xs text-slate-500">
                  {periodLabel} • {b.floors.length} lantai • Ruangan ter-cover:
                  <strong>{b.coveredUnitsCount}/{b.totalUnitsCount}</strong>
                  {#if periodMode !== 'daily'}
                    • Cleaner unik: <strong>{b.uniqueCleanersCount}</strong> • Rata-rata:
                    <strong>{b.avgPerDay}/hari</strong>
                  {/if}
                </p>
              </div>
              <div class="flex flex-wrap gap-1.5">
                {#each recap.shifts as sh (sh.code)}
                  <span class="rounded-lg border px-2.5 py-1 text-xs font-bold {shiftBadgeClass(sh.code)}">
                    {sh.label}: {b.shiftCounts[sh.code] || 0}
                  </span>
                {/each}
              </div>
            </div>

            <!-- Mobile Card List per Lantai -->
            <div class="space-y-2 md:hidden">
              {#each b.floors as f (f.id)}
                <div class="rounded-xl border border-slate-200 p-3 space-y-2 bg-slate-50/40">
                  <div class="flex items-center justify-between gap-2">
                    <div class="font-bold text-sm text-slate-800">{f.label}</div>
                    <span class="text-xs font-bold text-teal-800">
                      {periodMode === 'daily'
                        ? `${f.uniqueCleanersCount} Cleaner`
                        : `${f.totalPersonShifts} Shift-Org (${f.avgPerDay}/hr)`}
                    </span>
                  </div>

                  <div class="flex flex-wrap gap-1.5">
                    {#each recap.shifts as sh (sh.code)}
                      <span class="rounded-md border px-2 py-0.5 text-[11px] font-bold {shiftBadgeClass(sh.code)}">
                        {sh.label}: {f.shiftCounts[sh.code] || 0}
                      </span>
                    {/each}
                    <span class="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600">
                      Ruang: {f.coveredUnitsCount}/{f.totalUnitsCount}
                    </span>
                  </div>

                  {#if periodMode === 'daily'}
                    <div class="space-y-1 text-[11px] text-slate-600">
                      {#each recap.shifts as sh (sh.code)}
                        {#if (f.cleanerDetailsByShift?.[sh.code] || []).length > 0}
                          <div class="flex flex-wrap items-center gap-1">
                            <strong class="text-slate-700">{sh.label}:</strong>
                            {#each f.cleanerDetailsByShift[sh.code] as cd (cd.uid)}
                              <span class="inline-flex items-center gap-1 rounded bg-white border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-700">
                                <span>{cd.name}</span>
                                {#if cd.isMultiFloor}
                                  <span
                                    title={cd.floorsText}
                                    class="rounded bg-amber-100 text-amber-800 px-1 text-[9px] font-bold"
                                  >
                                    Lintas {cd.floorCount} Lt
                                  </span>
                                {/if}
                              </span>
                            {/each}
                          </div>
                        {/if}
                      {/each}
                    </div>
                  {:else if periodMode === 'yearly'}
                    <div class="grid grid-cols-6 gap-1 pt-1">
                      {#each shortMonths as mLabel, mIdx (mIdx)}
                        <div class="rounded bg-white border border-slate-200 px-1 py-1 text-center">
                          <div class="text-[9px] text-slate-400">{mLabel}</div>
                          <div class="text-[11px] font-bold text-slate-700">
                            {f.monthlyCounts[mIdx] || 0}
                          </div>
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>

            <!-- Desktop Table per Lantai -->
            <div class="hidden md:block overflow-x-auto">
              <table class="w-full text-sm text-left border-collapse">
                <thead>
                  <tr class="border-b border-slate-200 text-xs text-slate-500 uppercase bg-slate-50">
                    <th class="py-2.5 px-3">Lantai</th>
                    {#each recap.shifts as sh (sh.code)}
                      <th class="py-2.5 px-3 text-center">{sh.label} ({sh.code})</th>
                    {/each}
                    <th class="py-2.5 px-3 text-center">
                      {periodMode === 'daily' ? 'Total Unik' : 'Total Shift-Org'}
                    </th>
                    {#if periodMode !== 'daily'}
                      <th class="py-2.5 px-3 text-center">Rata-rata/Hr</th>
                    {/if}
                    <th class="py-2.5 px-3 text-center">Ruang Ter-cover</th>
                    {#if periodMode === 'daily'}
                      <th class="py-2.5 px-3">Petugas Cleaner</th>
                    {/if}
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100">
                  {#each b.floors as f (f.id)}
                    <tr class="hover:bg-slate-50/70">
                      <td class="py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                        {f.label}
                      </td>
                      {#each recap.shifts as sh (sh.code)}
                        <td class="py-2.5 px-3 text-center font-bold text-slate-800">
                          {f.shiftCounts[sh.code] || 0}
                        </td>
                      {/each}
                      <td class="py-2.5 px-3 text-center font-extrabold text-teal-800">
                        {periodMode === 'daily' ? f.uniqueCleanersCount : f.totalPersonShifts}
                      </td>
                      {#if periodMode !== 'daily'}
                        <td class="py-2.5 px-3 text-center text-slate-600">{f.avgPerDay}</td>
                      {/if}
                      <td class="py-2.5 px-3 text-center text-xs text-slate-600">
                        {f.coveredUnitsCount}/{f.totalUnitsCount}
                      </td>
                      {#if periodMode === 'daily'}
                        <td class="py-2.5 px-3 text-xs text-slate-600">
                          {#each recap.shifts as sh (sh.code)}
                            {#if (f.cleanerDetailsByShift?.[sh.code] || []).length > 0}
                              <div class="flex flex-wrap items-center gap-1 mb-0.5">
                                <span class="font-semibold text-slate-700">{sh.code}:</span>
                                {#each f.cleanerDetailsByShift[sh.code] as cd (cd.uid)}
                                  <span class="inline-flex items-center gap-1 rounded bg-slate-50 border border-slate-200 px-1.5 py-0.5 text-[11px] text-slate-700">
                                    <span>{cd.name}</span>
                                    {#if cd.isMultiFloor}
                                      <span
                                        title={cd.floorsText}
                                        class="rounded bg-amber-100 text-amber-800 px-1 text-[9px] font-bold"
                                      >
                                        Lintas {cd.floorCount} Lt
                                      </span>
                                    {/if}
                                  </span>
                                {/each}
                              </div>
                            {/if}
                          {/each}
                        </td>
                      {/if}
                    </tr>
                    {#if periodMode === 'yearly'}
                      <tr class="bg-slate-50/50">
                        <td colspan={recap.shifts.length + 4} class="px-3 py-2">
                          <div class="grid grid-cols-12 gap-1 text-center">
                            {#each shortMonths as mLabel, mIdx (mIdx)}
                              <div class="rounded border border-slate-200 bg-white py-1">
                                <div class="text-[10px] text-slate-400">{mLabel}</div>
                                <div class="text-xs font-bold text-slate-700">
                                  {f.monthlyCounts[mIdx] || 0}
                                </div>
                              </div>
                            {/each}
                          </div>
                        </td>
                      </tr>
                    {/if}
                  {/each}
                </tbody>
              </table>
            </div>

            {#if (b.multiFloorNotes || []).length > 0}
              <div class="rounded-xl bg-amber-50/90 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                <strong>Catatan Lintas Lantai ({b.multiFloorNotes.length} Cleaner):</strong>
                {#each b.multiFloorNotes as n, idx (n.uid)}
                  <span>{idx > 0 ? '; ' : ' '}<strong>{n.name}</strong> ({n.floors.join(', ')})</span>
                {/each}.
                Total unik {b.label} tetap dihitung tanpa ganda ({periodMode === 'daily'
                  ? `${b.uniqueCleanersCount} orang`
                  : `${b.totalPersonShifts} shift-orang`}).
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  {/if}
</div>
