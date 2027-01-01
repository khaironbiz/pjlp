<script>
  import { onMount } from 'svelte';
  import AnnouncementBanner from './components/AnnouncementBanner.svelte';
  import TabNav from './components/TabNav.svelte';
  import Toast from './components/Toast.svelte';
  import {
    canAccessAdminPanel,
    canAccessSupervisorReport,
    canViewReportRecap,
    isGuestUser,
    userHasAnyRole
  } from './services/authService.js';
  import {
    appState,
    createViewCallbacks,
    initAuthenticatedApp,
    showToast,
    startAppLifecycle
  } from './stores/app.svelte.js';
  import AdminView from './views/admin/AdminView.svelte';
  import AsperReportView from './views/AsperReportView.svelte';
  import CleanerFormView from './views/CleanerFormView.svelte';
  import CleanerHistoryView from './views/CleanerHistoryView.svelte';
  import FormView from './views/FormView.svelte';
  import GuestWelcomeView from './views/GuestWelcomeView.svelte';
  import HistoryView from './views/HistoryView.svelte';
  import LoginView from './views/LoginView.svelte';
  import PreviewView from './views/PreviewView.svelte';
  import RegisterView from './views/RegisterView.svelte';
  import RosterView from './views/roster/RosterView.svelte';
  import ShiftOpsView from './views/ShiftOpsView.svelte';

  onMount(() => {
    const cleanup = startAppLifecycle();
    return () => {
      cleanup?.();
    };
  });

  const callbacks = createViewCallbacks();

  function handleRegisterSuccess(user) {
    appState.authPage = 'login';
    appState.registerToken = '';
    showToast('Pendaftaran berhasil! Akun Anda menunggu persetujuan Admin.', 'success');
    if (user) {
      initAuthenticatedApp(user);
    }
  }

  function handleBackToLogin() {
    appState.authPage = 'login';
    appState.registerToken = '';
    if (window.history?.replaceState && window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }

  function handleLoginSuccess() {
    showToast('Login berhasil! Selamat datang.', 'success');
  }

  function handleOpenRegister() {
    appState.authPage = 'register';
    appState.registerToken = '';
  }

  function handleGuestApproved(freshUser) {
    initAuthenticatedApp(freshUser);
  }

  function handleGuestLogout() {
    appState.currentUser = null;
    appState.draftReport = null;
    showToast('Anda telah keluar dari sistem.', 'success');
  }

  let activeAdminSection = $derived(
    appState.activeTab === 'admin_dashboard' ||
      appState.activeTab === 'admin_users' ||
      appState.activeTab === 'admin_data'
      ? appState.activeTab
      : 'admin_rooms'
  );
</script>

<Toast />

{#if !appState.currentUser}
  {#if appState.authPage === 'register'}
    <RegisterView
      initialToken={appState.registerToken}
      institutionProfile={appState.institutionProfile}
      onSuccess={handleRegisterSuccess}
      onBackToLogin={handleBackToLogin}
    />
  {:else}
    <LoginView
      institutionProfile={appState.institutionProfile}
      onSuccess={handleLoginSuccess}
      onOpenRegister={handleOpenRegister}
    />
  {/if}
{:else if isGuestUser(appState.currentUser)}
  <GuestWelcomeView
    user={appState.currentUser}
    institutionProfile={appState.institutionProfile}
    onStatusApproved={handleGuestApproved}
    onLogout={handleGuestLogout}
    onToast={showToast}
  />
{:else if appState.loadingConfig}
  <div class="min-h-screen flex items-center justify-center text-sm text-slate-500">
    Memuat konfigurasi ruangan...
  </div>
{:else}
  <div class="min-h-screen flex flex-col">
    <TabNav />
    <AnnouncementBanner />
    <main id="view-root" class="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
      {#if appState.activeTab === 'preview'}
        <PreviewView state={appState} {callbacks} />
      {:else if appState.activeTab === 'form' && canAccessSupervisorReport(appState.currentUser)}
        {#key appState.viewRevision}
          <FormView state={appState} {callbacks} />
        {/key}
      {:else if appState.activeTab === 'supervisor_duty' && appState.currentUser?.role === 'supervisor'}
        {#await import('./views/SupervisorDutyView.svelte')}
          <div class="py-12 text-center text-sm text-slate-500">Memuat halaman penugasan ruangan...</div>
        {:then { default: SupervisorDutyView }}
          <SupervisorDutyView state={appState} {callbacks} />
        {/await}
      {:else if appState.activeTab === 'shift_ops' && canViewReportRecap(appState.currentUser)}
        <ShiftOpsView state={appState} {callbacks} />
      {:else if (appState.activeTab === 'history' || appState.activeTab === 'report') && canViewReportRecap(appState.currentUser)}
        <HistoryView state={appState} {callbacks} />
      {:else if appState.activeTab === 'cleaner_form' && (appState.currentUser?.role === 'cleaner' || canAccessAdminPanel(appState.currentUser))}
        <CleanerFormView state={appState} {callbacks} />
      {:else if appState.activeTab === 'cleaner_history' && (appState.currentUser?.role === 'cleaner' || canAccessAdminPanel(appState.currentUser))}
        <CleanerHistoryView
          state={appState}
          {callbacks}
          isPersonalOnly={appState.currentUser?.role === 'cleaner' && !canAccessAdminPanel(appState.currentUser)}
        />
      {:else if appState.activeTab === 'asper_report' && (appState.currentUser?.role === 'asper' || canAccessAdminPanel(appState.currentUser))}
        <AsperReportView state={appState} {callbacks} />
      {:else if appState.activeTab === 'chat'}
        {#await import('./views/ChatView.svelte')}
          <div class="py-12 text-center text-sm text-slate-500">Memuat halaman chat...</div>
        {:then { default: ChatView }}
          <ChatView state={appState} {callbacks} />
        {/await}
      {:else if appState.activeTab === 'profile'}
        {#await import('./views/ProfileView.svelte')}
          <div class="py-12 text-center text-sm text-slate-500">Memuat halaman profil...</div>
        {:then { default: ProfileView }}
          <ProfileView state={appState} {callbacks} />
        {/await}
      {:else if appState.activeTab === 'roster' || !canAccessAdminPanel(appState.currentUser)}
        <RosterView state={appState} {callbacks} />
      {:else}
        <AdminView state={appState} {callbacks} section={activeAdminSection} />
      {/if}
    </main>
  </div>
{/if}
