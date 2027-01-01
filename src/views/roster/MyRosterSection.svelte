<script>
  import { untrack } from 'svelte';
  import CleanerPlacementPickerModal from '../../components/CleanerPlacementPickerModal.svelte';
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
    deleteCleanerPlacement,
    getCleanerPlacementsForUserDate,
    getLatestCleanerPlacement,
    getPlacementStatusMeta,
    proposeCleanerPlacement
  } from '../../services/cleanerPlacementService.js';
  import { queryCleanerReports } from '../../services/cleanerReportService.js';
  import {
    getMonthlyRosters,
    getUserShiftConfirmation,
    normalizeShiftSlots,
    saveRosterAttendanceConfirmation
  } from '../../services/rosterService.js';
  import { listSwapRequests } from '../../services/shiftSwapService.js';
  import { attendanceConfirmationDialog, confirmDialog } from '../../utils/dialog.js';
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
      const activeRole = appState.currentUser?.role;
      if (activeRole && roles.some((r) => r.roleId === activeRole)) return activeRole;
      return roles[0]?.roleId || appState.currentUser?.role || 'cleaner';
    })
  );

  // Ikuti role aktif global (pemilih "Role" di header)
  $effect(() => {
    const globalRole = currentUser?.role;
    if (globalRole && myRoles.some((r) => r.roleId === globalRole)) {
      untrack(() => {
        activeRoleId = globalRole;
      });
    }
  });
  let year = $state(initY);
  let month = $state(initM);
  let onlyScheduled = $state(false);
  let subTab = $state('schedule'); // 'schedule' | 'swap'

  let SwapInboxSectionComp = $state(null);
  let SwapRequestDialogComp = $state(null);
  let LeaveSectionComp = $state(null);
  let swapModalOpen = $state(false);
  let swapInitialSlot = $state(null);
  let swapRefreshTrigger = $state(0);
  let swapPendingCount = $state(0);

  $effect(() => {
    if (subTab === 'swap' && !SwapInboxSectionComp) {
      import('./SwapInboxSection.svelte').then((mod) => {
        SwapInboxSectionComp = mod.default;
      });
    }
    if (subTab === 'leave' && !LeaveSectionComp) {
      import('./LeaveSection.svelte').then((mod) => {
        LeaveSectionComp = mod.default;
      });
    }
  });

  async function refreshMySwapPendingCount() {
    if (!currentUser?.uid) {
      swapPendingCount = 0;
      return;
    }
    try {
      const list = await listSwapRequests({
        roleId: activeRoleId,
        uid: currentUser.uid,
        todayISO
      });
      swapPendingCount = (list || []).filter(
        (sw) => sw.effectiveStatus === 'pending_peer' && sw.peer?.uid === currentUser.uid
      ).length;
    } catch {
      swapPendingCount = 0;
    }
  }

  async function openSwapDialog(initialSlot = null) {
    if (!SwapRequestDialogComp) {
      const mod = await import('./SwapRequestDialog.svelte');
      SwapRequestDialogComp = mod.default;
    }
    swapInitialSlot = initialSlot;
    swapModalOpen = true;
  }

  let loading = $state(true);
  let loadError = $state('');
  let myRosterMap = $state({});
  let myShiftsCfg = $state(DEFAULT_ROLE_SHIFT_LIST);
  let myRoleTasks = $state([]);
  let myTodayPlansByShift = $state({});
  let todayCleanerPlacements = $state([]);
  let todayCleanerReports = $state([]);
  let latestCleanerPlacement = $state(null);

  // Modal ajukan penempatan harian cleaner
  let placementModalOpen = $state(false);
  let placementModalShift = $state('P');
  let placementModalSaving = $state(false);

  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));
  let myRoleMeta = $derived(getRosterRoleMeta(activeRoleId, allRosterRoles));

  async function loadTodayCleanerPlacementData() {
    if (!currentUser?.uid || activeRoleId !== 'cleaner') {
      todayCleanerPlacements = [];
      todayCleanerReports = [];
      latestCleanerPlacement = null;
      return;
    }
    const [yStr, mStr] = todayISO.split('-');
    const [placements, latest, monthReports] = await Promise.all([
      getCleanerPlacementsForUserDate(todayISO, currentUser.uid).catch(() => []),
      getLatestCleanerPlacement(currentUser.uid, todayISO).catch(() => null),
      queryCleanerReports({
        year: Number(yStr),
        month: Number(mStr),
        uid: currentUser.uid
      }).catch(() => [])
    ]);
    todayCleanerPlacements = placements || [];
    latestCleanerPlacement = latest || null;
    todayCleanerReports = (monthReports || []).filter((r) => r.date === todayISO);
  }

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
        }).catch(() => ({})),
        loadTodayCleanerPlacementData()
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
    untrack(() => {
      loadMyRoster();
      refreshMySwapPendingCount();
    });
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
        const matchedSlot = slots.find((s) => s.uid === currentUser?.uid);
        if (matchedSlot) {
          const dur = computeShiftDurations(sh);
          const confirmation = getUserShiftConfirmation(docData, sh.code, currentUser?.uid);
          matchedShifts.push({ ...sh, idx: i, dur, confirmation, swappedFrom: matchedSlot.swappedFrom || null });
        }
      }

      if (docData?.shifts && typeof docData.shifts === 'object') {
        const knownCodes = new Set(myShiftsCfg.map((s) => s.code));
        for (const [code, rawSlot] of Object.entries(docData.shifts)) {
          if (knownCodes.has(code)) continue;
          const slots = normalizeShiftSlots(rawSlot);
          const matchedSlot = slots.find((s) => s.uid === currentUser?.uid);
          if (matchedSlot) {
            const fallbackShift = { code, label: `Shift ${code}`, start: '-', end: '-', breakMinutes: 0 };
            const confirmation = getUserShiftConfirmation(docData, code, currentUser?.uid);
            matchedShifts.push({
              ...fallbackShift,
              idx: matchedShifts.length,
              dur: { grossHours: 0, effectiveHours: 0 },
              confirmation,
              swappedFrom: matchedSlot.swappedFrom || null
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

  function openCleanerShortcut(mode, unitId = '', shiftCode = '') {
    const defaultShiftCode =
      shiftCode ||
      computedSchedule.confirmedTodayShifts[0]?.code ||
      computedSchedule.todayRow?.shifts[0]?.code ||
      'P';
    appState.cleanerDraftContext = {
      mode,
      date: todayISO,
      shiftCode: defaultShiftCode,
      ...(unitId ? { unitId } : {})
    };
    callbacks.onNavigate('cleaner_form');
  }

  let defaultTodayCleanerShift = $derived(
    computedSchedule.confirmedTodayShifts[0]?.code ||
      computedSchedule.todayRow?.shifts[0]?.code ||
      myShiftsCfg[0]?.code ||
      'P'
  );

  let activeTodayPlacement = $derived.by(() => {
    const byShift = todayCleanerPlacements.find(
      (p) => String(p.shiftCode || '').toUpperCase() === String(defaultTodayCleanerShift).toUpperCase()
    );
    return byShift || todayCleanerPlacements[0] || null;
  });

  let activeTodayPlacementMeta = $derived(
    activeTodayPlacement ? getPlacementStatusMeta(activeTodayPlacement.status) : null
  );

  let lastCleanerUnitIds = $derived(
    Array.isArray(latestCleanerPlacement?.unitIds) && latestCleanerPlacement.unitIds.length > 0
      ? latestCleanerPlacement.unitIds
      : Array.isArray(currentUser?.units)
        ? currentUser.units
        : []
  );

  function getTodayReportForUnit(unitId, shiftCode) {
    return (
      todayCleanerReports.find(
        (r) =>
          r.unitId === unitId &&
          String(r.shiftCode || '').toUpperCase() === String(shiftCode || '').toUpperCase()
      ) || null
    );
  }

  function placementReportBadge(unitId, shiftCode) {
    const rep = getTodayReportForUnit(unitId, shiftCode);
    if (!rep) return { text: 'Belum Dicek', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    if (rep.status === 'approved') return { text: 'Disetujui ✓', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    if (rep.status === 'submitted') return { text: 'Terkirim ✓', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    if (rep.status === 'revision') return { text: 'Revisi', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
    return { text: 'Draft', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  }

  function openPlacementModal() {
    placementModalShift = activeTodayPlacement?.shiftCode || defaultTodayCleanerShift || 'P';
    placementModalOpen = true;
  }

  async function handleSaveMyPlacement({ unitIds, note }) {
    placementModalSaving = true;
    try {
      const shiftMeta = myShiftsCfg.find((s) => s.code === placementModalShift);
      const saved = await proposeCleanerPlacement(
        {
          date: todayISO,
          shiftCode: placementModalShift,
          shiftLabel: shiftMeta ? `${shiftMeta.label} (${shiftMeta.code})` : `Shift ${placementModalShift}`,
          unitIds,
          allUnits: activeUnits,
          note
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'PROPOSE_CLEANER_PLACEMENT',
          target: saved.placementId,
          detail: `Mengajukan penempatan hari ini (${unitIds.length} ruangan, shift ${placementModalShift})`
        },
        currentUser
      );
      placementModalOpen = false;
      await loadTodayCleanerPlacementData();
      callbacks.onToast(
        'Penempatan hari ini diajukan! Anda tetap bisa langsung mengisi checklist di ruangan tersebut.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengajukan penempatan.', 'error');
    } finally {
      placementModalSaving = false;
    }
  }

  async function handleCancelMyPlacement() {
    if (!activeTodayPlacement) return;
    const ok = await confirmDialog({
      title: 'Batalkan Pengajuan Penempatan?',
      text: 'Pengajuan penempatan hari ini akan dihapus.',
      confirmText: 'Ya, Batalkan',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteCleanerPlacement(activeTodayPlacement.placementId);
      await loadTodayCleanerPlacementData();
      callbacks.onToast('Pengajuan penempatan dibatalkan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal membatalkan pengajuan.', 'error');
    }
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

    <!-- Sub-tab Jadwal Saya & Tukar Jadwal -->
    <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pt-2 border-t border-slate-100 -mx-1 px-1">
      <button
        type="button"
        onclick={() => (subTab = 'schedule')}
        class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors {subTab === 'schedule'
          ? 'bg-teal-700 text-white shadow-sm'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
      >
        Jadwal Saya
      </button>
      <button
        type="button"
        onclick={() => (subTab = 'swap')}
        class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 {subTab === 'swap'
          ? 'bg-teal-700 text-white shadow-sm'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
      >
        <span>⇄ Tukar Jadwal</span>
        {#if swapPendingCount > 0}
          <span
            class="inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold {subTab === 'swap'
              ? 'bg-white text-teal-700'
              : 'bg-rose-600 text-white'}"
          >
            {swapPendingCount}
          </span>
        {/if}
      </button>
      <button
        type="button"
        onclick={() => (subTab = 'leave')}
        class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors inline-flex items-center gap-1.5 {subTab === 'leave'
          ? 'bg-teal-700 text-white shadow-sm'
          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
      >
        <span>Cuti</span>
      </button>
    </div>
  </div>

  {#if subTab === 'leave'}
    {#if LeaveSectionComp}
      <LeaveSectionComp
        {currentUser}
        roleId={activeRoleId}
        users={appState.users || []}
        units={appState.units || []}
        holidays={appState.holidays || []}
        personalOnly={true}
        onLeaveUpdated={() => loadMyRoster()}
        {callbacks}
      />
    {:else}
      <div class="card p-6 text-center text-sm text-slate-500">Memuat modul Pengajuan Cuti...</div>
    {/if}
  {:else if subTab === 'swap'}
    {#if SwapInboxSectionComp}
      <SwapInboxSectionComp
        {currentUser}
        roleId={activeRoleId}
        roleLabel={myRoleMeta.label}
        personalOnly={true}
        canCreate={true}
        refreshTrigger={swapRefreshTrigger}
        onOpenRequestModal={(slot) => openSwapDialog(slot)}
        onSwapApproved={() => loadMyRoster()}
        onPendingCountChange={(c) => (swapPendingCount = c)}
        onToast={callbacks.onToast}
      />
    {:else}
      <div class="card p-8 text-center text-sm text-slate-500">Memuat modul Tukar Jadwal...</div>
    {/if}
  {:else if loading}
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

        <!-- Penempatan Saya Hari Ini & Shortcut Laporan Cleaner -->
        {#if activeRoleId === 'cleaner'}
          <div class="card p-3.5 sm:p-4 border-2 border-teal-500 bg-teal-50/30 space-y-3 no-print">
            <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
              <div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="badge-green text-[11px]">Penempatan Saya Hari Ini</span>
                  <span class="text-xs text-slate-600">{formatDateID(todayISO)}</span>
                  {#if activeTodayPlacementMeta}
                    <span class="inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold {activeTodayPlacementMeta.badgeClass}">
                      {activeTodayPlacementMeta.label}
                    </span>
                  {/if}
                </div>
                <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
                  Ruangan Tugas Harian &amp; Checklist Kebersihan
                </h3>
                {#if !activeTodayPlacement}
                  <p class="text-xs text-slate-600 mt-0.5">
                    Belum ada penempatan hari ini. Pilih beberapa ruangan yang Anda kerjakan hari ini — Anda tetap dapat langsung mengisi checklist meskipun masih menunggu persetujuan.
                  </p>
                {:else if activeTodayPlacement.status === 'proposed'}
                  <p class="text-xs text-amber-800 mt-0.5">
                    Menunggu persetujuan Manajemen/Supervisor. <strong>Anda tetap bisa langsung mengisi checklist</strong> pada ruangan di bawah ini.
                  </p>
                {:else if activeTodayPlacement.status === 'rejected'}
                  <p class="text-xs text-rose-700 mt-0.5">
                    Pengajuan ditolak{activeTodayPlacement.reviewNote ? `: "${activeTodayPlacement.reviewNote}"` : ''}. Silakan ajukan ulang ruangan yang sesuai.
                  </p>
                {:else}
                  <p class="text-xs text-slate-600 mt-0.5">
                    Ketuk salah satu ruangan tugas di bawah ini untuk langsung mengisi checklist kebersihan.
                  </p>
                {/if}
              </div>

              <div class="flex flex-col sm:flex-row gap-2 shrink-0 w-full sm:w-auto">
                {#if !activeTodayPlacement}
                  <button
                    type="button"
                    onclick={openPlacementModal}
                    class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold"
                  >
                    + Ajukan Penempatan Saya Hari Ini
                  </button>
                {:else if activeTodayPlacement.status !== 'approved'}
                  <button
                    type="button"
                    onclick={openPlacementModal}
                    class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold"
                  >
                    {activeTodayPlacement.status === 'assigned'
                      ? '+ Ajukan Tambahan Ruangan'
                      : activeTodayPlacement.status === 'rejected'
                        ? 'Ajukan Ulang Penempatan'
                        : 'Ubah Pilihan Ruangan'}
                  </button>
                  {#if activeTodayPlacement.status === 'proposed' && activeTodayPlacement.source === 'cleaner_proposed'}
                    <button
                      type="button"
                      onclick={handleCancelMyPlacement}
                      class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-3 text-xs font-semibold text-rose-700 border-rose-300"
                    >
                      Batalkan
                    </button>
                  {/if}
                {/if}
                <button
                  type="button"
                  onclick={() => openCleanerShortcut('issue')}
                  class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-3.5 text-xs font-semibold text-rose-700 border-rose-300"
                >
                  🔧 Lapor Kerusakan
                </button>
              </div>
            </div>

            {#if activeTodayPlacement && (activeTodayPlacement.units || []).length > 0}
              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                {#each activeTodayPlacement.units as u (u.unitId)}
                  <button
                    type="button"
                    onclick={() => openCleanerShortcut('checklist', u.unitId, activeTodayPlacement.shiftCode)}
                    class="flex items-center justify-between gap-2 rounded-xl bg-white hover:bg-teal-50/70 border border-teal-200 px-3 py-2.5 text-left transition-colors touch-manipulation"
                  >
                    <div class="min-w-0">
                      <div class="text-xs sm:text-sm font-bold text-slate-800 truncate">
                        {u.unitName}
                      </div>
                      <div class="text-[10px] text-slate-500">
                        {u.addedBy === 'cleaner' && (activeTodayPlacement.baseAssignedUnitIds || []).length > 0
                          ? 'Tambahan / Backup • Ketuk untuk checklist'
                          : 'Ketuk untuk mulai checklist →'}
                      </div>
                    </div>
                    <span class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold {placementReportBadge(u.unitId, activeTodayPlacement.shiftCode).cls}">
                      {placementReportBadge(u.unitId, activeTodayPlacement.shiftCode).text}
                    </span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          <CleanerPlacementPickerModal
            bind:open={placementModalOpen}
            title={activeTodayPlacement?.status === 'assigned'
              ? 'Ajukan Tambahan Ruangan (Backup)'
              : 'Penempatan Saya Hari Ini'}
            subtitle={`${formatDateID(todayISO)} • Shift ${placementModalShift}`}
            units={activeUnits}
            initialSelectedIds={activeTodayPlacement?.unitIds || []}
            lockedUnitIds={activeTodayPlacement?.baseAssignedUnitIds || []}
            initialNote={activeTodayPlacement?.note || ''}
            confirmLabel={activeTodayPlacement?.status === 'assigned'
              ? 'Ajukan Tambahan Ruangan'
              : 'Ajukan Penempatan Hari Ini'}
            showUseLastButton={!activeTodayPlacement && lastCleanerUnitIds.length > 0}
            lastUnitIds={lastCleanerUnitIds}
            saving={placementModalSaving}
            onSave={handleSaveMyPlacement}
          />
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
                        <div class="flex flex-wrap items-center justify-between gap-1.5">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="{getShiftBadgeClass(sh.code, sh.idx)} font-semibold text-xs">{sh.label}</span>
                            <span class="text-xs text-slate-600 font-mono">{sh.start}–{sh.end}</span>
                            {#if sh.swappedFrom}
                              <span
                                title={`Hasil tukar dari ${sh.swappedFrom.name || '-'}`}
                                class="inline-flex items-center rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 px-2 py-0.5 text-[10px] font-semibold"
                              >
                                ⇄ Tukar
                              </span>
                            {/if}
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
                          </div>
                          {#if row.iso > todayISO && sh.confirmation?.status !== 'confirmed'}
                            <button
                              type="button"
                              onclick={() => openSwapDialog({ date: row.iso, shiftCode: sh.code })}
                              class="btn-secondary text-[11px] px-2.5 py-1.5 touch-manipulation no-print"
                            >
                              ⇄ Tukar
                            </button>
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
                              {#if sh.swappedFrom}
                                <span
                                  title={`Hasil tukar dari ${sh.swappedFrom.name || '-'}`}
                                  class="inline-flex items-center rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 px-2 py-0.5 text-[10px] font-semibold"
                                >
                                  ⇄ Tukar
                                </span>
                              {/if}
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
                              {#if row.iso > todayISO && sh.confirmation?.status !== 'confirmed'}
                                <button
                                  type="button"
                                  onclick={() => openSwapDialog({ date: row.iso, shiftCode: sh.code })}
                                  class="btn-secondary text-[11px] px-2.5 py-1 touch-manipulation no-print"
                                >
                                  ⇄ Tukar
                                </button>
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

  {#if SwapRequestDialogComp}
    <SwapRequestDialogComp
      bind:open={swapModalOpen}
      {currentUser}
      roleId={activeRoleId}
      roleLabel={myRoleMeta.label}
      users={appState.users || []}
      activeShifts={myShiftsCfg}
      initialSlot={swapInitialSlot}
      {year}
      {month}
      onSubmitted={() => {
        swapRefreshTrigger += 1;
        refreshMySwapPendingCount();
      }}
      onToast={callbacks.onToast}
    />
  {/if}
</div>
