<script>
  import { onMount } from 'svelte';
  import { recordAuditLog } from '../services/adminService.js';
  import {
    getAllInstruments,
    resetInstrumentToDefault,
    saveInstrumentConfig
  } from '../services/instrumentService.js';
  import {
    getDynamicPjlpServiceRoles,
    getDynamicRoleMeta
  } from '../services/roleService.js';
  import { confirmDialog } from '../utils/dialog.js';

  let { state: appState, callbacks } = $props();

  let dynamicRoles = $derived(getDynamicPjlpServiceRoles());
  let instrumentsMap = $state({});
  let selectedRoleId = $state('cleaner');
  let draft = $state({ version: 1, groups: [] });
  let isDirty = $state(false);
  let loading = $state(true);
  let saving = $state(false);

  let roleMeta = $derived(getDynamicRoleMeta(selectedRoleId));
  let totalActiveItems = $derived(
    (draft?.groups || []).reduce(
      (sum, g) => sum + (g.items || []).filter((i) => i.active !== false).length,
      0
    )
  );
  let totalCriticalItems = $derived(
    (draft?.groups || []).reduce(
      (sum, g) => sum + (g.items || []).filter((i) => i.active !== false && i.critical).length,
      0
    )
  );

  onMount(() => {
    let active = true;
    loading = true;
    getAllInstruments({ forceRefresh: true })
      .then((map) => {
        if (!active) return;
        const plainMap = map || {};
        instrumentsMap = plainMap;
        const initialRole = dynamicRoles[0]?.roleId || 'cleaner';
        selectedRoleId = initialRole;
        draft = structuredClone(plainMap[initialRole] || { version: 1, groups: [] });
        isDirty = false;
      })
      .catch((err) => {
        callbacks.onToast(err?.message || 'Gagal memuat master instrumen.', 'error');
      })
      .finally(() => {
        if (active) loading = false;
      });
    return () => {
      active = false;
    };
  });

  function countActiveForRole(roleId) {
    const docObj = instrumentsMap[roleId];
    return (docObj?.groups || []).reduce(
      (s, g) => s + (g.items || []).filter((i) => i.active !== false).length,
      0
    );
  }

  async function selectRole(nextRole) {
    if (!nextRole || nextRole === selectedRoleId) return;
    if (isDirty) {
      const ok = await confirmDialog({
        title: 'Perubahan Belum Disimpan',
        text: 'Perubahan instrumen pada tab ini belum disimpan. Pindah tab dan batalkan perubahan?',
        confirmText: 'Ya, Pindah Tab',
        cancelText: 'Tetap di Sini',
        icon: 'warning'
      });
      if (!ok) return;
    }
    selectedRoleId = nextRole;
    draft = structuredClone($state.snapshot(instrumentsMap[nextRole]) || { version: 1, groups: [] });
    isDirty = false;
  }

  function addGroup() {
    const idx = (draft.groups || []).length + 1;
    draft.groups = [
      ...(draft.groups || []),
      {
        groupId: `grp_${Date.now().toString(36)}`,
        title: `Kelompok Penilaian ${idx}`,
        order: idx,
        items: [
          {
            id: `${selectedRoleId.slice(0, 2)}_${Date.now().toString(36)}`,
            label: '',
            weight: 1,
            critical: false,
            active: true
          }
        ]
      }
    ];
    isDirty = true;
  }

  async function deleteGroup(gIdx) {
    const grp = draft.groups[gIdx];
    if (!grp) return;
    const ok = await confirmDialog({
      title: 'Hapus Kelompok Instrumen?',
      text: `Kelompok "${grp.title}" beserta ${(grp.items || []).length} butir di dalamnya akan dihapus dari draft.`,
      confirmText: 'Ya, Hapus',
      cancelText: 'Batal',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    draft.groups = draft.groups.filter((_, idx) => idx !== gIdx);
    isDirty = true;
  }

  function addItem(gIdx) {
    const grp = draft.groups[gIdx];
    if (!grp) return;
    grp.items = [
      ...(grp.items || []),
      {
        id: `${selectedRoleId.slice(0, 2)}_${Date.now().toString(36)}`,
        label: '',
        weight: 1,
        critical: false,
        active: true
      }
    ];
    isDirty = true;
  }

  function deleteItem(gIdx, iIdx) {
    const grp = draft.groups[gIdx];
    if (!grp) return;
    grp.items = grp.items.filter((_, idx) => idx !== iIdx);
    isDirty = true;
  }

  async function handleResetDefault() {
    const ok = await confirmDialog({
      title: `Reset Instrumen ${roleMeta.label}?`,
      text: 'Seluruh kelompok dan butir penilaian akan dikembalikan ke standar awal sistem.',
      confirmText: 'Ya, Reset ke Default',
      cancelText: 'Batal',
      icon: 'warning'
    });
    if (!ok) return;
    try {
      const saved = await resetInstrumentToDefault(selectedRoleId, appState.currentUser);
      instrumentsMap = { ...instrumentsMap, [selectedRoleId]: saved };
      draft = structuredClone(saved);
      isDirty = false;
      await recordAuditLog(
        {
          action: 'RESET_INSTRUMENT',
          target: selectedRoleId,
          detail: `Reset master instrumen ${roleMeta.label} ke default (v${saved.version})`
        },
        appState.currentUser
      );
      callbacks.onToast(`Instrumen ${roleMeta.label} dikembalikan ke default.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mereset instrumen.', 'error');
    }
  }

  async function handleSave() {
    const cleanedGroups = (draft.groups || [])
      .map((g, gIdx) => {
        const items = (g.items || [])
          .map((it, iIdx) => ({
            id: it.id || `${selectedRoleId.slice(0, 2)}_${gIdx + 1}_${iIdx + 1}`,
            label: String(it.label || '').trim(),
            weight: Number.isFinite(Number(it.weight)) && Number(it.weight) > 0
              ? Math.min(5, Math.round(Number(it.weight)))
              : 1,
            critical: Boolean(it.critical),
            active: it.active !== false
          }))
          .filter((it) => it.label);
        return {
          groupId: g.groupId || `grp_${gIdx + 1}`,
          title: String(g.title || '').trim() || `Kelompok ${gIdx + 1}`,
          order: gIdx + 1,
          items
        };
      })
      .filter((g) => g.items.length > 0);

    if (cleanedGroups.length === 0) {
      callbacks.onToast('Minimal harus ada 1 kelompok dengan minimal 1 butir penilaian.', 'error');
      return;
    }

    saving = true;
    try {
      const saved = await saveInstrumentConfig(
        selectedRoleId,
        { ...$state.snapshot(draft), groups: cleanedGroups },
        appState.currentUser
      );
      instrumentsMap = { ...instrumentsMap, [selectedRoleId]: saved };
      draft = structuredClone(saved);
      isDirty = false;
      const activeCount = saved.groups.reduce(
        (s, g) => s + g.items.filter((i) => i.active !== false).length,
        0
      );
      await recordAuditLog(
        {
          action: 'SAVE_INSTRUMENT',
          target: selectedRoleId,
          detail: `Simpan master instrumen ${roleMeta.label} v${saved.version} (${saved.groups.length} kelompok, ${activeCount} butir aktif)`
        },
        appState.currentUser
      );
      callbacks.onToast(`Instrumen ${roleMeta.label} (v${saved.version}) berhasil disimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan instrumen.', 'error');
    } finally {
      saving = false;
    }
  }
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">
    Memuat master instrumen penilaian...
  </div>
{:else}
  <div class="space-y-4">
    <div class="card p-4 space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-100 pb-3">
        <div>
          <h3 class="text-sm font-bold text-slate-800">
            Master Instrumen Penilaian Kualitas Pelayanan PJLP
          </h3>
          <p class="text-xs text-slate-500 mt-0.5">
            Atur kelompok &amp; butir instrumen inspeksi lapangan untuk masing-masing jenis tenaga PJLP. Perubahan langsung aktif pada form inspeksi supervisor tanpa deploy ulang.
          </p>
        </div>
        <span class="inline-flex items-center self-start sm:self-auto rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
          Versi {Number(draft.version || 1)}
        </span>
      </div>

      <!-- Tab Horizontal Mobile-First -->
      <div class="flex gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap pb-1 -mx-1 px-1">
        {#each dynamicRoles as r (r.roleId)}
          <button
            type="button"
            onclick={() => selectRole(r.roleId)}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg border px-3 py-2 text-xs font-semibold transition {r.roleId === selectedRoleId
              ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}"
          >
            {r.label} <span class="ml-1 opacity-80">({countActiveForRole(r.roleId)})</span>
          </button>
        {/each}
      </div>

      <!-- Ringkasan & Aksi Cepat -->
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
        <div class="flex flex-wrap items-center gap-2 text-xs text-slate-700">
          <span class="inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold {roleMeta.badgeClass}">
            {roleMeta.label}
          </span>
          <span><strong>{(draft.groups || []).length}</strong> kelompok</span>
          <span>•</span>
          <span><strong>{totalActiveItems}</strong> butir aktif</span>
          <span>•</span>
          <span class="text-rose-700"><strong>{totalCriticalItems}</strong> butir kritis</span>
          {#if isDirty}
            <span class="badge-yellow">Belum disimpan</span>
          {/if}
        </div>
        <div class="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
          <button
            type="button"
            onclick={addGroup}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs"
          >
            + Tambah Kelompok
          </button>
          <button
            type="button"
            onclick={handleResetDefault}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs text-amber-800 border-amber-200 hover:bg-amber-50"
          >
            Reset Default
          </button>
          <button
            type="button"
            disabled={saving}
            onclick={handleSave}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs"
          >
            {saving ? 'Menyimpan...' : `Simpan Instrumen ${roleMeta.shortLabel}`}
          </button>
        </div>
      </div>
    </div>

    <!-- Daftar Kelompok & Butir Instrumen -->
    <div class="space-y-3">
      {#if (draft.groups || []).length === 0}
        <div class="card p-6 text-center text-sm text-slate-500">
          Belum ada kelompok instrumen. Klik "+ Tambah Kelompok" untuk menambahkan.
        </div>
      {:else}
        {#each draft.groups as g, gIdx (g.groupId || gIdx)}
          <div class="card p-4 space-y-3">
            <div class="flex flex-col sm:flex-row sm:items-center gap-2 border-b border-slate-100 pb-2.5">
              <div class="flex items-center gap-2 flex-1 min-w-0">
                <span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-teal-100 text-teal-800 text-xs font-bold shrink-0">
                  {gIdx + 1}
                </span>
                <input
                  type="text"
                  bind:value={g.title}
                  oninput={() => (isDirty = true)}
                  class="input-field font-semibold"
                  placeholder="Nama kelompok instrumen..."
                />
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onclick={() => addItem(gIdx)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5 text-teal-800 border-teal-200 bg-teal-50/60"
                >
                  + Butir
                </button>
                <button
                  type="button"
                  onclick={() => deleteGroup(gIdx)}
                  class="btn-secondary touch-manipulation text-xs px-2.5 py-2 sm:py-1.5 text-rose-700 border-rose-200 hover:bg-rose-50"
                >
                  Hapus Grup
                </button>
              </div>
            </div>

            <div class="space-y-2">
              {#if (g.items || []).length === 0}
                <p class="text-xs text-slate-400 italic py-1">
                  Belum ada butir penilaian di kelompok ini.
                </p>
              {:else}
                {#each g.items as it, iIdx (it.id || iIdx)}
                  <div
                    class="rounded-lg border {it.active !== false
                      ? 'border-slate-200 bg-white'
                      : 'border-slate-200 bg-slate-50 opacity-70'} p-3 space-y-2"
                  >
                    <div class="flex items-start gap-2">
                      <span class="text-[11px] font-mono text-slate-400 mt-2.5 shrink-0">
                        {gIdx + 1}.{iIdx + 1}
                      </span>
                      <input
                        type="text"
                        bind:value={it.label}
                        oninput={() => (isDirty = true)}
                        class="input-field flex-1"
                        placeholder="Deskripsi butir penilaian..."
                      />
                    </div>
                    <div class="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-7">
                      <div class="flex flex-wrap items-center gap-3">
                        <label class="inline-flex items-center gap-1.5 text-xs text-slate-700">
                          <span>Bobot:</span>
                          <select
                            bind:value={it.weight}
                            onchange={() => (isDirty = true)}
                            class="input-field py-1 px-2 text-xs w-20"
                          >
                            <option value={1}>1x</option>
                            <option value={2}>2x</option>
                            <option value={3}>3x</option>
                          </select>
                        </label>
                        <label class="inline-flex items-center gap-2 text-xs text-rose-700 font-medium cursor-pointer touch-manipulation py-1">
                          <input
                            type="checkbox"
                            bind:checked={it.critical}
                            onchange={() => (isDirty = true)}
                            class="w-5 h-5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                          />
                          <span>Kritis</span>
                        </label>
                        <label class="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer touch-manipulation py-1">
                          <input
                            type="checkbox"
                            bind:checked={it.active}
                            onchange={() => (isDirty = true)}
                            class="w-5 h-5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                          />
                          <span>Aktif</span>
                        </label>
                      </div>
                      <button
                        type="button"
                        onclick={() => deleteItem(gIdx, iIdx)}
                        class="text-xs font-medium text-rose-600 hover:text-rose-800 touch-manipulation py-1.5 px-2"
                      >
                        Hapus
                      </button>
                    </div>
                  </div>
                {/each}
              {/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>
  </div>
{/if}
