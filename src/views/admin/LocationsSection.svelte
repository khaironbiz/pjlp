<script>
  import { onMount } from 'svelte';
  import { normalizeBuildingId, normalizeFloor } from '../../data/defaultUnits.js';
  import {
    getLocationConfig,
    recordAuditLog,
    saveLocationConfig
  } from '../../services/adminService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let units = $derived(appState.units || []);

  let loading = $state(true);
  let locConfig = $state({ buildings: [], floors: [] });

  let editingBuildingId = $state(null);
  let bId = $state('');
  let bLabel = $state('');
  let bOrder = $state(1);

  let editingFloorCode = $state(null);
  let fCode = $state('');
  let fLabel = $state('');
  let fOrder = $state(1);

  let buildings = $derived(locConfig.buildings || []);
  let floors = $derived(locConfig.floors || []);

  let maxBOrder = $derived(buildings.reduce((m, b) => Math.max(m, Number(b.order) || 0), 0));
  let maxFOrder = $derived(floors.reduce((m, f) => Math.max(m, Number(f.order) || 0), 0));

  let nextFloorNum = $derived.by(() => {
    const nums = floors
      .map((f) => (/^\d+$/.test(String(f.code)) ? Number(f.code) : 0))
      .filter((n) => n > 0);
    return (nums.length > 0 ? Math.max(...nums) : 0) + 1;
  });

  let nextBuilding = $derived.by(() => {
    const existingIds = new Set(buildings.map((b) => b.id));
    for (let code = 65; code <= 90; code += 1) {
      const letter = String.fromCharCode(code);
      if (!existingIds.has(letter)) return { id: letter, label: `Gedung ${letter}` };
    }
    const n = buildings.length + 1;
    return { id: `G${n}`, label: `Gedung ${n}` };
  });

  function countUnitsByBuilding(targetId) {
    return units.filter((u) => normalizeBuildingId(u.building) === targetId).length;
  }

  function countUnitsByFloor(targetCode) {
    return units.filter((u) => normalizeFloor(u.floor) === targetCode).length;
  }

  function resetBuildingForm() {
    editingBuildingId = null;
    bId = '';
    bLabel = '';
    bOrder = maxBOrder + 1;
  }

  function resetFloorForm() {
    editingFloorCode = null;
    fCode = '';
    fLabel = '';
    fOrder = maxFOrder + 1;
  }

  function startEditBuilding(b) {
    editingBuildingId = b.id;
    bId = b.id;
    bLabel = b.label;
    bOrder = b.order;
  }

  function startEditFloor(f) {
    editingFloorCode = f.code;
    fCode = f.code;
    fLabel = f.label;
    fOrder = f.order;
  }

  async function persistLocationConfig(nextConfig, auditDetail) {
    locConfig = await saveLocationConfig(nextConfig, currentUser);
    await recordAuditLog(
      { action: 'UPDATE_LOCATION_CONFIG', target: 'location_config', detail: auditDetail },
      currentUser
    );
    callbacks.onLocationConfigUpdated?.(locConfig);
  }

  async function handleQuickAddBuilding() {
    try {
      const nb = nextBuilding;
      const nextOrder = maxBOrder + 1;
      const nextBuildings = [
        ...buildings,
        { id: nb.id, label: nb.label, order: nextOrder, active: true }
      ];
      await persistLocationConfig({ ...locConfig, buildings: nextBuildings }, `Tambah ${nb.label} (${nb.id})`);
      if (!editingBuildingId) bOrder = nextOrder + 1;
      callbacks.onToast(`${nb.label} berhasil ditambahkan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menambah gedung.', 'error');
    }
  }

  async function handleQuickAddFloor() {
    try {
      const n = nextFloorNum;
      const code = String(n);
      const label = `Lantai ${n}`;
      const nextOrder = maxFOrder + 1;
      const nextFloors = [
        ...floors,
        { code, label, order: Math.max(n, nextOrder), active: true }
      ];
      await persistLocationConfig({ ...locConfig, floors: nextFloors }, `Tambah ${label} (${code})`);
      if (!editingFloorCode) fOrder = Math.max(n, nextOrder) + 1;
      callbacks.onToast(`${label} berhasil ditambahkan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menambah lantai.', 'error');
    }
  }

  async function handleSaveBuilding(e) {
    e.preventDefault();
    const id = normalizeBuildingId(bId);
    const label = bLabel.trim();
    const order = parseInt(String(bOrder), 10);
    if (!id || !label) {
      callbacks.onToast('Kode dan Nama Gedung wajib diisi.', 'error');
      return;
    }
    const existingIdx = buildings.findIndex((b) => b.id === id);
    if (!editingBuildingId && existingIdx >= 0) {
      callbacks.onToast(`Kode gedung "${id}" sudah ada. Gunakan tombol Edit untuk mengubahnya.`, 'error');
      return;
    }
    const nextBuildings = [...buildings];
    const entry = {
      id,
      label,
      order: Number.isFinite(order) ? order : nextBuildings.length + 1,
      active: existingIdx >= 0 ? nextBuildings[existingIdx].active !== false : true
    };
    if (existingIdx >= 0) nextBuildings[existingIdx] = entry;
    else nextBuildings.push(entry);

    try {
      await persistLocationConfig(
        { ...locConfig, buildings: nextBuildings },
        `${existingIdx >= 0 ? 'Edit' : 'Tambah'} Gedung: ${label} (${id})`
      );
      resetBuildingForm();
      callbacks.onToast(`Gedung ${label} berhasil disimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan gedung.', 'error');
    }
  }

  async function handleSaveFloor(e) {
    e.preventDefault();
    const code = normalizeFloor(fCode);
    const label = fLabel.trim();
    const order = parseInt(String(fOrder), 10);
    if (!code || !label) {
      callbacks.onToast('Kode dan Nama Lantai wajib diisi.', 'error');
      return;
    }
    const existingIdx = floors.findIndex((f) => f.code === code);
    if (!editingFloorCode && existingIdx >= 0) {
      callbacks.onToast(`Kode lantai "${code}" sudah ada. Gunakan tombol Edit untuk mengubahnya.`, 'error');
      return;
    }
    const nextFloors = [...floors];
    const entry = {
      code,
      label,
      order: Number.isFinite(order) ? order : nextFloors.length + 1,
      active: existingIdx >= 0 ? nextFloors[existingIdx].active !== false : true
    };
    if (existingIdx >= 0) nextFloors[existingIdx] = entry;
    else nextFloors.push(entry);

    try {
      await persistLocationConfig(
        { ...locConfig, floors: nextFloors },
        `${existingIdx >= 0 ? 'Edit' : 'Tambah'} Lantai: ${label} (${code})`
      );
      resetFloorForm();
      callbacks.onToast(`${label} berhasil disimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan lantai.', 'error');
    }
  }

  async function handleToggleBuilding(target) {
    const activeCount = buildings.filter((b) => b.active !== false).length;
    if (target.active !== false && activeCount <= 1) {
      callbacks.onToast('Minimal harus ada 1 gedung aktif.', 'warning');
      return;
    }
    const nextBuildings = buildings.map((b) =>
      b.id === target.id ? { ...b, active: b.active === false } : b
    );
    try {
      await persistLocationConfig(
        { ...locConfig, buildings: nextBuildings },
        `${target.active !== false ? 'Arsipkan' : 'Aktifkan'} Gedung: ${target.label}`
      );
      callbacks.onToast(`Status ${target.label} diperbarui.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status gedung.', 'error');
    }
  }

  async function handleToggleFloor(target) {
    const activeCount = floors.filter((f) => f.active !== false).length;
    if (target.active !== false && activeCount <= 1) {
      callbacks.onToast('Minimal harus ada 1 lantai aktif.', 'warning');
      return;
    }
    const nextFloors = floors.map((f) =>
      f.code === target.code ? { ...f, active: f.active === false } : f
    );
    try {
      await persistLocationConfig(
        { ...locConfig, floors: nextFloors },
        `${target.active !== false ? 'Arsipkan' : 'Aktifkan'} Lantai: ${target.label}`
      );
      callbacks.onToast(`Status ${target.label} diperbarui.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status lantai.', 'error');
    }
  }

  onMount(async () => {
    try {
      locConfig = await getLocationConfig({ forceRefresh: true });
      bOrder = maxBOrder + 1;
      fOrder = maxFOrder + 1;
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat konfigurasi gedung &amp; lantai...</div>
{:else}
  <div class="space-y-4">
    <div class="card p-4 bg-teal-50/40 border-teal-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <div>
        <h3 class="text-sm font-bold text-slate-800">Konfigurasi Dinamis Gedung &amp; Lantai</h3>
        <p class="text-xs text-slate-600 mt-0.5">
          Tambah atau kelola daftar Gedung dan Lantai sesuai perkembangan fasilitas perusahaan. Perubahan langsung aktif di Master Ruangan dan seluruh filter ruangan.
        </p>
      </div>
      <button
        type="button"
        onclick={() => callbacks.onNavigate?.('admin_rooms', { subTab: 'units' })}
        class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs shrink-0"
      >
        Ke Master Ruangan &rarr;
      </button>
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- PANEL GEDUNG -->
      <div class="card p-4 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h4 class="text-sm font-bold text-slate-800">
              Master Gedung ({buildings.filter((b) => b.active !== false).length} Aktif / {buildings.length} Total)
            </h4>
            <p class="text-[11px] text-slate-500">
              Tambah gedung baru (mis. Gedung D, Tower 2, Gedung Rawat Jalan).
            </p>
          </div>
          <button
            type="button"
            onclick={handleQuickAddBuilding}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs text-teal-800 border-teal-300 bg-teal-50/70 hover:bg-teal-100"
          >
            + Tambah {nextBuilding.label}
          </button>
        </div>

        <form onsubmit={handleSaveBuilding} class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-slate-700">
              {editingBuildingId ? `Edit Gedung: ${bLabel}` : 'Tambah Gedung Baru'}
            </span>
            {#if editingBuildingId}
              <button
                type="button"
                onclick={resetBuildingForm}
                class="text-xs text-slate-500 hover:text-slate-800"
              >
                Batal
              </button>
            {/if}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div class="sm:col-span-4">
              <label class="label-field" for="loc-b-id">Kode Gedung <span class="text-rose-600">*</span></label>
              <input
                id="loc-b-id"
                type="text"
                required
                maxlength="20"
                readonly={Boolean(editingBuildingId)}
                class="input-field uppercase"
                placeholder="Mis: D / TOWER2"
                bind:value={bId}
              />
            </div>
            <div class="sm:col-span-5">
              <label class="label-field" for="loc-b-label">Nama Gedung <span class="text-rose-600">*</span></label>
              <input
                id="loc-b-label"
                type="text"
                required
                class="input-field"
                placeholder="Mis: Gedung D"
                bind:value={bLabel}
              />
            </div>
            <div class="sm:col-span-3">
              <label class="label-field" for="loc-b-order">Urutan</label>
              <input
                id="loc-b-order"
                type="number"
                inputmode="numeric"
                class="input-field"
                bind:value={bOrder}
              />
            </div>
          </div>
          <button type="submit" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs">
            {editingBuildingId ? 'Simpan Perubahan Gedung' : 'Tambah Gedung'}
          </button>
        </form>

        <div class="divide-y divide-slate-100">
          {#each buildings as b (b.id)}
            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-sm font-semibold text-slate-800">{b.label}</span>
                  <span class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{b.id}</span>
                  <span class={b.active !== false ? 'badge-green' : 'badge-slate'}>
                    {b.active !== false ? 'Aktif' : 'Arsip'}
                  </span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  Urutan: {b.order} • Digunakan oleh <strong>{countUnitsByBuilding(b.id)}</strong> ruangan
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5 shrink-0">
                <button
                  type="button"
                  onclick={() => startEditBuilding(b)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onclick={() => handleToggleBuilding(b)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5"
                >
                  {b.active !== false ? 'Arsipkan' : 'Aktifkan'}
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>

      <!-- PANEL LANTAI -->
      <div class="card p-4 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h4 class="text-sm font-bold text-slate-800">
              Master Lantai ({floors.filter((f) => f.active !== false).length} Aktif / {floors.length} Total)
            </h4>
            <p class="text-[11px] text-slate-500">
              Tambah lantai angka baru (Lantai 17, 18, ...) atau lantai khusus (B1, GF, Mezzanine, Rooftop).
            </p>
          </div>
          <button
            type="button"
            onclick={handleQuickAddFloor}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs text-teal-800 border-teal-300 bg-teal-50/70 hover:bg-teal-100"
          >
            + Tambah Lantai {nextFloorNum}
          </button>
        </div>

        <form onsubmit={handleSaveFloor} class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-slate-700">
              {editingFloorCode ? `Edit Lantai: ${fLabel}` : 'Tambah Lantai Baru / Khusus'}
            </span>
            {#if editingFloorCode}
              <button
                type="button"
                onclick={resetFloorForm}
                class="text-xs text-slate-500 hover:text-slate-800"
              >
                Batal
              </button>
            {/if}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div class="sm:col-span-4">
              <label class="label-field" for="loc-f-code">Kode Lantai <span class="text-rose-600">*</span></label>
              <input
                id="loc-f-code"
                type="text"
                required
                maxlength="12"
                readonly={Boolean(editingFloorCode)}
                class="input-field uppercase"
                placeholder="Mis: {nextFloorNum} / B1 / ROOF"
                bind:value={fCode}
              />
            </div>
            <div class="sm:col-span-5">
              <label class="label-field" for="loc-f-label">Nama Lantai <span class="text-rose-600">*</span></label>
              <input
                id="loc-f-label"
                type="text"
                required
                class="input-field"
                placeholder="Mis: Lantai {nextFloorNum}"
                bind:value={fLabel}
              />
            </div>
            <div class="sm:col-span-3">
              <label class="label-field" for="loc-f-order">Urutan</label>
              <input
                id="loc-f-order"
                type="number"
                inputmode="numeric"
                class="input-field"
                bind:value={fOrder}
              />
            </div>
          </div>
          <p class="text-[11px] text-slate-400">
            Tips urutan: gunakan angka negatif (mis. <code>-1</code>) untuk Basement agar tampil sebelum Semi Basement / Lantai 1.
          </p>
          <button type="submit" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs">
            {editingFloorCode ? 'Simpan Perubahan Lantai' : 'Tambah Lantai'}
          </button>
        </form>

        <div class="divide-y divide-slate-100 max-h-[480px] overflow-y-auto pr-1">
          {#each floors as f (f.code)}
            <div class="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-sm font-semibold text-slate-800">{f.label}</span>
                  <span class="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{f.code}</span>
                  <span class={f.active !== false ? 'badge-green' : 'badge-slate'}>
                    {f.active !== false ? 'Aktif' : 'Arsip'}
                  </span>
                </div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  Urutan: {f.order} • Digunakan oleh <strong>{countUnitsByFloor(f.code)}</strong> ruangan
                </div>
              </div>
              <div class="flex flex-wrap gap-1.5 shrink-0">
                <button
                  type="button"
                  onclick={() => startEditFloor(f)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onclick={() => handleToggleFloor(f)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5"
                >
                  {f.active !== false ? 'Arsipkan' : 'Aktifkan'}
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    </div>
  </div>
{/if}
