<script>
  import { isFirebaseConfigured } from '../firebase.js';
  import { notifyLocalSession } from '../services/authService.js';
  import {
    formatDateTimeID,
    getRegistrationToken,
    getRoleDisplayName,
    getTokenStatus,
    registerUserWithToken
  } from '../services/registrationService.js';
  import { getTodayISO } from '../utils/format.js';

  let { initialToken = '', institutionProfile = null, onSuccess, onBackToLogin } = $props();

  let tokenInput = $state('');
  let tokenData = $state(null);
  let tokenError = $state('');
  let loadingToken = $state(false);

  let firstName = $state('');
  let lastName = $state('');
  let nip = $state('');
  let gender = $state('');
  let birthDate = $state('');
  let whatsapp = $state('');
  let email = $state('');
  let password = $state('');
  let confirmPassword = $state('');
  let formError = $state('');
  let submitting = $state(false);

  let roleLabel = $derived(
    tokenData ? tokenData.roleName || getRoleDisplayName(tokenData.roleId) : ''
  );
  let remainingQuota = $derived(
    tokenData ? Math.max(0, (Number(tokenData.quota) || 0) - (Number(tokenData.usedCount) || 0)) : 0
  );
  const todayISO = getTodayISO();

  async function validateToken(code) {
    const clean = String(code || '').trim().toUpperCase();
    tokenInput = clean;
    tokenData = null;
    tokenError = '';

    if (!clean) {
      loadingToken = false;
      return;
    }

    loadingToken = true;
    try {
      const found = await getRegistrationToken(clean);
      const status = getTokenStatus(found);
      if (!found) {
        tokenError = `Token "${clean}" tidak ditemukan. Periksa kembali link atau kode token dari Admin.`;
      } else if (!status.valid) {
        if (status.code === 'expired') {
          tokenError = `Token "${clean}" sudah kedaluwarsa (expired pada ${formatDateTimeID(found.expiresAt)}).`;
        } else if (status.code === 'full') {
          tokenError = `Kuota pendaftaran untuk token "${clean}" sudah penuh (${found.usedCount}/${found.quota}).`;
        } else {
          tokenError = `Token "${clean}" sudah dinonaktifkan oleh Admin.`;
        }
      } else {
        tokenData = found;
      }
    } catch (err) {
      tokenError = err?.message || 'Gagal memverifikasi token registrasi.';
    } finally {
      loadingToken = false;
    }
  }

  $effect(() => {
    const cleanInit = String(initialToken || '').trim().toUpperCase();
    if (cleanInit) {
      validateToken(cleanInit);
    }
  });

  function handleLookupSubmit(e) {
    e.preventDefault();
    validateToken(tokenInput);
  }

  async function handleRegisterSubmit(e) {
    e.preventDefault();
    formError = '';

    if (password !== confirmPassword) {
      formError = 'Konfirmasi password tidak sama.';
      return;
    }

    submitting = true;
    try {
      const user = await registerUserWithToken({
        tokenCode: tokenData.token,
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        nip: nip.trim(),
        gender,
        birthDate: birthDate.trim(),
        whatsapp: whatsapp.trim(),
        email: email.trim(),
        password
      });

      if (typeof window !== 'undefined' && window.history?.replaceState) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      if (!isFirebaseConfigured) {
        notifyLocalSession(user);
      }
      onSuccess?.(user);
    } catch (err) {
      formError = err?.message || 'Gagal menyelesaikan pendaftaran.';
      submitting = false;
    }
  }
</script>

