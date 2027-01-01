<script>
  import { untrack } from 'svelte';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    computeShiftDurations,
    formatHoursID,
    getRoleShiftSchedules,
    getShiftsForRole
  } from '../../services/adminService.js';
  import {
    canAccessAdminPanel,
    canManageRole,
    canManageRoster,
    canViewAllSupervisors,
    getManagedRolesMessage,
    normalizeManagedRoles,
    userHasAnyRole
  } from '../../services/authService.js';
  import { getMonthlyRosters } from '../../services/rosterService.js';
  import { canApproveSwapRequest, listSwapRequests } from '../../services/shiftSwapService.js';
  import { MONTH_NAMES_ID, getTodayISO } from '../../utils/format.js';
  import MyRosterSection from './MyRosterSection.svelte';
  import RosterByDateSection from './RosterByDateSection.svelte';
  import RosterBySdmSection from './RosterBySdmSection.svelte';
  import RosterMatrixSection from './RosterMatrixSection.svelte';
  import RosterWorkHoursSection from './RosterWorkHoursSection.svelte';
  import { getDynamicRosterRoles, getRosterRoleMeta } from './rosterHelpers.js';

  let { state: appState, callbacks } = $props();

  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);
  const years = [initY - 1, initY, initY + 1, initY + 2];

  let currentUser = $derived(appState.currentUser);
  let users = $derived(appState.users || []);
  let units = $derived(appState.units || []);
  let holidays = $derived(appState.holidays || []);

  let canEdit = $derived(canManageRoster(currentUser, rosterRole));
  let showNoManagedRoleNotice = $derived(
    userHasAnyRole(currentUser, ['manajemen']) &&
      !userHasAnyRole(currentUser, ['admin', 'karu']) &&
      !canManageRole(currentUser, rosterRole)
  );
  let isPersonalRosterOnly = $derived(
    !canEdit && !canViewAllSupervisors(currentUser) && !userHasAnyRole(currentUser, ['supervisor'])
  );
  let activeUnits = $derived(units.filter((u) => u.active !== false));
  let unitNamesMap = $derived(Object.fromEntries(activeUnits.map((u) => [u.unitId, u.name])));
  let userNameByUid = $derived(
    Object.fromEntries(users.map((u) => [u.uid, u.displayName || u.username || '']))
  );
  let rosterRoles = $derived(getDynamicRosterRoles());

  function getUsersForRole(roleId) {
    return users
      .filter((u) => userHasAnyRole(u, [roleId]))
      .map((u) => ({
        uid: u.uid,
        name: u.displayName || u.username || u.uid
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }

  let rosterRole = $state(
    untrack(() => {
      const u = appState.currentUser;
      const roles = getDynamicRosterRoles();
      const managed = normalizeManagedRoles(u);
      if (userHasAnyRole(u, ['manajemen']) && !userHasAnyRole(u, ['admin', 'karu']) && managed.length > 0) {
        const firstManaged = roles.find((r) => managed.includes(r.roleId));
        if (firstManaged) return firstManaged.roleId;
      }
      if (canManageRoster(u) || canViewAllSupervisors(u)) return 'supervisor';
      const matched = roles.find((r) => userHasAnyRole(u, [r.roleId]));
      return matched ? matched.roleId : 'supervisor';
    })
  );
  let mode = $state('by-date'); // 'by-date' | 'matrix' | 'by-sdm' | 'work-hours' | 'swap' | 'cleaner-placements'
  let year = $state(initY);
  let month = $state(initM);
  let CleanerPlacementViewComp = $state(null);
  let SwapInboxSectionComp = $state(null);
  let SwapRequestDialogComp = $state(null);
  let LeaveSectionComp = $state(null);
  let swapPendingCount = $state(0);
  let swapModalOpen = $state(false);
  let swapInitialSlot = $state(null);
  let swapRefreshTrigger = $state(0);

  let canCreateSwapInRole = $derived(userHasAnyRole(currentUser, [rosterRole]));

  $effect(() => {
    if (rosterRole !== 'cleaner' && mode === 'cleaner-placements') {
      mode = 'by-date';
    }
  });

  $effect(() => {
    if (mode === 'cleaner-placements' && !CleanerPlacementViewComp) {
      import('../CleanerPlacementView.svelte').then((mod) => {
        CleanerPlacementViewComp = mod.default;
      });
    }
    if (mode === 'swap' && !SwapInboxSectionComp) {
      import('./SwapInboxSection.svelte').then((mod) => {
        SwapInboxSectionComp = mod.default;
      });
    }
    if (mode === 'leave' && !LeaveSectionComp) {
      import('./LeaveSection.svelte').then((mod) => {
        LeaveSectionComp = mod.default;
      });
    }
  });

  async function refreshSwapPendingCount() {
    if (isPersonalRosterOnly || !currentUser?.uid) {
      swapPendingCount = 0;
      return;
    }
    try {
      const list = await listSwapRequests({ roleId: rosterRole, todayISO });
      swapPendingCount = (list || []).filter(
        (sw) =>
          (sw.effectiveStatus === 'pending_peer' && sw.peer?.uid === currentUser.uid) ||
          (sw.effectiveStatus === 'pending_approval' && canApproveSwapRequest(currentUser, sw))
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
  let rosterMap = $state({});
  let roleShiftSchedules = $state({});
  let activeShifts = $state(DEFAULT_ROLE_SHIFT_LIST);

  let roleMeta = $derived(getRosterRoleMeta(rosterRole, rosterRoles));
  let roleUsers = $derived(getUsersForRole(rosterRole));

  async function loadMonthData() {
    if (isPersonalRosterOnly) return;
    loading = true;
    loadError = '';
    try {
      const [allRoleScheds, monthMap] = await Promise.all([
        getRoleShiftSchedules(),
        getMonthlyRosters(year, month, rosterRole)
      ]);
      roleShiftSchedules = allRoleScheds || {};
      activeShifts = getShiftsForRole(rosterRole, roleShiftSchedules);
      rosterMap = monthMap || {};
    } catch (err) {
      loadError = err?.message || 'Gagal memuat roster jaga.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void isPersonalRosterOnly;
    void rosterRole;
    void year;
    void month;
    untrack(() => {
      loadMonthData();
      refreshSwapPendingCount();
    });
  });

  function handleRosterSaved(dateIso, savedDoc) {
    rosterMap = { ...rosterMap, [dateIso]: savedDoc };
  }

  function handleRosterDeleted(dateIso) {
    const next = { ...rosterMap };
    delete next[dateIso];
    rosterMap = next;
  }

  function handleRosterBatchSaved(savedByDate = {}) {
    const next = { ...rosterMap };
    for (const [dateIso, savedDoc] of Object.entries(savedByDate)) {
      next[dateIso] = { ...(next[dateIso] || {}), ...savedDoc };
    }
    rosterMap = next;
  }
</script>

{#if isPersonalRosterOnly}
  <MyRosterSection state={appState} {callbacks} />
{:else}
  <div class="space-y-4">
    <!-- Tab Kategori Role (Horizontal Scroll Mobile-First) -->
    <div class="card p-3 bg-white border-slate-200 no-print">
      <div
        class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap -mx-1 px-1 pb-0.5"
        role="tablist"
        aria-label="Kategori Role Roster"
      >
        {#each rosterRoles as r (r.roleId)}
          <button
            type="button"
            role="tab"
            aria-selected={r.roleId === rosterRole}
            onclick={() => (rosterRole = r.roleId)}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors {r.roleId === rosterRole
              ? 'bg-teal-700 text-white shadow-sm'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Roster {r.label}
            <span class="ml-1 text-[10px] {r.roleId === rosterRole ? 'text-teal-100' : 'text-slate-400'}">
              ({getUsersForRole(r.roleId).length})
            </span>
          </button>
        {/each}
      </div>
    </div>

    <!-- Strip Jam Jaga Role -->
    <div class="card p-3 bg-slate-50 border-slate-200 no-print">
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
          <span class="font-bold text-slate-800">Jam Jaga {roleMeta.label}:</span>
          {#each activeShifts as s (s.code)}
            <span>
              <strong>{s.label}</strong> {s.start}–{s.end}
              <span class="text-teal-700">
                (Kerja {formatHoursID(computeShiftDurations(s).grossHours)} | Efektif {formatHoursID(computeShiftDurations(s).effectiveHours)})
              </span>
            </span>
          {/each}
        </div>
        {#if canAccessAdminPanel(currentUser)}
          <button
            type="button"
            onclick={() => callbacks.onNavigate('admin_data', { subTab: 'shifts', roleId: rosterRole })}
            class="text-teal-700 font-semibold hover:underline shrink-0 touch-manipulation py-1"
          >
            Atur Shift {roleMeta.label} →
          </button>
        {/if}
      </div>
    </div>

    {#if showNoManagedRoleNotice}
      <div class="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 no-print">
        {getManagedRolesMessage(roleMeta.label)}
      </div>
    {/if}

    <!-- Toolbar Mode & Periode -->
    <div class="card p-4 flex flex-wrap items-end justify-between gap-3 no-print">
      <div class="flex flex-wrap items-end gap-3 w-full sm:w-auto">
        <div class="w-full sm:w-auto">
          <span class="label-field">Tampilan Roster</span>
          <div class="flex overflow-x-auto flex-nowrap rounded-lg border border-slate-300 bg-slate-50">
            <button
              type="button"
              onclick={() => (mode = 'by-date')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation {mode === 'by-date'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Berdasarkan Tanggal
            </button>
            <button
              type="button"
              onclick={() => (mode = 'matrix')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation {mode === 'matrix'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Matriks 10 Hari
            </button>
            <button
              type="button"
              onclick={() => (mode = 'by-sdm')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation {mode === 'by-sdm'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Berdasarkan SDM
            </button>
            <button
              type="button"
              onclick={() => (mode = 'work-hours')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation {mode === 'work-hours'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Laporan Jam Kerja
            </button>
            <button
              type="button"
              onclick={() => (mode = 'swap')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation inline-flex items-center justify-center gap-1.5 {mode === 'swap'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              <span>Tukar Jadwal</span>
              {#if swapPendingCount > 0}
                <span
                  class="inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold {mode === 'swap'
                    ? 'bg-white text-teal-700'
                    : 'bg-rose-600 text-white'}"
                >
                  {swapPendingCount}
                </span>
              {/if}
            </button>
            <button
              type="button"
              onclick={() => (mode = 'leave')}
              class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation inline-flex items-center justify-center gap-1.5 {mode === 'leave'
                ? 'bg-teal-600 text-white'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              <span>Cuti</span>
            </button>
            {#if rosterRole === 'cleaner'}
              <button
                type="button"
                onclick={() => (mode = 'cleaner-placements')}
                class="whitespace-nowrap shrink-0 flex-1 sm:flex-initial px-3 py-2 text-xs font-semibold touch-manipulation {mode === 'cleaner-placements'
                  ? 'bg-teal-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100'}"
              >
                Penempatan Harian
              </button>
            {/if}
          </div>
        </div>

        <div class="grid grid-cols-2 sm:flex gap-2 w-full sm:w-auto">
          <div>
            <label class="label-field" for="roster-month">Bulan</label>
            <select id="roster-month" class="input-field w-full sm:w-36" bind:value={month}>
              {#each MONTH_NAMES_ID as name, idx (idx)}
                <option value={idx + 1}>{name}</option>
              {/each}
            </select>
          </div>
          <div>
            <label class="label-field" for="roster-year">Tahun</label>
            <select id="roster-year" class="input-field w-full sm:w-28" bind:value={year}>
              {#each years as y (y)}
                <option value={y}>{y}</option>
              {/each}
            </select>
          </div>
        </div>
      </div>
    </div>

    <!-- Konten Mode Aktif -->
    {#if mode === 'swap'}
      {#if SwapInboxSectionComp}
        <SwapInboxSectionComp
          {currentUser}
          roleId={rosterRole}
          roleLabel={roleMeta.label}
          personalOnly={false}
          canCreate={canCreateSwapInRole}
          refreshTrigger={swapRefreshTrigger}
          onOpenRequestModal={(slot) => openSwapDialog(slot)}
          onSwapApproved={() => {
            loadMonthData();
          }}
          onPendingCountChange={(c) => (swapPendingCount = c)}
          onToast={callbacks.onToast}
        />
      {:else}
        <div class="card p-8 text-center text-sm text-slate-500">
          Memuat modul Tukar Jadwal...
        </div>
      {/if}
    {:else if mode === 'leave'}
      {#if LeaveSectionComp}
        <LeaveSectionComp
          {currentUser}
          roleId={rosterRole}
          {users}
          {units}
          {holidays}
          personalOnly={false}
          onLeaveUpdated={() => loadMonthData()}
          {callbacks}
        />
      {:else}
        <div class="card p-8 text-center text-sm text-slate-500">
          Memuat modul Pengajuan Cuti...
        </div>
      {/if}
    {:else if mode === 'cleaner-placements' && rosterRole === 'cleaner'}
      {#if CleanerPlacementViewComp}
        <CleanerPlacementViewComp state={appState} {callbacks} />
      {:else}
        <div class="card p-8 text-center text-sm text-slate-500">
          Memuat modul Penempatan Harian Cleaner...
        </div>
      {/if}
    {:else if loading}
      <div class="card p-8 text-center text-sm text-slate-500">
        Memuat jadwal Roster {roleMeta.label}...
      </div>
    {:else if loadError}
      <div class="card p-6 text-sm text-rose-700 bg-rose-50">{loadError}</div>
    {:else if mode === 'by-date'}
      <RosterByDateSection
        {currentUser}
        {canEdit}
        {rosterRole}
        {roleMeta}
        {roleUsers}
        {year}
        {month}
        {activeShifts}
        {rosterMap}
        {holidays}
        {userNameByUid}
        {unitNamesMap}
        onDateMonthChange={(yy, mm) => {
          year = yy;
          month = mm;
        }}
        onRosterSaved={handleRosterSaved}
        onRosterDeleted={handleRosterDeleted}
        {callbacks}
      />
    {:else if mode === 'matrix'}
      <RosterMatrixSection
        {currentUser}
        {canEdit}
        {rosterRole}
        {roleMeta}
        {roleUsers}
        {year}
        {month}
        {activeShifts}
        {rosterMap}
        {holidays}
        {userNameByUid}
        onBatchSaved={handleRosterBatchSaved}
        {callbacks}
      />
    {:else if mode === 'by-sdm'}
      <RosterBySdmSection
        {currentUser}
        {roleMeta}
        {roleUsers}
        {year}
        {month}
        {activeShifts}
        {rosterMap}
        {userNameByUid}
      />
    {:else}
      <RosterWorkHoursSection
        {currentUser}
        {rosterRole}
        {roleMeta}
        {roleUsers}
        {users}
        {rosterRoles}
        {roleShiftSchedules}
        {year}
        {month}
        {activeShifts}
        {rosterMap}
        {userNameByUid}
        {callbacks}
      />
    {/if}
  </div>

  {#if SwapRequestDialogComp}
    <SwapRequestDialogComp
      bind:open={swapModalOpen}
      {currentUser}
      roleId={rosterRole}
      roleLabel={roleMeta.label}
      {users}
      {activeShifts}
      initialSlot={swapInitialSlot}
      {year}
      {month}
      onSubmitted={() => {
        swapRefreshTrigger += 1;
        refreshSwapPendingCount();
      }}
      onToast={callbacks.onToast}
    />
  {/if}
{/if}
