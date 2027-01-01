<script>
  import { untrack } from 'svelte';
  import {
    getDailyActivityPlansForUserDate,
    getRoleTasks
  } from '../../services/activityService.js';
  import {
    DEFAULT_SHIFT_SCHEDULES,
    getCurrentShiftForTime,
    getShiftsForRole,
    recordAuditLog
  } from '../../services/adminService.js';
  import {
    getRosterByDate,
    getUserScheduledShifts,
    getUserShiftConfirmation,
    saveRosterAttendanceConfirmation,
    saveShiftRoomAssignments
  } from '../../services/rosterService.js';
  import { attendanceConfirmationDialog } from '../../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';
  import DailyPlanView from '../DailyPlanView.svelte';
  import { formatConfirmationTime } from './rosterHelpers.js';

  let {
    currentUser,
    activeUnits = [],
    unitNamesMap = {},
    activeShifts = [],
    roleShiftSchedules = {},
    rosterMap = {},
    refreshTrigger = 0,
    onRosterDocUpdated = () => {},
    callbacks
  } = $props();

  const todayISO = getTodayISO();

  let dutyDate = $state(todayISO);
  let dutyShift = $state('');
  let dutyRosterDoc = $state(null);
  let selectedUnitIds = $state([]);
  let savingDuty = $state(false);

  let supTasks = $state([]);
  let supPlansByShift = $state({});

  function getLegacySupervisorScheduleMap() {
    const supShifts = getShiftsForRole('supervisor', roleShiftSchedules);
    const map = { ...DEFAULT_SHIFT_SCHEDULES };
    for (const s of supShifts) {
      map[s.code] = s;
    }
    return map;
  }

  let supShiftCodes = $derived(activeShifts.map((s) => s.code));
  let myShifts = $derived(getUserScheduledShifts(dutyRosterDoc, currentUser?.uid, supShiftCodes));
  let shiftLabelMap = $derived(Object.fromEntries(activeShifts.map((s) => [s.code, s.label])));
  let shiftDefMap = $derived(Object.fromEntries(activeShifts.map((s) => [s.code, s])));

  let activeShiftDef = $derived(
    shiftDefMap[dutyShift] || {
      code: dutyShift,
      label: shiftLabelMap[dutyShift] || dutyShift,
      start: '-',
      end: '-'
    }
  );
  let myConfirmation = $derived(
    dutyShift ? getUserShiftConfirmation(dutyRosterDoc, dutyShift, currentUser?.uid) : null
  );
  let shiftAssignments = $derived(dutyRosterDoc?.assignments?.[dutyShift] || {});
  let totalClaimedCount = $derived(Object.keys(shiftAssignments).length);

  async function loadDutyDoc(forceRemote = false) {
    try {
      const cached = !forceRemote ? rosterMap[dutyDate] : null;
      const doc = cached || (await getRosterByDate(dutyDate, 'supervisor'));
      dutyRosterDoc = doc || null;

      const shifts = getUserScheduledShifts(dutyRosterDoc, currentUser?.uid, supShiftCodes);
      if (shifts.length > 0 && !shifts.includes(dutyShift)) {
        const cur = getCurrentShiftForTime(getLegacySupervisorScheduleMap());
        dutyShift = shifts.includes(cur.shiftCode) ? cur.shiftCode : shifts[0];
      }
      syncSelectedUnitsFromDoc();
    } catch {
      dutyRosterDoc = null;
      selectedUnitIds = [];
    }
  }

  function syncSelectedUnitsFromDoc() {
    const assigns = dutyRosterDoc?.assignments?.[dutyShift] || {};
    selectedUnitIds = Object.entries(assigns)
      .filter(([, owner]) => owner?.uid === currentUser?.uid)
      .map(([uId]) => uId);
  }

  $effect(() => {
    void dutyDate;
    void refreshTrigger;
    untrack(() => loadDutyDoc(false));
  });

  $effect(() => {
    void dutyShift;
    untrack(() => syncSelectedUnitsFromDoc());
  });

  $effect(() => {
    if (myConfirmation?.status === 'confirmed' && currentUser?.uid) {
      const d = dutyDate;
      Promise.all([
        getRoleTasks('supervisor').catch(() => []),
        getDailyActivityPlansForUserDate({
          date: d,
          roleId: 'supervisor',
          uid: currentUser.uid
        }).catch(() => ({}))
      ]).then(([tasks, plans]) => {
        supTasks = tasks || [];
        supPlansByShift = plans || {};
      });
    }
  });

  function toggleUnit(unitId) {
    if (selectedUnitIds.includes(unitId)) {
      selectedUnitIds = selectedUnitIds.filter((id) => id !== unitId);
    } else {
      selectedUnitIds = [...selectedUnitIds, unitId];
    }
  }

  async function handleConfirmAttendance() {
    const result = await attendanceConfirmationDialog({
      dateLabel: formatDateID(dutyDate),
      roleLabel: 'Supervisor',
      shiftLabel: activeShiftDef.label,
      startTime: activeShiftDef.start,
      endTime: activeShiftDef.end
    });
    if (result.action !== 'confirmed' && result.action !== 'declined') return;
    try {
      const updated = await saveRosterAttendanceConfirmation(
        {
          date: dutyDate,
          roleId: 'supervisor',
          shiftCode: dutyShift,
          status: result.action,
          reason: result.reason || ''
        },
        currentUser
      );
      dutyRosterDoc = updated;
      onRosterDocUpdated(dutyDate, updated);
      await recordAuditLog(
        {
          action: result.action === 'confirmed' ? 'roster_confirm_attend' : 'roster_confirm_decline',
          targetType: 'shift_roster',
          targetId: `supervisor__${dutyDate}__${dutyShift}`,
          detail:
            result.action === 'confirmed'
              ? `Konfirmasi hadir Supervisor shift ${activeShiftDef.label} (${activeShiftDef.start}–${activeShiftDef.end})`
              : `Konfirmasi tidak hadir Supervisor shift ${activeShiftDef.label}${result.reason ? ` — Alasan: ${result.reason}` : ''}`
        },
        currentUser
      );
      callbacks.onToast(
        result.action === 'confirmed'
          ? `Kehadiran shift ${activeShiftDef.label} berhasil dikonfirmasi.`
          : `Status tidak hadir shift ${activeShiftDef.label} telah dicatat.`,
        result.action === 'confirmed' ? 'success' : 'warning'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan konfirmasi kehadiran.', 'error');
    }
  }

  async function handleRefreshDuty() {
    await loadDutyDoc(true);
    callbacks.onToast('Status ruangan diperbarui.', 'success');
  }

  async function handleSaveDuty() {
    savingDuty = true;
    try {
      const updated = await saveShiftRoomAssignments(
        {
          date: dutyDate,
          shiftCode: dutyShift,
          selectedUnitIds: [...selectedUnitIds],
          unitNamesMap
        },
        currentUser
      );
      dutyRosterDoc = updated;
      onRosterDocUpdated(dutyDate, updated);
      await recordAuditLog(
        {
          action: 'CLAIM_SUPERVISION_ROOMS',
          target: `${dutyDate} (${dutyShift})`,
          detail: selectedUnitIds.map((id) => unitNamesMap[id] || id).join(', ') || 'Kosongkan'
        },
        currentUser
      );
      callbacks.onToast(`Penugasan ${selectedUnitIds.length} ruangan berhasil disimpan!`, 'success');
      syncSelectedUnitsFromDoc();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan penugasan ruangan.', 'error');
      await loadDutyDoc(true);
    } finally {
      savingDuty = false;
    }
  }
</script>

{#if myShifts.length === 0}
  <div class="card p-3.5 bg-slate-50 border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
    <div>
      <strong>Penugasan Supervisi Ruangan ({formatDateID(dutyDate)}):</strong>
      Anda tidak terjadwal jaga supervisor pada tanggal ini.
    </div>
    <input
      type="date"
      class="input-field w-full sm:w-40 py-2 sm:py-1.5 text-xs"
      bind:value={dutyDate}
      onchange={() => (dutyShift = '')}
    />
  </div>
{:else}
  <div class="space-y-3">
    <div class="card p-4 border-2 border-teal-500 bg-teal-50/40 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="badge-green">Anda Terjadwal Jaga</span>
            {#if myConfirmation?.status === 'confirmed'}
              <span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold">
                ✓ Hadir{formatConfirmationTime(myConfirmation.confirmedAt) ? ` (${formatConfirmationTime(myConfirmation.confirmedAt)})` : ''}
              </span>
            {:else if myConfirmation?.status === 'declined'}
              <span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold">
                ✗ Tidak Hadir
              </span>
            {:else if dutyDate === todayISO}
              <span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">
                Belum Konfirmasi
              </span>
            {/if}
            <h3 class="text-sm font-bold text-teal-900">Checklist Penugasan Ruangan Supervisi</h3>
          </div>
          <p class="text-xs text-slate-600 mt-1">
            Centang ruangan yang akan Anda supervisi pada shift ini. <strong>1 ruangan hanya dapat dipilih oleh 1 supervisor.</strong>
          </p>
        </div>

        <div class="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
          <input
            type="date"
            class="input-field w-full sm:w-36 py-2 sm:py-1.5 text-xs"
            bind:value={dutyDate}
            onchange={() => (dutyShift = '')}
          />
          <select
            class="input-field w-full sm:w-36 py-2 sm:py-1.5 text-xs font-semibold"
            bind:value={dutyShift}
          >
            {#each myShifts as code (code)}
              <option value={code}>{shiftLabelMap[code] || code}</option>
            {/each}
          </select>
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span class="text-slate-700">
          Dipilih oleh Anda: <strong class="text-teal-800">{selectedUnitIds.length}</strong> ruangan • Total terbagi: <strong>{totalClaimedCount}/{activeUnits.length}</strong> ruangan
        </span>
        <span class="text-slate-500">
          Shift {shiftLabelMap[dutyShift] || dutyShift} — {formatDateID(dutyDate)}
        </span>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {#each activeUnits as u (u.unitId)}
          <label
            class="flex items-start gap-2.5 rounded-xl border p-2.5 transition-colors touch-manipulation {selectedUnitIds.includes(u.unitId)
              ? 'border-teal-500 bg-teal-50 cursor-pointer'
              : shiftAssignments[u.unitId]?.uid && shiftAssignments[u.unitId].uid !== currentUser?.uid
                ? 'border-slate-200 bg-slate-100 opacity-75 cursor-not-allowed'
                : 'border-slate-200 bg-white hover:border-teal-400 cursor-pointer'}"
          >
            <input
              type="checkbox"
              class="mt-0.5 rounded text-teal-600 w-5 h-5 sm:w-4 sm:h-4 shrink-0"
              checked={selectedUnitIds.includes(u.unitId)}
              disabled={Boolean(shiftAssignments[u.unitId]?.uid && shiftAssignments[u.unitId].uid !== currentUser?.uid)}
              onchange={() => toggleUnit(u.unitId)}
            />
            <div class="min-w-0 flex-1">
              <div class="text-xs sm:text-sm font-semibold text-slate-800 truncate">{u.name}</div>
              <div
                class="text-[11px] {selectedUnitIds.includes(u.unitId)
                  ? 'text-teal-700 font-medium'
                  : shiftAssignments[u.unitId]?.uid && shiftAssignments[u.unitId].uid !== currentUser?.uid
                    ? 'text-rose-700 font-medium'
                    : 'text-slate-400'}"
              >
                {#if selectedUnitIds.includes(u.unitId)}
                  Dipilih oleh Anda
                {:else if shiftAssignments[u.unitId]?.uid && shiftAssignments[u.unitId].uid !== currentUser?.uid}
                  Diambil oleh: {shiftAssignments[u.unitId].name || 'Supervisor lain'}
                {:else}
                  Tersedia
                {/if}
              </div>
            </div>
          </label>
        {/each}
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onclick={handleConfirmAttendance}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
        >
          {myConfirmation?.status ? 'Ubah Konfirmasi Kehadiran' : 'Konfirmasi Kehadiran'}
        </button>
        <button
          type="button"
          onclick={handleRefreshDuty}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
        >
          Muat Ulang Status
        </button>
        <button
          type="button"
          disabled={savingDuty}
          onclick={handleSaveDuty}
          class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2 text-xs sm:text-sm px-5"
        >
          {savingDuty ? 'Menyimpan...' : 'Simpan Penugasan Ruangan'}
        </button>
      </div>
    </div>

    {#if myConfirmation?.status === 'confirmed'}
      <DailyPlanView
        {currentUser}
        roleId="supervisor"
        roleLabel="Supervisor"
        dateISO={dutyDate}
        confirmedShifts={[activeShiftDef]}
        roleTasks={supTasks}
        existingPlansByShift={supPlansByShift}
        onPlanSaved={(savedPlan) => {
          if (savedPlan?.shiftCode) {
            supPlansByShift = { ...supPlansByShift, [savedPlan.shiftCode]: savedPlan };
          }
        }}
        onToast={callbacks.onToast}
      />
    {/if}
  </div>
{/if}
