<script>
  import { canAccessSupervisorReport } from '../services/authService.js';
  import { getCachedFileUrl, resolveFileUrls } from '../services/fileService.js';
  import { buildWhatsAppText, copyToClipboard, downloadReportCsv } from '../utils/exporters.js';
  import { formatDateID, formatPct, getStatusBadgeClass } from '../utils/format.js';
  import { computeReportMetrics } from '../utils/kpi.js';

  let { state: appState, callbacks } = $props();

  let hasAccess = $derived(canAccessSupervisorReport(appState.currentUser));
  let report = $derived(appState.draftReport);
  let m = $derived(report ? computeReportMetrics(report) : null);
  let inst = $derived(appState.institutionProfile || {});
  let instTitle = $derived(inst.institutionName || '');
  let instSub = $derived(
    inst.unitSubtitle || 'Sistem Pelaporan Operasional Multi-Ruangan Rumah Sakit'
  );
  let instMetaLine = $derived([inst.address, inst.contact].filter(Boolean).join(' • '));
  let signatoryTitle = $derived(inst.signatoryTitle || 'Koordinator / Ka.Ru');
  let signatoryName = $derived(
    report?.validation?.managerName || inst.signatoryName || '....................'
  );
  let signatoryNip = $derived(
    !report?.validation?.managerName && inst.signatoryNip ? inst.signatoryNip : ''
  );

  let resolvedUrls = $state({});

  $effect(() => {
    const findings = report?.findings || [];
    const uncached = findings
      .map((f) => f.photoFileId)
      .filter((id) => id && !getCachedFileUrl(id) && !(id in resolvedUrls));
    if (uncached.length === 0) return;

    resolveFileUrls(uncached).then((urlMap) => {
      resolvedUrls = { ...resolvedUrls, ...urlMap };
    });
  });

  function getFindingPhotoUrl(f) {
    if (f.photoFileId) {
      return getCachedFileUrl(f.photoFileId) || resolvedUrls[f.photoFileId] || '';
    }
    return f.photoDataUrl || '';
  }

  async function handleCopyWa() {
    const ok = await copyToClipboard(buildWhatsAppText(report));
    callbacks.onToast(
      ok ? 'Format WhatsApp berhasil disalin!' : 'Gagal menyalin.',
      ok ? 'success' : 'error'
    );
  }

  function handleDownloadCsv() {
    downloadReportCsv(report);
    callbacks.onToast('File CSV laporan diunduh.', 'success');
  }
</script>

