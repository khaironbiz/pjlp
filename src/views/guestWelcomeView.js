import { logout, refreshCurrentUserProfile } from '../services/authService.js';
import {
  formatDateTimeID,
  formatElapsedDaysHours,
  getRoleDisplayName
} from '../services/registrationService.js';
import { escapeHtml } from '../utils/format.js';

let activeCounterTimer = null;

export function clearGuestWelcomeTimer() {
  if (activeCounterTimer) {
    clearInterval(activeCounterTimer);
    activeCounterTimer = null;
  }
}

export function renderGuestWelcomeView(container, user, { onStatusApproved, onLogout, onToast }) {
  clearGuestWelcomeTimer();

  const isRejected = user?.approvalStatus === 'rejected';
  const requestedRoleLabel =
    user?.requestedRoleName || getRoleDisplayName(user?.requestedRole || '');
  const registeredAt = user?.registeredAt || user?.updatedAt || new Date().toISOString();
  const initialElapsed = formatElapsedDaysHours(registeredAt);

  container.innerHTML = `
    <div class="min-h-screen flex flex-col bg-slate-100">
      <!-- Minimal Header untuk Guest -->
      <header class="bg-teal-800 text-white shadow-sm">
        <div class="max-w-3xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-bold text-sm sm:text-base truncate">Sistem Manajemen Kinerja PJLP</span>
              <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-400 text-slate-900">
                GUEST
              </span>
            </div>
            <div class="text-[11px] text-teal-100 truncate">
              ${escapeHtml(user?.displayName || user?.email || 'Pengguna Baru')}
            </div>
          </div>
          <button
            type="button"
            id="btn-guest-logout"
            class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition-colors shrink-0"
          >
            Keluar
          </button>
        </div>
      </header>

      <!-- Main Welcome Content -->
      <main class="flex-1 max-w-3xl w-full mx-auto px-4 py-6 sm:py-10 space-y-5">
        <!-- Welcome Banner -->
        <div class="card overflow-hidden">
          <div class="${isRejected ? 'bg-rose-700' : 'bg-gradient-to-r from-teal-700 to-emerald-700'} px-6 py-6 text-white">
            <div class="flex items-start gap-4">
              <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                ${
                  isRejected
                    ? `<svg class="w-7 h-7 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                      </svg>`
                    : `<svg class="w-7 h-7 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>`
                }
              </div>
              <div class="space-y-1">
                <h1 class="text-xl sm:text-2xl font-bold leading-tight">
                  ${
                    isRejected
                      ? 'Pendaftaran Anda Belum Disetujui'
                      : 'Selamat Datang!'
                  }
                </h1>
                <p class="text-sm text-white/95 leading-relaxed">
                  ${
                    isRejected
                      ? 'Mohon maaf, pendaftaran akun Anda ditolak oleh Admin.'
                      : 'Terima kasih, pendaftaran Anda telah diterima.'
                  }
                </p>
              </div>
            </div>
          </div>

          <div class="p-6 space-y-5">
            <!-- Status Persetujuan -->
            ${
              isRejected
                ? `
                  <div class="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800 space-y-1">
                    <div class="font-bold">Status: Ditolak oleh Admin</div>
                    ${
                      user?.rejectionReason
                        ? `<div>Alasan: <strong>${escapeHtml(user.rejectionReason)}</strong></div>`
                        : ''
                    }
                    <div class="text-xs text-rose-700">Silakan hubungi Admin untuk informasi lebih lanjut.</div>
                  </div>
                `
                : `
                  <div class="rounded-xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
                    <div class="w-2.5 h-2.5 rounded-full bg-amber-500 mt-1.5 animate-pulse shrink-0"></div>
                    <div class="space-y-1">
                      <div class="text-sm font-bold text-amber-900">
                        Saat ini sedang menunggu persetujuan dari Admin
                      </div>
                      <p class="text-xs text-amber-800 leading-relaxed">
                        Akun Anda saat ini berstatus <strong>Guest</strong>. Setelah Admin memvalidasi pendaftaran Anda untuk role <strong>${escapeHtml(requestedRoleLabel)}</strong>, seluruh fitur sesuai role Anda akan otomatis terbuka.
                      </p>
                    </div>
                  </div>
                `
            }

            <!-- Counter Waktu Menunggu -->
            <div class="rounded-xl bg-slate-50 border border-slate-200 p-5 text-center space-y-1.5">
              <div class="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Waktu Sejak Registrasi Sampai Sekarang
              </div>
              <div id="guest-elapsed-main" class="text-3xl sm:text-4xl font-extrabold text-teal-800 tracking-tight">
                ${escapeHtml(initialElapsed.label)}
              </div>
              <div id="guest-elapsed-sub" class="text-xs font-medium text-slate-500">
                (${escapeHtml(initialElapsed.detailLabel)})
              </div>
              <div class="text-[11px] text-slate-400 pt-1">
                Waktu Registrasi: ${escapeHtml(formatDateTimeID(registeredAt))}
              </div>
            </div>

            <!-- Informasi User -->
            <div class="space-y-3">
              <h2 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
                Informasi Pengguna
              </h2>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Nama Depan</div>
                  <div class="font-semibold text-slate-800 mt-0.5">${escapeHtml(user?.firstName || user?.displayName || '-')}</div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Nama Belakang</div>
                  <div class="font-semibold text-slate-800 mt-0.5">${escapeHtml(user?.lastName || '-')}</div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">NIP</div>
                  <div class="font-semibold text-slate-800 mt-0.5">${escapeHtml(user?.nip || '-')}</div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Gender</div>
                  <div class="font-semibold text-slate-800 mt-0.5">${escapeHtml(user?.gender || '-')}</div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Email</div>
                  <div class="font-semibold text-teal-700 mt-0.5 break-all">${escapeHtml(user?.email || '-')}</div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Role Diajukan (Token)</div>
                  <div class="mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span class="font-semibold text-slate-800">${escapeHtml(requestedRoleLabel)}</span>
                    ${user?.requestedRole ? `<span class="badge-slate uppercase text-[10px]">${escapeHtml(user.requestedRole)}</span>` : ''}
                  </div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Role Saat Ini</div>
                  <div class="mt-0.5"><span class="badge-yellow uppercase">GUEST</span></div>
                </div>
                <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                  <div class="text-[11px] font-semibold uppercase text-slate-400">Token Registrasi</div>
                  <div class="font-mono text-xs font-semibold text-slate-700 mt-0.5">${escapeHtml(user?.registrationTokenId || '-')}</div>
                </div>
              </div>
            </div>

            <!-- Action Buttons -->
            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button type="button" id="btn-check-approval" class="btn-primary text-xs sm:text-sm">
                Periksa Status Persetujuan
              </button>
              <button type="button" id="btn-guest-logout-bottom" class="btn-secondary text-xs sm:text-sm">
                Keluar dari Akun
              </button>
            </div>
          </div>
        </div>
      </main>
    </div>
  `;

  // Live Counter Update setiap detik
  const mainCounterEl = container.querySelector('#guest-elapsed-main');
  const subCounterEl = container.querySelector('#guest-elapsed-sub');
  activeCounterTimer = setInterval(() => {
    if (!document.body.contains(mainCounterEl)) {
      clearGuestWelcomeTimer();
      return;
    }
    const elapsed = formatElapsedDaysHours(registeredAt);
    mainCounterEl.textContent = elapsed.label;
    if (subCounterEl) {
      subCounterEl.textContent = `(${elapsed.detailLabel})`;
    }
  }, 1000);

  const handleLogout = async () => {
    clearGuestWelcomeTimer();
    await logout();
    onLogout?.();
  };

  container.querySelector('#btn-guest-logout')?.addEventListener('click', handleLogout);
  container.querySelector('#btn-guest-logout-bottom')?.addEventListener('click', handleLogout);

  container.querySelector('#btn-check-approval')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Memeriksa status...';
    try {
      const fresh = await refreshCurrentUserProfile(user);
      if (fresh && fresh.role !== 'guest' && fresh.approvalStatus !== 'pending' && fresh.approvalStatus !== 'rejected') {
        clearGuestWelcomeTimer();
        onToast?.('Akun Anda telah disetujui! Memuat aplikasi...', 'success');
        onStatusApproved?.(fresh);
        return;
      }
      if (fresh && fresh.approvalStatus === 'rejected') {
        onToast?.('Pendaftaran Anda berstatus ditolak oleh Admin.', 'warning');
        renderGuestWelcomeView(container, fresh, { onStatusApproved, onLogout, onToast });
        return;
      }
      onToast?.('Masih menunggu persetujuan dari Admin.', 'warning');
    } catch (err) {
      onToast?.(err?.message || 'Gagal memeriksa status akun.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Periksa Status Persetujuan';
    }
  });
}
