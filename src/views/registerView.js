import { isFirebaseConfigured } from '../firebase.js';
import { notifyLocalSession } from '../services/authService.js';
import {
  formatDateTimeID,
  getRegistrationToken,
  getRoleDisplayName,
  getTokenStatus,
  registerUserWithToken
} from '../services/registrationService.js';
import { escapeHtml } from '../utils/format.js';

export function renderRegisterView(container, { initialToken = '', onSuccess, onBackToLogin }) {
  let currentTokenCode = String(initialToken || '').trim().toUpperCase();
  let tokenData = null;
  let tokenError = '';
  let loadingToken = Boolean(currentTokenCode);

  async function validateAndRender(code) {
    currentTokenCode = String(code || '').trim().toUpperCase();
    tokenData = null;
    tokenError = '';

    if (!currentTokenCode) {
      loadingToken = false;
      render();
      return;
    }

    loadingToken = true;
    render();

    try {
      const found = await getRegistrationToken(currentTokenCode);
      const status = getTokenStatus(found);
      if (!found) {
        tokenError = `Token "${currentTokenCode}" tidak ditemukan. Periksa kembali link atau kode token dari Admin.`;
      } else if (!status.valid) {
        if (status.code === 'expired') {
          tokenError = `Token "${currentTokenCode}" sudah kedaluwarsa (expired pada ${formatDateTimeID(found.expiresAt)}).`;
        } else if (status.code === 'full') {
          tokenError = `Kuota pendaftaran untuk token "${currentTokenCode}" sudah penuh (${found.usedCount}/${found.quota}).`;
        } else {
          tokenError = `Token "${currentTokenCode}" sudah dinonaktifkan oleh Admin.`;
        }
      } else {
        tokenData = found;
      }
    } catch (err) {
      tokenError = err?.message || 'Gagal memverifikasi token registrasi.';
    } finally {
      loadingToken = false;
      render();
    }
  }

  function render() {
    const roleLabel = tokenData
      ? tokenData.roleName || getRoleDisplayName(tokenData.roleId)
      : '';
    const remainingQuota = tokenData
      ? Math.max(0, (Number(tokenData.quota) || 0) - (Number(tokenData.usedCount) || 0))
      : 0;

    container.innerHTML = `
      <div class="min-h-screen flex items-center justify-center bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 px-4 py-8">
        <div class="w-full max-w-lg bg-white rounded-2xl shadow-2xl overflow-hidden border border-white/20">
          <!-- Header -->
          <div class="bg-teal-700 px-6 py-5 text-white">
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <div class="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <svg class="w-5 h-5 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
                  </svg>
                </div>
                <div class="min-w-0">
                  <h1 class="text-lg font-bold leading-tight truncate">Registrasi Pengguna PJLP</h1>
                  <p class="text-xs text-teal-100 mt-0.5">Pendaftaran Terbatas Menggunakan Token Resmi</p>
                </div>
              </div>
              <button
                type="button"
                id="btn-back-login"
                class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition-colors shrink-0"
              >
                Kembali Login
              </button>
            </div>
          </div>

          <div class="p-6 space-y-4">
            ${
              loadingToken
                ? `
                  <div class="py-10 text-center space-y-2">
                    <div class="inline-block w-7 h-7 border-2 border-teal-600 border-t-transparent rounded-full animate-spin"></div>
                    <p class="text-sm text-slate-600">Memverifikasi token registrasi...</p>
                  </div>
                `
                : !tokenData
                  ? `
                    ${
                      tokenError
                        ? `<div class="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-sm text-rose-700">${escapeHtml(tokenError)}</div>`
                        : ''
                    }
                    <form id="token-lookup-form" class="space-y-3">
                      <div>
                        <label for="input-token-code" class="label-field">Masukkan Kode Token Registrasi</label>
                        <input
                          id="input-token-code"
                          type="text"
                          required
                          placeholder="Contoh: REG-ABCD-1234"
                          value="${escapeHtml(currentTokenCode)}"
                          class="input-field font-mono uppercase"
                        />
                        <p class="text-[11px] text-slate-500 mt-1">
                          Minta kode token atau link registrasi dari Admin jika Anda belum memilikinya.
                        </p>
                      </div>
                      <button type="submit" class="btn-primary w-full py-2.5">
                        Verifikasi Token
                      </button>
                    </form>
                  `
                  : `
                    <!-- Banner Khusus Role -->
                    <div class="rounded-xl bg-teal-50 border-2 border-teal-200 p-4 space-y-2">
                      <div class="flex items-start justify-between gap-2">
                        <div>
                          <div class="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                            Informasi Registrasi Token
                          </div>
                          <h2 class="text-base font-bold text-teal-950 mt-0.5">
                            Registrasi Khusus Untuk Role: <span class="underline decoration-teal-500">${escapeHtml(roleLabel)}</span>
                          </h2>
                        </div>
                        <span class="badge-green shrink-0 uppercase">${escapeHtml(tokenData.roleId)}</span>
                      </div>
                      <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs text-teal-800 pt-1 border-t border-teal-200/70">
                        <span>Token: <strong class="font-mono">${escapeHtml(tokenData.token)}</strong></span>
                        <span>Sisa Kuota: <strong>${remainingQuota} / ${tokenData.quota}</strong></span>
                        <span>Berlaku s/d: <strong>${escapeHtml(formatDateTimeID(tokenData.expiresAt))}</strong></span>
                      </div>
                      ${
                        tokenData.note
                          ? `<div class="text-xs text-teal-700 italic">Catatan Admin: ${escapeHtml(tokenData.note)}</div>`
                          : ''
                      }
                    </div>

                    <div id="reg-error" class="hidden rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700"></div>

                    <form id="register-form" class="space-y-3.5">
                      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label for="reg-first-name" class="label-field">
                            Nama Depan <span class="text-rose-600">*</span>
                          </label>
                          <input
                            id="reg-first-name"
                            type="text"
                            required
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
                            placeholder="Nomor Induk Pegawai"
                            class="input-field"
                          />
                        </div>
                        <div>
                          <label for="reg-gender" class="label-field">
                            Gender <span class="text-rose-600">*</span>
                          </label>
                          <select id="reg-gender" required class="input-field">
                            <option value="">-- Pilih Gender --</option>
                            <option value="Laki-laki">Laki-laki</option>
                            <option value="Perempuan">Perempuan</option>
                          </select>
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
                            autocomplete="new-password"
                            placeholder="Ulangi password"
                            class="input-field"
                          />
                        </div>
                      </div>

                      <div>
                        <label class="label-field">Role (Mengikuti Token)</label>
                        <div class="input-field bg-slate-100 text-slate-700 font-semibold flex items-center justify-between cursor-not-allowed">
                          <span>${escapeHtml(roleLabel)}</span>
                          <span class="badge-slate uppercase text-[10px]">${escapeHtml(tokenData.roleId)}</span>
                        </div>
                        <p class="text-[11px] text-slate-500 mt-1">
                          Setelah mendaftar, akun Anda otomatis berstatus <strong>Guest</strong> dan menunggu persetujuan Admin untuk aktivasi role <strong>${escapeHtml(roleLabel)}</strong>.
                        </p>
                      </div>

                      <button type="submit" id="reg-submit-btn" class="btn-primary w-full py-2.5 text-sm">
                        Daftar Sekarang
                      </button>
                    </form>
                  `
            }
          </div>
        </div>
      </div>
    `;

    container.querySelector('#btn-back-login')?.addEventListener('click', () => {
      onBackToLogin?.();
    });

    container.querySelector('#token-lookup-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = container.querySelector('#input-token-code')?.value || '';
      validateAndRender(val);
    });

    container.querySelector('#register-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = container.querySelector('#reg-error');
      const submitBtn = container.querySelector('#reg-submit-btn');
      errBox.classList.add('hidden');
      errBox.textContent = '';

      const firstName = container.querySelector('#reg-first-name').value.trim();
      const lastName = container.querySelector('#reg-last-name').value.trim();
      const nip = container.querySelector('#reg-nip').value.trim();
      const gender = container.querySelector('#reg-gender').value;
      const email = container.querySelector('#reg-email').value.trim();
      const password = container.querySelector('#reg-password').value;
      const confirmPwd = container.querySelector('#reg-password-confirm').value;

      if (password !== confirmPwd) {
        errBox.textContent = 'Konfirmasi password tidak sama.';
        errBox.classList.remove('hidden');
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = 'Memproses pendaftaran...';

      try {
        const user = await registerUserWithToken({
          tokenCode: tokenData.token,
          firstName,
          lastName,
          nip,
          gender,
          email,
          password
        });

        // Bersihkan query ?register=... dari URL
        if (typeof window !== 'undefined' && window.history?.replaceState) {
          window.history.replaceState({}, '', window.location.pathname);
        }

        if (!isFirebaseConfigured) {
          notifyLocalSession(user);
        }

        onSuccess?.(user);
      } catch (err) {
        errBox.textContent = err?.message || 'Gagal menyelesaikan pendaftaran.';
        errBox.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Daftar Sekarang';
      }
    });
  }

  if (currentTokenCode) {
    validateAndRender(currentTokenCode);
  } else {
    render();
  }
}