{#if !hasAccess}
  <div class="card p-8 text-center space-y-2">
    <h2 class="text-base font-bold text-rose-700">Akses Dibatasi</h2>
    <p class="text-slate-600 text-sm">
      Halaman <strong>Laporan Supervisor Shift</strong> hanya dapat diakses oleh role <strong>Supervisor</strong> dan <strong>Admin</strong>.
    </p>
  </div>
{:else if !report}
  <div class="card p-8 text-center space-y-3">
    <p class="text-slate-600 text-sm">Belum ada laporan yang dipilih untuk pratinjau cetak.</p>
    <button
      type="button"
      onclick={() => callbacks.onNavigate('form')}
      class="btn-primary touch-manipulation w-full sm:w-auto py-2.5"
    >
      Buka Form Input
    </button>
  </div>
{:else}
  <div class="space-y-4">
    <div class="card p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 no-print">
      <div class="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onclick={() => callbacks.onNavigate('history', { subTab: 'reports' })}
          class="btn-secondary text-xs py-2.5 touch-manipulation"
        >
          &larr; Kembali ke Laporan
        </button>
        <button
          type="button"
          onclick={() => callbacks.onNavigate('form')}
          class="btn-secondary text-xs py-2.5 touch-manipulation"
        >
          Kembali ke Form
        </button>
        <div class="text-sm font-semibold text-slate-700">
          Pratinjau Cetak Resmi (A4 Landscape — 1 Halaman)
        </div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          onclick={handleCopyWa}
          class="btn-secondary w-full sm:w-auto py-2.5 touch-manipulation"
        >
          Salin Format WA
        </button>
        <button
          type="button"
          onclick={handleDownloadCsv}
          class="btn-secondary w-full sm:w-auto py-2.5 touch-manipulation"
        >
          Unduh CSV
        </button>
        <button
          type="button"
          onclick={() => window.print()}
          class="btn-primary w-full sm:w-auto py-2.5 touch-manipulation"
        >
          Cetak / Simpan PDF
        </button>
      </div>
    </div>

    <article class="card print-container p-5 sm:p-6 bg-white text-slate-900 space-y-3">
      <!-- Kop Laporan -->
      <div class="flex items-start justify-between border-b-2 border-slate-800 pb-2 gap-3">
        <div class="flex items-center gap-3 min-w-0">
          {#if inst.logoUrl}
            <img src={inst.logoUrl} alt={instTitle || 'Logo'} class="w-12 h-12 object-contain shrink-0" />
          {/if}
          <div class="min-w-0">
            {#if instTitle}
              <div class="text-[11px] font-bold uppercase tracking-wide text-teal-800">{instTitle}</div>
            {/if}
            <h1 class="text-base sm:text-lg font-extrabold tracking-tight uppercase">
              Laporan Supervisor Shift — {report.unit || report.unitId}
            </h1>
            <p class="text-xs text-slate-600">{instSub}</p>
            {#if instMetaLine}
              <p class="text-[10px] text-slate-500">{instMetaLine}</p>
            {/if}
          </div>
        </div>
        <div class="text-right text-xs shrink-0">
          <div class="font-bold">{formatDateID(report.date)} | Shift {report.shift}</div>
          <div class="text-slate-600">
            Waktu Lapor: {report.reportTime || '-'} | Supervisor: {report.supervisor?.name || '-'}
          </div>
        </div>
      </div>

      <!-- Ringkasan Kondisi & KPI -->
      <div class="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
        <div class="border border-slate-200 rounded p-2">
          <div class="text-slate-500">Kebersihan</div>
          <div class="font-bold">{report.conditions?.cleanliness || '-'}</div>
        </div>
        <div class="border border-slate-200 rounded p-2">
          <div class="text-slate-500">Fasilitas</div>
          <div class="font-bold">{report.conditions?.facility || '-'}</div>
        </div>
        <div class="border border-slate-200 rounded p-2">
          <div class="text-slate-500">Keamanan</div>
          <div class="font-bold">{report.conditions?.security || '-'}</div>
        </div>
        <div class="border border-slate-200 rounded p-2 bg-teal-50/50">
          <div class="text-slate-500">Grooming Rapi</div>
          <div class="font-bold text-teal-800">{formatPct(m.pctRapi)} ({m.totalRapi}/{m.totalSDM})</div>
        </div>
        <div class="border border-slate-200 rounded p-2 bg-indigo-50/50">
          <div class="text-slate-500">Atribut Lengkap</div>
          <div class="font-bold text-indigo-800">{formatPct(m.pctLengkap)} ({m.totalLengkap}/{m.totalSDM})</div>
        </div>
        <div class="border border-slate-200 rounded p-2 bg-emerald-50/50">
          <div class="text-slate-500">Briefing Tepat Waktu</div>
          <div class="font-bold text-emerald-800">{formatPct(m.pctBriefing)} ({m.hadir}/{m.totalSDM})</div>
        </div>
      </div>

      <!-- Grid 2 Kolom: SDM + Briefing & Ceklis -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div class="lg:col-span-7 overflow-x-auto">
          <h3 class="text-xs font-bold uppercase text-slate-700 mb-1">B. Kepatuhan SDM &amp; C. Briefing</h3>
          <table class="w-full text-xs border border-slate-300">
            <thead class="bg-slate-100">
              <tr>
                <th class="border border-slate-300 px-2 py-1 text-left">Kategori SDM</th>
                <th class="border border-slate-300 px-1.5 py-1 text-center">Jml</th>
                <th class="border border-slate-300 px-1.5 py-1 text-center">Rapi</th>
                <th class="border border-slate-300 px-1.5 py-1 text-center">Lkp</th>
                <th class="border border-slate-300 px-2 py-1 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {#each report.sdm || [] as row (row.id || row.label)}
                <tr>
                  <td class="border border-slate-300 px-2 py-1">{row.label}</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">{row.total}</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">{row.rapi}</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">{row.lengkap}</td>
                  <td class="border border-slate-300 px-2 py-1">{row.note || '-'}</td>
                </tr>
              {/each}
              <tr class="font-bold bg-slate-50">
                <td class="border border-slate-300 px-2 py-1">TOTAL</td>
                <td class="border border-slate-300 px-1.5 py-1 text-center">{m.totalSDM}</td>
                <td class="border border-slate-300 px-1.5 py-1 text-center">{m.totalRapi}</td>
                <td class="border border-slate-300 px-1.5 py-1 text-center">{m.totalLengkap}</td>
                <td class="border border-slate-300 px-2 py-1">
                  Briefing: Hadir {m.hadir}, Telat {m.terlambat}, Absen {m.absen} ({m.briefingMatch ? 'Cocok' : 'Cek ulang'})
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="lg:col-span-5 overflow-x-auto">
          <h3 class="text-xs font-bold uppercase text-slate-700 mb-1">D. Ceklis Kritis ({report.unit})</h3>
          <table class="w-full text-xs border border-slate-300">
            <thead class="bg-slate-100">
              <tr>
                <th class="border border-slate-300 px-2 py-1 text-left">Item Ceklis</th>
                <th class="border border-slate-300 px-2 py-1 text-center">Status</th>
                <th class="border border-slate-300 px-2 py-1 text-left">Catatan</th>
              </tr>
            </thead>
            <tbody>
              {#each report.checklist || [] as c, idx (c.id || idx)}
                <tr>
                  <td class="border border-slate-300 px-2 py-1">{c.label}</td>
                  <td class="border border-slate-300 px-2 py-1 text-center">
                    <span class={getStatusBadgeClass(c.status)}>{c.status}</span>
                  </td>
                  <td class="border border-slate-300 px-2 py-1">{c.note || '-'}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Temuan 5W1H -->
      <div class="overflow-x-auto">
        <h3 class="text-xs font-bold uppercase text-slate-700 mb-1">E. Temuan / Komplain (5W1H)</h3>
        <table class="w-full text-xs border border-slate-300">
          <thead class="bg-slate-100">
            <tr>
              <th class="border border-slate-300 px-2 py-1 text-center w-14">Jam</th>
              <th class="border border-slate-300 px-2 py-1 text-left w-32">Kategori</th>
              <th class="border border-slate-300 px-2 py-1 text-left">Kronologi (Tanpa PII)</th>
              <th class="border border-slate-300 px-2 py-1 text-left">Tindak Lanjut</th>
              <th class="border border-slate-300 px-2 py-1 text-left w-28">PIC</th>
              <th class="border border-slate-300 px-2 py-1 text-center w-24">Status</th>
            </tr>
          </thead>
          <tbody>
            {#if !report.findings || report.findings.length === 0}
              <tr>
                <td colspan="6" class="border border-slate-300 px-2 py-2 text-center text-slate-500">
                  Nihil — tidak ada temuan atau komplain pada shift ini.
                </td>
              </tr>
            {:else}
              {#each report.findings as f, idx (f.id || idx)}
                <tr>
                  <td class="border border-slate-300 px-2 py-1 text-center">{f.time || '-'}</td>
                  <td class="border border-slate-300 px-2 py-1">{f.category || '-'}</td>
                  <td class="border border-slate-300 px-2 py-1">
                    <div>{f.detail || '-'}</div>
                    {#if getFindingPhotoUrl(f)}
                      <img
                        src={getFindingPhotoUrl(f)}
                        alt="Bukti temuan"
                        class="mt-1 max-h-20 rounded border border-slate-200 object-contain"
                      />
                    {:else if f.photoFileId}
                      <div class="mt-1 text-[11px] text-slate-400 italic">
                        {f.photoFileId in resolvedUrls ? 'Foto tidak tersedia.' : 'Memuat foto...'}
                      </div>
                    {/if}
                  </td>
                  <td class="border border-slate-300 px-2 py-1">{f.action || '-'}</td>
                  <td class="border border-slate-300 px-2 py-1">{f.pic || '-'}</td>
                  <td class="border border-slate-300 px-2 py-1 text-center">
                    <span class={getStatusBadgeClass(f.status)}>{f.status}</span>
                  </td>
                </tr>
              {/each}
            {/if}
          </tbody>
        </table>
      </div>

      <!-- Handover & 3 Kotak Tanda Tangan -->
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 print-break-avoid">
        <div class="lg:col-span-5 border border-slate-300 rounded p-2.5 text-xs">
          <div class="font-bold uppercase text-slate-700 mb-1">F. Catatan Handover Shift Berikutnya</div>
          <p class="whitespace-pre-line text-slate-800">{report.handover || '-'}</p>
        </div>
        <div class="lg:col-span-7 grid grid-cols-3 gap-2 text-center text-xs">
          <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
            <div class="font-semibold text-slate-600">Supervisor Shift</div>
            <div class="pt-6 border-t border-dotted border-slate-400 font-bold">
              {report.supervisor?.name || '....................'}
            </div>
          </div>
          <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
            <div class="font-semibold text-slate-600">Supervisor Shift Berikutnya</div>
            <div class="pt-6 border-t border-dotted border-slate-400 font-bold">
              {report.validation?.receiverName || '....................'}
            </div>
          </div>
          <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
            <div class="font-semibold text-slate-600">{signatoryTitle}</div>
            <div class="pt-6 border-t border-dotted border-slate-400">
              <div class="font-bold">{signatoryName}</div>
              {#if signatoryNip}
                <div class="text-[10px] text-slate-500">NIP. {signatoryNip}</div>
              {/if}
            </div>
          </div>
        </div>
      </div>

      {#if inst.printFooterNote}
        <div class="text-[10px] text-slate-400 border-t border-slate-200 pt-1.5 text-right">
          {inst.printFooterNote}
        </div>
      {/if}
    </article>
  </div>
{/if}
