import { isFirebaseConfigured } from '../firebase.js';
import { loginWithUsername } from '../services/authService.js';
import { escapeHtml } from '../utils/format.js';

export function renderLoginView(container, { onSuccess }) {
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
              <h1 class="text-lg font-bold leading-tight">Laporan Supervisor Shift</h1>
              <p class="text-xs text-teal-100 mt-0.5">Sistem Pelaporan Multi-Ruangan Rumah Sakit</p>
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

          <p class="text-[11px] text-center text-slate-400 pt-1">
            Akses terbatas untuk petugas berwenang. Hubungi Admin jika belum memiliki akun.
          </p>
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
}
