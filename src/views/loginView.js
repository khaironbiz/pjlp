import { isFirebaseConfigured } from '../firebase.js';
import { loginWithGoogle, loginWithUsername } from '../services/authService.js';
import { escapeHtml } from '../utils/format.js';

export function renderLoginView(container, { onSuccess, onOpenRegister }) {
  container.innerHTML = `
    <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 px-4 py-8">
      <div class="w-full max-w-md bg-white rounded-2xl shadow-2xl overflow-hidden border border-white/20">
        <div class="bg-teal-700 px-6 py-6 text-white">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <svg class="w-6 h-6 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </div>
            <div>
              <h1 class="text-lg font-bold leading-tight">Sistem Manajemen Kinerja PJLP</h1>
              <p class="text-xs text-teal-100 mt-0.5">Manajemen Roster &amp; Kinerja Multi-Ruangan Rumah Sakit</p>
            </div>
          </div>
        </div>

        <form id="login-form" class="p-6 space-y-4" autocomplete="on">
          <div class="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600 flex items-center justify-between">
            <span>Status Autentikasi:</span>
            <span class="font-semibold ${isFirebaseConfigured ? 'text-emerald-700' : 'text-amber-700'}">
              ${isFirebaseConfigured ? 'Firebase Auth Aktif' : 'Mode Lokal (Offline / Demo)'}
            </span>
          </div>

          <div id="login-error" class="hidden rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700"></div>

          <div>
            <label for="login-username" class="label-field">Username</label>
            <input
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
                id="login-password"
                name="password"
                type="password"
                required
                autocomplete="current-password"
                placeholder="Masukkan password"
                class="input-field pr-16"
              />
              <button
                type="button"
                id="toggle-password"
                class="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-500 hover:text-teal-700 px-1.5 py-1"
              >
                Lihat
              </button>
            </div>
          </div>

          <button type="submit" id="login-submit" class="btn-primary w-full py-2.5 text-sm">
            Masuk ke Sistem
          </button>

          ${
            isFirebaseConfigured
              ? `
            <div class="relative flex items-center py-1">
              <div class="flex-grow border-t border-slate-200"></div>
              <span class="mx-3 shrink text-xs text-slate-400">atau</span>
              <div class="flex-grow border-t border-slate-200"></div>
            </div>

            <button
              type="button"
              id="btn-google-login"
              class="btn-secondary w-full py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 01-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.87-3c-1.07.72-2.45 1.15-4.08 1.15-3.14 0-5.8-2.12-6.75-4.97H1.25v3.1A12 12 0 0012 24z"/>
                <path fill="#FBBC05" d="M5.25 14.27a7.2 7.2 0 010-4.54v-3.1H1.25a12 12 0 000 10.74l4-3.1z"/>
                <path fill="#EA4335" d="M12 4.75c1.76 0 3.35.61 4.6 1.8l3.45-3.45C17.95 1.19 15.24 0 12 0A12 12 0 001.25 6.63l4 3.1c.95-2.85 3.61-4.98 6.75-4.98z"/>
              </svg>
              <span>Masuk dengan Google</span>
            </button>
          `
              : ''
          }

          <div class="pt-1 text-center space-y-2">
            <button
              type="button"
              id="btn-open-register"
              class="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline"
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
  `;

  const form = container.querySelector('#login-form');
  const usernameEl = container.querySelector('#login-username');
  const passwordEl = container.querySelector('#login-password');
  const toggleBtn = container.querySelector('#toggle-password');
  const errorBox = container.querySelector('#login-error');
  const submitBtn = container.querySelector('#login-submit');

  usernameEl.focus();

  toggleBtn.addEventListener('click', () => {
    const isHidden = passwordEl.type === 'password';
    passwordEl.type = isHidden ? 'text' : 'password';
    toggleBtn.textContent = isHidden ? 'Sembunyi' : 'Lihat';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorBox.classList.add('hidden');
    errorBox.textContent = '';
    submitBtn.disabled = true;
    submitBtn.textContent = 'Memverifikasi...';

    try {
      const user = await loginWithUsername(usernameEl.value, passwordEl.value);
      onSuccess(user);
    } catch (err) {
      errorBox.innerHTML = escapeHtml(err?.message || 'Gagal masuk ke sistem.');
      errorBox.classList.remove('hidden');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Masuk ke Sistem';
    }
  });

  container.querySelector('#btn-open-register')?.addEventListener('click', () => {
    onOpenRegister?.();
  });

  const googleBtn = container.querySelector('#btn-google-login');
  if (googleBtn) {
    googleBtn.addEventListener('click', async () => {
      errorBox.classList.add('hidden');
      errorBox.textContent = '';
      googleBtn.disabled = true;
      submitBtn.disabled = true;
      const originalHtml = googleBtn.innerHTML;
      googleBtn.textContent = 'Menghubungkan ke Google...';

      try {
        const user = await loginWithGoogle();
        onSuccess(user);
      } catch (err) {
        errorBox.innerHTML = escapeHtml(err?.message || 'Gagal login dengan Google.');
        errorBox.classList.remove('hidden');
        googleBtn.disabled = false;
        submitBtn.disabled = false;
        googleBtn.innerHTML = originalHtml;
      }
    });
  }
}
