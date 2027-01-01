<script>
  import { isFirebaseConfigured } from '../firebase.js';
  import { loginWithGoogle, loginWithUsername } from '../services/authService.js';

  let { institutionProfile = null, onSuccess, onOpenRegister } = $props();

  let username = $state('');
  let password = $state('');
  let showPassword = $state(false);
  let errorMessage = $state('');
  let submitting = $state(false);
  let googleLoading = $state(false);
  let usernameInputEl = $state(null);

  let appName = $derived(institutionProfile?.appName || 'Sistem Manajemen Kinerja PJLP');
  let companyName = $derived(institutionProfile?.institutionName || '');
  let subtitle = $derived(
    institutionProfile?.unitSubtitle || 'Manajemen Roster & Kinerja Multi-Ruangan'
  );
  let logoUrl = $derived(institutionProfile?.logoUrl || '');

  $effect(() => {
    usernameInputEl?.focus();
  });

  async function handleSubmit(e) {
    e.preventDefault();
    errorMessage = '';
    submitting = true;
    try {
      const user = await loginWithUsername(username, password);
      onSuccess?.(user);
    } catch (err) {
      errorMessage = err?.message || 'Gagal masuk ke sistem.';
      submitting = false;
    }
  }

  async function handleGoogleLogin() {
    errorMessage = '';
    googleLoading = true;
    try {
      const user = await loginWithGoogle();
      onSuccess?.(user);
    } catch (err) {
      errorMessage = err?.message || 'Gagal login dengan Google.';
      googleLoading = false;
    }
  }
</script>

<div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 px-4 py-8">
  <div class="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-white/20">
    <div class="bg-teal-700 px-6 py-6 text-white">
      <div class="flex items-center gap-3">
        {#if logoUrl}
          <div class="w-12 h-12 rounded-xl bg-white/95 flex items-center justify-center shrink-0 p-1.5 shadow-sm">
            <img src={logoUrl} alt={companyName || appName} class="w-full h-full object-contain" />
          </div>
        {:else}
          <div class="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <svg class="w-6 h-6 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
          </div>
        {/if}
        <div class="min-w-0">
          <h1 class="text-lg font-bold leading-tight truncate">{appName}</h1>
          {#if companyName}
            <p class="text-xs font-semibold text-white/95 mt-0.5 truncate">{companyName}</p>
          {/if}
          <p class="text-[11px] text-teal-100 mt-0.5 truncate">{subtitle}</p>
        </div>
      </div>
    </div>

    <form id="login-form" class="p-6 space-y-4" autocomplete="on" onsubmit={handleSubmit}>
      <div class="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600 flex items-center justify-between">
        <span>Status Autentikasi:</span>
        <span class="font-semibold {isFirebaseConfigured ? 'text-emerald-700' : 'text-amber-700'}">
          {isFirebaseConfigured ? 'Firebase Auth Aktif' : 'Mode Lokal (Offline / Demo)'}
        </span>
      </div>

      {#if errorMessage}
        <div id="login-error" class="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700">
          {errorMessage}
        </div>
      {/if}

      <div>
        <label for="login-username" class="label-field">Username</label>
        <input
          bind:this={usernameInputEl}
          bind:value={username}
          id="login-username"
          name="username"
          type="text"
          required
          autocomplete="username"
          placeholder="Masukkan username (contoh: admin)"
          class="input-field"
        />
      </div>

      <div>
        <label for="login-password" class="label-field">Password</label>
        <div class="relative">
          <input
            bind:value={password}
            id="login-password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            required
            autocomplete="current-password"
            placeholder="Masukkan password"
            class="input-field pr-16"
          />
          <button
            type="button"
            id="toggle-password"
            onclick={() => (showPassword = !showPassword)}
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-teal-700 px-1.5 py-1 touch-manipulation"
          >
            {showPassword ? 'Sembunyi' : 'Lihat'}
          </button>
        </div>
      </div>

      <button
        type="submit"
        id="login-submit"
        disabled={submitting || googleLoading}
        class="btn-primary touch-manipulation w-full py-3 sm:py-2.5 text-sm"
      >
        {submitting ? 'Memverifikasi...' : 'Masuk ke Sistem'}
      </button>

      {#if isFirebaseConfigured}
        <div class="relative flex items-center py-1">
          <div class="flex-grow border-t border-slate-200"></div>
          <span class="mx-3 shrink text-xs text-slate-400">atau</span>
          <div class="flex-grow border-t border-slate-200"></div>
        </div>

        <button
          type="button"
          id="btn-google-login"
          disabled={submitting || googleLoading}
          onclick={handleGoogleLogin}
          class="btn-secondary touch-manipulation w-full py-3 sm:py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {#if googleLoading}
            <span>Menghubungkan ke Google...</span>
          {:else}
            <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 01-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.07.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0012 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.25 14.27a7.2 7.2 0 010-4.54v-3.1H1.25a12 12 0 000 10.74l4-3.1z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.76 0 3.35.61 4.6 1.8l3.45-3.45C17.95 1.19 15.24 0 12 0A12 12 0 001.25 6.63l4 3.1c.95-2.85 3.61-4.98 6.75-4.98z"
              />
            </svg>
            <span>Masuk dengan Google</span>
          {/if}
        </button>
      {/if}

      <div class="pt-1 text-center space-y-2">
        <button
          type="button"
          id="btn-open-register"
          onclick={() => onOpenRegister?.()}
          class="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline py-1 touch-manipulation"
        >
          Punya token registrasi? Daftar akun baru di sini
        </button>
        <p class="text-[11px] text-slate-400">
          Akses terbatas untuk petugas berwenang. Hubungi Admin jika belum memiliki akun.
        </p>
      </div>
    </form>
  </div>
</div>
