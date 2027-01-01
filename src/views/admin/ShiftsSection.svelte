<script>
  import { onMount, untrack } from 'svelte';
  import {
    DEFAULT_ROLE_SHIFT_LIST,
    computeShiftDurations,
    formatHoursID,
    getRoleShiftSchedules,
    normalizeShiftCode,
    recordAuditLog,
    saveRoleShiftSchedules
  } from '../../services/adminService.js';
  import { ROSTER_ROLES } from '../../services/roleService.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let loading = $state(true);
  let saving = $state(false);
  let roleShiftSchedules = $state({});
  let activeShiftRoleId = $state(
    untrack(() =>
      ROSTER_ROLES.some((r) => r.roleId === appState.adminShiftRoleId)
        ? appState.adminShiftRoleId
        : 'supervisor'
    )
  );
  let draftRoleShifts = $state([]);
  let copyFromRole = $state('');

  let roleMeta = $derived(
    ROSTER_ROLES.find((r) => r.roleId === activeShiftRoleId) || {
      roleId: activeShiftRoleId,
      label: activeShiftRoleId
    }
  );
  let otherRoles = $derived(ROSTER_ROLES.filter((r) => r.roleId !== activeShiftRoleId));

  function loadDraftForRole(roleId) {
    draftRoleShifts = (roleShiftSchedules[roleId] || DEFAULT_ROLE_SHIFT_LIST).map((s) => ({ ...s }));
  }

  function selectRole(roleId) {
    activeShiftRoleId = roleId;
    appState.adminShiftRoleId = roleId;
    copyFromRole = '';
    loadDraftForRole(roleId);
  }

  function handleCopyFromRole() {
    if (!copyFromRole) return;
    const srcRole = copyFromRole;
    const srcShifts = roleShiftSchedules[srcRole] || DEFAULT_ROLE_SHIFT_LIST;
    draftRoleShifts = srcShifts.map((s) => ({ ...s }));
    copyFromRole = '';
    callbacks.onToast(`Shift disalin dari ${srcRole}. Klik Simpan untuk menerapkan.`, 'success');
  }

  function addShift() {
    const usedCodes = new Set(draftRoleShifts.map((s) => normalizeShiftCode(s.code)));
    const suggestions = [
      { code: 'MID', label: 'Middle (MID)', start: '10:00', end: '17:00', breakMinutes: 60 },
      { code: 'LS', label: 'Long Shift (LS)', start: '07:00', end: '19:00', breakMinutes: 60 },
      { code: 'P2', label: 'Pagi 2 (P2)', start: '08:00', end: '15:00', breakMinutes: 60 },
      { code: 'NS', label: 'Non-Shift (NS)', start: '07:30', end: '16:00', breakMinutes: 60 }
    ];
    let nextItem = suggestions.find((s) => !usedCodes.has(s.code));
    if (!nextItem) {
      let n = draftRoleShifts.length + 1;
      while (usedCodes.has(`SH${n}`)) n += 1;
      nextItem = {
        code: `SH${n}`,
        label: `Shift ${n} (SH${n})`,
        start: '07:00',
        end: '14:00',
        breakMinutes: 60
      };
    }
    draftRoleShifts = [...draftRoleShifts, nextItem];
  }

  function removeShift(idx) {
    if (draftRoleShifts.length <= 1) return;
    draftRoleShifts = draftRoleShifts.filter((_, i) => i !== idx);
  }

  async function handleSave(e) {
    e.preventDefault();
    const collected = draftRoleShifts.map((s) => ({
      code: s.code || '',
      label: s.label || '',
      start: s.start || '07:00',
      end: s.end || '14:00',
      breakMinutes: Math.max(0, parseInt(s.breakMinutes, 10) || 0)
    }));

    const seen = new Set();
    for (const item of collected) {
      const c = normalizeShiftCode(item.code);
      if (!c) {
        callbacks.onToast('Kode shift tidak boleh kosong (gunakan huruf/angka).', 'error');
        return;
      }
      if (seen.has(c)) {
        callbacks.onToast(`Kode shift "${c}" duplikat pada role ini. Gunakan kode unik.`, 'error');
        return;
      }
      seen.add(c);
    }

    saving = true;
    try {
      const saved = await saveRoleShiftSchedules(activeShiftRoleId, collected, currentUser);
      roleShiftSchedules = { ...roleShiftSchedules, [activeShiftRoleId]: saved };
      draftRoleShifts = saved.map((s) => ({ ...s }));
      await recordAuditLog(
        {
          action: 'UPDATE_ROLE_SHIFTS',
          target: activeShiftRoleId,
          detail: saved.map((s) => `${s.code}:${s.start}-${s.end}`).join(', ')
        },
        currentUser
      );
      callbacks.onToast(`Pengaturan shift untuk ${roleMeta.label} berhasil disimpan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan shift role.', 'error');
    } finally {
      saving = false;
    }
  }

  onMount(async () => {
    try {
      roleShiftSchedules = await getRoleShiftSchedules();
      loadDraftForRole(activeShiftRoleId);
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat pengaturan jam jaga...</div>
{:else}
  <div class="card p-4 space-y-3 border-teal-200">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
      <div>
        <h3 class="text-sm font-bold text-slate-800">
          Relasi Role &amp; Shift Jaga (Masuk, Keluar &amp; Istirahat)
        </h3>
        <p class="text-xs text-slate-500">
          Atur daftar shift yang dimiliki masing-masing role (bisa sama atau berbeda antar role). Digunakan pada Roster Jaga dan perhitungan <strong>Jam Kerja Efektif</strong>.
        </p>
      </div>
    </div>

    <div class="space-y-3">
      <div class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1">
        {#each ROSTER_ROLES as r (r.roleId)}
          <button
            type="button"
            onclick={() => selectRole(r.roleId)}
            class="whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors {r.roleId === activeShiftRoleId
              ? 'bg-teal-700 text-white shadow-sm'
              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
          >
            {r.label}
            <span class={r.roleId === activeShiftRoleId ? 'text-teal-100' : 'text-slate-400'}>
              ({(roleShiftSchedules[r.roleId] || []).length})
            </span>
          </button>
        {/each}
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
        <div class="text-slate-700">
          Konfigurasi shift untuk role: <strong class="text-teal-800">{roleMeta.label}</strong>
          {#if activeShiftRoleId === 'supervisor'}
            <span class="text-slate-500 ml-1">(Shift P, S, M tersinkron ke form laporan shift)</span>
          {/if}
        </div>
        <div class="flex flex-col sm:flex-row sm:items-center gap-1.5">
          <select
            class="input-field py-2 sm:py-1 text-base sm:text-xs w-full sm:w-48"
            bind:value={copyFromRole}
            onchange={handleCopyFromRole}
          >
            <option value="">Salin dari role lain...</option>
            {#each otherRoles as r (r.roleId)}
              <option value={r.roleId}>
                Salin dari {r.label} ({(roleShiftSchedules[r.roleId] || []).length} shift)
              </option>
            {/each}
          </select>
          <button
            type="button"
            onclick={addShift}
            class="btn-secondary touch-manipulation text-xs px-3 py-2.5 sm:py-1.5 w-full sm:w-auto"
          >
            + Tambah Shift
          </button>
        </div>
      </div>

      <form onsubmit={handleSave} class="space-y-3">
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {#each draftRoleShifts as s, idx (idx)}
            <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="badge-green text-[10px]">
                  Efektif: {formatHoursID(computeShiftDurations(s).effectiveHours)}
                </span>
                {#if draftRoleShifts.length > 1}
                  <button
                    type="button"
                    onclick={() => removeShift(idx)}
                    class="touch-manipulation text-xs font-semibold text-rose-600 hover:underline py-1 px-1"
                  >
                    Hapus
                  </button>
                {:else}
                  <span class="text-[10px] text-slate-400">Minimal 1 shift</span>
                {/if}
              </div>

              <div class="grid grid-cols-5 gap-2">
                <div class="col-span-2">
                  <label class="label-field" for="rs-code-{idx}">Kode</label>
                  <input
                    id="rs-code-{idx}"
                    type="text"
                    class="input-field uppercase font-mono text-base sm:text-xs"
                    maxlength="12"
                    placeholder="P / MID"
                    bind:value={s.code}
                    required
                  />
                </div>
                <div class="col-span-3">
                  <label class="label-field" for="rs-label-{idx}">Nama Shift</label>
                  <input
                    id="rs-label-{idx}"
                    type="text"
                    class="input-field text-base sm:text-xs"
                    placeholder="Pagi (P)"
                    bind:value={s.label}
                    required
                  />
                </div>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="label-field" for="rs-start-{idx}">Jam Masuk</label>
                  <input
                    id="rs-start-{idx}"
                    type="time"
                    class="input-field text-base sm:text-xs"
                    bind:value={s.start}
                    required
                  />
                </div>
                <div>
                  <label class="label-field" for="rs-end-{idx}">Jam Keluar</label>
                  <input
                    id="rs-end-{idx}"
                    type="time"
                    class="input-field text-base sm:text-xs"
                    bind:value={s.end}
                    required
                  />
                </div>
              </div>

              <div>
                <label class="label-field" for="rs-break-{idx}">Istirahat (Menit)</label>
                <input
                  id="rs-break-{idx}"
                  type="number"
                  inputmode="numeric"
                  min="0"
                  max="480"
                  class="input-field text-base sm:text-xs"
                  bind:value={s.breakMinutes}
                  required
                />
              </div>

              <div class="text-[11px] text-slate-600">
                Jam Kerja: <strong>{formatHoursID(computeShiftDurations(s).grossHours)}</strong> • Istirahat: <strong>{formatHoursID(computeShiftDurations(s).breakHours)}</strong>
              </div>
            </div>
          {/each}
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
          <span class="text-[11px] text-slate-500">
            Contoh kode shift: <code>P</code> (Pagi), <code>S</code> (Siang), <code>M</code> (Malam), <code>MID</code> (Middle), <code>LS</code> (Long Shift), <code>NS</code> (Non-Shift).
          </span>
          <button
            type="submit"
            disabled={saving}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm px-5"
          >
            {saving ? 'Menyimpan...' : `Simpan Shift ${roleMeta.label}`}
          </button>
        </div>
      </form>
    </div>
  </div>
{/if}