<div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 px-4 py-8">
  <div class="w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-white/20">
    <!-- Header -->
    <div class="bg-teal-700 px-6 py-5 text-white">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          {#if institutionProfile?.logoUrl}
            <div class="w-10 h-10 rounded-xl bg-white/95 flex items-center justify-center shrink-0 p-1 shadow-sm">
              <img
                src={institutionProfile.logoUrl}
                alt={institutionProfile.institutionName || 'Logo'}
                class="w-full h-full object-contain"
              />
            </div>
          {:else}
            <div class="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <svg class="w-5 h-5 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z"
                />
              </svg>
            </div>
          {/if}
          <div class="min-w-0">
            <h1 class="text-lg font-bold leading-tight truncate">Registrasi Pengguna</h1>
            <p class="text-xs text-teal-100 mt-0.5 truncate">
              {institutionProfile?.institutionName || 'Pendaftaran Terbatas Menggunakan Token Resmi'}
            </p>
          </div>
        </div>
        <button
          type="button"
          id="btn-back-login"
          onclick={() => onBackToLogin?.()}
          class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors shrink-0 touch-manipulation"
        >
          Kembali Login
        </button>
      </div>
    </div>

    <div class="p-6 space-y-4">
      {#if loadingToken}
        <div class="py-10 text-center space-y-2">
          <div class="inline-block w-7 h-7 border-2 border-teal-600 border-t-transparent rounded-full animate-spin"></div>
          <p class="text-sm text-slate-600">Memverifikasi token registrasi...</p>
        </div>
      {:else if !tokenData}
        {#if tokenError}
          <div class="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-sm text-rose-700">
            {tokenError}
          </div>
        {/if}

        <form id="token-lookup-form" class="space-y-3" onsubmit={handleLookupSubmit}>
          <div>
            <label for="input-token-code" class="label-field">Masukkan Kode Token Registrasi</label>
            <input
              id="input-token-code"
              type="text"
              required
              bind:value={tokenInput}
              placeholder="Contoh: REG-ABCD-1234"
              class="input-field font-mono uppercase"
            />
            <p class="text-[11px] text-slate-500 mt-1">
              Minta kode token atau link registrasi dari Admin jika Anda belum memilikinya.
            </p>
          </div>
          <button type="submit" class="btn-primary touch-manipulation w-full py-3 sm:py-2.5">
            Verifikasi Token
          </button>
        </form>
      {:else}
        <!-- Banner Khusus Role -->
        <div class="rounded-xl bg-teal-50 border-2 border-teal-200 p-4 space-y-2">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                Informasi Registrasi Token
              </div>
              <h2 class="text-base font-bold text-teal-950 mt-0.5">
                Registrasi Khusus Untuk Role:
                <span class="underline decoration-teal-500">{roleLabel}</span>
              </h2>
            </div>
            <span class="badge-green shrink-0 uppercase">{tokenData.roleId}</span>
          </div>
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-teal-800 pt-1 border-t border-teal-200/70">
            <span>Token: <strong class="font-mono">{tokenData.token}</strong></span>
            <span>Sisa Kuota: <strong>{remainingQuota} / {tokenData.quota}</strong></span>
            <span>Berlaku s/d: <strong>{formatDateTimeID(tokenData.expiresAt)}</strong></span>
          </div>
          {#if tokenData.note}
            <div class="text-xs text-teal-700 italic">Catatan Admin: {tokenData.note}</div>
          {/if}
        </div>

        {#if formError}
          <div id="reg-error" class="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700">
            {formError}
          </div>
        {/if}

        <form id="register-form" class="space-y-3.5" onsubmit={handleRegisterSubmit}>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="reg-first-name" class="label-field">
                Nama Depan <span class="text-rose-600">*</span>
              </label>
              <input
                id="reg-first-name"
                type="text"
                required
                bind:value={firstName}
                autocomplete="given-name"
                placeholder="Wajib diisi"
                class="input-field"
              />
            </div>
            <div>
              <label for="reg-last-name" class="label-field">
                Nama Belakang <span class="text-slate-400 font-normal normal-case">(Opsional)</span>
              </label>
              <input
                id="reg-last-name"
                type="text"
                bind:value={lastName}
                autocomplete="family-name"
                placeholder="Opsional"
                class="input-field"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="reg-nip" class="label-field">NIP</label>
              <input
                id="reg-nip"
                type="text"
                bind:value={nip}
                placeholder="Nomor Induk Pegawai"
                class="input-field"
              />
            </div>
            <div>
              <label for="reg-gender" class="label-field">
                Gender <span class="text-rose-600">*</span>
              </label>
              <select id="reg-gender" required bind:value={gender} class="input-field">
                <option value="">-- Pilih Gender --</option>
                <option value="Laki-laki">Laki-laki</option>
                <option value="Perempuan">Perempuan</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="reg-birth-date" class="label-field">
                Tanggal Lahir <span class="text-rose-600">*</span>
              </label>
              <input
                id="reg-birth-date"
                type="date"
                required
                max={todayISO}
                bind:value={birthDate}
                autocomplete="bday"
                class="input-field"
              />
            </div>
            <div>
              <label for="reg-whatsapp" class="label-field">
                Nomor WhatsApp <span class="text-rose-600">*</span>
              </label>
              <input
                id="reg-whatsapp"
                type="tel"
                inputmode="numeric"
                required
                bind:value={whatsapp}
                autocomplete="tel"
                placeholder="Contoh: 081234567890"
                class="input-field"
              />
            </div>
          </div>

          <div>
            <label for="reg-email" class="label-field">
              Email <span class="text-rose-600">*</span>
            </label>
            <input
              id="reg-email"
              type="email"
              required
              bind:value={email}
              autocomplete="email"
              placeholder="contoh: nama@gmail.com"
              class="input-field"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label for="reg-password" class="label-field">
                Password <span class="text-rose-600">*</span>
              </label>
              <input
                id="reg-password"
                type="password"
                required
                minlength="6"
                bind:value={password}
                autocomplete="new-password"
                placeholder="Minimal 6 karakter"
                class="input-field"
              />
            </div>
            <div>
              <label for="reg-password-confirm" class="label-field">
                Konfirmasi Password <span class="text-rose-600">*</span>
              </label>
              <input
                id="reg-password-confirm"
                type="password"
                required
                minlength="6"
                bind:value={confirmPassword}
                autocomplete="new-password"
                placeholder="Ulangi password"
                class="input-field"
              />
            </div>
          </div>

          <div>
            <div class="label-field">Role (Mengikuti Token)</div>
            <div class="input-field bg-slate-100 text-slate-700 font-semibold flex items-center justify-between cursor-not-allowed">
              <span>{roleLabel}</span>
              <span class="badge-slate uppercase text-[10px]">{tokenData.roleId}</span>
            </div>
            <p class="text-[11px] text-slate-500 mt-1">
              Setelah mendaftar, akun Anda otomatis berstatus <strong>Guest</strong> dan menunggu persetujuan Admin untuk aktivasi role <strong>{roleLabel}</strong>.
            </p>
          </div>

          <button
            type="submit"
            id="reg-submit-btn"
            disabled={submitting}
            class="btn-primary touch-manipulation w-full py-3 sm:py-2.5 text-sm"
          >
            {submitting ? 'Memproses pendaftaran...' : 'Daftar Sekarang'}
          </button>
        </form>
      {/if}
    </div>
  </div>
</div>
