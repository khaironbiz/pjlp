<script>
  import { untrack } from 'svelte';
  import { formatHoursID } from '../../services/adminService.js';
  import { canViewAllSupervisors } from '../../services/authService.js';
  import {
    getMonthlyRostersAllRoles,
    getRostersByDateAllRoles,
    getYearlyRostersAllRoles
  } from '../../services/rosterService.js';
  import {
    MONTH_NAMES_ID,
    formatDateID,
    getMonthNameID,
    getTodayISO
  } from '../../utils/format.js';
  import {
    WORK_HOURS_PERIODS,
    aggregateAllRolesWorkHours,
    downloadAllRolesWorkHoursCsv,
    getSemesterMonths,
    getWeekRangeISO
  } from './workHoursHelpers.js';

  let {
    currentUser,
    rosterRole,
    roleMeta,
    roleUsers = [],
    users = [],
    rosterRoles = [],
    roleShiftSchedules = {},
    year,
    month,
    activeShifts = [],
    rosterMap = {},
    userNameByUid = {},
    callbacks
  } = $props();

  const todayISO = getTodayISO();
  const [todayY, todayM] = todayISO.split('-').map(Number);

  let canSeeAll = $derived(canViewAllSupervisors(currentUser));

  let periodType = $state('monthly'); // 'daily' | 'weekly' | 'monthly' | 'semester' | 'yearly'
  let selectedDate = $state(todayISO);
  let selectedMonth = $state(untrack(() => Number(month || todayM)));
  let selectedSemester = $state(untrack(() => (Number(month || todayM) <= 6 ? 1 : 2)));
  let selectedYear = $state(untrack(() => Number(year || todayY)));
  let roleFilter = $state('ALL');
  let searchQuery = $state('');
  let sortMode = $state('hours_desc'); // 'hours_desc' | 'name_asc'
  let currentPage = $state(1);
  let pageSize = $state(25);

  let loading = $state(false);
  let loadError = $state('');
  let rosterDocs = $state([]);

  // Sync awal bila parent mengubah tahun/bulan
  $effect(() => {
    const y = Number(year);
    const m = Number(month);
    untrack(() => {
      if (y) selectedYear = y;
      if (m) selectedMonth = m;
    });
  });

  // Kunci muatan agar cache data tahunan/bulanan tidak di-fetch berulang
  const yearCache = new Map();
  const monthCache = new Map();
  const dateCache = new Map();

  async function loadPeriodData() {
    loading = true;
    loadError = '';
    try {
      if (periodType === 'daily') {
        const key = selectedDate;
        if (dateCache.has(key)) {
          rosterDocs = dateCache.get(key);
        } else {
          const docs = await getRostersByDateAllRoles(selectedDate);
          dateCache.set(key, docs);
          rosterDocs = docs;
        }
      } else if (periodType === 'weekly') {
        const wk = getWeekRangeISO(selectedDate);
        const monthKeys = [...new Set(wk.dates.map((d) => d.slice(0, 7)))];
        const fetched = [];
        for (const ym of monthKeys) {
          const [yStr, mStr] = ym.split('-');
          const key = `${yStr}-${mStr}`;
          if (monthCache.has(key)) {
            fetched.push(...monthCache.get(key));
          } else {
            const docs = await getMonthlyRostersAllRoles(Number(yStr), Number(mStr));
            monthCache.set(key, docs);
            fetched.push(...docs);
          }
        }
        rosterDocs = fetched;
      } else if (periodType === 'monthly') {
        const key = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
        if (monthCache.has(key)) {
          rosterDocs = monthCache.get(key);
        } else {
          const docs = await getMonthlyRostersAllRoles(selectedYear, selectedMonth);
          monthCache.set(key, docs);
          rosterDocs = docs;
        }
      } else {
        // semester | yearly
        const key = String(selectedYear);
        if (yearCache.has(key)) {
          rosterDocs = yearCache.get(key);
        } else {
          const docs = await getYearlyRostersAllRoles(selectedYear);
          yearCache.set(key, docs);
          rosterDocs = docs;
        }
      }
    } catch (err) {
      loadError = err?.message || 'Gagal memuat laporan jam kerja lintas role.';
      rosterDocs = [];
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void periodType;
    void selectedDate;
    void selectedMonth;
    void selectedYear;
    untrack(() => {
      loadPeriodData();
    });
  });

  // Reset paginasi saat filter berubah
  $effect(() => {
    void periodType;
    void selectedDate;
    void selectedMonth;
    void selectedSemester;
    void selectedYear;
    void roleFilter;
    void searchQuery;
    void sortMode;
    void pageSize;
    untrack(() => {
      currentPage = 1;
    });
  });

  let weekRange = $derived(periodType === 'weekly' ? getWeekRangeISO(selectedDate) : null);

  let periodTitle = $derived.by(() => {
    if (periodType === 'daily') return formatDateID(selectedDate);
    if (periodType === 'weekly' && weekRange?.startISO) {
      return `${formatDateID(weekRange.startISO)} – ${formatDateID(weekRange.endISO)}`;
    }
    if (periodType === 'monthly') return `${getMonthNameID(selectedMonth)} ${selectedYear}`;
    if (periodType === 'semester') {
      return `Semester ${selectedSemester} (${selectedSemester === 1 ? 'Jan–Jun' : 'Jul–Des'}) ${selectedYear}`;
    }
    return `Tahun ${selectedYear}`;
  });

  let aggregated = $derived(
    aggregateAllRolesWorkHours({
      rosterDocs,
      roleShiftSchedulesMap: roleShiftSchedules,
      rosterRoles,
      users,
      periodType,
      date: selectedDate,
      month: selectedMonth,
      semester: selectedSemester,
      year: selectedYear,
      roleFilter
    })
  );

  let filteredPeople = $derived.by(() => {
    let base = aggregated.people;
    if (!canSeeAll) {
      base = base.filter((p) => p.uid === currentUser?.uid);
    }
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      base = base.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.rolesLabel.toLowerCase().includes(q)
      );
    }
    const sorted = [...base];
    if (sortMode === 'name_asc') {
      sorted.sort((a, b) => a.name.localeCompare(b.name, 'id'));
    } else {
      sorted.sort(
        (a, b) => b.effectiveHours - a.effectiveHours || a.name.localeCompare(b.name, 'id')
      );
    }
    return sorted;
  });

  let displayTotals = $derived.by(() => {
    if (!canSeeAll || searchQuery.trim()) {
      return filteredPeople.reduce(
        (acc, p) => {
          acc.employeeCount += 1;
          acc.totalShifts += p.totalShifts;
          acc.grossHours += p.grossHours;
          acc.breakHours += p.breakHours;
          acc.effectiveHours += p.effectiveHours;
          return acc;
        },
        { employeeCount: 0, totalShifts: 0, grossHours: 0, breakHours: 0, effectiveHours: 0 }
      );
    }
    return aggregated.totals;
  });

  let totalPages = $derived(Math.max(1, Math.ceil(filteredPeople.length / pageSize)));
  let safePage = $derived(Math.min(Math.max(1, currentPage), totalPages));
  let pageStartIdx = $derived((safePage - 1) * pageSize);
  let pagedPeople = $derived(filteredPeople.slice(pageStartIdx, pageStartIdx + pageSize));

  let visibleMonths = $derived(
    (periodType === 'semester'
      ? getSemesterMonths(selectedSemester)
      : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    ).map((mNum) => aggregated.monthlyAggregate[mNum - 1])
  );

  let yearOptions = $derived([todayY - 2, todayY - 1, todayY, todayY + 1]);

  function handleDownloadCsv() {
    downloadAllRolesWorkHoursCsv({
      periodTitle,
      periodType,
      semester: selectedSemester,
      year: selectedYear,
      people: filteredPeople,
      monthlyAggregate: aggregated.monthlyAggregate
    });
    callbacks.onToast?.('CSV Laporan Jam Kerja Gabungan berhasil diunduh.', 'success');
  }
