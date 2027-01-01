<script>
  import { isGuestUser, listUsers } from '../../services/authService.js';

  const ADMIN_SECTION_SUBTABS = {
    admin_dashboard: [{ id: 'dashboard', label: 'Ringkasan Admin' }],
    admin_rooms: [
      { id: 'monitoring', label: 'Monitoring Harian' },
      { id: 'units', label: 'Master Ruangan' },
      { id: 'instruments', label: 'Instrumen Inspeksi' },
      { id: 'locations', label: 'Gedung & Lantai' },
      { id: 'installations', label: 'Master Instalasi' }
    ],
    admin_users: [
      { id: 'users', label: 'Users' },
      { id: 'tokens', label: 'New Users : Token & Validasi', hasPendingBadge: true },
      { id: 'roles', label: 'Role' },
      { id: 'tasks', label: 'Uraian Tugas' }
    ],
    admin_data: [
      { id: 'shifts', label: 'Jam Jaga' },
      { id: 'audit', label: 'Audit Log' },
      { id: 'announcement', label: 'Pengumuman' },
      { id: 'backup', label: 'Backup' },
      { id: 'institution', label: 'Perusahaan & Logo' },
      { id: 'holidays', label: 'Hari Libur' },
      { id: 'leave_master', label: 'Master Cuti' }
    ]
  };

  const LAZY_SUBTAB_LOADERS = {
    dashboard: () => import('./AdminDashboardSection.svelte'),
    monitoring: () => import('./MonitoringSection.svelte'),
    units: () => import('./UnitsSection.svelte'),
    instruments: () => import('../InstrumentAdminView.svelte'),
    locations: () => import('./LocationsSection.svelte'),
    installations: () => import('./InstallationsSection.svelte'),
    users: () => import('./UsersSection.svelte'),
    tokens: () => import('../TokenManagementView.svelte'),
    roles: () => import('./RolesSection.svelte'),
    tasks: () => import('../RoleTaskAdminView.svelte'),
    shifts: () => import('./ShiftsSection.svelte'),
    audit: () => import('./AuditSection.svelte'),
    announcement: () => import('./AnnouncementSection.svelte'),
    backup: () => import('./BackupSection.svelte'),
    institution: () => import('./InstitutionSection.svelte'),
    holidays: () => import('./HolidaysSection.svelte'),
    leave_master: () => import('./LeaveMasterSection.svelte')
  };

  let { state: appState, callbacks, section = 'admin_rooms' } = $props();

  let sectionKey = $derived(ADMIN_SECTION_SUBTABS[section] ? section : 'admin_rooms');
  let sectionTabs = $derived(ADMIN_SECTION_SUBTABS[sectionKey]);

  let activeSubTab = $derived.by(() => {
    const valid = sectionTabs.map((t) => t.id);
    const preferred = appState.adminSubTabs?.[sectionKey] || appState.adminSubTab;
    return valid.includes(preferred) ? preferred : valid[0];
  });

  let pendingCount = $state(0);

  let activeComponentPromise = $derived.by(() => {
    const loader = LAZY_SUBTAB_LOADERS[activeSubTab];
    return loader ? loader().then((m) => m.default) : null;
  });

  function updatePendingCount(count) {
    pendingCount = count;
    callbacks.onPendingGuestCountChange?.(count);
  }

  $effect(() => {
    if (sectionKey === 'admin_users' && activeSubTab !== 'tokens') {
      listUsers()
        .then((list) => {
          const cnt = list.filter(
            (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
          ).length;
          updatePendingCount(cnt);
        })
        .catch(() => {});
    }
  });

  function selectSubTab(subId) {
    if (!appState.adminSubTabs) appState.adminSubTabs = {};
    appState.adminSubTabs[sectionKey] = subId;
    appState.adminSubTab = subId;
  }
</script>

<div class="space-y-4">
  {#if sectionTabs.length > 1}
    <div class="card p-2 flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 w-full sm:w-fit">
      {#each sectionTabs as tab (tab.id)}
        <button
          type="button"
          onclick={() => selectSubTab(tab.id)}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 text-xs {activeSubTab === tab.id
            ? 'btn-primary'
            : 'btn-secondary'}"
        >
          <span>{tab.label}</span>
          {#if tab.hasPendingBadge && (pendingCount > 0 || appState.pendingGuestCount > 0)}
            <span class="ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.2 min-w-[18px]">
              {pendingCount || appState.pendingGuestCount}
            </span>
          {/if}
        </button>
      {/each}
    </div>
  {/if}

  {#if activeComponentPromise}
    {#await activeComponentPromise}
      <div class="card p-6 text-center text-sm text-slate-500">Memuat modul admin...</div>
    {:then ActiveComponent}
      <ActiveComponent
        state={appState}
        {callbacks}
        onPendingCountChange={updatePendingCount}
      />
    {:catch err}
      <div class="card p-6 text-sm text-rose-700">
        Gagal memuat modul admin: {err?.message || 'Terjadi kesalahan'}
      </div>
    {/await}
  {/if}
</div>
