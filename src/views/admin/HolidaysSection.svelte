<script>
  import { onMount } from 'svelte';
  import {
    getDefaultIndonesiaHolidays,
    getHolidays,
    recordAuditLog,
    saveHolidays
  } from '../../services/adminService.js';
  import { confirmDialog } from '../../utils/dialog.js';
  import { formatDateID, getTodayISO } from '../../utils/format.js';

  let { state: appState, callbacks } = $props();

  let currentUser = $derived(appState.currentUser);
  let loading = $state(true);
  let holidaysList = $state([]);
  let filterYear = $state(String(new Date().getFullYear()));

  let holDate = $state(getTodayISO());
  let holName = $state('');
  let holType = $state('nasional');
  let saving = $state(false);

  let years = $derived(
    [...new Set([String(new Date().getFullYear()), ...holidaysList.map((h) => h.date.slice(0, 4))])].sort()
  );
  let filteredHolidays = $derived(
    filterYear === 'ALL' ? holidaysList : holidaysList.filter((h) => h.date.startsWith(filterYear))
  );
  let seedYearLabel = $derived(filterYear === 'ALL' ? String(new Date().getFullYear()) : filterYear);

  async function handleSaveHoliday(e) {
    e.preventDefault();
    const name = holName.trim();
    if (!holDate || !name) return;
    saving = true;
    try {
      const next = [...holidaysList.filter((h) => h.date !== holDate), { date: holDate, name, type: holType }];
      holidaysList = await saveHolidays(next, currentUser);
      await recordAuditLog({ action: 'SAVE_HOLIDAY', target: holDate, detail: name }, currentUser);
      callbacks.onHolidaysUpdated?.(holidaysList);
      callbacks.onToast(`Hari libur "${name}" berhasil disimpan.`, 'success');
      holName = '';
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan hari libur.', 'error');
    } finally {
      saving = false;
    }
  }

  async function handleSeedHolidays() {
    const y = filterYear === 'ALL' ? new Date().getFullYear() : Number(filterYear);
    try {
      const defaults = getDefaultIndonesiaHolidays(y);
      const merged = [...holidaysList];
      for (const d of defaults) {
        if (!merged.some((x) => x.date === d.date)) merged.push(d);
      }
      holidaysList = await saveHolidays(merged, currentUser);
      await recordAuditLog(
        { action: 'SEED_HOLIDAYS', target: String(y), detail: `${defaults.length} libur tetap` },
        currentUser
      );
      callbacks.onHolidaysUpdated?.(holidaysList);
      callbacks.onToast(`Libur nasional tetap tahun ${y} berhasil ditambahkan.`, 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal mengisi libur nasional.', 'error');
    }
  }

  async function handleDeleteHoliday(target) {
    const ok = await confirmDialog({
      title: 'Hapus Hari Libur?',
      text: `Hapus "${target.name}" (${formatDateID(target.date)})?`,
      confirmText: 'Ya, Hapus',
      icon: 'warning',
      danger: true
    });
    if (!ok) return;
    try {
      holidaysList = await saveHolidays(
        holidaysList.filter((h) => h.date !== target.date),
        currentUser
      );
      await recordAuditLog(
        { action: 'DELETE_HOLIDAY', target: target.date, detail: target.name },
        currentUser
      );
      callbacks.onHolidaysUpdated?.(holidaysList);
      callbacks.onToast('Hari libur dihapus.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus hari libur.', 'error');
    }
  }

  onMount(async () => {
    try {
      holidaysList = await getHolidays();
    } finally {
      loading = false;
    }
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat daftar hari libur...</div>
{:else}
  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
    <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
      <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">
        Tambah Hari Libur / Tanggal Merah
      </h3>
      <form onsubmit={handleSaveHoliday} class="space-y-3">
        <div>
          <label class="label-field" for="hol-date">Tanggal</label>
          <input id="hol-date" type="date" required class="input-field" bind:value={holDate} />
        </div>
        <div>
          <label class="label-field" for="hol-name">Nama Hari Libur</label>
          <input
            id="hol-name"
            type="text"
            required
            class="input-field"
            placeholder="Contoh: Hari Raya Idul Fitri"
            bind:value={holName}
          />
        </div>
        <div>
          <label class="label-field" for="hol-type">Jenis</label>
          <select id="hol-type" class="input-field" bind:value={holType}>
            <option value="nasional">Libur Nasional</option>
            <option value="cuti_bersama">Cuti Bersama</option>
            <option value="instansi">Libur Instansi</option>
          </select>
        </div>
        <button
          type="submit"
          disabled={saving}
          class="btn-primary touch-manipulation w-full py-2.5 sm:py-2 text-xs sm:text-sm"
        >
          {saving ? 'Menyimpan...' : 'Simpan Hari Libur'}
        </button>
      </form>
      <div class="border-t border-slate-100 pt-2.5">
        <button
          type="button"
          onclick={handleSeedHolidays}
          class="btn-secondary touch-manipulation w-full py-2 text-xs"
        >
          + Isi Libur Nasional Tetap ({seedYearLabel})
        </button>
      </div>
    </div>

    <div class="card p-4 lg:col-span-7 space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <div class="flex items-center gap-2">
          <h3 class="text-sm font-bold text-slate-800">Daftar Hari Libur</h3>
          <span class="badge-slate">{filteredHolidays.length}</span>
        </div>
        <select class="input-field py-1.5 sm:py-1 text-base sm:text-xs w-32" bind:value={filterYear}>
          <option value="ALL">Semua Tahun</option>
          {#each years as y (y)}
            <option value={y}>{y}</option>
          {/each}
        </select>
      </div>

      {#if filteredHolidays.length === 0}
        <div class="py-6 text-center text-xs text-slate-500">Belum ada hari libur untuk tahun ini.</div>
      {:else}
        <div class="divide-y divide-slate-100">
          {#each filteredHolidays as h (h.date)}
            <div class="py-2.5 flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="text-xs sm:text-sm font-semibold text-slate-800">{h.name}</div>
                <div class="text-xs text-slate-500 flex items-center gap-2">
                  <span>{formatDateID(h.date)}</span>
                  <span class="badge-red text-[10px]">
                    {h.type === 'cuti_bersama' ? 'Cuti Bersama' : h.type === 'instansi' ? 'Instansi' : 'Nasional'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onclick={() => handleDeleteHoliday(h)}
                class="btn-danger touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 shrink-0"
              >
                Hapus
              </button>
            </div>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}
