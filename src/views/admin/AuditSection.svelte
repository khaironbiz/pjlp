<script>
  import { onMount } from 'svelte';
  import { getAuditLogs } from '../../services/adminService.js';
  import { downloadAuditLogsCsv } from '../../utils/exporters.js';
  import { getTodayISO } from '../../utils/format.js';

  let { callbacks } = $props();

  let loading = $state(true);
  let auditLimit = $state(50);
  let logs = $state([]);

  let search = $state('');
  let actionFilter = $state('ALL');
  let dateFrom = $state('');
  let dateTo = $state('');

  let distinctActions = $derived([...new Set(logs.map((l) => l.action).filter(Boolean))].sort());

  let filteredLogs = $derived.by(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter !== 'ALL' && l.action !== actionFilter) return false;
      const isoDate = l.timestamp ? String(l.timestamp).slice(0, 10) : '';
      if (dateFrom && isoDate && isoDate < dateFrom) return false;
      if (dateTo && isoDate && isoDate > dateTo) return false;
      if (q) {
        const hay =
          `${l.actorName || ''} ${l.actorRole || ''} ${l.action || ''} ${l.target || ''} ${l.detail || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  });

  async function loadLogs(limit = auditLimit, forceRefresh = false) {
    loading = true;
    auditLimit = limit;
    try {
      logs = await getAuditLogs(limit, { forceRefresh }).catch(() => []);
    } finally {
      loading = false;
    }
  }

  function handleExportCsv() {
    downloadAuditLogsCsv(filteredLogs, `audit-log_${getTodayISO()}.csv`);
    callbacks.onToast(`${filteredLogs.length} baris audit log berhasil diekspor ke CSV.`, 'success');
  }

  function formatTs(ts) {
    return ts ? new Date(ts).toLocaleString('id-ID') : '-';
  }

  onMount(() => {
    loadLogs(50, false);
  });
</script>

{#if loading}
  <div class="card p-6 text-center text-sm text-slate-500">Memuat audit log aktivitas...</div>
{:else}
  <div class="card p-4 space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
      <div class="flex items-center gap-2">
        <h3 class="text-sm font-bold text-slate-800">Audit Log Aktivitas Terbaru</h3>
        <span class="badge-slate">{filteredLogs.length} / {logs.length}</span>
      </div>
      <div class="flex flex-wrap gap-1.5 w-full sm:w-auto">
        {#if logs.length >= auditLimit && auditLimit < 200}
          <button
            type="button"
            onclick={() => loadLogs(Math.min(200, auditLimit + 50), false)}
            class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1"
          >
            Muat +50 Lagi
          </button>
        {/if}
        <button
          type="button"
          onclick={handleExportCsv}
          class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1"
        >
          Unduh CSV
        </button>
        <button
          type="button"
          onclick={() => loadLogs(auditLimit, true)}
          class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1"
        >
          Muat Ulang
        </button>
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
      <input
        type="search"
        class="input-field sm:col-span-4"
        placeholder="Cari petugas, target, atau keterangan..."
        bind:value={search}
      />
      <select class="input-field sm:col-span-3" bind:value={actionFilter}>
        <option value="ALL">Semua Aksi</option>
        {#each distinctActions as act (act)}
          <option value={act}>{act}</option>
        {/each}
      </select>
      <input type="date" class="input-field sm:col-span-2" title="Dari tanggal" bind:value={dateFrom} />
      <input type="date" class="input-field sm:col-span-3" title="Sampai tanggal" bind:value={dateTo} />
    </div>

    <!-- Mobile Card List -->
    <div class="md:hidden space-y-2">
      {#if filteredLogs.length === 0}
        <div class="py-6 text-center text-xs text-slate-500">
          Tidak ada aktivitas yang cocok dengan filter.
        </div>
      {:else}
        {#each filteredLogs as l, idx (l.id || idx)}
          <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-1.5 text-xs">
            <div class="flex items-center justify-between gap-2">
              <span class="badge-slate">{l.action || '-'}</span>
              <span class="text-[11px] text-slate-500">{formatTs(l.timestamp)}</span>
            </div>
            <div class="font-semibold text-slate-800">
              {l.actorName || '-'}
              <span class="text-[10px] uppercase text-slate-400 font-normal">({l.actorRole || ''})</span>
            </div>
            <div class="text-[11px] text-slate-600 break-words">
              <span class="font-mono text-slate-500">{l.target || '-'}</span>
              {#if l.detail} — {l.detail}{/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>

    <!-- Desktop Table -->
    <div class="hidden md:block overflow-x-auto">
      <table class="w-full text-xs">
        <thead>
          <tr class="border-b border-slate-200 uppercase text-slate-500">
            <th class="py-2 px-2 text-left">Waktu</th>
            <th class="py-2 px-2 text-left">Petugas</th>
            <th class="py-2 px-2 text-left">Aksi</th>
            <th class="py-2 px-2 text-left">Target</th>
            <th class="py-2 px-2 text-left">Keterangan</th>
          </tr>
        </thead>
        <tbody>
          {#if filteredLogs.length === 0}
            <tr>
              <td colspan="5" class="py-6 text-center text-slate-500">
                Tidak ada aktivitas yang cocok dengan filter.
              </td>
            </tr>
          {:else}
            {#each filteredLogs as l, idx (l.id || idx)}
              <tr class="border-b border-slate-100">
                <td class="py-2 px-2 whitespace-nowrap text-slate-500">{formatTs(l.timestamp)}</td>
                <td class="py-2 px-2 font-medium text-slate-800">
                  {l.actorName || '-'}
                  <span class="text-[10px] uppercase text-slate-400">({l.actorRole || ''})</span>
                </td>
                <td class="py-2 px-2"><span class="badge-slate">{l.action || '-'}</span></td>
                <td class="py-2 px-2 font-mono text-slate-600">{l.target || '-'}</td>
                <td class="py-2 px-2 text-slate-600">{l.detail || '-'}</td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </div>
  </div>
{/if}
