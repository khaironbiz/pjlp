<script>
  import {
    CLEANER_LOCATION_TYPES,
    DEFAULT_SDM_CATEGORIES,
    buildTemplateCleanerLocations,
    formatBuildingLabel,
    formatFloorLabel,
    formatUnitLocation,
    getActivePlottedRolesForUnit,
    getBuildingOptions,
    getDefaultCheckItemsForLocationType,
    getFloorOptions,
    normalizeBuildingId,
    normalizeFloor,
    normalizeStaffingPlot
  } from '../../data/defaultUnits.js';
  import { isFirebaseConfigured } from '../../firebase.js';
  import { recordAuditLog } from '../../services/adminService.js';
  import {
    saveUnitCleanerLocations,
    saveUnitConfig,
    seedDefaultUnitsToFirestore,
    toggleUnitActive
  } from '../../services/reportService.js';
  import { getDynamicPjlpServiceRoles, getDynamicRoleMeta } from '../../services/roleService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let units = $derived(appState.units || []);
  let instList = $derived(appState.installations || []);
  let instMap = $derived(Object.fromEntries(instList.map((i) => [i.installationId, i])));
  let dynamicPjlpRoles = $derived(getDynamicPjlpServiceRoles());

  let allBuildings = $derived(getBuildingOptions({ includeInactive: true }));
  let allFloors = $derived(getFloorOptions({ includeInactive: true }));

  // Filter state
  let unitFilterMode = $state('location'); // 'location' | 'installation'
  let unitInstallationFilter = $state('ALL');
  let unitBuildingFilter = $state('ALL');
  let unitFloorFilter = $state('ALL');

  // Unit form state
  let editingUnit = $state(null);
  let unitId = $state('');
  let unitName = $state('');
  let unitBuilding = $state('');
  let unitFloor = $state('');
  let unitInstallationId = $state('');
  let unitGroup = $state('Pelayanan Umum');
  let staffingPlotDraft = $state({});
  let savingUnit = $state(false);

  // Mapping Cleaner Locations state
  let mappingCleanerUnitId = $state(null);
  let mappingCleanerDraft = $state([]);
  let editingCleanerLocIdx = $state(-1);
  let clocName = $state('');
  let clocType = $state('ruang_tindakan');
  let clocZone = $state('');
  let clocChecksText = $state(
    getDefaultCheckItemsForLocationType('ruang_tindakan').map((c) => c.label).join('\n')
  );
  let savingCleanerLocs = $state(false);
  let rootEl = $state(null);

  function buildStaffingDraft(rawPlot) {
    const plot = normalizeStaffingPlot(rawPlot, getDynamicPjlpServiceRoles());
    const out = {};
    for (const r of getDynamicPjlpServiceRoles()) {
      const entry = plot[r.roleId] || { active: false, quota: { P: 0, S: 0, M: 0 } };
      out[r.roleId] = {
        active: Boolean(entry.active),
        quota: {
          P: Number(entry.quota?.P || 0),
          S: Number(entry.quota?.S || 0),
          M: Number(entry.quota?.M || 0)
        }
      };
    }
    return out;
  }

  $effect(() => {
    // Initialize staffingPlotDraft whenever dynamicPjlpRoles is ready and draft is empty
    if (Object.keys(staffingPlotDraft).length === 0 && dynamicPjlpRoles.length > 0) {
      staffingPlotDraft = buildStaffingDraft(null);
    }
  });

  function resetUnitForm() {
    editingUnit = null;
    unitId = '';
    unitName = '';
    unitBuilding = '';
    unitFloor = '';
    unitInstallationId = '';
    unitGroup = 'Pelayanan Umum';
    staffingPlotDraft = buildStaffingDraft(null);
  }

  function startEditUnit(u) {
    editingUnit = u;
    unitId = u.unitId || '';
    unitName = u.name || '';
    unitBuilding = u.building || '';
    unitFloor = normalizeFloor(u.floor) || '';
    unitInstallationId = u.installationId || '';
    unitGroup = u.group || '';
    staffingPlotDraft = buildStaffingDraft(u.staffingPlot);
  }

  let selectableBuildings = $derived(
    allBuildings.filter((b) => b.active !== false || b.id === unitBuilding)
  );
  let selectableFloors = $derived(
    allFloors.filter((f) => f.active !== false || f.code === unitFloor)
  );
  let selectableInsts = $derived(
    instList.filter((i) => i.active !== false || i.installationId === unitInstallationId)
  );

  let missingLocTotal = $derived(units.filter((u) => !u.building || !u.floor).length);

  let filterStats = $derived.by(() => {
    const buildingCounts = {};
    let missingLocCount = 0;
    const instCounts = {};
    let missingInstCount = 0;
    for (const u of units) {
      const bId = normalizeBuildingId(u.building);
      const fCode = normalizeFloor(u.floor);
      if (bId) buildingCounts[bId] = (buildingCounts[bId] || 0) + 1;
      if (!bId || !fCode) missingLocCount += 1;
      if (u.installationId) {
        instCounts[u.installationId] = (instCounts[u.installationId] || 0) + 1;
      } else {
        missingInstCount += 1;
      }
    }
    return { buildingCounts, missingLocCount, instCounts, missingInstCount };
  });

  let canSelectFloor = $derived(unitBuildingFilter !== 'ALL' && unitBuildingFilter !== 'NONE');

  let floorFilterData = $derived.by(() => {
    if (!canSelectFloor) return { available: [], totalInBuilding: 0 };
    const selectedBId = normalizeBuildingId(unitBuildingFilter);
    const floorCounts = {};
    let totalInBuilding = 0;
    for (const u of units) {
      if (normalizeBuildingId(u.building) !== selectedBId) continue;
      totalInBuilding += 1;
      const fCode = normalizeFloor(u.floor);
      if (fCode) floorCounts[fCode] = (floorCounts[fCode] || 0) + 1;
    }
    const knownCodes = new Set();
    const available = allFloors
      .filter((f) => {
        knownCodes.add(f.code);
        return (floorCounts[f.code] || 0) > 0;
      })
      .map((f) => ({
        code: f.code,
        label: f.label,
        active: f.active,
        count: floorCounts[f.code] || 0
      }));
    for (const code of Object.keys(floorCounts)) {
      if (!knownCodes.has(code)) {
        available.push({
          code,
          label: formatFloorLabel(code),
          active: true,
          count: floorCounts[code]
        });
      }
    }
    return { available, totalInBuilding };
  });

  let isUnitFilterActive = $derived(
    unitFilterMode === 'installation'
      ? unitInstallationFilter !== 'ALL'
      : unitBuildingFilter !== 'ALL' || unitFloorFilter !== 'ALL'
  );

  let visibleUnits = $derived.by(() => {
    const bOrderMap = new Map(allBuildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(allFloors.map((f, i) => [f.code, i]));

    return units
      .filter((u) => {
        if (unitFilterMode === 'installation') {
          if (unitInstallationFilter === 'ALL') return true;
          if (unitInstallationFilter === 'NONE') return !u.installationId;
          return u.installationId === unitInstallationFilter;
        }
        const bId = normalizeBuildingId(u.building);
        const fCode = normalizeFloor(u.floor);
        if (unitBuildingFilter === 'NONE') return !bId || !fCode;
        if (unitBuildingFilter !== 'ALL') {
          if (bId !== normalizeBuildingId(unitBuildingFilter)) return false;
          if (unitFloorFilter !== 'ALL' && fCode !== normalizeFloor(unitFloorFilter)) return false;
        }
        return true;
      })
      .slice()
      .sort((a, b) => {
        const aB = normalizeBuildingId(a.building);
        const bB = normalizeBuildingId(b.building);
        const aBIdx = aB ? (bOrderMap.has(aB) ? bOrderMap.get(aB) : 900) : 999;
        const bBIdx = bB ? (bOrderMap.has(bB) ? bOrderMap.get(bB) : 900) : 999;
        if (aBIdx !== bBIdx) return aBIdx - bBIdx;
        if (aB !== bB) return aB.localeCompare(bB, 'id');

        const aF = normalizeFloor(a.floor);
        const bF = normalizeFloor(b.floor);
        const aFIdx = aF ? (fOrderMap.has(aF) ? fOrderMap.get(aF) : 900) : 999;
        const bFIdx = bF ? (fOrderMap.has(bF) ? fOrderMap.get(bF) : 900) : 999;
        if (aFIdx !== bFIdx) return aFIdx - bFIdx;
        if (aF !== bF) return aF.localeCompare(bF, 'id');

        return String(a.name || '').localeCompare(String(b.name || ''), 'id');
      });
  });

  let mappingUnit = $derived(
    mappingCleanerUnitId ? units.find((u) => u.unitId === mappingCleanerUnitId) || null : null
  );

  function resetUnitFilter() {
    if (unitFilterMode === 'installation') {
      unitInstallationFilter = 'ALL';
    } else {
      unitBuildingFilter = 'ALL';
      unitFloorFilter = 'ALL';
    }
  }

  function showMissingLocationUnits() {
    unitFilterMode = 'location';
    unitBuildingFilter = 'NONE';
    unitFloorFilter = 'ALL';
  }

  async function handleSeedUnits() {
    try {
      const { units: seeded, addedCount, skippedCount } = await seedDefaultUnitsToFirestore();
      await recordAuditLog(
        {
          action: 'SEED_UNITS',
          target: 'unit_configs',
          detail: `Tambah ${addedCount} ruangan default baru (${skippedCount} sudah ada & tidak ditimpa)`
        },
        currentUser
      );
      callbacks.onUnitsUpdated?.(seeded);
      callbacks.onToast(
        addedCount > 0
          ? `${addedCount} ruangan default baru ditambahkan (${skippedCount} ruangan yang sudah ada tetap dipertahankan).`
          : `Semua ${skippedCount} ruangan default sudah ada. Tidak ada data hasil edit yang ditimpa.`,
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal seed ruangan.', 'error');
    }
  }

  async function handleSaveUnit(e) {
    e.preventDefault();
    const floorNorm = normalizeFloor(unitFloor);
    if (!unitBuilding || !floorNorm) {
      callbacks.onToast('Gedung dan Lantai wajib dipilih untuk setiap ruangan.', 'error');
      return;
    }

    const checklistItems = Array.isArray(editingUnit?.checklistItems)
      ? editingUnit.checklistItems
      : [];
    const sdmCategories =
      Array.isArray(editingUnit?.sdmCategories) && editingUnit.sdmCategories.length > 0
        ? editingUnit.sdmCategories
        : DEFAULT_SDM_CATEGORIES;

    const staffingPlot = {};
    for (const r of dynamicPjlpRoles) {
      const entry = staffingPlotDraft[r.roleId] || { active: false, quota: { P: 0, S: 0, M: 0 } };
      const qP = Number(entry.quota?.P || 0);
      const qS = Number(entry.quota?.S || 0);
      const qM = Number(entry.quota?.M || 0);
      staffingPlot[r.roleId] = {
        active: Boolean(entry.active),
        quota: {
          P: Number.isFinite(qP) && qP >= 0 ? Math.round(qP) : 0,
          S: Number.isFinite(qS) && qS >= 0 ? Math.round(qS) : 0,
          M: Number.isFinite(qM) && qM >= 0 ? Math.round(qM) : 0
        }
      };
    }

    savingUnit = true;
    try {
      await saveUnitConfig({
        unitId,
        name: unitName,
        group: unitGroup,
        installationId: unitInstallationId,
        building: unitBuilding,
        floor: floorNorm,
        active: editingUnit ? editingUnit.active !== false : true,
        checklistItems,
        sdmCategories,
        staffingPlot
      });
      const instName =
        unitInstallationId && instMap[unitInstallationId]
          ? instMap[unitInstallationId].name
          : 'Tanpa Instalasi';
      await recordAuditLog(
        {
          action: editingUnit ? 'EDIT_UNIT' : 'ADD_UNIT',
          target: unitId,
          detail: `${unitName} | ${formatBuildingLabel(unitBuilding)} ${formatFloorLabel(floorNorm)} | Instalasi: ${instName}`
        },
        currentUser
      );
      resetUnitForm();
      await callbacks.onRefreshUnits?.();
      callbacks.onToast('Konfigurasi ruangan berhasil disimpan.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan ruangan.', 'error');
    } finally {
      savingUnit = false;
    }
  }

  async function handleToggleUnit(u) {
    const nextActive = u.active === false;
    try {
      await toggleUnitActive(u.unitId, nextActive);
      await recordAuditLog(
        { action: nextActive ? 'ACTIVATE_UNIT' : 'ARCHIVE_UNIT', target: u.unitId },
        currentUser
      );
      await callbacks.onRefreshUnits?.();
      callbacks.onToast(
        nextActive ? 'Ruangan diaktifkan kembali.' : 'Ruangan diarsipkan.',
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengubah status ruangan.', 'error');
    }
  }

  // ==================== MAPPING ZONA CLEANER ====================
  function resetCleanerLocForm() {
    editingCleanerLocIdx = -1;
    clocName = '';
    clocType = 'ruang_tindakan';
    clocZone = '';
    clocChecksText = getDefaultCheckItemsForLocationType('ruang_tindakan')
      .map((c) => c.label)
      .join('\n');
  }

  function openCleanerMapping(u) {
    mappingCleanerUnitId = u.unitId;
    mappingCleanerDraft = structuredClone(
      Array.isArray(u.cleanerLocations) ? $state.snapshot(u.cleanerLocations) : []
    );
    resetCleanerLocForm();
    rootEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function closeCleanerMapping() {
    mappingCleanerUnitId = null;
    mappingCleanerDraft = [];
    resetCleanerLocForm();
  }

  function startEditCleanerLoc(idx) {
    const loc = mappingCleanerDraft[idx];
    if (!loc) return;
    editingCleanerLocIdx = idx;
    clocName = loc.name || '';
    clocType = loc.locationType || 'ruang_tindakan';
    clocZone = loc.zoneGroup || '';
    clocChecksText = (
      loc.checkItems || getDefaultCheckItemsForLocationType(loc.locationType || 'ruang_tindakan')
    )
      .map((c) => c.label)
      .join('\n');
  }

  function handleClocTypeChange() {
    if (editingCleanerLocIdx < 0) {
      clocChecksText = getDefaultCheckItemsForLocationType(clocType)
        .map((c) => c.label)
        .join('\n');
    }
  }

  function resetClocChecks() {
    clocChecksText = getDefaultCheckItemsForLocationType(clocType || 'umum')
      .map((c) => c.label)
      .join('\n');
  }

  function fillCleanerLocTemplate() {
    if (!mappingUnit) return;
    const tpl = buildTemplateCleanerLocations(mappingUnit.unitId);
    const existingNames = new Set(mappingCleanerDraft.map((l) => l.name.toLowerCase()));
    let added = 0;
    const next = [...mappingCleanerDraft];
    for (const item of tpl) {
      if (!existingNames.has(item.name.toLowerCase())) {
        next.push({ ...item, order: next.length + 1 });
        added += 1;
      }
    }
    mappingCleanerDraft = next;
    callbacks.onToast(
      added > 0
        ? `${added} lokasi standar ditambahkan ke daftar. Klik "Simpan Mapping ke Database" untuk menyimpan.`
        : 'Semua lokasi template standar sudah ada di daftar.',
      added > 0 ? 'success' : 'warning'
    );
  }

  function handleSaveCleanerLocForm(e) {
    e.preventDefault();
    if (!mappingUnit) return;
    const name = clocName.trim();
    if (!name) {
      callbacks.onToast('Nama sub-ruangan wajib diisi.', 'error');
      return;
    }
    const checkLines = clocChecksText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const checkItems = (
      checkLines.length > 0
        ? checkLines
        : getDefaultCheckItemsForLocationType(clocType).map((c) => c.label)
    ).map((label, idx) => ({
      id:
        label
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_|_$/g, '')
          .slice(0, 28) || `chk_${idx + 1}`,
      label
    }));

    if (editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]) {
      const next = [...mappingCleanerDraft];
      next[editingCleanerLocIdx] = {
        ...next[editingCleanerLocIdx],
        name,
        locationType: clocType,
        zoneGroup: clocZone.trim(),
        checkItems
      };
      mappingCleanerDraft = next;
      resetCleanerLocForm();
      callbacks.onToast(
        'Sub-ruangan diperbarui di daftar. Klik "Simpan Mapping ke Database".',
        'success'
      );
    } else {
      const slug =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 32) || `loc-${Date.now()}`;
      mappingCleanerDraft = [
        ...mappingCleanerDraft,
        {
          locationId: `${mappingUnit.unitId}-${slug}`,
          name,
          locationType: clocType,
          zoneGroup: clocZone.trim(),
          order: mappingCleanerDraft.length + 1,
          active: true,
          checkItems
        }
      ];
      resetCleanerLocForm();
      callbacks.onToast(
        'Sub-ruangan ditambahkan ke daftar. Klik "Simpan Mapping ke Database".',
        'success'
      );
    }
  }

  function moveCleanerLoc(idx, delta) {
    const target = idx + delta;
    if (target < 0 || target >= mappingCleanerDraft.length) return;
    const next = [...mappingCleanerDraft];
    [next[idx], next[target]] = [next[target], next[idx]];
    mappingCleanerDraft = next.map((l, i) => ({ ...l, order: i + 1 }));
  }

  function toggleCleanerLoc(idx) {
    mappingCleanerDraft = mappingCleanerDraft.map((l, i) =>
      i === idx ? { ...l, active: l.active === false } : l
    );
  }

  function deleteCleanerLoc(idx) {
    mappingCleanerDraft = mappingCleanerDraft
      .filter((_, i) => i !== idx)
      .map((l, i) => ({ ...l, order: i + 1 }));
    if (editingCleanerLocIdx === idx) resetCleanerLocForm();
  }

  async function saveCleanerLocationsToDb() {
    if (!mappingUnit) return;
    savingCleanerLocs = true;
    try {
      const saved = await saveUnitCleanerLocations(
        mappingUnit.unitId,
        $state.snapshot(mappingCleanerDraft)
      );
      await recordAuditLog(
        {
          action: 'MAP_CLEANER_LOCATIONS',
          target: mappingUnit.unitId,
          detail: `${mappingUnit.name} (${saved.length} zona/sub-ruangan cleaner)`
        },
        currentUser
      );
      await callbacks.onRefreshUnits?.();
      mappingCleanerDraft = structuredClone(saved);
      resetCleanerLocForm();
      callbacks.onToast(
        `Mapping ${saved.length} zona cleaner untuk ${mappingUnit.name} berhasil disimpan.`,
        'success'
      );
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan mapping zona cleaner.', 'error');
    } finally {
      savingCleanerLocs = false;
    }
  }

  function getTypeLabel(locType) {
    return CLEANER_LOCATION_TYPES.find((t) => t.id === locType)?.label || locType || 'Umum';
  }
</script>

<div bind:this={rootEl} class="space-y-4">
  <!-- Panel Mapping Zona Cleaner -->
  {#if mappingUnit}
    <div class="card p-4 border-2 border-teal-500 bg-teal-50/20 space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
        <div>
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="badge-green text-[11px]">Mapping Area Cleaner</span>
            <span class="text-xs font-mono text-slate-500">{mappingUnit.unitId}</span>
          </div>
          <h3 class="text-base font-bold text-slate-800 mt-1">
            Zona / Sub-Ruangan Cleaner — {mappingUnit.name}
          </h3>
          <p class="text-xs text-slate-600 mt-0.5">
            Atur daftar sub-ruangan (location) beserta parameter checklist kebersihan agar petugas Cleaner langsung mengenali area tugasnya.
          </p>
        </div>
        <div class="flex flex-col sm:flex-row gap-2 shrink-0">
          <button
            type="button"
            onclick={fillCleanerLocTemplate}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs"
          >
            Isi Template Standar
          </button>
          <button
            type="button"
            onclick={closeCleanerMapping}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs"
          >
            Tutup Mapping
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onsubmit={handleSaveCleanerLocForm}
          class="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 h-fit"
        >
          <div class="flex items-center justify-between">
            <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
              {editingCleanerLocIdx >= 0
                ? `Edit Lokasi: ${clocName}`
                : 'Tambah Sub-Ruangan (Location)'}
            </h4>
            {#if editingCleanerLocIdx >= 0}
              <button
                type="button"
                onclick={resetCleanerLocForm}
                class="text-xs text-slate-500 hover:text-slate-800"
              >
                Batal
              </button>
            {/if}
          </div>
          <div>
            <label class="label-field" for="cloc-name">Nama Sub-Ruangan / Location</label>
            <input
              id="cloc-name"
              type="text"
              required
              class="input-field"
              placeholder="Contoh: Ruang Triase, Toilet Pasien, Koridor IGD"
              bind:value={clocName}
            />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="label-field" for="cloc-type">Tipe Lokasi</label>
              <select
                id="cloc-type"
                class="input-field"
                bind:value={clocType}
                onchange={handleClocTypeChange}
              >
                {#each CLEANER_LOCATION_TYPES as t (t.id)}
                  <option value={t.id}>{t.label}</option>
                {/each}
              </select>
            </div>
            <div>
              <label class="label-field" for="cloc-zone">Kelompok Zona (Opsional)</label>
              <input
                id="cloc-zone"
                type="text"
                class="input-field"
                placeholder="Contoh: Zona A / Zona B"
                bind:value={clocZone}
              />
            </div>
          </div>
          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <label class="label-field mb-0" for="cloc-checks">
                Parameter Checklist (1 item per baris)
              </label>
              <button
                type="button"
                onclick={resetClocChecks}
                class="text-[11px] text-teal-700 hover:underline font-medium"
              >
                Reset sesuai Tipe
              </button>
            </div>
            <textarea
              id="cloc-checks"
              rows="5"
              class="input-field text-base sm:text-xs"
              placeholder="Kondisi Lantai&#10;Kondisi Dinding&#10;Kondisi Langit-langit&#10;Aroma / Bau"
              bind:value={clocChecksText}
            ></textarea>
            <p class="text-[11px] text-slate-400 mt-0.5">
              Standar wajib: Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
            </p>
          </div>
          <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 text-sm">
            {editingCleanerLocIdx >= 0 ? 'Perbarui Lokasi di Daftar' : '+ Tambah Lokasi ke Daftar'}
          </button>
        </form>

        <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
              Daftar Sub-Ruangan ({mappingCleanerDraft.length} Lokasi)
            </h4>
            <button
              type="button"
              disabled={savingCleanerLocs}
              onclick={saveCleanerLocationsToDb}
              class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs"
            >
              {savingCleanerLocs ? 'Menyimpan...' : 'Simpan Mapping ke Database'}
            </button>
          </div>

          {#if mappingCleanerDraft.length === 0}
            <div class="py-8 text-center text-xs text-slate-500">
              Belum ada sub-ruangan yang di-mapping untuk <strong>{mappingUnit.name}</strong>.<br />
              Klik <strong>Isi Template Standar</strong> atau tambah manual di formulir samping.
            </div>
          {:else}
            <div class="divide-y divide-slate-100">
              {#each mappingCleanerDraft as loc, idx (loc.locationId || idx)}
                <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                      <span class="text-xs font-mono text-slate-400">{idx + 1}.</span>
                      <span>{loc.name}</span>
                      {#if loc.zoneGroup}
                        <span class="badge-slate text-[10px]">{loc.zoneGroup}</span>
                      {/if}
                      <span class="{loc.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">
                        {loc.active !== false ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </div>
                    <div class="text-[11px] text-slate-500 mt-0.5">
                      {getTypeLabel(loc.locationType)} • {(loc.checkItems || []).length} parameter:
                      {(loc.checkItems || []).map((c) => c.label).join(', ')}
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onclick={() => moveCleanerLoc(idx, -1)}
                      class="btn-secondary touch-manipulation text-xs px-2 py-1.5"
                      title="Naik"
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      disabled={idx === mappingCleanerDraft.length - 1}
                      onclick={() => moveCleanerLoc(idx, 1)}
                      class="btn-secondary touch-manipulation text-xs px-2 py-1.5"
                      title="Turun"
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onclick={() => startEditCleanerLoc(idx)}
                      class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onclick={() => toggleCleanerLoc(idx)}
                      class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5"
                    >
                      {loc.active !== false ? 'Nonaktif' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      onclick={() => deleteCleanerLoc(idx)}
                      class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-rose-700"
                    >
                      Hapus
                    </button>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <!-- Alert Ruangan Belum Punya Gedung/Lantai -->
  {#if missingLocTotal > 0}
    <div class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
      <span>
        <strong>{missingLocTotal} ruangan</strong> belum memiliki Gedung/Lantai. Setiap ruangan wajib memiliki Gedung &amp; Lantai.
      </span>
      <button
        type="button"
        onclick={showMissingLocationUnits}
        class="btn-secondary touch-manipulation text-xs py-2 px-3 w-full sm:w-auto"
      >
        Tampilkan &amp; Lengkapi
      </button>
    </div>
  {/if}

  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
    <!-- Form Tambah / Edit Ruangan -->
    <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
      <div class="flex items-center justify-between border-b border-slate-100 pb-2">
        <h3 class="text-sm font-bold text-slate-800">
          {editingUnit ? `Edit Ruangan: ${editingUnit.name}` : 'Tambah Ruangan Baru'}
        </h3>
        {#if editingUnit}
          <button
            type="button"
            onclick={resetUnitForm}
            class="text-xs text-slate-500 hover:text-slate-800 touch-manipulation py-1"
          >
            Batal
          </button>
        {/if}
      </div>

      <form onsubmit={handleSaveUnit} class="space-y-3">
        <div>
          <label class="label-field" for="u-id">ID Ruangan (slug unik)</label>
          <input
            id="u-id"
            type="text"
            required
            readonly={Boolean(editingUnit)}
            class="input-field"
            placeholder="contoh: igd, icu, poli-saraf"
            bind:value={unitId}
          />
        </div>
        <div>
          <label class="label-field" for="u-name">Nama Ruangan</label>
          <input
            id="u-name"
            type="text"
            required
            class="input-field"
            placeholder="Contoh: IGD / Poliklinik Saraf"
            bind:value={unitName}
          />
        </div>

        <div class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-700">
              Lokasi Gedung &amp; Lantai <span class="text-rose-600">*</span>
            </span>
            <button
              type="button"
              onclick={() => callbacks.onNavigate?.('admin_rooms', { subTab: 'locations' })}
              class="text-[11px] font-semibold text-teal-700 hover:text-teal-900 hover:underline touch-manipulation"
            >
              + Kelola Gedung &amp; Lantai
            </button>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="label-field" for="u-building">Gedung <span class="text-rose-600">*</span></label>
              <select id="u-building" required class="input-field touch-manipulation" bind:value={unitBuilding}>
                <option value="">-- Pilih --</option>
                {#each selectableBuildings as b (b.id)}
                  <option value={b.id}>{b.label}{b.active === false ? ' [Arsip]' : ''}</option>
                {/each}
              </select>
            </div>
            <div>
              <label class="label-field" for="u-floor">Lantai <span class="text-rose-600">*</span></label>
              <select id="u-floor" required class="input-field touch-manipulation" bind:value={unitFloor}>
                <option value="">-- Pilih --</option>
                {#each selectableFloors as f (f.code)}
                  <option value={f.code}>{f.label}{f.active === false ? ' [Arsip]' : ''}</option>
                {/each}
              </select>
            </div>
          </div>
        </div>

        <div>
          <label class="label-field" for="u-installation">Instalasi (1 Ruangan = 1 Instalasi)</label>
          <select id="u-installation" class="input-field" bind:value={unitInstallationId}>
            <option value="">-- Belum ditentukan --</option>
            {#each selectableInsts as inst (inst.installationId)}
              <option value={inst.installationId}>
                {inst.name}{inst.code ? ` (${inst.code})` : ''}{inst.active === false ? ' [Arsip]' : ''}
              </option>
            {/each}
          </select>
        </div>

        <div>
          <label class="label-field" for="u-group">Kelompok Layanan</label>
          <input
            id="u-group"
            type="text"
            class="input-field"
            placeholder="Pelayanan Kritis / Rawat Inap / Penunjang"
            bind:value={unitGroup}
          />
        </div>

        <!-- Ploting Jenis Tenaga -->
        <div class="rounded-xl border border-teal-200 bg-teal-50/40 p-3 space-y-2.5">
          <div>
            <span class="label-field text-teal-900 mb-0">Ploting Jenis Tenaga di Ruangan Ini</span>
            <p class="text-[11px] text-slate-500 mt-0.5">
              Centang jenis PJLP yang bertugas di ruangan ini (acuan form inspeksi &amp; penilaian kinerja). Kuota P/S/M bersifat opsional.
            </p>
          </div>
          <div class="space-y-2">
            {#each dynamicPjlpRoles as r (r.roleId)}
              {#if staffingPlotDraft[r.roleId]}
                <div class="rounded-lg border border-slate-200 bg-white px-2.5 py-2 flex flex-col gap-2">
                  <label class="inline-flex items-center gap-2.5 cursor-pointer touch-manipulation">
                    <input
                      type="checkbox"
                      class="w-5 h-5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      bind:checked={staffingPlotDraft[r.roleId].active}
                    />
                    <span class="text-xs font-semibold text-slate-800">{r.label}</span>
                  </label>
                  <div class="grid grid-cols-3 gap-1.5 pl-7">
                    <label class="text-[10px] text-slate-500">
                      <span>Kuota P</span>
                      <input
                        type="number"
                        min="0"
                        max="999"
                        inputmode="numeric"
                        class="input-field py-1 px-2 text-xs"
                        bind:value={staffingPlotDraft[r.roleId].quota.P}
                      />
                    </label>
                    <label class="text-[10px] text-slate-500">
                      <span>Kuota S</span>
                      <input
                        type="number"
                        min="0"
                        max="999"
                        inputmode="numeric"
                        class="input-field py-1 px-2 text-xs"
                        bind:value={staffingPlotDraft[r.roleId].quota.S}
                      />
                    </label>
                    <label class="text-[10px] text-slate-500">
                      <span>Kuota M</span>
                      <input
                        type="number"
                        min="0"
                        max="999"
                        inputmode="numeric"
                        class="input-field py-1 px-2 text-xs"
                        bind:value={staffingPlotDraft[r.roleId].quota.M}
                      />
                    </label>
                  </div>
                </div>
              {/if}
            {/each}
          </div>
        </div>

        <button
          type="submit"
          disabled={savingUnit}
          class="btn-primary touch-manipulation w-full py-2.5 sm:py-2"
        >
          {savingUnit ? 'Menyimpan...' : 'Simpan Konfigurasi Ruangan'}
        </button>
      </form>
    </div>

    <!-- Daftar Ruangan -->
    <div class="card p-4 lg:col-span-7 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <h3 class="text-sm font-bold text-slate-800">
          Master Ruangan ({visibleUnits.length} / {units.length} Unit)
        </h3>
        {#if isFirebaseConfigured}
          <button
            type="button"
            onclick={handleSeedUnits}
            class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5 w-full sm:w-auto"
          >
            Seed 15 Ruangan Default
          </button>
        {/if}
      </div>

      <!-- Filter Ruangan -->
      <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 sm:p-3 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="grid grid-cols-2 sm:inline-flex gap-1 bg-white p-1 rounded-lg border border-slate-200 w-full sm:w-auto">
            <button
              type="button"
              onclick={() => (unitFilterMode = 'location')}
              class="touch-manipulation whitespace-nowrap px-3 py-2 sm:py-1.5 rounded-md text-xs font-semibold transition {unitFilterMode === 'location'
                ? 'bg-teal-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Gedung &amp; Lantai
            </button>
            <button
              type="button"
              onclick={() => (unitFilterMode = 'installation')}
              class="touch-manipulation whitespace-nowrap px-3 py-2 sm:py-1.5 rounded-md text-xs font-semibold transition {unitFilterMode === 'installation'
                ? 'bg-teal-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'}"
            >
              Instalasi
            </button>
          </div>
          {#if isUnitFilterActive}
            <button
              type="button"
              onclick={resetUnitFilter}
              class="text-xs font-semibold text-teal-700 hover:text-teal-900 hover:underline touch-manipulation py-1"
            >
              Reset Filter
            </button>
          {/if}
        </div>

        {#if unitFilterMode === 'location'}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label for="unit-filter-building" class="block text-[11px] font-semibold text-slate-600 mb-1">
                1. Pilih Gedung
              </label>
              <select
                id="unit-filter-building"
                class="input-field py-2.5 sm:py-1.5 text-base sm:text-xs w-full touch-manipulation"
                bind:value={unitBuildingFilter}
                onchange={() => (unitFloorFilter = 'ALL')}
              >
                <option value="ALL">Semua Gedung ({units.length})</option>
                {#each allBuildings as b (b.id)}
                  <option value={b.id}>
                    {b.label}{b.active === false ? ' [Arsip]' : ''} ({filterStats.buildingCounts[b.id] || 0})
                  </option>
                {/each}
                <option value="NONE">Belum Ada Gedung/Lantai ({filterStats.missingLocCount})</option>
              </select>
            </div>
            <div>
              <label for="unit-filter-floor" class="block text-[11px] font-semibold text-slate-600 mb-1">
                2. Pilih Lantai
              </label>
              <select
                id="unit-filter-floor"
                class="input-field py-2.5 sm:py-1.5 text-base sm:text-xs w-full touch-manipulation {!canSelectFloor ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : ''}"
                bind:value={unitFloorFilter}
                disabled={!canSelectFloor}
              >
                {#if !canSelectFloor}
                  <option value="ALL">Pilih gedung terlebih dahulu</option>
                {:else}
                  <option value="ALL">Semua Lantai ({floorFilterData.totalInBuilding})</option>
                  {#each floorFilterData.available as f (f.code)}
                    <option value={f.code}>
                      {f.label}{f.active === false ? ' [Arsip]' : ''} ({f.count})
                    </option>
                  {/each}
                {/if}
              </select>
            </div>
          </div>
        {:else}
          <div>
            <label for="unit-filter-inst" class="block text-[11px] font-semibold text-slate-600 mb-1">
              Filter Berdasarkan Instalasi
            </label>
            <select
              id="unit-filter-inst"
              class="input-field py-2.5 sm:py-1.5 text-base sm:text-xs w-full touch-manipulation"
              bind:value={unitInstallationFilter}
            >
              <option value="ALL">Semua Instalasi ({units.length})</option>
              {#each instList as i (i.installationId)}
                <option value={i.installationId}>
                  {i.name} ({filterStats.instCounts[i.installationId] || 0})
                </option>
              {/each}
              <option value="NONE">Belum Ada Instalasi ({filterStats.missingInstCount})</option>
            </select>
          </div>
        {/if}
      </div>

      <p class="text-xs text-slate-500">
        Nonaktifkan ruangan yang sudah tidak digunakan (<em>soft-delete</em>) agar histori laporan bulanan &amp; tahunan tetap utuh.
      </p>

      <div class="space-y-2.5">
        {#if visibleUnits.length === 0}
          <div class="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 py-8 px-4 text-center text-sm text-slate-500 space-y-2">
            <div>Tidak ada ruangan pada filter yang dipilih.</div>
            {#if isUnitFilterActive}
              <button
                type="button"
                onclick={resetUnitFilter}
                class="btn-secondary touch-manipulation text-xs py-2 px-3"
              >
                Reset Filter
              </button>
            {/if}
          </div>
        {:else}
          {#each visibleUnits as u (u.unitId)}
            <div
              class="rounded-xl border {u.active !== false
                ? 'border-slate-200 bg-white'
                : 'border-slate-200/80 bg-slate-50/70'} p-3.5 shadow-sm hover:border-teal-300 transition space-y-2.5"
            >
              <div class="space-y-1.5">
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-sm font-bold text-slate-800 flex flex-wrap items-center gap-1.5">
                      <span>{u.name}</span>
                      <span class="text-xs font-mono font-normal text-slate-400">{u.unitId}</span>
                    </div>
                  </div>
                  <span class="{u.active !== false ? 'badge-green' : 'badge-slate'} shrink-0">
                    {u.active !== false ? 'Aktif' : 'Arsip'}
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  {#if formatUnitLocation(u)}
                    <span class="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">
                      {formatUnitLocation(u)}
                    </span>
                  {:else}
                    <span class="inline-flex items-center rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[11px] text-rose-800">
                      Gedung/Lantai belum diisi
                    </span>
                  {/if}
                  {#if u.installationId && instMap[u.installationId]}
                    <span class="inline-flex items-center rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[11px] font-medium text-teal-800">
                      {instMap[u.installationId].name}
                    </span>
                  {:else}
                    <span class="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] text-amber-800">
                      Belum ada instalasi
                    </span>
                  {/if}
                </div>

                <div class="text-xs text-slate-500">
                  {u.group || '-'} •
                  <strong class={(u.cleanerLocations || []).filter((l) => l.active !== false).length > 0 ? 'text-teal-700' : 'text-amber-700'}>
                    {(u.cleanerLocations || []).filter((l) => l.active !== false).length} zona cleaner
                  </strong>
                </div>

                <div class="flex flex-wrap items-center gap-1 pt-0.5">
                  <span class="text-[10px] font-semibold text-slate-400 mr-0.5">Ploting:</span>
                  {#if getActivePlottedRolesForUnit(u, dynamicPjlpRoles).length === 0}
                    <span class="text-[10px] text-rose-600 italic">Belum ada jenis tenaga diplot</span>
                  {:else}
                    {#each getActivePlottedRolesForUnit(u, dynamicPjlpRoles) as rId (rId)}
                      <span class="inline-flex items-center rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                        {getDynamicRoleMeta(rId)?.label || rId}
                      </span>
                    {/each}
                  {/if}
                </div>
              </div>

              <div class="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onclick={() => openCleanerMapping(u)}
                  class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5 text-teal-800 border-teal-300 bg-teal-50/60 hover:bg-teal-100 flex-1 sm:flex-none"
                >
                  Zona Cleaner ({(u.cleanerLocations || []).filter((l) => l.active !== false).length})
                </button>
                <button
                  type="button"
                  onclick={() => startEditUnit(u)}
                  class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onclick={() => handleToggleUnit(u)}
                  class="btn-secondary touch-manipulation text-xs px-3 py-2 sm:py-1.5"
                >
                  {u.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
              </div>
            </div>
          {/each}
        {/if}
      </div>
    </div>
  </div>
</div>
