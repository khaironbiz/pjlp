<script>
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
  import { formatDateID } from '../utils/format.js';

  let { user, institutionProfile = null, onStatusApproved, onLogout, onToast } = $props();

  let currentUser = $state(null);
  let activeTab = $state('welcome'); // 'welcome' | 'documents'
  let userDocs = $state(null);
  let docsLoading = $state(true);
  let docsError = $state('');
  let nowMs = $state(Date.now());
  let checkingApproval = $state(false);

  let ktpFile = $state(null);
  let fotoFile = $state(null);
  let ijazahFile = $state(null);
  let npwpNumber = $state('');
  let npwpFile = $state(null);
  let bpjsFile = $state(null);

  let busyKey = $state('');

  $effect(() => {
    currentUser = user;
  });

  $effect(() => {
    const uid = currentUser?.uid;
    if (!uid) return;
    docsLoading = true;
    docsError = '';
    getUserDocuments(uid)
      .then((docData) => {
        userDocs = docData;
        npwpNumber = docData?.npwp?.number || '';
      })
      .catch((err) => {
        docsError = err?.message || 'Gagal memuat berkas.';
      })
      .finally(() => {
        docsLoading = false;
      });
  });

  $effect(() => {
    if (activeTab !== 'welcome') return;
    nowMs = Date.now();
    const timer = setInterval(() => {
      nowMs = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  let isRejected = $derived(currentUser?.approvalStatus === 'rejected');
  let requestedRoleLabel = $derived(
    currentUser?.requestedRoleName || getRoleDisplayName(currentUser?.requestedRole || '')
  );
  let registeredAt = $derived(
    currentUser?.registeredAt || currentUser?.updatedAt || new Date().toISOString()
  );
  let elapsed = $derived(formatElapsedDaysHours(registeredAt, nowMs));
  let comp = $derived(getDocumentCompleteness(userDocs));

  async function handleLogoutClick() {
    await logout();
    onLogout?.();
  }

  async function handleCheckApproval() {
    checkingApproval = true;
    try {
      const fresh = await refreshCurrentUserProfile(currentUser);
      if (
        fresh &&
        fresh.role !== 'guest' &&
        fresh.approvalStatus !== 'pending' &&
        fresh.approvalStatus !== 'rejected'
      ) {
        onToast?.('Akun Anda telah disetujui! Memuat aplikasi...', 'success');
        onStatusApproved?.(fresh);
        return;
      }
      if (fresh && fresh.approvalStatus === 'rejected') {
        currentUser = fresh;
        onToast?.('Pendaftaran Anda berstatus ditolak oleh Admin.', 'warning');
        return;
      }
      onToast?.('Masih menunggu persetujuan dari Admin.', 'warning');
    } catch (err) {
      onToast?.(err?.message || 'Gagal memeriksa status akun.', 'error');
    } finally {
      checkingApproval = false;
    }
  }

  async function handleSaveKtp() {
    if (!ktpFile) {
      onToast?.('Pilih file gambar KTP terlebih dahulu.', 'warning');
      return;
    }
    busyKey = 'ktp';
    try {
      userDocs = await saveKtpBase64(currentUser.uid, ktpFile);
      ktpFile = null;
      onToast?.('File KTP berhasil disimpan.', 'success');
    } catch (err) {
      onToast?.(err?.message || 'Gagal menyimpan KTP.', 'error');
    } finally {
      busyKey = '';
    }
  }

  async function handleUploadStorage(docKey, file, label) {
    if (!file) {
      onToast?.(`Pilih file ${label} terlebih dahulu.`, 'warning');
      return;
    }
    busyKey = docKey;
    try {
      userDocs = await uploadUserStorageDocument(
        currentUser.uid,
        docKey,
        file,
        userDocs?.[docKey] || null
      );
      if (docKey === 'foto') fotoFile = null;
      if (docKey === 'ijazah') ijazahFile = null;
      if (docKey === 'bpjs') bpjsFile = null;
      onToast?.(`${label} berhasil diunggah.`, 'success');
    } catch (err) {
      onToast?.(err?.message || `Gagal mengunggah ${label}.`, 'error');
    } finally {
      busyKey = '';
    }
  }

  async function handleSaveNpwp(e) {
    e.preventDefault();
    busyKey = 'npwp';
    try {
      userDocs = await saveNpwpDatabase(currentUser.uid, {
        number: npwpNumber,
        file: npwpFile,
        existingNpwp: userDocs?.npwp || null
      });
      npwpFile = null;
      onToast?.('Data NPWP berhasil disimpan.', 'success');
    } catch (err) {
      onToast?.(err?.message || 'Gagal menyimpan NPWP.', 'error');
    } finally {
      busyKey = '';
    }
  }
</script>

{#snippet storagePreview(record, altText)}
  {#if record?.url}
    {#if String(record.mimeType || '').includes('pdf')}
      <div class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
        <div class="min-w-0">
          <div class="font-semibold text-slate-700 truncate">{record.originalName || 'Dokumen.pdf'}</div>
          <div class="text-[11px] text-slate-500">
            PDF • {formatBytes(record.sizeBytes)} • {formatDateTimeID(record.updatedAt)}
          </div>
        </div>
        <a
          href={record.url}
          target="_blank"
          rel="noopener"
          class="btn-secondary text-xs px-3 py-2 sm:py-1 shrink-0 touch-manipulation"
        >
          Buka PDF
        </a>
      </div>
    {:else}
      <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
        <a href={record.url} target="_blank" rel="noopener" class="shrink-0">
          <img
            src={record.url}
            alt={altText}
            class="w-20 h-16 object-cover rounded-lg border border-slate-200 bg-white"
          />
        </a>
        <div class="min-w-0 flex-1 text-xs space-y-0.5">
          <div class="font-semibold text-slate-700 truncate">{record.originalName || altText}</div>
          <div class="text-[11px] text-slate-500">
            {formatBytes(record.sizeBytes)} • {formatDateTimeID(record.updatedAt)}
          </div>
          <a
            href={record.url}
            target="_blank"
            rel="noopener"
            class="inline-block text-[11px] font-semibold text-teal-700 hover:underline"
          >
            Lihat ukuran penuh
          </a>
        </div>
      </div>
    {/if}
  {/if}
{/snippet}

<div class="min-h-screen flex flex-col bg-slate-100">
  <!-- Header Guest -->
  <header class="bg-teal-800 text-white shadow-sm sticky top-0 z-20">
    <div class="max-w-3xl mx-auto px-4">
      <div class="py-3.5 flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          {#if institutionProfile?.logoUrl}
            <img
              src={institutionProfile.logoUrl}
              alt={institutionProfile.institutionName || 'Logo'}
              class="w-9 h-9 rounded-lg bg-white/95 object-contain p-1 shrink-0 shadow-sm"
            />
          {/if}
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="font-bold text-sm sm:text-base truncate">
                {institutionProfile?.appName || 'Sistem Manajemen Kinerja PJLP'}
              </span>
              <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-400 text-slate-900 shrink-0">
                GUEST
              </span>
            </div>
            <div class="text-[11px] text-teal-100 truncate">
              {#if institutionProfile?.institutionName}{institutionProfile.institutionName} • {/if}
              {currentUser?.displayName || currentUser?.email || 'Pengguna Baru'}
            </div>
          </div>
        </div>
        <button
          type="button"
          id="btn-guest-logout"
          onclick={handleLogoutClick}
          class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors shrink-0 touch-manipulation"
        >
          Keluar
        </button>
      </div>

      <!-- Tabs Halaman Guest -->
      <nav class="flex gap-1.5 overflow-x-auto flex-nowrap pb-2.5" aria-label="Navigasi Guest">
        <button
          type="button"
          onclick={() => (activeTab = 'welcome')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 sm:py-1.5 text-xs sm:text-sm font-medium transition-colors {activeTab === 'welcome'
            ? 'bg-white text-teal-900 shadow-sm'
            : 'text-teal-100 hover:bg-white/10'}"
        >
          Selamat Datang
        </button>
        <button
          type="button"
          onclick={() => (activeTab = 'documents')}
          class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3.5 py-2 sm:py-1.5 text-xs sm:text-sm font-medium transition-colors flex items-center gap-1.5 {activeTab === 'documents'
            ? 'bg-white text-teal-900 shadow-sm'
            : 'text-teal-100 hover:bg-white/10'}"
        >
          <span>Lengkapi Berkas</span>
          <span
            class="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold {comp.isComplete
              ? 'bg-emerald-500 text-white'
              : 'bg-amber-400 text-slate-900'}"
          >
            {docsLoading ? '...' : `${comp.completedCount}/${comp.totalCount}`}
          </span>
        </button>
      </nav>
    </div>
  </header>

  <!-- Main Content -->
  <main class="flex-1 max-w-3xl w-full mx-auto px-4 py-6 sm:py-8 space-y-5">
    {#if activeTab === 'welcome'}
      <div class="card overflow-hidden">
        <div
          class="{isRejected
            ? 'bg-rose-700'
            : 'bg-gradient-to-r from-teal-700 to-emerald-700'} px-6 py-6 text-white"
        >
          <div class="flex items-start gap-4">
            <div class="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
              {#if isRejected}
                <svg class="w-7 h-7 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
              {:else}
                <svg class="w-7 h-7 text-white" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                  />
                </svg>
              {/if}
            </div>
            <div class="space-y-1">
              <h1 class="text-xl sm:text-2xl font-bold leading-tight">
                {isRejected ? 'Pendaftaran Anda Belum Disetujui' : 'Selamat Datang!'}
              </h1>
              <p class="text-sm text-white/95 leading-relaxed">
                {isRejected
                  ? 'Mohon maaf, pendaftaran akun Anda ditolak oleh Admin.'
                  : 'Terima kasih, pendaftaran Anda telah diterima.'}
              </p>
            </div>
          </div>
        </div>

        <div class="p-5 sm:p-6 space-y-5">
          {#if isRejected}
            <div class="rounded-xl bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800 space-y-1">
              <div class="font-bold">Status: Ditolak oleh Admin</div>
              {#if currentUser?.rejectionReason}
                <div>Alasan: <strong>{currentUser.rejectionReason}</strong></div>
              {/if}
              <div class="text-xs text-rose-700">Silakan hubungi Admin untuk informasi lebih lanjut.</div>
            </div>
          {:else}
            <div class="rounded-xl bg-amber-50 border border-amber-200 p-4 flex items-start gap-3">
              <div class="w-2.5 h-2.5 rounded-full bg-amber-500 mt-1.5 animate-pulse shrink-0"></div>
              <div class="space-y-1">
                <div class="text-sm font-bold text-amber-900">
                  Saat ini sedang menunggu persetujuan dari Admin
                </div>
                <p class="text-xs text-amber-800 leading-relaxed">
                  Akun Anda saat ini berstatus <strong>Guest</strong>. Sambil menunggu validasi Admin untuk role <strong>{requestedRoleLabel}</strong>, silakan lengkapi berkas persyaratan pada tab <strong>Lengkapi Berkas</strong>.
                </p>
              </div>
            </div>
          {/if}

          <!-- Ringkasan Kelengkapan Berkas -->
          <div class="rounded-xl bg-teal-50/70 border border-teal-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="space-y-1">
              <div class="text-xs font-bold uppercase tracking-wide text-teal-800">
                Kelengkapan Berkas Persyaratan
              </div>
              <div class="text-sm font-semibold text-slate-800">
                {#if docsLoading}
                  Memeriksa kelengkapan berkas...
                {:else if comp.isComplete}
                  Seluruh berkas (5/5) sudah dilengkapi!
                {:else}
                  {comp.completedCount} dari {comp.totalCount} berkas sudah dilengkapi ({comp.percent}%)
                {/if}
              </div>
            </div>
            <button
              type="button"
              id="btn-goto-documents"
              onclick={() => (activeTab = 'documents')}
              class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs"
            >
              {comp.isComplete ? 'Lihat / Perbarui Berkas' : 'Lengkapi Berkas Sekarang'}
            </button>
          </div>

          <!-- Counter Waktu Menunggu -->
          <div class="rounded-xl bg-slate-50 border border-slate-200 p-5 text-center space-y-1.5">
            <div class="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Waktu Sejak Registrasi Sampai Sekarang
            </div>
            <div id="guest-elapsed-main" class="text-3xl sm:text-4xl font-extrabold text-teal-800 tracking-tight">
              {elapsed.label}
            </div>
            <div id="guest-elapsed-sub" class="text-xs font-medium text-slate-500">
              ({elapsed.detailLabel})
            </div>
            <div class="text-[11px] text-slate-400 pt-1">
              Waktu Registrasi: {formatDateTimeID(registeredAt)}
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
                <div class="font-semibold text-slate-800 mt-0.5">
                  {currentUser?.firstName || currentUser?.displayName || '-'}
                </div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Nama Belakang</div>
                <div class="font-semibold text-slate-800 mt-0.5">{currentUser?.lastName || '-'}</div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">NIP</div>
                <div class="font-semibold text-slate-800 mt-0.5">{currentUser?.nip || '-'}</div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Gender</div>
                <div class="font-semibold text-slate-800 mt-0.5">{currentUser?.gender || '-'}</div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Tanggal Lahir</div>
                <div class="font-semibold text-slate-800 mt-0.5">
                  {currentUser?.birthDate ? formatDateID(currentUser.birthDate) : '-'}
                </div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Nomor WhatsApp</div>
                <div class="font-semibold text-slate-800 mt-0.5">{currentUser?.whatsapp || '-'}</div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Email</div>
                <div class="font-semibold text-teal-700 mt-0.5 break-all">{currentUser?.email || '-'}</div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Role Diajukan (Token)</div>
                <div class="mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span class="font-semibold text-slate-800">{requestedRoleLabel}</span>
                  {#if currentUser?.requestedRole}
                    <span class="badge-slate uppercase text-[10px]">{currentUser.requestedRole}</span>
                  {/if}
                </div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Role Saat Ini</div>
                <div class="mt-0.5"><span class="badge-yellow uppercase">GUEST</span></div>
              </div>
              <div class="rounded-lg bg-slate-50 border border-slate-200/80 px-3.5 py-2.5">
                <div class="text-[11px] font-semibold uppercase text-slate-400">Token Registrasi</div>
                <div class="font-mono text-xs font-semibold text-slate-700 mt-0.5">
                  {currentUser?.registrationTokenId || '-'}
                </div>
              </div>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              id="btn-check-approval"
              disabled={checkingApproval}
              onclick={handleCheckApproval}
              class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 text-xs sm:text-sm"
            >
              {checkingApproval ? 'Memeriksa status...' : 'Periksa Status Persetujuan'}
            </button>
            <button
              type="button"
              id="btn-guest-logout-bottom"
              onclick={handleLogoutClick}
              class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 text-xs sm:text-sm"
            >
              Keluar dari Akun
            </button>
          </div>
        </div>
      </div>
    {:else if docsLoading}
      <div class="card p-8 text-center text-sm text-slate-500">Memuat berkas tersimpan...</div>
    {:else}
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
            <span class={comp.isComplete ? 'badge-green' : 'badge-yellow'}>
              {comp.completedCount} / {comp.totalCount} Lengkap ({comp.percent}%)
            </span>
          </div>
          <div class="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
            <div
              class="h-full {comp.isComplete ? 'bg-emerald-600' : 'bg-teal-600'} transition-all"
              style="width: {comp.percent}%"
            ></div>
          </div>
          {#if docsError}
            <div class="rounded-lg bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-700">
              {docsError}
            </div>
          {/if}
        </div>

        <!-- 1. File KTP -->
        <div class="card p-4 space-y-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-slate-800">1. File KTP</h3>
              <span class={userDocs?.ktp?.base64 ? 'badge-green' : 'badge-yellow'}>
                {userDocs?.ktp?.base64 ? 'Sudah Diunggah' : 'Belum Lengkap'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Unggah foto KTP yang jelas dan mudah dibaca (format JPG, PNG, atau WEBP).
            </p>
          </div>

          {#if userDocs?.ktp?.base64}
            <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
              <img
                src={userDocs.ktp.base64}
                alt="Preview KTP"
                class="w-24 h-16 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
              />
              <div class="min-w-0 flex-1 text-xs space-y-0.5">
                <div class="font-semibold text-slate-700 truncate">{userDocs.ktp.originalName || 'KTP'}</div>
                <div class="text-[11px] text-slate-500">
                  {formatBytes(userDocs.ktp.sizeBytes)} • {formatDateTimeID(userDocs.ktp.updatedAt)}
                </div>
              </div>
            </div>
          {/if}

          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              id="doc-ktp-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onchange={(e) => (ktpFile = e.currentTarget.files?.[0] || null)}
              class="flex-1 w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button
              type="button"
              id="btn-save-ktp"
              disabled={busyKey === 'ktp'}
              onclick={handleSaveKtp}
              class="btn-primary touch-manipulation w-full sm:w-auto text-xs px-4 py-2.5 sm:py-2 shrink-0"
            >
              {busyKey === 'ktp' ? 'Menyimpan...' : userDocs?.ktp?.base64 ? 'Ganti KTP' : 'Simpan KTP'}
            </button>
          </div>
        </div>

        <!-- 2. File Foto -->
        <div class="card p-4 space-y-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-slate-800">2. File Foto</h3>
              <span class={userDocs?.foto?.url ? 'badge-green' : 'badge-yellow'}>
                {userDocs?.foto?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Unggah pas foto terbaru (format JPG, PNG, atau WEBP, maks. 5 MB).
            </p>
          </div>

          {@render storagePreview(userDocs?.foto, 'Pas Foto')}

          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              id="doc-foto-input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onchange={(e) => (fotoFile = e.currentTarget.files?.[0] || null)}
              class="flex-1 w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button
              type="button"
              id="btn-upload-foto"
              disabled={busyKey === 'foto'}
              onclick={() => handleUploadStorage('foto', fotoFile, 'Foto')}
              class="btn-primary touch-manipulation w-full sm:w-auto text-xs px-4 py-2.5 sm:py-2 shrink-0"
            >
              {busyKey === 'foto' ? 'Mengunggah...' : userDocs?.foto?.url ? 'Ganti Foto' : 'Unggah Foto'}
            </button>
          </div>
        </div>

        <!-- 3. Ijazah -->
        <div class="card p-4 space-y-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-slate-800">3. Ijazah</h3>
              <span class={userDocs?.ijazah?.url ? 'badge-green' : 'badge-yellow'}>
                {userDocs?.ijazah?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Unggah scan atau foto Ijazah terakhir (format JPG, PNG, WEBP, atau PDF, maks. 5 MB).
            </p>
          </div>

          {@render storagePreview(userDocs?.ijazah, 'Ijazah')}

          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              id="doc-ijazah-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onchange={(e) => (ijazahFile = e.currentTarget.files?.[0] || null)}
              class="flex-1 w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button
              type="button"
              id="btn-upload-ijazah"
              disabled={busyKey === 'ijazah'}
              onclick={() => handleUploadStorage('ijazah', ijazahFile, 'Ijazah')}
              class="btn-primary touch-manipulation w-full sm:w-auto text-xs px-4 py-2.5 sm:py-2 shrink-0"
            >
              {busyKey === 'ijazah'
                ? 'Mengunggah...'
                : userDocs?.ijazah?.url
                  ? 'Ganti Ijazah'
                  : 'Unggah Ijazah'}
            </button>
          </div>
        </div>

        <!-- 4. NPWP -->
        <div class="card p-4 space-y-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-slate-800">4. NPWP</h3>
              <span class={userDocs?.npwp?.number || userDocs?.npwp?.base64 ? 'badge-green' : 'badge-yellow'}>
                {userDocs?.npwp?.number || userDocs?.npwp?.base64 ? 'Tersimpan' : 'Belum Lengkap'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Masukkan Nomor NPWP (15/16 digit) dan opsional unggah foto/scan kartu NPWP.
            </p>
          </div>

          {#if userDocs?.npwp?.base64}
            <div class="flex items-center gap-3 rounded-lg bg-slate-50 border border-slate-200 p-2.5">
              <img
                src={userDocs.npwp.base64}
                alt="Preview NPWP"
                class="w-24 h-16 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
              />
              <div class="min-w-0 flex-1 text-xs space-y-0.5">
                <div class="font-semibold text-slate-700 truncate">
                  {userDocs.npwp.originalName || 'Kartu NPWP'}
                </div>
                <div class="text-[11px] text-slate-500">
                  {formatBytes(userDocs.npwp.sizeBytes)} • {formatDateTimeID(userDocs.npwp.updatedAt)}
                </div>
              </div>
            </div>
          {/if}

          <form id="doc-npwp-form" class="space-y-2.5" onsubmit={handleSaveNpwp}>
            <div>
              <label for="doc-npwp-number" class="label-field">Nomor NPWP</label>
              <input
                id="doc-npwp-number"
                type="text"
                bind:value={npwpNumber}
                placeholder="Contoh: 12.345.678.9-012.000 atau 16 digit NIK/NPWP"
                class="input-field font-mono"
              />
            </div>
            <div>
              <label for="doc-npwp-file" class="label-field">Foto / Scan Kartu NPWP (Opsional)</label>
              <input
                id="doc-npwp-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onchange={(e) => (npwpFile = e.currentTarget.files?.[0] || null)}
                class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
              />
            </div>
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <span class="text-[11px] text-slate-400">
                {#if userDocs?.npwp?.updatedAt}
                  Terakhir disimpan: {formatDateTimeID(userDocs.npwp.updatedAt)}
                {/if}
              </span>
              <button
                type="submit"
                id="btn-save-npwp"
                disabled={busyKey === 'npwp'}
                class="btn-primary touch-manipulation w-full sm:w-auto text-xs px-4 py-2.5 sm:py-2 shrink-0"
              >
                {busyKey === 'npwp' ? 'Menyimpan...' : 'Simpan NPWP'}
              </button>
            </div>
          </form>
        </div>

        <!-- 5. Kartu BPJS -->
        <div class="card p-4 space-y-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm font-bold text-slate-800">5. Kartu BPJS</h3>
              <span class={userDocs?.bpjs?.url ? 'badge-green' : 'badge-yellow'}>
                {userDocs?.bpjs?.url ? 'Sudah Diunggah' : 'Belum Lengkap'}
              </span>
            </div>
            <p class="text-xs text-slate-500 mt-0.5">
              Unggah foto atau scan Kartu BPJS Kesehatan/Ketenagakerjaan (JPG, PNG, WEBP, atau PDF, maks. 5 MB).
            </p>
          </div>

          {@render storagePreview(userDocs?.bpjs, 'Kartu BPJS')}

          <div class="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              id="doc-bpjs-input"
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onchange={(e) => (bpjsFile = e.currentTarget.files?.[0] || null)}
              class="flex-1 w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <button
              type="button"
              id="btn-upload-bpjs"
              disabled={busyKey === 'bpjs'}
              onclick={() => handleUploadStorage('bpjs', bpjsFile, 'Kartu BPJS')}
              class="btn-primary touch-manipulation w-full sm:w-auto text-xs px-4 py-2.5 sm:py-2 shrink-0"
            >
              {busyKey === 'bpjs'
                ? 'Mengunggah...'
                : userDocs?.bpjs?.url
                  ? 'Ganti Kartu BPJS'
                  : 'Unggah Kartu BPJS'}
            </button>
          </div>
        </div>
      </div>
    {/if}
  </main>
</div>
