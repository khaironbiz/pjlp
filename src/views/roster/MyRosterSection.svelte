<script>
  import { untrack } from 'svelte';
  import {
    getDailyActivityPlansForUserDate,
    getRoleTasks
  } from '../../services/activityService.js';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    computeShiftDurations,
    formatHoursID,
    getRoleShiftSchedules,
    getShiftsForRole,
    recordAuditLog
  } from '../../services/adminService.js';
  import {
    getMonthlyRosters,
    getUserShiftConfirmation,
    normalizeShiftSlots,
    saveRosterAttendanceConfirmation
  } from '../../services/rosterService.js';
  import { attendanceConfirmationDialog } from '../../utils/dialog.js';
  import {
    MONTH_NAMES_ID,
    formatDateID,
    getMonthNameID,
    getTodayISO
  } from '../../utils/format.js';
  import DailyPlanView from '../DailyPlanView.svelte';
  import {
    formatConfirmationTime,
    getDaysInMonth,
    getDynamicRosterRoles,
    getRosterRoleMeta,
    getShiftBadgeClass,
    getUserRosterRoles
  } from './rosterHelpers.js';

  let { state: appState, callbacks } = $props();

  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);
  const years = [initY - 1, initY, initY + 1, initY + 2];

  let currentUser = $derived(appState.currentUser);
  let allRosterRoles = $derived(getDynamicRosterRoles());
  let myRoles = $derived(getUserRosterRoles(currentUser, allRosterRoles));

  let activeRoleId = $state(
    untrack(() => {
      const roles = getUserRosterRoles(appState.currentUser, getDynamicRosterRoles());
      return roles[0]?.roleId || appState.currentUser?.role || 'cleaner';
    })
  );
  let year = $state(initY);
  let month = $state(initM);
  let onlyScheduled = $state(false);

  let loading = $state(true);
  let loadError = $state('');
  let myRosterMap = $state({});
  let myShiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let myRoleTasks = $state([]);
  let myTodayPlansByShift = $state({});

  let myRoleMeta = $derived(getRosterRoleMeta(activeRoleId, allRosterRoles));

  async function loadMyRoster() {
    if (!currentUser?.uid) return;
    loading = true;
    loadError = '';
    try {
      const [allScheds, monthMap, roleTasks, todayPlans] = await Promise.all([
        getRoleShiftSchedules(),
        getMonthlyRosters(year, month, activeRoleId),
        getRoleTasks(activeRoleId).catch(() => []),
        getDailyActivityPlansForUserDate({
          date: todayISO,
          roleId: activeRoleId,
          uid: currentUser.uid
        }).catch(() => ({}))
      ]);
      myShiftsCfg = getShiftsForRole(activeRoleId, allScheds);
      myRosterMap = monthMap || {};
      myRoleTasks = roleTasks || [];
      myTodayPlansByShift = todayPlans || {};
    } catch (err) {
      loadError = err?.message || 'Gagal memuat My Roster.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void activeRoleId;
    void year;
    void month;
    untrack(() => loadMyRoster());
  });

  let computedSchedule = $derived.by(() => {
    const days = getDaysInMonth(year, month);
    let totalScheduledDays = 0;
    let totalShifts = 0;
    let totalGrossHours = 0;
    let totalEffectiveHours = 0;

    const dayRows = days.map((d) => {
      const docData = myRosterMap[d.iso];
      const matchedShifts = [];

      for (let i = 0; i < myShiftsCfg.length; i += 1) {
        const sh = myShiftsCfg[i];
        const slots = normalizeShiftSlots(docData?.shifts?.[sh.code]);
        if (slots.some((s) => s.uid === currentUser?.uid)) {
          const dur = computeShiftDurations(sh);
          const confirmation = getUserShiftConfirmation(docData, sh.code, currentUser?.uid);
          matchedShifts.push({ ...sh, idx: i, dur, confirmation });
        }
      }

      if (docData?.shifts && typeof docData.shifts === 'object') {
        const knownCodes = new Set(myShiftsCfg.map((s) => s.code));
        for (const [code, rawSlot] of Object.entries(docData.shifts)) {
          if (knownCodes.has(code)) continue;
          const slots = normalizeShiftSlots(rawSlot);
          if (slots.some((s) => s.uid === currentUser?.uid)) {
            const fallbackShift = { code, label: `Shift ${code}`, start: '-', end: '-', breakMinutes: 0 };
            const confirmation = getUserShiftConfirmation(docData, code, currentUser?.uid);
            matchedShifts.push({
              ...fallbackShift,
              idx: matchedShifts.length,
              dur: { grossHours: 0, effectiveHours: 0 },
              confirmation
            });
          }
        }
      }

      if (matchedShifts.length > 0) {
        totalScheduledDays += 1;
        totalShifts += matchedShifts.length;
        for (const ms of matchedShifts) {
          totalGrossHours += ms.dur.grossHours || 0;
          totalEffectiveHours += ms.dur.effectiveHours || 0;
        }
      }

      return {
        ...d,
        shifts: matchedShifts,
        note: docData?.note || ''
      };
    });

    const todayRow = dayRows.find((r) => r.iso === todayISO) || null;
    const visibleRows = onlyScheduled ? dayRows.filter((r) => r.shifts.length > 0) : dayRows;
    const confirmedTodayShifts = todayRow
      ? todayRow.shifts.filter((s) => s.confirmation?.status === 'confirmed')
      : [];

    return {
      totalScheduledDays,
      totalShifts,
      totalGrossHours,
      totalEffectiveHours,
      todayRow,
      visibleRows,
      confirmedTodayShifts
    };
  });

  async function handleConfirmShift(sh) {
    const result = await attendanceConfirmationDialog({
      dateLabel: formatDateID(todayISO),
      roleLabel: myRoleMeta.label,
      shiftLabel: sh.label || sh.code,
      startTime: sh.start || '-',
      endTime: sh.end || '-'
    });
    if (result.action !== 'confirmed' && result.action !== 'declined') return;
    try {
      const updated = await saveRosterAttendanceConfirmation(
        {
          date: todayISO,
          roleId: activeRoleId,
          shiftCode: sh.code,
          status: result.action,
          reason: result.reason || ''
        },
        currentUser
      );
      myRosterMap = { ...myRosterMap, [todayISO]: updated };
      await recordAuditLog(
        {
          action: result.action === 'confirmed' ? 'roster_confirm_attend' : 'roster_confirm_decline',
          targetType: 'shift_roster',
          targetId: `${activeRoleId}__${todayISO}__${sh.code}`,
          detail:
            result.action === 'confirmed'
              ? `Konfirmasi hadir ${myRoleMeta.label} shift ${sh.label} (${sh.start}–${sh.end})`
              : `Konfirmasi tidak hadir ${myRoleMeta.label} shift ${sh.label}${result.reason ? ` — Alasan: ${result.reason}` : ''}`
        },
        currentUser
      );
      callbacks.onToast(
        result.action === 'confirmed'
          ? `Kehadiran shift ${sh.label} berhasil dikonfirmasi.`
          : `Status tidak hadir shift ${sh.label} telah dicatat.`,
        result.action === 'confirmed' ? 'success' : 'warning'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan konfirmasi kehadiran.', 'error');
    }
  }

  function openCleanerShortcut(mode) {
    const defaultShiftCode =
      computedSchedule.confirmedTodayShifts[0]?.code ||
      computedSchedule.todayRow?.shifts[0]?.code ||
      'P';
    appState.cleanerDraftContext = { mode, date: todayISO, shiftCode: defaultShiftCode };
    callbacks.onNavigate('cleaner_form');
  }
</script>

<div class="space-y-4">
  <!-- Header & Selector Bulan/Tahun (+ Pemilih Role jika Multi-Role) -->
  <div class="card p-4 space-y-3 no-print">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 class="text-base sm:text-lg font-bold text-slate-800">My Roster ({myRoleMeta.label})</h1>
        <p class="text-xs text-slate-500">Jadwal jaga pribadi Anda berdasarkan tanggal dan shift.</p>
      </div>
      <div class="grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-2 w-full sm:w-auto">
        <div>
          <label class="label-field" for="my-roster-month">Bulan</label>
          <select id="my-roster-month" class="input-field w-full sm:w-36" bind:value={month}>
            {#each MONTH_NAMES_ID as name, idx (idx)}
              <option value={idx + 1}>{name}</option>
            {/each}
          </select>
        </div>
        <div>
          <label class="label-field" for="my-roster-year">Tahun</label>
          <select id="my-roster-year" class="input-field w-full sm:w-28" bind:value={year}>
            {#each years as y (y)}
              <option value={y}>{y}</option>
            {/each}
          </select>
        </div>
      </div>
    </div>

    {#if myRoles.length > 1}
      <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pt-2 border-t border-slate-100 -mx-1 px-1">
        {#each myRoles as r (r.roleId)}
          <button
            type="button"
            onclick={() => (activeRoleId = r.roleId)}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs font-semibold transition-colors {activeRoleId === r.roleId
              ? 'bg-teal-700 text-white shadow-sm'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Jadwal {r.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat jadwal My Roster Anda...</div>
  {:else if loadError}
    <div class="card p-6 text-sm text-rose-700">{loadError}</div>
  {:else}
    <div class="space-y-4">
      <!-- Info Jam Jaga Role -->
      <div class="card p-3 bg-slate-50 border-slate-200 text-xs flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700 no-print">
        <span class="font-bold text-slate-800">Jam Jaga {myRoleMeta.label}:</span>
        {#each myShiftsCfg as s (s.code)}
          <span>
            <strong>{s.label}</strong> ({s.start}–{s.end}, efektif {formatHoursID(computeShiftDurations(s).effectiveHours)})
          </span>
        {/each}
      </div>

      <!-- Ringkasan My Roster -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="card p-3.5">
          <div class="text-xs font-semibold uppercase text-slate-500">Hari Jaga</div>
          <div class="text-2xl font-bold text-teal-700 mt-1">{computedSchedule.totalScheduledDays} hari</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold uppercase text-slate-500">Total Shift</div>
          <div class="text-2xl font-bold text-slate-800 mt-1">{computedSchedule.totalShifts} shift</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
          <div class="text-2xl font-bold text-slate-800 mt-1">{formatHoursID(computedSchedule.totalGrossHours)}</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold uppercase text-slate-500">Jam Kerja Efektif</div>
          <div class="text-2xl font-bold text-emerald-700 mt-1">{formatHoursID(computedSchedule.totalEffectiveHours)}</div>
        </div>
      </div>

      <!-- Jadwal Hari Ini -->
      {#if computedSchedule.todayRow}
        <div
          class="card p-3.5 sm:p-4 border-2 {computedSchedule.todayRow.shifts.length > 0
            ? 'border-teal-500 bg-teal-50/50'
            : 'border-slate-200 bg-slate-50/70'}"
        >
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div class="w-full">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div
                  class="text-xs font-bold uppercase tracking-wide {computedSchedule.todayRow.shifts.length > 0
                    ? 'text-teal-800'
                    : 'text-slate-500'}"
                >
                  Jadwal Hari Ini — {formatDateID(todayISO)} ({computedSchedule.todayRow.dayName})
                </div>
                {#if computedSchedule.todayRow.shifts.length >= 2}
                  <span class="badge-yellow font-bold">{computedSchedule.todayRow.shifts.length} Shift Hari Ini</span>
                {/if}
              </div>

              <div class="mt-2 flex flex-col sm:flex-row sm:flex-wrap gap-2">
                {#if computedSchedule.todayRow.shifts.length > 0}
                  {#each computedSchedule.todayRow.shifts as sh (sh.code)}
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-white/95 border border-teal-200 p-3 sm:px-3 sm:py-2 w-full sm:w-auto">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="{getShiftBadgeClass(sh.code, sh.idx)} text-xs px-2.5 py-0.5">
                          {sh.label} ({sh.start}–{sh.end})
                        </span>
                        {#if sh.confirmation?.status === 'confirmed'}
                          <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                            ✓ Hadir{formatConfirmationTime(sh.confirmation.confirmedAt) ? ` (${formatConfirmationTime(sh.confirmation.confirmedAt)})` : ''}
                          </span>
                        {:else if sh.confirmation?.status === 'declined'}
                          <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                            ✗ Tidak Hadir
                          </span>
                        {:else}
                          <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                            Belum Konfirmasi
                          </span>
                        {/if}
                        {#if sh.confirmation?.status === 'declined' && sh.confirmation?.reason}
                          <span class="text-xs text-rose-700 italic">"{sh.confirmation.reason}"</span>
                        {/if}
                      </div>
                      <button
                        type="button"
                        onclick={() => handleConfirmShift(sh)}
                        class="w-full sm:w-auto text-xs font-semibold px-3 py-2.5 sm:py-1.5 rounded-lg transition-colors touch-manipulation no-print {sh.confirmation?.status === 'confirmed'
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          : 'bg-teal-600 hover:bg-teal-700 text-white'}"
                      >
                        {sh.confirmation?.status ? 'Ubah Konfirmasi' : 'Konfirmasi Kehadiran'}
                      </button>
                    </div>
                  {/each}
                {:else}
                  <span class="text-sm font-medium text-slate-500">Tidak ada jadwal jaga hari ini (Libur).</span>
                {/if}
              </div>
            </div>
          </div>

          {#if computedSchedule.todayRow.shifts.length > 0 && computedSchedule.confirmedTodayShifts.length === 0}
            <div class="mt-2.5 text-xs text-slate-600 bg-white/80 border border-slate-200 rounded-lg px-3 py-2">
              Konfirmasi <strong>Hadir</strong> terlebih dahulu untuk membuka form <strong>Perencanaan Kegiatan Hari Ini</strong>.
            </div>
          {/if}
        </div>

        <!-- Shortcut Laporan Cleaner -->
        {#if activeRoleId === 'cleaner'}
          <div class="card p-3.5 sm:p-4 border-2 border-teal-500 bg-teal-50/30 space-y-2.5 no-print">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="badge-green text-[11px]">Input Laporan Cleaner</span>
                  <span class="text-xs text-slate-600">{formatDateID(todayISO)}</span>
                </div>
                <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
                  Checklist Kebersihan per Zona &amp; Lapor Kerusakan Fasilitas
                </h3>
                <p class="text-xs text-slate-600 mt-0.5">
                  Cek kondisi lantai, dinding, langit-langit, dan aroma per sub-ruangan tugas Anda atau laporkan kerusakan fasilitas.
                </p>
              </div>
              <div class="flex flex-col sm:flex-row gap-2 shrink-0">
                <button
                  type="button"
                  onclick={() => openCleanerShortcut('checklist')}
                  class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold"
                >
                  ✓ Isi Checklist Kebersihan
                </button>
                <button
                  type="button"
                  onclick={() => openCleanerShortcut('issue')}
                  class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold text-rose-700 border-rose-300"
                >
                  🔧 Lapor Kerusakan
                </button>
              </div>
            </div>
          </div>
        {/if}

        <!-- Embed Langsung DailyPlanView -->
        {#if computedSchedule.confirmedTodayShifts.length > 0}
          <DailyPlanView
            {currentUser}
            roleId={activeRoleId}
            roleLabel={myRoleMeta.label}
            dateISO={todayISO}
            confirmedShifts={computedSchedule.confirmedTodayShifts}
            roleTasks={myRoleTasks}
            existingPlansByShift={myTodayPlansByShift}
            onPlanSaved={(savedPlan) => {
              if (savedPlan?.shiftCode) {
                myTodayPlansByShift = { ...myTodayPlansByShift, [savedPlan.shiftCode]: savedPlan };
              }
            }}
            onToast={callbacks.onToast}
          />
        {/if}
      {/if}

      <!-- Daftar Jadwal Bulanan -->
      <div class="card p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 class="text-base font-bold text-slate-800">
              My Roster — {getMonthNameID(month)} {year}
            </h2>
            <p class="text-xs text-slate-500">
              {currentUser?.displayName || currentUser?.username} • Role: <span class="uppercase font-semibold">{myRoleMeta.label}</span>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 no-print">
            <label class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer touch-manipulation py-1">
              <input type="checkbox" class="rounded text-teal-600 w-4 h-4" bind:checked={onlyScheduled} />
              <span>Tampilkan hanya hari jaga</span>
            </label>
            <button
              type="button"
              onclick={() => window.print()}
              class="btn-secondary text-xs px-3 py-2 sm:py-1.5 touch-manipulation"
            >
              Cetak
            </button>
          </div>
        </div>

        {#if computedSchedule.visibleRows.length === 0}
          <div class="py-10 text-center text-sm text-slate-500">
            Belum ada jadwal jaga untuk Anda pada {getMonthNameID(month)} {year}.
          </div>
        {:else}
          <!-- Card Mobile -->
          <div class="sm:hidden divide-y divide-slate-100 -mx-1">
            {#each computedSchedule.visibleRows as row (row.iso)}
              <div
                class="px-2.5 py-3 space-y-1.5 {row.iso === todayISO
                  ? 'bg-teal-50/80 border-l-4 border-teal-500'
                  : row.isWeekend
                    ? 'bg-slate-50/70'
                    : 'bg-white'}"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="font-semibold text-sm text-slate-800 flex items-center gap-1.5">
                    <span>{formatDateID(row.iso)}</span>
                    {#if row.iso === todayISO}
                      <span class="badge-green text-[10px]">Hari Ini</span>
                    {/if}
                  </div>
                  <span class="text-xs {row.isWeekend ? 'text-rose-600 font-semibold' : 'text-slate-400'}">
                    {row.dayName}
                  </span>
                </div>
                <div>
                  {#if row.shifts.length === 0}
                    <span class="text-xs text-slate-400 italic">Libur / Tidak Terjadwal</span>
                  {:else}
                    <div class="flex flex-col gap-1.5">
                      {#each row.shifts as sh (sh.code)}
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="{getShiftBadgeClass(sh.code, sh.idx)} font-semibold text-xs">{sh.label}</span>
                          <span class="text-xs text-slate-600 font-mono">{sh.start}–{sh.end}</span>
                          {#if sh.confirmation?.status === 'confirmed'}
                            <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                              ✓ Hadir{formatConfirmationTime(sh.confirmation.confirmedAt) ? ` (${formatConfirmationTime(sh.confirmation.confirmedAt)})` : ''}
                            </span>
                          {:else if sh.confirmation?.status === 'declined'}
                            <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                              ✗ Tidak Hadir
                            </span>
                          {:else if row.iso === todayISO}
                            <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                              Belum Konfirmasi
                            </span>
                          {/if}
                          {#if sh.confirmation?.status === 'declined' && sh.confirmation?.reason}
                            <span class="text-[11px] text-rose-700 italic w-full">Alasan: {sh.confirmation.reason}</span>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>
                {#if row.note}
                  <div class="text-xs text-slate-500">Catatan: {row.note}</div>
                {/if}
              </div>
            {/each}
          </div>

          <!-- Tabel Desktop -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-xs sm:text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th class="py-2.5 px-3 text-left w-48">Tanggal</th>
                  <th class="py-2.5 px-3 text-left">Shift Jaga</th>
                  <th class="py-2.5 px-3 text-left">Catatan</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                {#each computedSchedule.visibleRows as row (row.iso)}
                  <tr
                    class="hover:bg-slate-50 {row.iso === todayISO
                      ? 'bg-teal-50/80'
                      : row.isWeekend
                        ? 'bg-slate-50/70'
                        : 'bg-white'}"
                  >
                    <td class="py-2.5 px-3 align-top whitespace-nowrap">
                      <div class="font-semibold text-slate-800 flex items-center gap-1.5">
                        <span>{formatDateID(row.iso)}</span>
                        {#if row.iso === todayISO}
                          <span class="badge-green text-[10px]">Hari Ini</span>
                        {/if}
                      </div>
                      <div class="text-[11px] {row.isWeekend ? 'text-rose-600 font-medium' : 'text-slate-400'}">
                        {row.dayName}
                      </div>
                    </td>
                    <td class="py-2.5 px-3 align-top">
                      {#if row.shifts.length === 0}
                        <span class="text-xs text-slate-400 italic">Libur / Tidak Terjadwal</span>
                      {:else}
                        <div class="flex flex-col gap-1.5">
                          {#each row.shifts as sh (sh.code)}
                            <div class="inline-flex flex-wrap items-center gap-2">
                              <span class="{getShiftBadgeClass(sh.code, sh.idx)} font-semibold">{sh.label}</span>
                              <span class="text-xs text-slate-600 font-mono">{sh.start} – {sh.end}</span>
                              {#if sh.confirmation?.status === 'confirmed'}
                                <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                                  ✓ Hadir{formatConfirmationTime(sh.confirmation.confirmedAt) ? ` (${formatConfirmationTime(sh.confirmation.confirmedAt)})` : ''}
                                </span>
                              {:else if sh.confirmation?.status === 'declined'}
                                <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                                  ✗ Tidak Hadir
                                </span>
                              {:else if row.iso === todayISO}
                                <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                                  Belum Konfirmasi
                                </span>
                              {/if}
                              {#if sh.confirmation?.status === 'declined' && sh.confirmation?.reason}
                                <span class="text-[11px] text-rose-700 italic">Alasan: {sh.confirmation.reason}</span>
                              {/if}
                            </div>
                          {/each}
                          {#if row.shifts.length >= 2}
                            <span class="text-[10px] font-bold text-amber-700 uppercase tracking-wide">
                              {row.shifts.length} Shift pada hari ini
                            </span>
                          {/if}
                        </div>
                      {/if}
                    </td>
                    <td class="py-2.5 px-3 align-top text-xs text-slate-600">
                      {#if row.note}
                        {row.note}
                      {:else}
                        <span class="text-slate-300">-</span>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>
