<script>
  import {
    formatUnitLocation,
    getDynamicLocationConfig,
    normalizeBuildingId,
    normalizeFloor
  } from '../data/defaultUnits.js';
  import Modal from './ui/Modal.svelte';

  let {
    open = $bindable(false),
    title = 'Pilih Ruangan Penempatan',
    subtitle = '',
    units = [],
    initialSelectedIds = [],
    lockedUnitIds = [],
    initialNote = '',
    noteLabel = 'Catatan (Opsional)',
    notePlaceholder = 'Contoh: Backup rekan izin atau prioritas area...',
    confirmLabel = 'Simpan Penempatan',
    showUseLastButton = false,
    lastUnitIds = [],
    staffLabel = 'Cleaner',
    showCleanerSelect = false,
    cleanerOptions = [],
    initialCleanerUid = '',
    cleanerSelectDisabled = false,
    saving = false,
    onSave,
    onClose
  } = $props();

  let selectedIds = $state([]);
  let selectedCleanerUid = $state('');
  let note = $state('');
  let search = $state('');
  let buildingFilter = $state('ALL');
  let errorMsg = $state('');

  $effect(() => {
    if (open) {
      const merged = [...new Set([...(lockedUnitIds || []), ...(initialSelectedIds || [])])];
      selectedIds = merged;
      selectedCleanerUid = initialCleanerUid || '';
      note = initialNote || '';
      search = '';
      buildingFilter = 'ALL';
      errorMsg = '';
    }
  });

  let activeUnits = $derived((units || []).filter((u) => u.active !== false));
  let unitById = $derived(new Map(activeUnits.map((u) => [u.unitId, u])));
  let lockedSet = $derived(new Set(lockedUnitIds || []));
  let selectedSet = $derived(new Set(selectedIds));

  let buildingOptions = $derived.by(() => {
    const locCfg = getDynamicLocationConfig();
    const orderMap = new Map(locCfg.buildings.map((b, i) => [b.id, i]));
    const found = new Map();
    for (const u of activeUnits) {
      const bId = normalizeBuildingId(u?.building);
      if (bId && !found.has(bId)) {
        const bObj = locCfg.buildings.find((b) => b.id === bId);
        found.set(bId, bObj?.label || u.building || bId);
      }
    }
    return [...found.entries()]
      .sort((a, b) => (orderMap.get(a[0]) ?? 900) - (orderMap.get(b[0]) ?? 900))
      .map(([id, label]) => ({ id, label }));
  });

  let groupedUnits = $derived.by(() => {
    const q = search.trim().toLowerCase();
    const locCfg = getDynamicLocationConfig();
    const bOrderMap = new Map(locCfg.buildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(locCfg.floors.map((f, i) => [f.code, i]));
    const groups = new Map();

    for (const u of activeUnits) {
      const bId = normalizeBuildingId(u?.building);
      const fCode = normalizeFloor(u?.floor);
      if (buildingFilter !== 'ALL' && bId !== buildingFilter) continue;
      if (q) {
        const hay = `${u.name || ''} ${u.unitId || ''} ${u.building || ''} ${u.floor || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const hasLoc = Boolean(bId && fCode);
      const bIdx = hasLoc ? (bOrderMap.has(bId) ? bOrderMap.get(bId) : 900) : 999;
      const fIdx = hasLoc ? (fOrderMap.has(fCode) ? fOrderMap.get(fCode) : 900) : 999;
      const key = hasLoc
        ? `${String(bIdx).padStart(4, '0')}|${bId}|${String(fIdx).padStart(4, '0')}|${fCode}`
        : '9999|zz|9999|zz';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(u);
    }

    return [...groups.keys()].sort().map((key) => {
      const list = groups.get(key).sort((a, b) =>
        String(a.name || '').localeCompare(String(b.name || ''), 'id')
      );
      return {
        label: key.startsWith('9999|') ? 'Lokasi belum diatur' : formatUnitLocation(list[0]),
        units: list
      };
    });
  });

  function toggleUnit(uid) {
    if (lockedSet.has(uid)) return;
    if (selectedSet.has(uid)) {
      selectedIds = selectedIds.filter((id) => id !== uid);
    } else {
      selectedIds = [...selectedIds, uid];
    }
    errorMsg = '';
  }

  function applyLastUnits() {
    const validLast = (lastUnitIds || []).filter((id) => unitById.has(id));
    if (validLast.length === 0) return;
    selectedIds = [...new Set([...(lockedUnitIds || []), ...validLast])];
    errorMsg = '';
  }

  function handleClearUnchecked() {
    selectedIds = [...(lockedUnitIds || [])];
  }

  async function handleSubmit() {
    if (showCleanerSelect && !selectedCleanerUid) {
      errorMsg = `Pilih petugas ${staffLabel} terlebih dahulu.`;
      return;
    }
    if (selectedIds.length === 0) {
      errorMsg = 'Pilih minimal 1 ruangan terlebih dahulu.';
      return;
    }
    errorMsg = '';
    await onSave?.({
      cleanerUid: selectedCleanerUid,
      unitIds: $state.snapshot(selectedIds),
      note: note.trim()
    });
  }
</script>

<Modal
  bind:open
  {title}
  {subtitle}
  maxWidth="max-w-2xl"
  onclose={() => onClose?.()}
>
  <div class="space-y-3.5">
    {#if showCleanerSelect}
      <div>
        <label for="placement-cleaner-select" class="block text-xs font-semibold text-slate-700 mb-1">
          Petugas {staffLabel} <span class="text-rose-500">*</span>
        </label>
        <select
          id="placement-cleaner-select"
          bind:value={selectedCleanerUid}
          disabled={cleanerSelectDisabled}
          class="input-field"
        >
          <option value="">-- Pilih Petugas {staffLabel} --</option>
          {#each cleanerOptions as opt (opt.uid)}
            <option value={opt.uid}>
              {opt.scheduled ? '★ ' : ''}{opt.name}{opt.scheduled ? ' (Terjadwal Shift Ini)' : ''}
            </option>
          {/each}
        </select>
      </div>
    {/if}

    {#if showUseLastButton && lastUnitIds.length > 0}
      <div class="rounded-xl bg-teal-50 border border-teal-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="text-xs text-teal-900">
          <span class="font-semibold">Akses Cepat:</span> Gunakan {lastUnitIds.length} ruangan dari penempatan terakhir Anda.
        </div>
        <button
          type="button"
          onclick={applyLastUnits}
          class="w-full sm:w-auto rounded-lg bg-teal-700 hover:bg-teal-800 text-white px-3 py-2 text-xs font-semibold touch-manipulation shrink-0"
        >
          Pakai Ruangan Terakhir
        </button>
      </div>
    {/if}

    <!-- Chip Ruangan Terpilih -->
    <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-700">
          Ruangan Terpilih ({selectedIds.length})
        </span>
        {#if selectedIds.length > (lockedUnitIds?.length || 0)}
          <button
            type="button"
            onclick={handleClearUnchecked}
            class="text-[11px] font-semibold text-rose-600 hover:text-rose-700 touch-manipulation"
          >
            Reset Pilihan
          </button>
        {/if}
      </div>
      {#if selectedIds.length === 0}
        <div class="text-xs text-slate-400">Belum ada ruangan yang dipilih. Centang ruangan di bawah.</div>
      {:else}
        <div class="flex flex-wrap gap-1.5">
          {#each selectedIds as uid (uid)}
            <span
              class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold {lockedSet.has(uid)
                ? 'bg-teal-100 text-teal-900 border-teal-300'
                : 'bg-white text-slate-800 border-slate-300'}"
            >
              <span>{unitById.get(uid)?.name || uid}</span>
              {#if lockedSet.has(uid)}
                <span class="text-[10px] text-teal-700">(Tugas)</span>
              {:else}
                <button
                  type="button"
                  onclick={() => toggleUnit(uid)}
                  aria-label="Hapus {unitById.get(uid)?.name || uid}"
                  class="ml-0.5 text-slate-400 hover:text-rose-600 font-bold px-1 touch-manipulation"
                >
                  ×
                </button>
              {/if}
            </span>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Search & Filter Gedung -->
    <div class="space-y-2">
      <input
        type="search"
        bind:value={search}
        placeholder="Cari nama ruangan, gedung, atau lantai..."
        class="input-field"
      />
      {#if buildingOptions.length > 1}
        <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pb-1 -mx-0.5 px-0.5">
          <button
            type="button"
            onclick={() => (buildingFilter = 'ALL')}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition-colors {buildingFilter === 'ALL'
              ? 'bg-teal-700 text-white'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            Semua Gedung
          </button>
          {#each buildingOptions as b (b.id)}
            <button
              type="button"
              onclick={() => (buildingFilter = b.id)}
              class="whitespace-nowrap shrink-0 touch-manipulation rounded-full px-3 py-1.5 text-xs font-semibold transition-colors {buildingFilter === b.id
                ? 'bg-teal-700 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
            >
              {b.label}
            </button>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Daftar Checkbox Ruangan per Gedung -> Lantai -->
    <div class="max-h-64 overflow-y-auto space-y-3 pr-0.5 border border-slate-200 rounded-xl p-2.5 bg-white">
      {#if groupedUnits.length === 0}
        <div class="py-6 text-center text-xs text-slate-400">
          Tidak ada ruangan yang cocok dengan pencarian.
        </div>
      {:else}
        {#each groupedUnits as grp (grp.label)}
          <div class="space-y-1.5">
            <div class="text-[11px] font-bold uppercase tracking-wide text-slate-500 px-1">
              {grp.label}
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {#each grp.units as u (u.unitId)}
                <label
                  class="flex items-center gap-3 rounded-xl border px-3 py-2.5 cursor-pointer transition-colors touch-manipulation {selectedSet.has(u.unitId)
                    ? lockedSet.has(u.unitId)
                      ? 'bg-teal-50/90 border-teal-300'
                      : 'bg-emerald-50/80 border-emerald-300'
                    : 'bg-white border-slate-200 hover:bg-slate-50'}"
                >
                  <input
                    type="checkbox"
                    checked={selectedSet.has(u.unitId)}
                    disabled={lockedSet.has(u.unitId)}
                    onchange={() => toggleUnit(u.unitId)}
                    class="w-5 h-5 rounded border-slate-300 text-teal-700 focus:ring-teal-500 shrink-0"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="text-xs sm:text-sm font-semibold text-slate-800 truncate">
                      {u.name}
                    </div>
                    {#if lockedSet.has(u.unitId)}
                      <div class="text-[10px] font-semibold text-teal-700">Tugas Manajemen</div>
                    {/if}
                  </div>
                </label>
              {/each}
            </div>
          </div>
        {/each}
      {/if}
    </div>

    <!-- Catatan -->
    <div>
      <label for="placement-note-input" class="block text-xs font-semibold text-slate-700 mb-1">
        {noteLabel}
      </label>
      <textarea
        id="placement-note-input"
        rows="2"
        maxlength="400"
        bind:value={note}
        placeholder={notePlaceholder}
        class="input-field"
      ></textarea>
    </div>

    {#if errorMsg}
      <div class="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-medium">
        {errorMsg}
      </div>
    {/if}
  </div>

  {#snippet footer()}
    <button
      type="button"
      onclick={() => {
        open = false;
        onClose?.();
      }}
      disabled={saving}
      class="w-full sm:w-auto rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2.5 text-sm font-semibold touch-manipulation"
    >
      Batal
    </button>
    <button
      type="button"
      onclick={handleSubmit}
      disabled={saving}
      class="w-full sm:w-auto rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white px-5 py-2.5 text-sm font-semibold touch-manipulation"
    >
      {saving ? 'Menyimpan...' : confirmLabel}
    </button>
  {/snippet}
</Modal>
