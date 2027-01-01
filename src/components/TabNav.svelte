<script>
  import { isDevEnvironment, isFirebaseConfigured } from '../firebase.js';
  import { DEFAULT_INSTITUTION_PROFILE } from '../services/adminService.js';
  import { normalizeUserRoles } from '../services/authService.js';
  import { getVisibleTabs } from '../lib/router.svelte.js';
  import {
    appState,
    handleLogout,
    navigate,
    switchActiveRole
  } from '../stores/app.svelte.js';

  let instProfile = $derived(appState.institutionProfile || DEFAULT_INSTITUTION_PROFILE);
  let brandAppName = $derived(instProfile.appName || DEFAULT_INSTITUTION_PROFILE.appName);
  let brandCompanyName = $derived(instProfile.institutionName || '');
  let brandLogoUrl = $derived(instProfile.logoUrl || '');
  let userRoles = $derived(normalizeUserRoles(appState.currentUser));
  let tabs = $derived(getVisibleTabs(appState.currentUser, appState.pendingGuestCount));
  let highlightedNavTab = $derived(
    appState.activeTab === 'form' ||
      appState.activeTab === 'preview' ||
      appState.activeTab === 'report'
      ? 'history'
      : appState.activeTab
  );

  function onRoleChange(event) {
    switchActiveRole(event.currentTarget.value);
  }
</script>

<header class="bg-teal-800 text-white shadow-sm no-print sticky top-0 z-20">
  <div class="max-w-7xl mx-auto px-3 sm:px-6">
    <div class="flex items-center justify-between py-3 gap-3">
      <div class="flex items-center gap-2.5 min-w-0">
        {#if brandLogoUrl}
          <img
            src={brandLogoUrl}
            alt={brandCompanyName || brandAppName}
            class="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-white/95 object-contain p-1 shrink-0 shadow-sm"
          />
        {/if}
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="font-bold text-sm sm:text-base truncate">{brandAppName}</span>
            {#if isDevEnvironment}
              <span class="inline-flex text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-400 text-slate-900 shrink-0">
                DEV
              </span>
            {/if}
            {#if !isFirebaseConfigured}
              <span class="hidden sm:inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/15 shrink-0">
                Mode Lokal
              </span>
            {/if}
          </div>
          <div class="text-[11px] text-teal-100 truncate">
            {#if brandCompanyName}
              <span class="font-medium text-white/95">{brandCompanyName}</span> •
            {/if}
            {appState.currentUser?.displayName || appState.currentUser?.username} • Role:
            <span class="uppercase font-semibold">{appState.currentUser?.role}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        {#if userRoles.length > 1}
          <select
            id="role-switcher"
            aria-label="Ganti Role Aktif"
            value={appState.currentUser?.role}
            onchange={onRoleChange}
            class="rounded-lg bg-teal-900/70 border border-white/25 text-white text-xs font-semibold uppercase px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-white/40"
          >
            {#each userRoles as r (r)}
              <option value={r} class="text-slate-900">
                Role: {r.toUpperCase()}
              </option>
            {/each}
          </select>
        {/if}
        <button
          type="button"
          id="btn-logout"
          onclick={handleLogout}
          class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition-colors shrink-0 touch-manipulation"
        >
          Keluar
        </button>
      </div>
    </div>

    <nav class="flex gap-1 overflow-x-auto flex-nowrap pb-2 -mx-1 px-1" aria-label="Navigasi Utama">
      {#each tabs as tab (tab.id)}
        <button
          type="button"
          data-tab={tab.id}
          onclick={() => navigate(tab.id)}
          class="nav-tab whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium transition-colors {highlightedNavTab === tab.id
            ? 'bg-white text-teal-900 shadow-sm'
            : 'text-teal-100 hover:bg-white/10'}"
        >
          {tab.label}
          {#if tab.id === 'admin_users' && appState.pendingGuestCount > 0}
            <span
              id="nav-pending-users-badge"
              class="ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.2 min-w-[18px]"
            >
              {appState.pendingGuestCount}
            </span>
          {/if}
        </button>
      {/each}
    </nav>
  </div>
</header>
