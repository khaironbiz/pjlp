<script>
  import { isFirebaseConfigured } from '../../firebase.js';
  import { recordAuditLog } from '../../services/adminService.js';
  import {
    saveInstallation,
    seedDefaultInstallationsToFirestore,
    toggleInstallationActive
  } from '../../services/installationService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let allInsts = $derived(appState.installations || []);
  let units = $derived(appState.units || []);

  let search = $state('');
  let filterStatus = $state('ALL');

  let editingInstallation = $state(null);
  let instName = $state('');
  let instId = $state('');
  let instIdTouched = $state(false);
  let instCode = $state('');
  let instHead = $state('');
  let instDesc = $state('');
  let saving = $state(false);

  let unitsByInst = $derived.by(() => {
    const map = {};
    for (const u of units) {
      const key = u.installationId || '';
      if (!key) continue;
      if (!map[key]) map[key] = [];
      map[key].push(u);
    }
    return map;
  });

  let filteredInsts = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return allInsts.filter((inst) => {
      if (filterStatus === 'ACTIVE' && inst.active === false) return false;
      if (filterStatus === 'ARCHIVED' && inst.active !== false) return false;
      if (q) {
        const hay =
          `${inst.name || ''} ${inst.code || ''} ${inst.installationId || ''} ${inst.headName || ''} ${inst.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  function resetForm() {
    editingInstallation = null;
    instName = '';
    instId = '';
    instIdTouched = false;
    instCode = '';
    instHead = '';
    instDesc = '';
  }

  function startEdit(inst) {
    editingInstallation = inst;
    instName = inst.name || '';
    instId = inst.installationId || '';
    instIdTouched = true;
    instCode = inst.code || '';
    instHead = inst.headName || '';
    instDesc = inst.description || '';
  }

  function handleNameInput() {
    if (!editingInstallation && !instIdTouched) {
      instId = instName
        .toLowerCase()
        .replace(/^instalasi\s+/i, 'inst-')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
    }
  }

  async function handleSeed() {
    try {
      const { installations: seeded, addedCount, skippedCount } =
        await seedDefaultInstallationsToFirestore();
      await recordAuditLog(
        {
          action: 'SEED_INSTALLATIONS',
          target: 'installations',
          detail: `Tambah ${addedCount} instalasi default baru (${skippedCount} sudah ada & tidak ditimpa)`
        },
        currentUser
      );
      callbacks.onInstallationsUpdated?.(seeded);
      callbacks.onToast(
        addedCount > 0
          ? `${addedCount} instalasi default baru ditambahkan (${skippedCount} instalasi yang sudah ada tetap dipertahankan).`
          : `Semua ${skippedCount} instalasi default sudah ada. Tidak ada data yang ditimpa.`,
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal seed instalasi.', 'error');
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    saving = true;
    try {
      const saved = await saveInstallation({
        installationId: instId,
        name: instName,
        code: instCode,
        headName: instHead,
        description: instDesc,
        active: editingInstallation ? editingInstallation.active !== false : true
      });
      await recordAuditLog(
        {
          action: editingInstallation ? 'EDIT_INSTALLATION' : 'ADD_INSTALLATION',
          target: saved.installationId,
          detail: `${saved.name}${saved.code ? ` (${saved.code})` : ''}`
        },
        currentUser
      );
      resetForm();
      await callbacks.onRefreshInstallations?.();
      callbacks.onToast('Data instalasi berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan instalasi.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleToggle(inst) {
    const nextActive = inst.active === false;
    try {
      await toggleInstallationActive(inst.installationId, nextActive);
      await recordAuditLog(
        {
          action: nextActive ? 'ACTIVATE_INSTALLATION' : 'ARCHIVE_INSTALLATION',
          target: inst.installationId
        },
        currentUser
      );
      await callbacks.onRefreshInstallations?.();
      callbacks.onToast(
        nextActive ? 'Instalasi diaktifkan kembali.' : 'Instalasi diarsipkan.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status instalasi.', 'error');
    }
  }
</script>

<div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
  <!-- Form Tambah / Edit Instalasi -->
  <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
    <div class="flex items-center justify-between border-b border-slate-100 pb-2">
      <h3 class="text-sm font-bold text-slate-800">
        {editingInstallation
          ? `Edit Instalasi: ${editingInstallation.name}`
          : 'Tambah Instalasi Baru'}
      </h3>
      {#if editingInstallation}
        <button
          type="button"
          onclick={resetForm}
          class="text-xs text-slate-500 hover:text-slate-800 touch-manipulation py-1"
        >
          Batal
        </button>
      {/if}
    </div>

    <form onsubmit={handleSave} class="space-y-3">
      <div>
        <label class="label-field" for="inst-name">Nama Instalasi</label>
        <input
          id="inst-name"
          type="text"
          required
          class="input-field"
          placeholder="Contoh: Instalasi Rawat Inap"
          bind:value={instName}
          oninput={handleNameInput}
        />
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label class="label-field" for="inst-id">ID Instalasi (slug unik)</label>
          <input
            id="inst-id"
            type="text"
            required
            readonly={Boolean(editingInstallation)}
            class="input-field font-mono text-xs"
            placeholder="contoh: inst-rawat-inap"
            bind:value={instId}
            oninput={() => (instIdTouched = true)}
          />
        </div>
        <div>
          <label class="label-field" for="inst-code">Kode Singkat (Opsional)</label>
          <input
            id="inst-code"
            type="text"
            class="input-field uppercase"
            placeholder="Contoh: IRNA"
            bind:value={instCode}
          />
        </div>
      </div>
      <div>
        <label class="label-field" for="inst-head">Kepala Instalasi (Opsional)</label>
        <input
          id="inst-head"
          type="text"
          class="input-field"
          placeholder="Nama Kepala Instalasi"
          bind:value={instHead}
        />
      </div>
      <div>
        <label class="label-field" for="inst-desc">Keterangan (Opsional)</label>
        <textarea
          id="inst-desc"
          rows="3"
          class="input-field"
          placeholder="Deskripsi ruang lingkup instalasi..."
          bind:value={instDesc}
        ></textarea>
      </div>
      <button
        type="submit"
        disabled={saving}
        class="btn-primary touch-manipulation w-full py-2.5 sm:py-2"
      >
        {saving ? 'Menyimpan...' : 'Simpan Instalasi'}
      </button>
    </form>
  </div>

  <!-- Daftar Instalasi -->
  <div class="card p-4 lg:col-span-7 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
      <h3 class="text-sm font-bold text-slate-800">
        Master Instalasi ({filteredInsts.length} / {allInsts.length})
      </h3>
      {#if isFirebaseConfigured}
        <button
          type="button"
          onclick={handleSeed}
          class="btn-secondary touch-manipulation text-xs py-1.5"
        >
          Seed Instalasi Default
        </button>
      {/if}
    </div>

    <p class="text-xs text-slate-500">
      Setiap ruangan dapat terhubung ke <strong>satu instalasi</strong> melalui menu <strong>Master Ruangan</strong>. Nonaktifkan instalasi yang tidak lagi digunakan (<em>soft-delete</em>) agar data historis tetap aman.
    </p>

    <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
      <input
        type="search"
        class="input-field sm:col-span-8"
        placeholder="Cari nama, kode, atau kepala instalasi..."
        bind:value={search}
      />
      <select class="input-field sm:col-span-4" bind:value={filterStatus}>
        <option value="ALL">Semua Status</option>
        <option value="ACTIVE">Aktif</option>
        <option value="ARCHIVED">Arsip</option>
      </select>
    </div>

    <div class="divide-y divide-slate-100">
      {#if filteredInsts.length === 0}
        <div class="py-6 text-center text-sm text-slate-500">
          Tidak ada instalasi yang cocok dengan filter.
        </div>
      {:else}
        {#each filteredInsts as inst (inst.installationId)}
          <div class="py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                <span>{inst.name}</span>
                {#if inst.code}
                  <span class="badge-slate font-mono">{inst.code}</span>
                {/if}
                <span class="text-xs font-mono text-slate-400">{inst.installationId}</span>
                <span class={inst.active !== false ? 'badge-green' : 'badge-slate'}>
                  {inst.active !== false ? 'Aktif' : 'Arsip'}
                </span>
              </div>
              {#if inst.headName || inst.description}
                <div class="text-xs text-slate-500">
                  {#if inst.headName}Ka. Instalasi: <strong>{inst.headName}</strong>{/if}
                  {#if inst.headName && inst.description} • {/if}
                  {#if inst.description}{inst.description}{/if}
                </div>
              {/if}
              <div class="flex flex-wrap items-center gap-1 pt-0.5">
                <span class="text-[11px] font-semibold text-teal-800">
                  {(unitsByInst[inst.installationId] || []).length} Ruangan:
                </span>
                {#if (unitsByInst[inst.installationId] || []).length === 0}
                  <span class="text-[11px] text-slate-400 italic">Belum ada ruangan terhubung</span>
                {:else}
                  {#each unitsByInst[inst.installationId] as u (u.unitId)}
                    <span class="inline-flex items-center rounded-md bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[11px] text-teal-800">
                      {u.name}
                    </span>
                  {/each}
                {/if}
              </div>
            </div>
            <div class="flex gap-1.5 shrink-0">
              <button
                type="button"
                onclick={() => startEdit(inst)}
                class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
              >
                Edit
              </button>
              <button
                type="button"
                onclick={() => handleToggle(inst)}
                class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1"
              >
                {inst.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
              </button>
            </div>
          </div>
        {/each}
      {/if}
    </div>
  </div>
</div>
