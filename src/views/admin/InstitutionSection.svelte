<script>
  import { onMount } from 'svelte';
  import {
    compressLogoImageToDataUrl,
    getInstitutionProfile,
    normalizePjlpCoordinator,
    recordAuditLog,
    saveInstitutionProfile
  } from '../../services/adminService.js';
  import { listUsers, normalizeUserRoles } from '../../services/authService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let loading = $state(true);
  let saving = $state(false);
  let manajemenUsers = $state([]);

  let logoUrl = $state('');
  let institutionName = $state('');
  let appName = $state('Sistem Manajemen Kinerja PJLP');
  let unitSubtitle = $state('');
  let address = $state('');
  let contact = $state('');
  let coordUid = $state('');
  let coordDelegateUid = $state('');
  let coordTitle = $state('Koordinator PJLP');
  let signatoryTitle = $state('');
  let signatoryName = $state('');
  let signatoryNip = $state('');
  let printFooterNote = $state('');
  let logoFileEl = $state(null);

  async function handleLogoChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      logoUrl = await compressLogoImageToDataUrl(file, 256);
      callbacks.onToast('Pratinjau logo diperbarui. Klik Simpan untuk menerapkan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memproses file logo.', 'error');
      e.target.value = '';
    }
  }

  function handleRemoveLogo() {
    logoUrl = '';
    if (logoFileEl) logoFileEl.value = '';
  }

  async function handleSave(e) {
    e.preventDefault();
    saving = true;
    try {
      const coordUser = manajemenUsers.find((u) => u.uid === coordUid) || null;
      const delegateUser =
        coordDelegateUid && coordDelegateUid !== coordUid
          ? manajemenUsers.find((u) => u.uid === coordDelegateUid) || null
          : null;

      const saved = await saveInstitutionProfile(
        {
          appName,
          institutionName,
          unitSubtitle,
          logoUrl,
          address,
          contact,
          signatoryTitle,
          signatoryName,
          signatoryNip,
          printFooterNote,
          pjlpCoordinator: {
            uid: coordUser?.uid || '',
            name: coordUser?.displayName || coordUser?.username || '',
            nip: coordUser?.nip || '',
            title: coordTitle.trim() || 'Koordinator PJLP',
            delegateUid: delegateUser?.uid || '',
            delegateName: delegateUser?.displayName || delegateUser?.username || ''
          }
        },
        currentUser
      );
      await recordAuditLog(
        {
          action: 'UPDATE_INSTITUTION_PROFILE',
          target: 'institution_profile',
          detail: `${saved.institutionName}${saved.logoUrl ? ' (dengan logo)' : ' (tanpa logo)'}`
        },
        currentUser
      );
      callbacks.onInstitutionUpdated?.(saved);
      callbacks.onToast('Identitas perusahaan & logo berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan identitas perusahaan.', 'error');
    } finally {
      saving = false;
    }
  }

  onMount(async () => {
    try {
      const [prof, allUsers] = await Promise.all([
        getInstitutionProfile({ forceRefresh: true }),
        listUsers().catch(() => [])
      ]);
      manajemenUsers = (allUsers || []).filter(
        (u) => !u.isInvite && u.active !== false && normalizeUserRoles(u).includes('manajemen')
      );
      const curCoord = normalizePjlpCoordinator(prof.pjlpCoordinator);
      logoUrl = prof.logoUrl || '';
      institutionName = prof.institutionName || '';
      appName = prof.appName || 'Sistem Manajemen Kinerja PJLP';
      unitSubtitle = prof.unitSubtitle || '';
      address = prof.address || '';
      contact = prof.contact || '';
      coordUid = curCoord.uid || '';
      coordDelegateUid = curCoord.delegateUid || '';
      coordTitle = curCoord.title || 'Koordinator PJLP';
      signatoryTitle = prof.signatoryTitle || '';
      signatoryName = prof.signatoryName || '';
      signatoryNip = prof.signatoryNip || '';
      printFooterNote = prof.printFooterNote || '';
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat identitas perusahaan &amp; logo...</div>
{:else}
  <div class="card p-4 space-y-4 max-w-2xl">
    <div class="border-b border-slate-100 pb-2.5">
      <h3 class="text-sm font-bold text-slate-800">Identitas Perusahaan, Logo &amp; Kop Cetak</h3>
      <p class="text-xs text-slate-500 mt-0.5">
        Nama perusahaan dan logo akan tampil secara dinamis di Header Aplikasi, Halaman Login, Registrasi, Guest, dan Kop Cetak Laporan PDF.
      </p>
    </div>

    <form onsubmit={handleSave} class="space-y-4">
      <!-- Logo Perusahaan -->
      <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
        <span class="label-field mb-0">Logo Perusahaan / Instansi</span>
        <div class="flex flex-col sm:flex-row sm:items-center gap-3.5">
          <div class="w-20 h-20 rounded-xl border border-slate-200 bg-white flex items-center justify-center overflow-hidden shrink-0 shadow-sm">
            {#if logoUrl}
              <img src={logoUrl} alt="Logo Perusahaan" class="w-full h-full object-contain p-1.5" />
            {:else}
              <span class="text-[11px] text-slate-400 text-center px-2">Belum ada logo</span>
            {/if}
          </div>
          <div class="flex-1 space-y-2 min-w-0">
            <input
              bind:this={logoFileEl}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onchange={handleLogoChange}
              class="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100"
            />
            <div class="flex flex-wrap items-center gap-2">
              {#if logoUrl}
                <button
                  type="button"
                  onclick={handleRemoveLogo}
                  class="btn-secondary touch-manipulation text-xs px-3 py-1.5 text-rose-700 border-rose-200 hover:bg-rose-50"
                >
                  Hapus Logo
                </button>
              {/if}
              <span class="text-[11px] text-slate-500">
                Format PNG (transparan), JPG, WebP, atau SVG. Otomatis dioptimalkan hingga 256px.
              </span>
            </div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="label-field" for="inst-prof-name">
            Nama Perusahaan / Instansi <span class="text-rose-600">*</span>
          </label>
          <input
            id="inst-prof-name"
            type="text"
            required
            class="input-field"
            placeholder="Contoh: Rumah Sakit Pusat Otak Nasional"
            bind:value={institutionName}
          />
        </div>
        <div>
          <label class="label-field" for="inst-prof-appname">Nama Aplikasi (Header &amp; Tab Browser)</label>
          <input
            id="inst-prof-appname"
            type="text"
            required
            class="input-field"
            placeholder="Contoh: Sistem Manajemen Kinerja PJLP"
            bind:value={appName}
          />
        </div>
      </div>

      <div>
        <label class="label-field" for="inst-prof-sub">Sub-Judul / Unit Kerja</label>
        <input
          id="inst-prof-sub"
          type="text"
          class="input-field"
          placeholder="Contoh: Sistem Pelaporan Operasional Multi-Ruangan PJLP"
          bind:value={unitSubtitle}
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="label-field" for="inst-prof-addr">Alamat Perusahaan / Instansi</label>
          <input
            id="inst-prof-addr"
            type="text"
            class="input-field"
            placeholder="Jl. MT Haryono Kav. 11, Jakarta Timur"
            bind:value={address}
          />
        </div>
        <div>
          <label class="label-field" for="inst-prof-contact">Telepon / Email</label>
          <input
            id="inst-prof-contact"
            type="text"
            class="input-field"
            placeholder="(021) 29373377 / info@perusahaan.co.id"
            bind:value={contact}
          />
        </div>
      </div>

      <!-- Penetapan Koordinator PJLP Aktif -->
      <div class="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 space-y-3">
        <div>
          <span class="label-field text-indigo-900 mb-0">Penetapan Koordinator PJLP Aktif (1 Orang)</span>
          <p class="text-[11px] text-slate-600 mt-0.5">
            Dipilih dari user ber-role <strong>Manajemen</strong>. Hanya akun yang ditetapkan di sini yang berwenang memverifikasi/mengunci Laporan Akhir Shift Gabungan &amp; tercantum sebagai penandatangan cetak PDF, sedangkan user Manajemen lainnya tetap <em>read-only</em>.
          </p>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="label-field" for="inst-coord-uid">Koordinator PJLP Aktif</label>
            <select id="inst-coord-uid" class="input-field touch-manipulation" bind:value={coordUid}>
              <option value="">-- Belum ditetapkan --</option>
              {#each manajemenUsers as u (u.uid)}
                <option value={u.uid}>
                  {u.displayName || u.username}{u.nip ? ` (${u.nip})` : ''}
                </option>
              {/each}
            </select>
            {#if manajemenUsers.length === 0}
              <p class="text-[11px] text-amber-700 mt-1">
                Belum ada user aktif ber-role Manajemen. Tambahkan di menu Users terlebih dahulu.
              </p>
            {/if}
          </div>
          <div>
            <label class="label-field" for="inst-coord-delegate-uid">Plh. / Pengganti Sementara (Opsional)</label>
            <select
              id="inst-coord-delegate-uid"
              class="input-field touch-manipulation"
              bind:value={coordDelegateUid}
            >
              <option value="">-- Tidak ada Plh. --</option>
              {#each manajemenUsers as u (u.uid)}
                <option value={u.uid}>
                  {u.displayName || u.username}{u.nip ? ` (${u.nip})` : ''}
                </option>
              {/each}
            </select>
          </div>
        </div>
        <div>
          <label class="label-field" for="inst-coord-title">Label Jabatan Koordinator (Cetak PDF)</label>
          <input
            id="inst-coord-title"
            type="text"
            class="input-field"
            placeholder="Koordinator PJLP"
            bind:value={coordTitle}
          />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label class="label-field" for="inst-prof-sig-title">Jabatan Penandatangan</label>
          <input
            id="inst-prof-sig-title"
            type="text"
            class="input-field"
            placeholder="Koordinator / Ka.Ru"
            bind:value={signatoryTitle}
          />
        </div>
        <div>
          <label class="label-field" for="inst-prof-sig-name">Nama Pejabat Default</label>
          <input
            id="inst-prof-sig-name"
            type="text"
            class="input-field"
            placeholder="Opsional"
            bind:value={signatoryName}
          />
        </div>
        <div>
          <label class="label-field" for="inst-prof-sig-nip">NIP Pejabat Default</label>
          <input
            id="inst-prof-sig-nip"
            type="text"
            class="input-field"
            placeholder="Opsional"
            bind:value={signatoryNip}
          />
        </div>
      </div>

      <div>
        <label class="label-field" for="inst-prof-footer">Catatan Footer Cetak (Opsional)</label>
        <input
          id="inst-prof-footer"
          type="text"
          class="input-field"
          placeholder="Contoh: Dokumen ini dicetak dari Sistem Manajemen Kinerja PJLP"
          bind:value={printFooterNote}
        />
      </div>

      <button
        type="submit"
        disabled={saving}
        class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm"
      >
        {saving ? 'Menyimpan...' : 'Simpan Konfigurasi Perusahaan & Logo'}
      </button>
    </form>
  </div>
{/if}