</script>

<div class="space-y-4 print-container">
  <!-- Panel Filter Periode & Role -->
  <div class="card p-4 space-y-3 no-print">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-bold text-slate-800">
          Laporan Jam Kerja Gabungan Semua Role
        </h3>
        <p class="text-[11px] text-slate-500">
          Rekap terpadu lintas role pegawai ({periodTitle})
        </p>
      </div>
      <div class="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
        <button
          type="button"
          onclick={handleDownloadCsv}
          disabled={filteredPeople.length === 0}
          class="btn-secondary touch-manipulation py-2.5 sm:py-2 text-xs disabled:opacity-40"
        >
          Unduh CSV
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

    <!-- Tab Periode (Horizontal Scroll di Mobile) -->
    <div class="overflow-x-auto flex-nowrap sm:flex-wrap flex gap-1.5 pb-1 -mx-1 px-1">
      {#each WORK_HOURS_PERIODS as p (p.id)}
        <button
          type="button"
          onclick={() => (periodType = p.id)}
          class="whitespace-nowrap shrink-0 px-3.5 py-2 rounded-lg text-xs font-semibold touch-manipulation border transition-colors {periodType === p.id
            ? 'bg-teal-600 text-white border-teal-600'
            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'}"
        >
          {p.label}
        </button>
      {/each}
    </div>

    <!-- Baris Filter Kontekstual -->
    <div class="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-1">
      {#if periodType === 'daily' || periodType === 'weekly'}
        <div class="sm:col-span-3">
          <label class="label-field" for="wh-date">
            {periodType === 'daily' ? 'Tanggal' : 'Acuan Minggu (Sen–Min)'}
          </label>
          <input id="wh-date" type="date" class="input-field" bind:value={selectedDate} />
        </div>
      {:else if periodType === 'monthly'}
        <div class="sm:col-span-2">
          <label class="label-field" for="wh-month">Bulan</label>
          <select id="wh-month" class="input-field" bind:value={selectedMonth}>
            {#each MONTH_NAMES_ID as mName, idx (mName)}
              <option value={idx + 1}>{mName}</option>
            {/each}
          </select>
        </div>
        <div class="sm:col-span-2">
          <label class="label-field" for="wh-year-m">Tahun</label>
          <select id="wh-year-m" class="input-field" bind:value={selectedYear}>
            {#each yearOptions as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      {:else if periodType === 'semester'}
        <div class="sm:col-span-2">
          <label class="label-field" for="wh-sem">Semester</label>
          <select id="wh-sem" class="input-field" bind:value={selectedSemester}>
            <option value={1}>Semester 1 (Jan–Jun)</option>
            <option value={2}>Semester 2 (Jul–Des)</option>
          </select>
        </div>
        <div class="sm:col-span-2">
          <label class="label-field" for="wh-year-s">Tahun</label>
          <select id="wh-year-s" class="input-field" bind:value={selectedYear}>
            {#each yearOptions as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      {:else}
        <div class="sm:col-span-2">
          <label class="label-field" for="wh-year-y">Tahun</label>
          <select id="wh-year-y" class="input-field" bind:value={selectedYear}>
            {#each yearOptions as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      {/if}

      {#if canSeeAll}
        <div class="sm:col-span-3">
          <label class="label-field" for="wh-role-filter">Filter Role</label>
          <select id="wh-role-filter" class="input-field" bind:value={roleFilter}>
            <option value="ALL">Semua Role</option>
            {#each rosterRoles as r (r.roleId)}
              <option value={r.roleId}>{r.label}</option>
            {/each}
          </select>
        </div>

        <div class="sm:col-span-3">
          <label class="label-field" for="wh-search">Cari Pegawai</label>
          <input
            id="wh-search"
            type="search"
            class="input-field"
            placeholder="Ketik nama pegawai..."
            bind:value={searchQuery}
          />
        </div>

        <div class="sm:col-span-2">
          <label class="label-field" for="wh-sort">Urutkan</label>
          <select id="wh-sort" class="input-field" bind:value={sortMode}>
            <option value="hours_desc">Jam Efektif ↓</option>
            <option value="name_asc">Nama A–Z</option>
          </select>
        </div>
      {/if}
    </div>
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">
      Memuat data jam kerja {periodTitle}...
    </div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700 bg-rose-50">{loadError}</div>
  {:else}
    <!-- Kartu Ringkasan Total -->
    <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
      <div class="card p-3.5">
        <div class="text-[11px] font-semibold uppercase text-slate-500">Pegawai Terjadwal</div>
        <div class="text-2xl font-bold text-slate-800 mt-1">{displayTotals.employeeCount}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">
          {roleFilter === 'ALL' ? 'Lintas semua role' : rosterRoles.find((r) => r.roleId === roleFilter)?.label || roleFilter}
        </div>
      </div>
      <div class="card p-3.5">
        <div class="text-[11px] font-semibold uppercase text-slate-500">Total Shift</div>
        <div class="text-2xl font-bold text-slate-800 mt-1">{displayTotals.totalShifts}</div>
        <div class="text-[11px] text-slate-500 mt-0.5 truncate">{periodTitle}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-[11px] font-semibold uppercase text-slate-500">Jam Kerja</div>
        <div class="text-2xl font-bold text-indigo-700 mt-1">{formatHoursID(displayTotals.grossHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Sebelum istirahat</div>
      </div>
      <div class="card p-3.5">
        <div class="text-[11px] font-semibold uppercase text-slate-500">Istirahat</div>
        <div class="text-2xl font-bold text-amber-600 mt-1">{formatHoursID(displayTotals.breakHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Pengurang jam kerja</div>
      </div>
      <div class="card p-3.5 col-span-2 lg:col-span-1">
        <div class="text-[11px] font-semibold uppercase text-slate-500">Jam Efektif</div>
        <div class="text-2xl font-bold text-teal-700 mt-1">{formatHoursID(displayTotals.effectiveHours)}</div>
        <div class="text-[11px] text-slate-500 mt-0.5">Jam Kerja − Istirahat</div>
      </div>
    </div>

    <!-- Ringkasan per Role (ketika Semua Role dipilih) -->
    {#if canSeeAll && roleFilter === 'ALL' && aggregated.roleSummary.length > 0}
      <div class="card p-4 space-y-2.5">
        <h4 class="text-xs font-bold uppercase tracking-wide text-slate-600">
          Ringkasan per Role — {periodTitle}
        </h4>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {#each aggregated.roleSummary as rs (rs.roleId)}
            <button
              type="button"
              onclick={() => (roleFilter = rs.roleId)}
              class="text-left rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-teal-50/60 hover:border-teal-300 p-3 transition-colors touch-manipulation"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-800">{rs.label}</span>
                <span class="badge-slate">{rs.employeeCount} org</span>
              </div>
              <div class="flex items-center justify-between gap-2 mt-1.5 text-[11px]">
                <span class="text-slate-600">{rs.totalShifts} shift</span>
                <span class="font-bold text-teal-700">{formatHoursID(rs.effectiveHours)} efektif</span>
              </div>
            </button>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Daftar Jam Kerja Pegawai -->
    <div class="card p-4 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="text-sm font-bold text-slate-800">
          Rincian per Pegawai — {periodTitle}
        </h3>
        <span class="badge-slate">{filteredPeople.length} pegawai</span>
      </div>

      {#if filteredPeople.length === 0}
        <div class="py-6 text-center text-sm text-slate-500">
          Belum ada data jadwal jaga pada periode dan filter ini.
        </div>
      {:else}
        <!-- Card List Mobile -->
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each pagedPeople as p (p.uid)}
            <div class="px-2 py-3 space-y-1.5">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-sm font-bold text-slate-800 truncate">{p.name}</div>
                  <div class="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-1">
                    {#each p.roles as rId (rId)}
                      <span class="badge-slate">{p.byRole[rId]?.label || rId}</span>
                    {/each}
                  </div>
                </div>
                <span class="badge-green shrink-0">{p.totalShifts} shift</span>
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
                <th class="py-2 px-2 text-left">Nama Pegawai</th>
                <th class="py-2 px-2 text-left">Role</th>
                <th class="py-2 px-2 text-center">Total Shift</th>
                <th class="py-2 px-2 text-right">Jam Kerja</th>
                <th class="py-2 px-2 text-right">Istirahat</th>
                <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
              </tr>
            </thead>
            <tbody>
              {#each pagedPeople as p (p.uid)}
                <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                  <td class="py-2 px-2 font-semibold text-slate-800">{p.name}</td>
                  <td class="py-2 px-2">
                    <div class="flex flex-wrap gap-1">
                      {#each p.roles as rId (rId)}
                        <span class="badge-slate">{p.byRole[rId]?.label || rId}</span>
                      {/each}
                    </div>
                  </td>
                  <td class="py-2 px-2 text-center font-semibold">{p.totalShifts}</td>
                  <td class="py-2 px-2 text-right text-indigo-700 font-medium">{formatHoursID(p.grossHours)}</td>
                  <td class="py-2 px-2 text-right text-amber-700">{formatHoursID(p.breakHours)}</td>
                  <td class="py-2 px-2 text-right text-teal-800 font-bold">{formatHoursID(p.effectiveHours)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>

        <!-- Paginasi Mobile-First -->
        {#if filteredPeople.length > pageSize}
          <div class="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600 no-print">
            <div class="flex flex-wrap items-center gap-2">
              <span>
                Menampilkan <strong>{pageStartIdx + 1}–{Math.min(pageStartIdx + pageSize, filteredPeople.length)}</strong>
                dari <strong>{filteredPeople.length}</strong> pegawai
              </span>
              <select
                aria-label="Jumlah pegawai per halaman"
                class="input-field py-1.5 sm:py-1 text-xs w-auto"
                bind:value={pageSize}
              >
                <option value={25}>25 / hal</option>
                <option value={50}>50 / hal</option>
                <option value={100}>100 / hal</option>
              </select>
            </div>
            <div class="flex items-center gap-2 w-full sm:w-auto">
              <button
                type="button"
                disabled={safePage <= 1}
                onclick={() => (currentPage = safePage - 1)}
                class="btn-secondary touch-manipulation flex-1 sm:flex-none py-2.5 sm:py-1.5 px-3 text-xs disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <span class="whitespace-nowrap px-1 font-semibold text-slate-700">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onclick={() => (currentPage = safePage + 1)}
                class="btn-secondary touch-manipulation flex-1 sm:flex-none py-2.5 sm:py-1.5 px-3 text-xs disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        {/if}
      {/if}
    </div>

    <!-- Rincian Bulanan untuk Semesteran / Tahunan -->
    {#if periodType === 'semester' || periodType === 'yearly'}
      <div class="card p-4 space-y-3">
        <h3 class="text-sm font-bold text-slate-800">
          Rincian per Bulan — {periodTitle}
        </h3>
        <div class="md:hidden divide-y divide-slate-100 -mx-1">
          {#each visibleMonths as mb (mb.month)}
            <div class="px-2 py-2.5 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-800">{getMonthNameID(mb.month)}</span>
                <span class="text-xs font-semibold text-slate-600">{mb.totalShifts} shift</span>
              </div>
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="text-indigo-700">Kerja: <strong>{formatHoursID(mb.grossHours)}</strong></span>
                <span class="text-amber-700">Istirahat: <strong>{formatHoursID(mb.breakHours)}</strong></span>
                <span class="text-teal-800 font-bold">Efektif: {formatHoursID(mb.effectiveHours)}</span>
              </div>
            </div>
          {/each}
        </div>
        <div class="hidden md:block overflow-x-auto">
          <table class="w-full text-xs sm:text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Bulan</th>
                <th class="py-2 px-2 text-center">Total Shift</th>
                <th class="py-2 px-2 text-right">Jam Kerja</th>
                <th class="py-2 px-2 text-right">Istirahat</th>
                <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
              </tr>
            </thead>
            <tbody>
              {#each visibleMonths as mb (mb.month)}
                <tr class="border-b border-slate-100">
                  <td class="py-2 px-2 font-medium text-slate-800">{getMonthNameID(mb.month)}</td>
                  <td class="py-2 px-2 text-center font-semibold">{mb.totalShifts}</td>
                  <td class="py-2 px-2 text-right text-indigo-700">{formatHoursID(mb.grossHours)}</td>
                  <td class="py-2 px-2 text-right text-amber-700">{formatHoursID(mb.breakHours)}</td>
                  <td class="py-2 px-2 text-right font-bold text-teal-800">{formatHoursID(mb.effectiveHours)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>
    {/if}
  {/if}
</div>
