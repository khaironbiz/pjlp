import { logout, refreshCurrentUserProfile } from '../services/authService.js';
import {
  formatDateTimeID,
  formatElapsedDaysHours,
  getRoleDisplayName
} from '../services/registrationService.js';
import {
  formatBytes,
  getDocumentCompleteness,
  getUserDocuments,
  saveKtpBase64,
  saveNpwpDatabase,
  uploadUserStorageDocument
} from '../services/userDocumentService.js';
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

  let activeTab = 'welcome'; // 'welcome' | 'documents'
  let userDocs = null;
  let docsLoading = true;
  let docsError = '';

  const isRejected = user?.approvalStatus === 'rejected';
  const requestedRoleLabel =
    user?.requestedRoleName || getRoleDisplayName(user?.requestedRole || '');
  const registeredAt = user?.registeredAt || user?.updatedAt || new Date().toISOString();

  function renderStoragePreview(record, altText) {
    if (!record?.url) return '';
    const isPdf = String(record.mimeType || '').includes('pdf');
    if (isPdf) {
      return `
        <div class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
          <div class="min-w-0">
            <div class="font-semibold text-slate-700 truncate">${escapeHtml(record.originalName || 'Dokumen.pdf')}</div>
            <div class="text-[11px] text-slate-500">PDF • ${formatBytes(record.sizeBytes)} • ${escapeHtml(formatDateTimeID(record.updatedAt))}</div>
          </div>
          <a href="${escapeHtml(record.url)}" target="_blank" rel="noopener" class="btn-secondary text-xs px-2.5 py-1 shrink-0">
            Buka PDF
          </a>
        </div>
      `;
    }
    return `
      <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
        <a href="${escapeHtml(record.url)}" target="_blank" rel="noopener" class="shrink-0">
          <img
            src="${escapeHtml(record.url)}"
            alt="${escapeHtml(altText)}"
            class="w-20 h-16 object-cover rounded-lg border border-slate-200 bg-white"
          />
        </a>
        <div class="min-w-0 flex-1 text-xs space-y-0.5">
          <div class="font-semibold text-slate-700 truncate">${escapeHtml(record.originalName || altText)}</div>
          <div class="text-[11px] text-slate-500">${formatBytes(record.sizeBytes)} • ${escapeHtml(formatDateTimeID(record.updatedAt))}</div>
          <a href="${escapeHtml(record.url)}" target="_blank" rel="noopener" class="inline-block text-[11px] font-semibold text-teal-700 hover:underline">
            Lihat ukuran penuh
          </a>
        </div>
      </div>
    `;
  }

  function renderWelcomeTabHtml() {
    const initialElapsed = formatElapsedDaysHours(registeredAt);
    const comp = getDocumentCompleteness(userDocs);

    return `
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
                ${isRejected ? 'Pendaftaran Anda Belum Disetujui' : 'Selamat Datang!'}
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
                      Akun Anda saat ini berstatus <strong>Guest</strong>. Sambil menunggu validasi Admin untuk role <strong>${escapeHtml(requestedRoleLabel)}</strong>, silakan lengkapi berkas persyaratan pada tab <strong>Lengkapi Berkas</strong>.
                    </p>
                  </div>
                </div>
              `
          }

          <!-- Ringkasan Kelengkapan Berkas -->
          <div class="rounded-xl bg-teal-50/70 border border-teal-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div class="space-y-1">
              <div class="text-xs font-bold uppercase tracking-wide text-teal-800">
                Kelengkapan Berkas Persyaratan
              </div>
              <div class="text-sm font-semibold text-slate-800">
                ${
                  docsLoading
                    ? 'Memeriksa kelengkapan berkas...'
                    : comp.isComplete
                      ? 'Seluruh berkas (5/5) sudah dilengkapi!'
                      : `${comp.completedCount} dari ${comp.totalCount} berkas sudah dilengkapi (${comp.percent}%)`
                }
              </div>
            </div>
            <button type="button" id="btn-goto-documents" class="btn-primary text-xs">
              ${comp.isComplete ? 'Lihat / Perbarui Berkas' : 'Lengkapi Berkas Sekarang'}
            </button>
          </div>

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
    `;
  }

  function renderDocumentsTabHtml() {
    if (docsLoading) {
      return `<div class="card p-8 text-center text-sm text-slate-500">Memuat berkas tersimpan...</div>`;
    }

    const comp = getDocumentCompleteness(userDocs);
    const ktp = userDocs?.ktp || null;
    const foto = userDocs?.foto || null;
    const ijazah = userDocs?.ijazah || null;
    const npwp = userDocs?.npwp || null;
    const bpjs = userDocs?.bpjs || null;

    return `
      <div class="space-y-4">
        <!-- Progress Kelengkapan -->
        <div class="card p-4 space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-base font-bold text-slate-800">Kelengkapan Berkas Pendaftaran</h2>
              <p class="text-xs text-slate-500">
                Lengkapi 5 berkas berikut agar Admin dapat memverifikasi dan menyetujui akun Anda.
              </p>
            </div>
            <span class="${comp.isComplete ? 'badge-green' : 'badge-yellow'}">
              ${comp.completedCount} / ${comp.totalCount} Lengkap (${comp.percent}%)
            </span>
          </div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
            <div class="h-full ${comp.isComplete ? 'bg-emerald-600' : 'bg-teal-600'} transition-all" style="width: ${comp.percent}%"></div>
          </div>
          ${
            docsError
              ? `<div class="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-700">${escapeHtml(docsError)}</div>`
              : ''
          }
        </div>

        <!-- 1. File KTP -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-sm font-bold text-slate-800">1. File KTP</h3>
                <span class="${ktp?.base64 ? 'badge-green' : 'badge-yellow'}">${ktp?.base64 ? 'Sudah Diunggah' : 'Belum Lengkap'}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Unggah foto KTP yang jelas dan mudah dibaca (format JPG, PNG, atau WEBP).
              </p>
            </div>
          </div>

          ${
            ktp?.base64
              ? `
                <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <img
                    src="${escapeHtml(ktp.base64)}"
                    alt="Preview KTP"
                    class="w-24 h-16 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
                  />
                  <div class="min-w-0 flex-1 text-xs space-y-0.5">
                    <div class="font-semibold text-slate-700 truncate">${escapeHtml(ktp.originalName || 'KTP')}</div>
                    <div class="text-[11px] text-slate-500">${formatBytes(ktp.sizeBytes)} • ${escapeHtml(formatDateTimeID(ktp.updatedAt))}</div>
                  </div>
                </div>
              `
              : ''
          }

          <div class="flex flex-wrap items-center gap-2">
            <input
              id="doc-ktp-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              class="flex-1 min-w-[200px] text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button type="button" id="btn-save-ktp" class="btn-primary text-xs px-3.5 py-2 shrink-0">
              ${ktp?.base64 ? 'Ganti KTP' : 'Simpan KTP'}
            </button>
          </div>
        </div>

        <!-- 2. File Foto -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-sm font-bold text-slate-800">2. File Foto</h3>
                <span class="${foto?.url ? 'badge-green' : 'badge-yellow'}">${foto?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Unggah pas foto terbaru (format JPG, PNG, atau WEBP, maks. 5 MB).
              </p>
            </div>
          </div>

          ${renderStoragePreview(foto, 'Pas Foto')}

          <div class="flex flex-wrap items-center gap-2">
            <input
              id="doc-foto-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              class="flex-1 min-w-[200px] text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button type="button" id="btn-upload-foto" class="btn-primary text-xs px-3.5 py-2 shrink-0">
              ${foto?.url ? 'Ganti Foto' : 'Unggah Foto'}
            </button>
          </div>
        </div>

        <!-- 3. Ijazah -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-sm font-bold text-slate-800">3. Ijazah</h3>
                <span class="${ijazah?.url ? 'badge-green' : 'badge-yellow'}">${ijazah?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Unggah scan atau foto Ijazah terakhir (format JPG, PNG, WEBP, atau PDF, maks. 5 MB).
              </p>
            </div>
          </div>

          ${renderStoragePreview(ijazah, 'Ijazah')}

          <div class="flex flex-wrap items-center gap-2">
            <input
              id="doc-ijazah-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              class="flex-1 min-w-[200px] text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button type="button" id="btn-upload-ijazah" class="btn-primary text-xs px-3.5 py-2 shrink-0">
              ${ijazah?.url ? 'Ganti Ijazah' : 'Unggah Ijazah'}
            </button>
          </div>
        </div>

        <!-- 4. NPWP -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-sm font-bold text-slate-800">4. NPWP</h3>
                <span class="${npwp?.number || npwp?.base64 ? 'badge-green' : 'badge-yellow'}">${npwp?.number || npwp?.base64 ? 'Tersimpan' : 'Belum Lengkap'}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Masukkan Nomor NPWP (15/16 digit) dan opsional unggah foto/scan kartu NPWP.
              </p>
            </div>
          </div>

          ${
            npwp?.base64
              ? `
                <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <img
                    src="${escapeHtml(npwp.base64)}"
                    alt="Preview NPWP"
                    class="w-24 h-16 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
                  />
                  <div class="min-w-0 flex-1 text-xs space-y-0.5">
                    <div class="font-semibold text-slate-700 truncate">${escapeHtml(npwp.originalName || 'Kartu NPWP')}</div>
                    <div class="text-[11px] text-slate-500">${formatBytes(npwp.sizeBytes)} • ${escapeHtml(formatDateTimeID(npwp.updatedAt))}</div>
                  </div>
                </div>
              `
              : ''
          }

          <form id="doc-npwp-form" class="space-y-2.5">
            <div>
              <label for="doc-npwp-number" class="label-field">Nomor NPWP</label>
              <input
                id="doc-npwp-number"
                type="text"
                placeholder="Contoh: 12.345.678.9-012.000 atau 16 digit NIK/NPWP"
                value="${escapeHtml(npwp?.number || '')}"
                class="input-field font-mono"
              />
            </div>
            <div>
              <label for="doc-npwp-file" class="label-field">Foto / Scan Kartu NPWP (Opsional)</label>
              <input
                id="doc-npwp-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                class="block w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
              />
            </div>
            <div class="flex items-center justify-between gap-2 pt-1">
              <span class="text-[11px] text-slate-400">
                ${npwp?.updatedAt ? `Terakhir disimpan: ${escapeHtml(formatDateTimeID(npwp.updatedAt))}` : ''}
              </span>
              <button type="submit" id="btn-save-npwp" class="btn-primary text-xs px-3.5 py-2 shrink-0">
                Simpan NPWP
              </button>
            </div>
          </form>
        </div>

        <!-- 5. Kartu BPJS -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-sm font-bold text-slate-800">5. Kartu BPJS</h3>
                <span class="${bpjs?.url ? 'badge-green' : 'badge-yellow'}">${bpjs?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}</span>
              </div>
              <p class="text-xs text-slate-500 mt-0.5">
                Unggah foto atau scan Kartu BPJS Kesehatan/Ketenagakerjaan (JPG, PNG, WEBP, atau PDF, maks. 5 MB).
              </p>
            </div>
          </div>

          ${renderStoragePreview(bpjs, 'Kartu BPJS')}

          <div class="flex flex-wrap items-center gap-2">
            <input
              id="doc-bpjs-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              class="flex-1 min-w-[200px] text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button type="button" id="btn-upload-bpjs" class="btn-primary text-xs px-3.5 py-2 shrink-0">
              ${bpjs?.url ? 'Ganti Kartu BPJS' : 'Unggah Kartu BPJS'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function render() {
    clearGuestWelcomeTimer();
    const comp = getDocumentCompleteness(userDocs);

    container.innerHTML = `
      <div class="min-h-screen flex flex-col bg-slate-100">
        <!-- Header untuk Guest dengan Tab Navigasi -->
        <header class="bg-teal-800 text-white shadow-sm sticky top-0 z-20">
          <div class="max-w-3xl mx-auto px-4">
            <div class="py-3.5 flex items-center justify-between gap-3">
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

            <!-- Tabs Halaman Guest -->
            <nav class="flex gap-1.5 pb-2.5" aria-label="Navigasi Guest">
              <button
                type="button"
                data-guest-tab="welcome"
                class="guest-tab-btn rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                  activeTab === 'welcome'
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'text-teal-100 hover:bg-white/10'
                }"
              >
                Selamat Datang
              </button>
              <button
                type="button"
                data-guest-tab="documents"
                class="guest-tab-btn rounded-lg px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors flex items-center gap-1.5 ${
                  activeTab === 'documents'
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'text-teal-100 hover:bg-white/10'
                }"
              >
                <span>Lengkapi Berkas</span>
                <span class="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  comp.isComplete
                    ? 'bg-emerald-500 text-white'
                    : 'bg-amber-400 text-slate-900'
                }">
                  ${docsLoading ? '...' : `${comp.completedCount}/${comp.totalCount}`}
                </span>
              </button>
            </nav>
          </div>
        </header>

        <!-- Main Content -->
        <main class="flex-1 max-w-3xl w-full mx-auto px-4 py-6 sm:py-8 space-y-5">
          ${activeTab === 'documents' ? renderDocumentsTabHtml() : renderWelcomeTabHtml()}
        </main>
      </div>
    `;

    // Tab Switcher
    container.querySelectorAll('.guest-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.guestTab || 'welcome';
        render();
      });
    });

    const handleLogout = async () => {
      clearGuestWelcomeTimer();
      await logout();
      onLogout?.();
    };
    container.querySelector('#btn-guest-logout')?.addEventListener('click', handleLogout);
    container.querySelector('#btn-guest-logout-bottom')?.addEventListener('click', handleLogout);

    if (activeTab === 'welcome') {
      // Live Counter Update setiap detik
      const mainCounterEl = container.querySelector('#guest-elapsed-main');
      const subCounterEl = container.querySelector('#guest-elapsed-sub');
      if (mainCounterEl) {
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
      }

      container.querySelector('#btn-goto-documents')?.addEventListener('click', () => {
        activeTab = 'documents';
        render();
      });

      container.querySelector('#btn-check-approval')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Memeriksa status...';
        try {
          const fresh = await refreshCurrentUserProfile(user);
          if (
            fresh &&
            fresh.role !== 'guest' &&
            fresh.approvalStatus !== 'pending' &&
            fresh.approvalStatus !== 'rejected'
          ) {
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
    } else {
      // Event Listeners Tab Lengkapi Berkas
      container.querySelector('#btn-save-ktp')?.addEventListener('click', async (e) => {
        const input = container.querySelector('#doc-ktp-input');
        const file = input?.files?.[0];
        if (!file) {
          onToast?.('Pilih file gambar KTP terlebih dahulu.', 'warning');
          return;
        }
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          userDocs = await saveKtpBase64(user.uid, file);
          onToast?.('File KTP berhasil disimpan.', 'success');
          render();
        } catch (err) {
          onToast?.(err?.message || 'Gagal menyimpan KTP.', 'error');
          btn.disabled = false;
          btn.textContent = 'Simpan KTP';
        }
      });

      const bindStorageUpload = (btnId, inputId, docKey, label) => {
        container.querySelector(`#${btnId}`)?.addEventListener('click', async (e) => {
          const input = container.querySelector(`#${inputId}`);
          const file = input?.files?.[0];
          if (!file) {
            onToast?.(`Pilih file ${label} terlebih dahulu.`, 'warning');
            return;
          }
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Mengunggah...';
          try {
            userDocs = await uploadUserStorageDocument(
              user.uid,
              docKey,
              file,
              userDocs?.[docKey] || null
            );
            onToast?.(`${label} berhasil diunggah.`, 'success');
            render();
          } catch (err) {
            onToast?.(err?.message || `Gagal mengunggah ${label}.`, 'error');
            btn.disabled = false;
            btn.textContent = `Unggah ${label}`;
          }
        });
      };

      bindStorageUpload('btn-upload-foto', 'doc-foto-input', 'foto', 'Foto');
      bindStorageUpload('btn-upload-ijazah', 'doc-ijazah-input', 'ijazah', 'Ijazah');
      bindStorageUpload('btn-upload-bpjs', 'doc-bpjs-input', 'bpjs', 'Kartu BPJS');

      container.querySelector('#doc-npwp-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const numberVal = container.querySelector('#doc-npwp-number')?.value || '';
        const file = container.querySelector('#doc-npwp-file')?.files?.[0] || null;
        const btn = container.querySelector('#btn-save-npwp');
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
        try {
          userDocs = await saveNpwpDatabase(user.uid, {
            number: numberVal,
            file,
            existingNpwp: userDocs?.npwp || null
          });
          onToast?.('Data NPWP berhasil disimpan.', 'success');
          render();
        } catch (err) {
          onToast?.(err?.message || 'Gagal menyimpan NPWP.', 'error');
          btn.disabled = false;
          btn.textContent = 'Simpan NPWP';
        }
      });
    }
  }

  // Render awal & muat data berkas di background
  render();
  getUserDocuments(user?.uid)
    .then((docData) => {
      userDocs = docData;
      docsLoading = false;
      render();
    })
    .catch((err) => {
      docsError = err?.message || 'Gagal memuat berkas.';
      docsLoading = false;
      render();
    });
}
