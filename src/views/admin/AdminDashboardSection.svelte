<script>
  import { onMount } from 'svelte';
  import { queryDailyActivityPlans } from '../../services/activityService.js';
  import { getBackupRestoreHistory, getHolidays } from '../../services/adminService.js';
  import { isGuestUser, listUsers } from '../../services/authService.js';
  import { getRawShiftBriefingsByDate } from '../../services/briefingService.js';
  import { getInspectionsByDate } from '../../services/inspectionService.js';
  import { ROSTER_ROLES } from '../../services/roleService.js';
  import { getRosterByDate, normalizeShiftSlots } from '../../services/rosterService.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';

  let { state: appState, callbacks } = $props();

  const todayISO = getTodayISO();

  let loading = $state(true);
  let pendingGuestsCount = $state(0);
  let activeUsersCount = $state(0);
  let completedInspectionsCount = $state(0);
  let expectedShifts = $state(0);
  let compliancePct = $state(0);
  let briefingDoneShifts = $state(0);
  let scheduledSlots = $state(0);
  let confirmedSlots = $state(0);
  let lastBackup = $state(null);
  let daysSinceBackup = $state(null);
  let upcomingHolidays = $state([]);
  let todayHoliday = $state(null);
  let todayPjlpTotal = $state(0);
  let pjlpSubmittedToday = $state(0);
  let pjlpPendingVerify = $state(0);
  let pjlpRoleCounts = $state([]);

  let activeUnitsCount = $derived(
    (appState.units || []).filter((u) => u.active !== false).length
  );
  let activeInstallationsCount = $derived(
    (appState.installations || []).filter((i) => i.active !== false).length
  );
  let backupNeedAlert = $derived(daysSinceBackup === null || daysSinceBackup > 7);

  async function loadDashboard() {
    loading = true;
    try {
      const [
        allUsers,
        todayInspections,
        todayBriefings,
        todayRoster,
        backupHist,
        holidays,
        todayPjlpPlans
      ] = await Promise.all([
        listUsers().catch(() => []),
        getInspectionsByDate(todayISO).catch(() => []),
        getRawShiftBriefingsByDate(todayISO).catch(() => ({ P: null, S: null, M: null })),
        getRosterByDate(todayISO).catch(() => null),
        getBackupRestoreHistory(20).catch(() => []),
        getHolidays().catch(() => appState.holidays || []),
        queryDailyActivityPlans({ date: todayISO }).catch(() => [])
      ]);

      todayPjlpTotal = todayPjlpPlans.length;
      pjlpSubmittedToday = todayPjlpPlans.filter(
        (p) => p.status === 'submitted' || p.status === 'approved'
      ).length;
      pjlpPendingVerify = todayPjlpPlans.filter((p) => p.status === 'submitted').length;
      pjlpRoleCounts = ROSTER_ROLES.filter((r) => r.roleId !== 'supervisor').map((r) => {
        const list = todayPjlpPlans.filter((p) => p.roleId === r.roleId);
        const done = list.filter((p) => p.status === 'submitted' || p.status === 'approved').length;
        return { roleId: r.roleId, label: r.label, total: list.length, done };
      });

      const pendingGuests = allUsers.filter(
        (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
      );
      pendingGuestsCount = pendingGuests.length;
      activeUsersCount = allUsers.filter(
        (u) => !u.isInvite && !isGuestUser(u) && u.active !== false
      ).length;
      callbacks.onPendingGuestCountChange?.(pendingGuests.length);

      const activeUnits = (appState.units || []).filter((u) => u.active !== false);
      const activeUnitIdSet = new Set(activeUnits.map((u) => u.unitId));
      const completedKeys = new Set(
        todayInspections
          .filter(
            (r) => activeUnitIdSet.has(r.unitId) && (r.status === 'completed' || r.validation?.locked)
          )
          .map((r) => `${r.unitId}_${r.shiftCode}`)
      );
      completedInspectionsCount = completedKeys.size;
      briefingDoneShifts = ['P', 'S', 'M'].filter((code) => Boolean(todayBriefings?.[code])).length;
      expectedShifts = activeUnits.length * 3;
      compliancePct =
        expectedShifts > 0 ? Math.round((completedKeys.size / expectedShifts) * 100) : 0;

      let sched = 0;
      let conf = 0;
      if (todayRoster?.shifts) {
        for (const [code, rawSlots] of Object.entries(todayRoster.shifts)) {
          const slots = normalizeShiftSlots(rawSlots);
          sched += slots.length;
          const confMap = todayRoster.confirmations?.[code] || {};
          for (const sl of slots) {
            if (sl.uid && confMap[sl.uid]?.status === 'confirmed') conf += 1;
          }
        }
      }
      scheduledSlots = sched;
      confirmedSlots = conf;

      const latest = backupHist.find((b) => b.type === 'backup') || null;
      lastBackup = latest;
      daysSinceBackup = latest?.timestamp
        ? Math.floor((Date.now() - new Date(latest.timestamp).getTime()) / (1000 * 60 * 60 * 24))
        : null;

      upcomingHolidays = holidays.filter((h) => h.date >= todayISO).slice(0, 5);
      todayHoliday = holidays.find((h) => h.date === todayISO) || null;
    } finally {
      loading = false;
    }
  }

  function nav(target, subTab = '') {
    callbacks.onNavigate(target, subTab ? { subTab } : {});
  }

  onMount(() => {
    loadDashboard();
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat ringkasan dashboard admin...</div>
{:else}
  <div class="space-y-4">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <h2 class="text-base sm:text-lg font-bold text-slate-800">Dashboard Ringkas Admin</h2>
        <p class="text-xs text-slate-500">
          {formatDateID(todayISO)}
          {#if todayHoliday}
            • <span class="font-semibold text-rose-600">Hari Libur: {todayHoliday.name}</span>
          {/if}
        </p>
      </div>
      <button
        type="button"
        onclick={loadDashboard}
        class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs"
      >
        Muat Ulang Data
      </button>
    </div>

    {#if backupNeedAlert}
      <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
        <div>
          <strong>Pengingat Backup Berkala:</strong>
          {#if daysSinceBackup === null}
            Belum ada riwayat backup database. Disarankan melakukan backup JSON secara rutin.
          {:else}
            Backup terakhir dilakukan <strong>{daysSinceBackup} hari yang lalu</strong>. Disarankan melakukan backup minimal 1x seminggu.
          {/if}
        </div>
        <button
          type="button"
          onclick={() => nav('admin_data', 'backup')}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0"
        >
          Buka Backup →
        </button>
      </div>
    {/if}

    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <button
        type="button"
        onclick={() => nav('admin_users', 'tokens')}
        class="card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation"
      >
        <div class="text-[11px] font-semibold uppercase text-slate-500">Menunggu Validasi</div>
        <div class="mt-1 flex items-baseline gap-2">
          <span class="text-2xl font-extrabold {pendingGuestsCount > 0 ? 'text-amber-600' : 'text-teal-700'}">
            {pendingGuestsCount}
          </span>
          <span class="text-xs text-slate-500">pendaftar</span>
        </div>
        <div class="mt-1 text-[11px] text-teal-700 font-medium">Validasi di Master Users →</div>
      </button>

      <button
        type="button"
        onclick={() => nav('admin_rooms', 'monitoring')}
        class="card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation"
      >
        <div class="text-[11px] font-semibold uppercase text-slate-500">Kepatuhan Inspeksi Hari Ini</div>
        <div class="mt-1 flex items-baseline gap-2">
          <span class="text-2xl font-extrabold text-teal-700">{compliancePct}%</span>
          <span class="text-xs text-slate-500">{completedInspectionsCount}/{expectedShifts} lokasi</span>
        </div>
        <div class="mt-1 text-[11px] text-teal-700 font-medium">
          Briefing {briefingDoneShifts}/3 shift • Lihat Monitoring →
        </div>
      </button>

      <button
        type="button"
        onclick={() => nav('roster')}
        class="card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation"
      >
        <div class="text-[11px] font-semibold uppercase text-slate-500">Roster Supervisor Hari Ini</div>
        <div class="mt-1 flex items-baseline gap-2">
          <span class="text-2xl font-extrabold text-indigo-700">{scheduledSlots}</span>
          <span class="text-xs text-slate-500">{confirmedSlots} konfirmasi hadir</span>
        </div>
        <div class="mt-1 text-[11px] text-teal-700 font-medium">Buka Roster Jaga →</div>
      </button>

      <button
        type="button"
        onclick={() => nav('admin_data', 'backup')}
        class="card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation"
      >
        <div class="text-[11px] font-semibold uppercase text-slate-500">Status Backup Terakhir</div>
        <div class="mt-1 text-sm font-bold {backupNeedAlert ? 'text-amber-700' : 'text-emerald-700'}">
          {lastBackup?.timestamp
            ? new Date(lastBackup.timestamp).toLocaleDateString('id-ID', {
                day: '2-digit',
                month: 'short',
                year: 'numeric'
              })
            : 'Belum Pernah'}
        </div>
        <div class="mt-1 text-[11px] text-slate-500">
          {daysSinceBackup === null
            ? 'Segera lakukan backup'
            : daysSinceBackup === 0
              ? 'Hari ini (Aman)'
              : `${daysSinceBackup} hari lalu`}
        </div>
      </button>
    </div>

    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div>
          <h3 class="text-sm font-bold text-slate-800">Laporan Kegiatan PJLP Hari Ini (per Role)</h3>
          <p class="text-xs text-slate-500">
            Total tercatat: <strong>{todayPjlpTotal}</strong> • Terkirim/Disetujui: <strong class="text-emerald-700">{pjlpSubmittedToday}</strong>
            {#if pjlpPendingVerify > 0}
              • <strong class="text-sky-700">{pjlpPendingVerify} menunggu verifikasi</strong>
            {/if}
          </p>
        </div>
        <button
          type="button"
          onclick={() => nav('history', 'pjlp_activities')}
          class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0"
        >
          Buka Rekap Kegiatan PJLP →
        </button>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        {#each pjlpRoleCounts as rc (rc.roleId)}
          <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
            <div class="text-[11px] font-semibold text-slate-600 truncate">{rc.label}</div>
            <div class="mt-1 flex items-baseline gap-1">
              <span class="text-base font-extrabold text-teal-700">{rc.done}</span>
              <span class="text-[11px] text-slate-500">/ {rc.total} lapor</span>
            </div>
          </div>
        {/each}
      </div>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div class="card p-4 lg:col-span-7 space-y-3">
        <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
          Ringkasan Sistem &amp; Akses Cepat
        </h3>
        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <div class="text-slate-500">User Aktif</div>
            <div class="text-lg font-bold text-slate-800">{activeUsersCount}</div>
          </div>
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
            <div class="text-slate-500">Ruangan Aktif</div>
            <div class="text-lg font-bold text-slate-800">{activeUnitsCount}</div>
          </div>
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 col-span-2 sm:col-span-1">
            <div class="text-slate-500">Instalasi Aktif</div>
            <div class="text-lg font-bold text-slate-800">{activeInstallationsCount}</div>
          </div>
        </div>
        <div class="flex flex-wrap gap-2 pt-1">
          <button type="button" onclick={() => nav('admin_users', 'users')} class="btn-secondary touch-manipulation text-xs py-2 px-3">
            Kelola Users
          </button>
          <button type="button" onclick={() => nav('admin_rooms', 'units')} class="btn-secondary touch-manipulation text-xs py-2 px-3">
            Master Ruangan
          </button>
          <button type="button" onclick={() => nav('admin_data', 'shifts')} class="btn-secondary touch-manipulation text-xs py-2 px-3">
            Atur Jam Jaga
          </button>
          <button type="button" onclick={() => nav('admin_data', 'institution')} class="btn-secondary touch-manipulation text-xs py-2 px-3">
            Identitas Instansi
          </button>
          <button type="button" onclick={() => nav('admin_data', 'audit')} class="btn-secondary touch-manipulation text-xs py-2 px-3">
            Audit Log
          </button>
        </div>
      </div>

      <div class="card p-4 lg:col-span-5 space-y-3">
        <div class="flex items-center justify-between border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">Hari Libur Terdekat</h3>
          <button
            type="button"
            onclick={() => nav('admin_data', 'holidays')}
            class="text-xs font-semibold text-teal-700 hover:underline"
          >
            Kelola →
          </button>
        </div>
        {#if upcomingHolidays.length === 0}
          <div class="text-xs text-slate-500 py-4 text-center">Belum ada jadwal hari libur terdaftar.</div>
        {:else}
          <div class="divide-y divide-slate-100 text-xs">
            {#each upcomingHolidays as h (h.date)}
              <div class="py-2 flex items-center justify-between gap-2">
                <div>
                  <div class="font-semibold text-slate-800">{h.name}</div>
                  <div class="text-[11px] text-slate-500">{formatDateID(h.date)}</div>
                </div>
                <span class="badge-red shrink-0">
                  {h.type === 'cuti_bersama' ? 'Cuti Bersama' : h.type === 'instansi' ? 'Instansi' : 'Nasional'}
                </span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
