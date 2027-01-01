<script>
  import { untrack } from 'svelte';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    getRoleShiftSchedules,
    getShiftsForRole
  } from '../services/adminService.js';
  import SupervisorDutyCard from './roster/SupervisorDutyCard.svelte';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let units = $derived(appState.units || []);
  let activeUnits = $derived(units.filter((u) => u.active !== false));
  let unitNamesMap = $derived(Object.fromEntries(activeUnits.map((u) => [u.unitId, u.name])));

  let roleShiftSchedules = $state({});
  let activeShifts = $state(DEFAULT_ROLE_SHIFT_LIST);
  let loading = $state(true);
  let loadError = $state('');

  async function loadSchedules() {
    loading = true;
    loadError = '';
    try {
      const schedules = await getRoleShiftSchedules();
      roleShiftSchedules = schedules || {};
      activeShifts = getShiftsForRole('supervisor', roleShiftSchedules);
    } catch (err) {
      loadError = err?.message || 'Gagal memuat jadwal shift supervisor.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    untrack(() => loadSchedules());
  });
</script>

<div class="space-y-4">
  <div class="card p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
    <div>
      <h2 class="text-base sm:text-lg font-bold text-slate-800">
        Penugasan Ruangan Supervisi
      </h2>
      <p class="text-xs text-slate-500 mt-0.5">
        Konfirmasi kehadiran, pilih ruangan supervisi shift ini, dan lengkapi rencana kegiatan harian Anda.
      </p>
    </div>
    <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
      <button
        type="button"
        onclick={() => callbacks.onNavigate?.('shift_ops')}
        class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
      >
        Operasional Shift →
      </button>
      <button
        type="button"
        onclick={() => callbacks.onNavigate?.('roster')}
        class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
      >
        Roster Jaga →
      </button>
    </div>
  </div>

  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">
      Memuat penugasan ruangan supervisi...
    </div>
  {:else if loadError}
    <div class="card p-6 border-rose-200 bg-rose-50 text-sm text-rose-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <span>{loadError}</span>
      <button
        type="button"
        onclick={loadSchedules}
        class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs"
      >
        Coba Lagi
      </button>
    </div>
  {:else}
    <SupervisorDutyCard
      {currentUser}
      {activeUnits}
      {unitNamesMap}
      {activeShifts}
      {roleShiftSchedules}
      {callbacks}
    />
  {/if}
</div>
