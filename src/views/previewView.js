import { canAccessSupervisorReport } from '../services/authService.js';
import { getCachedFileUrl, resolveFileUrls } from '../services/fileService.js';
import { buildWhatsAppText, copyToClipboard, downloadReportCsv } from '../utils/exporters.js';
import { escapeHtml, formatDateID, formatPct, getStatusBadgeClass } from '../utils/format.js';
import { computeReportMetrics } from '../utils/kpi.js';

export function renderPreviewView(container, state, callbacks) {
  if (!canAccessSupervisorReport(state.currentUser)) {
    container.innerHTML = `
      <div class="card p-8 text-center space-y-2">
        <h2 class="text-base font-bold text-rose-700">Akses Dibatasi</h2>
        <p class="text-slate-600 text-sm">
          Halaman <strong>Laporan Supervisor Shift</strong> hanya dapat diakses oleh role <strong>Supervisor</strong> dan <strong>Admin</strong>.
        </p>
      </div>
    `;
    return;
  }

  const report = state.draftReport;
  if (!report) {
    container.innerHTML = `
      <div class="card p-8 text-center space-y-3">
        <p class="text-slate-600 text-sm">Belum ada laporan yang dipilih untuk pratinjau cetak.</p>
        <button type="button" id="preview-go-form" class="btn-primary">Buka Form Input</button>
      </div>
    `;
    container.querySelector('#preview-go-form')?.addEventListener('click', () => callbacks.onNavigate('form'));
    return;
  }

  const m = computeReportMetrics(report);
  const inst = state.institutionProfile || {};
  const instTitle = inst.institutionName || '';
  const instSub = inst.unitSubtitle || 'Sistem Pelaporan Operasional Multi-Ruangan Rumah Sakit';
  const instMetaLine = [inst.address, inst.contact].filter(Boolean).join(' • ');
  const signatoryTitle = inst.signatoryTitle || 'Koordinator / Ka.Ru';
  const signatoryName = report.validation?.managerName || inst.signatoryName || '....................';
  const signatoryNip = !report.validation?.managerName && inst.signatoryNip ? inst.signatoryNip : '';

  container.innerHTML = `
    <div class="space-y-4">
      <div class="card p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 no-print">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="prev-back-laporan" class="btn-secondary text-xs py-2.5 touch-manipulation">&larr; Kembali ke Laporan</button>
          <button type="button" id="prev-back-form" class="btn-secondary text-xs py-2.5 touch-manipulation">Kembali ke Form</button>
          <div class="text-sm font-semibold text-slate-700">
            Pratinjau Cetak Resmi (A4 Landscape — 1 Halaman)
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" id="prev-copy-wa" class="btn-secondary w-full sm:w-auto py-2.5 touch-manipulation">Salin Format WA</button>
          <button type="button" id="prev-csv" class="btn-secondary w-full sm:w-auto py-2.5 touch-manipulation">Unduh CSV</button>
          <button type="button" id="prev-print" class="btn-primary w-full sm:w-auto py-2.5 touch-manipulation">Cetak / Simpan PDF</button>
        </div>
      </div>

      <article class="card print-container p-5 sm:p-6 bg-white text-slate-900 space-y-3">
        <!-- Kop Laporan -->
        <div class="flex items-start justify-between border-b-2 border-slate-800 pb-2">
          <div>
            ${instTitle ? `<div class="text-[11px] font-bold uppercase tracking-wide text-teal-800">${escapeHtml(instTitle)}</div>` : ''}
            <h1 class="text-base sm:text-lg font-extrabold tracking-tight uppercase">
              Laporan Supervisor Shift — ${escapeHtml(report.unit || report.unitId)}
            </h1>
            <p class="text-xs text-slate-600">${escapeHtml(instSub)}</p>
            ${instMetaLine ? `<p class="text-[10px] text-slate-500">${escapeHtml(instMetaLine)}</p>` : ''}
          </div>
          <div class="text-right text-xs">
            <div class="font-bold">${formatDateID(report.date)} | Shift ${escapeHtml(report.shift)}</div>
            <div class="text-slate-600">Waktu Lapor: ${escapeHtml(report.reportTime || '-')} | Supervisor: ${escapeHtml(report.supervisor?.name || '-')}</div>
          </div>
        </div>

        <!-- Ringkasan Kondisi & KPI -->
        <div class="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
          <div class="border border-slate-200 rounded p-2">
            <div class="text-slate-500">Kebersihan</div>
            <div class="font-bold">${escapeHtml(report.conditions?.cleanliness || '-')}</div>
          </div>
          <div class="border border-slate-200 rounded p-2">
            <div class="text-slate-500">Fasilitas</div>
            <div class="font-bold">${escapeHtml(report.conditions?.facility || '-')}</div>
          </div>
          <div class="border border-slate-200 rounded p-2">
            <div class="text-slate-500">Keamanan</div>
            <div class="font-bold">${escapeHtml(report.conditions?.security || '-')}</div>
          </div>
          <div class="border border-slate-200 rounded p-2 bg-teal-50/50">
            <div class="text-slate-500">Grooming Rapi</div>
            <div class="font-bold text-teal-800">${formatPct(m.pctRapi)} (${m.totalRapi}/${m.totalSDM})</div>
          </div>
          <div class="border border-slate-200 rounded p-2 bg-indigo-50/50">
            <div class="text-slate-500">Atribut Lengkap</div>
            <div class="font-bold text-indigo-800">${formatPct(m.pctLengkap)} (${m.totalLengkap}/${m.totalSDM})</div>
          </div>
          <div class="border border-slate-200 rounded p-2 bg-emerald-50/50">
            <div class="text-slate-500">Briefing Tepat Waktu</div>
            <div class="font-bold text-emerald-800">${formatPct(m.pctBriefing)} (${m.hadir}/${m.totalSDM})</div>
          </div>
        </div>

        <!-- Grid 2 Kolom: SDM + Briefing & Ceklis -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div class="lg:col-span-7">
            <h3 class="text-xs font-bold uppercase text-slate-700 mb-1">B. Kepatuhan SDM & C. Briefing</h3>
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
                ${(report.sdm || [])
                  .map(
                    (r) => `
                  <tr>
                    <td class="border border-slate-300 px-2 py-1">${escapeHtml(r.label)}</td>
                    <td class="border border-slate-300 px-1.5 py-1 text-center">${r.total}</td>
                    <td class="border border-slate-300 px-1.5 py-1 text-center">${r.rapi}</td>
                    <td class="border border-slate-300 px-1.5 py-1 text-center">${r.lengkap}</td>
                    <td class="border border-slate-300 px-2 py-1">${escapeHtml(r.note || '-')}</td>
                  </tr>
                `
                  )
                  .join('')}
                <tr class="font-bold bg-slate-50">
                  <td class="border border-slate-300 px-2 py-1">TOTAL</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">${m.totalSDM}</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">${m.totalRapi}</td>
                  <td class="border border-slate-300 px-1.5 py-1 text-center">${m.totalLengkap}</td>
                  <td class="border border-slate-300 px-2 py-1">Briefing: Hadir ${m.hadir}, Telat ${m.terlambat}, Absen ${m.absen} (${m.briefingMatch ? 'Cocok' : 'Cek ulang'})</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="lg:col-span-5">
            <h3 class="text-xs font-bold uppercase text-slate-700 mb-1">D. Ceklis Kritis (${escapeHtml(report.unit)})</h3>
            <table class="w-full text-xs border border-slate-300">
              <thead class="bg-slate-100">
                <tr>
                  <th class="border border-slate-300 px-2 py-1 text-left">Item Ceklis</th>
                  <th class="border border-slate-300 px-2 py-1 text-center">Status</th>
                  <th class="border border-slate-300 px-2 py-1 text-left">Catatan</th>
                </tr>
              </thead>
              <tbody>
                ${(report.checklist || [])
                  .map(
                    (c) => `
                  <tr>
                    <td class="border border-slate-300 px-2 py-1">${escapeHtml(c.label)}</td>
                    <td class="border border-slate-300 px-2 py-1 text-center">
                      <span class="${getStatusBadgeClass(c.status)}">${escapeHtml(c.status)}</span>
                    </td>
                    <td class="border border-slate-300 px-2 py-1">${escapeHtml(c.note || '-')}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Temuan 5W1H -->
        <div>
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
              ${
                !report.findings || report.findings.length === 0
                  ? `<tr><td colspan="6" class="border border-slate-300 px-2 py-2 text-center text-slate-500">Nihil — tidak ada temuan atau komplain pada shift ini.</td></tr>`
                  : report.findings
                      .map(
                        (f) => `
                    <tr>
                      <td class="border border-slate-300 px-2 py-1 text-center">${escapeHtml(f.time || '-')}</td>
                      <td class="border border-slate-300 px-2 py-1">${escapeHtml(f.category || '-')}</td>
                      <td class="border border-slate-300 px-2 py-1">
                        <div>${escapeHtml(f.detail || '-')}</div>
                        ${(() => {
                          const resolvedUrl = (f.photoFileId && getCachedFileUrl(f.photoFileId)) || f.photoDataUrl || '';
                          if (resolvedUrl) {
                            return `<img src="${escapeHtml(resolvedUrl)}" data-photo-file-id="${escapeHtml(f.photoFileId || '')}" alt="Bukti temuan" class="mt-1 max-h-20 rounded border border-slate-200 object-contain" />`;
                          }
                          if (f.photoFileId) {
                            return `
                              <div class="preview-photo-loading mt-1 text-[11px] text-slate-400 italic" data-photo-file-id="${escapeHtml(f.photoFileId)}">Memuat foto...</div>
                              <img src="" data-photo-file-id="${escapeHtml(f.photoFileId)}" alt="Bukti temuan" class="hidden mt-1 max-h-20 rounded border border-slate-200 object-contain" />
                            `;
                          }
                          return '';
                        })()}
                      </td>
                      <td class="border border-slate-300 px-2 py-1">${escapeHtml(f.action || '-')}</td>
                      <td class="border border-slate-300 px-2 py-1">${escapeHtml(f.pic || '-')}</td>
                      <td class="border border-slate-300 px-2 py-1 text-center">
                        <span class="${getStatusBadgeClass(f.status)}">${escapeHtml(f.status)}</span>
                      </td>
                    </tr>
                  `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>

        <!-- Handover & 3 Kotak Tanda Tangan -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-3 print-break-avoid">
          <div class="lg:col-span-5 border border-slate-300 rounded p-2.5 text-xs">
            <div class="font-bold uppercase text-slate-700 mb-1">F. Catatan Handover Shift Berikutnya</div>
            <p class="whitespace-pre-line text-slate-800">${escapeHtml(report.handover || '-')}</p>
          </div>
          <div class="lg:col-span-7 grid grid-cols-3 gap-2 text-center text-xs">
            <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
              <div class="font-semibold text-slate-600">Supervisor Shift</div>
              <div class="pt-6 border-t border-dotted border-slate-400 font-bold">${escapeHtml(report.supervisor?.name || '....................')}</div>
            </div>
            <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
              <div class="font-semibold text-slate-600">Supervisor Shift Berikutnya</div>
              <div class="pt-6 border-t border-dotted border-slate-400 font-bold">${escapeHtml(report.validation?.receiverName || '....................')}</div>
            </div>
            <div class="border border-slate-300 rounded p-2 flex flex-col justify-between min-h-[76px]">
              <div class="font-semibold text-slate-600">${escapeHtml(signatoryTitle)}</div>
              <div class="pt-6 border-t border-dotted border-slate-400">
                <div class="font-bold">${escapeHtml(signatoryName)}</div>
                ${signatoryNip ? `<div class="text-[10px] text-slate-500">NIP. ${escapeHtml(signatoryNip)}</div>` : ''}
              </div>
            </div>
          </div>
        </div>
        ${
          inst.printFooterNote
            ? `<div class="text-[10px] text-slate-400 border-t border-slate-200 pt-1.5 text-right">${escapeHtml(inst.printFooterNote)}</div>`
            : ''
        }
      </article>
    </div>
  `;

  container.querySelector('#prev-back-laporan')?.addEventListener('click', () => {
    callbacks.onNavigate('history', { subTab: 'reports' });
  });

  container.querySelector('#prev-back-form')?.addEventListener('click', () => {
    callbacks.onNavigate('form');
  });

  container.querySelector('#prev-copy-wa')?.addEventListener('click', async () => {
    const ok = await copyToClipboard(buildWhatsAppText(report));
    callbacks.onToast(ok ? 'Format WhatsApp berhasil disalin!' : 'Gagal menyalin.', ok ? 'success' : 'error');
  });

  container.querySelector('#prev-csv')?.addEventListener('click', () => {
    downloadReportCsv(report);
    callbacks.onToast('File CSV laporan diunduh.', 'success');
  });

  container.querySelector('#prev-print')?.addEventListener('click', () => {
    window.print();
  });

  // Resolve URL foto dari koleksi `files` untuk photoFileId yang belum ada di cache
  const uncachedFileIds = (report.findings || [])
    .map((f) => f.photoFileId)
    .filter((id) => id && !getCachedFileUrl(id));
  if (uncachedFileIds.length > 0) {
    resolveFileUrls(uncachedFileIds).then((urlMap) => {
      Object.entries(urlMap).forEach(([fileId, url]) => {
        container.querySelectorAll(`.preview-photo-loading[data-photo-file-id="${fileId}"]`).forEach((el) => {
          if (url) el.remove();
          else el.textContent = 'Foto tidak tersedia.';
        });
        if (url) {
          container.querySelectorAll(`img[data-photo-file-id="${fileId}"]`).forEach((img) => {
            img.src = url;
            img.classList.remove('hidden');
          });
        }
      });
    });
  }
}
