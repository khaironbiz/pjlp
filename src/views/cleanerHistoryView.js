import { renderGroupedUnitOptions } from '../data/defaultUnits.js';
import Chart from 'chart.js/auto';
import Swal from 'sweetalert2';
import { recordAuditLog } from '../services/adminService.js';
import { userHasAnyRole } from '../services/authService.js';
import {
  computeCleanerPerformanceRecap,
  deleteCleanerReport,
  queryCleanerReports,
  verifyCleanerReport
} from '../services/cleanerReportService.js';
import {
  FACILITY_ISSUE_STATUSES,
  getFacilityIssueStatusMeta,
  queryFacilityIssues,
  updateFacilityIssueStatus
} from '../services/facilityIssueService.js';
import { getFileUrl } from '../services/fileService.js';
import { getMonthlyRosters } from '../services/rosterService.js';
import { confirmDialog } from '../utils/dialog.js';
import { copyToClipboard } from '../utils/exporters.js';
import {
  MONTH_NAMES_ID,
  escapeHtml,
  formatDateID,
  getMonthNameID,
  getTodayISO
} from '../utils/format.js';

function getCleanerStatusBadge(status) {
  switch (status) {
    case 'approved':
      return `<span class="badge-green text-[11px]">✓ Disetujui</span>`;
    case 'revision':
      return `<span class="badge-red text-[11px]">⚠ Revisi</span>`;
    case 'submitted':
      return `<span class="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold">Menunggu Verifikasi</span>`;
    case 'draft':
      return `<span class="badge-yellow text-[11px]">Draft</span>`;
    default:
      return `<span class="badge-slate text-[11px]">-</span>`;
  }
}

function getUrgencyBadge(urgency) {
  if (urgency === 'Darurat') return `<span class="badge-red text-[11px]">🚨 Darurat</span>`;
  if (urgency === 'Sedang') return `<span class="badge-yellow text-[11px]">⚠ Sedang</span>`;
  return `<span class="badge-slate text-[11px]">Ringan</span>`;
}

function downloadCsvFile(filename, rows) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function renderCleanerHistoryView(
  container,
  state,
  callbacks,
  { isPersonalOnly = false, initialSubTab = 'reports' } = {}
) {
  const currentUser = state.currentUser;
  const canVerify = userHasAnyRole(currentUser, ['admin', 'karu', 'supervisor']);
  const canDelete = currentUser?.role === 'admin';
  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);

  const localState = {
    subTab: initialSubTab, // 'reports' | 'issues' | 'recap'
    year: initY,
    month: initM,
    unitId: 'ALL',
    statusFilter: 'ALL',
    issueStatusFilter: 'ACTIVE',
    reports: [],
    issues: [],
    rosterMap: {},
    loading: true
  };

  let perfChart = null;
  let trendChart = null;

  function destroyCharts() {
    if (perfChart) {
      perfChart.destroy();
      perfChart = null;
    }
    if (trendChart) {
      trendChart.destroy();
      trendChart = null;
    }
  }

  async function loadData() {
    localState.loading = true;
    renderAll();
    try {
      const [reports, issues, rosterMap] = await Promise.all([
        queryCleanerReports({
          year: localState.year,
          month: localState.month,
          unitId: isPersonalOnly ? 'ALL' : localState.unitId,
          uid: isPersonalOnly ? currentUser.uid : ''
        }),
        queryFacilityIssues({
          year: localState.year,
          month: localState.month,
          unitId: isPersonalOnly ? 'ALL' : localState.unitId,
          uid: isPersonalOnly ? currentUser.uid : ''
        }),
        getMonthlyRosters(localState.year, localState.month, 'cleaner').catch(() => ({}))
      ]);
      localState.reports = reports;
      localState.issues = issues;
      localState.rosterMap = rosterMap || {};
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat data laporan cleaner.', 'error');
    } finally {
      localState.loading = false;
      renderAll();
    }
  }

  async function showReportDetailModal(report) {
    const allFileIds = (report.locations || []).flatMap((l) => l.photoFileIds || []);
    const photoUrls = {};
    if (allFileIds.length > 0) {
      await Promise.all(
        allFileIds.map(async (fid) => {
          photoUrls[fid] = await getFileUrl(fid).catch(() => '');
        })
      );
    }

    const locationsHtml = (report.locations || [])
      .map((loc) => {
        const badge =
          loc.status === 'issue'
            ? `<span class="badge-red text-[10px]">⚠ Ada Temuan</span>`
            : loc.status === 'clean'
              ? `<span class="badge-green text-[10px]">✓ Bersih</span>`
              : `<span class="badge-yellow text-[10px]">Belum Lengkap</span>`;
        const checksHtml = (loc.checks || [])
          .map((c) => {
            const icon = c.status === 'ok' ? '✓' : c.status === 'issue' ? '⚠' : '•';
            const cls =
              c.status === 'ok'
                ? 'text-emerald-700'
                : c.status === 'issue'
                  ? 'text-rose-700 font-semibold'
                  : 'text-slate-400';
            return `<li class="text-xs ${cls}">${icon} ${escapeHtml(c.label)}${c.note ? ` — <em>${escapeHtml(c.note)}</em>` : ''}</li>`;
          })
          .join('');
        const imgsHtml = (loc.photoFileIds || [])
          .map((fid) =>
            photoUrls[fid]
              ? `<a href="${escapeHtml(photoUrls[fid])}" target="_blank" rel="noopener"><img src="${escapeHtml(photoUrls[fid])}" alt="Foto bukti" class="h-16 w-24 object-cover rounded border border-slate-200" /></a>`
              : ''
          )
          .join('');

        return `
          <div class="rounded-xl border border-slate-200 p-3 text-left space-y-1.5 bg-slate-50/50">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <strong class="text-xs text-slate-800">${escapeHtml(loc.locationName)}${loc.zoneGroup ? ` (${escapeHtml(loc.zoneGroup)})` : ''}</strong>
              ${badge}
            </div>
            <ul class="space-y-0.5 pl-1">${checksHtml}</ul>
            ${imgsHtml ? `<div class="flex flex-wrap gap-1.5 pt-1">${imgsHtml}</div>` : ''}
          </div>
        `;
      })
      .join('');

    await Swal.fire({
      title: `${report.unitName} — ${formatDateID(report.date)}`,
      html: `
        <div class="text-left space-y-3 max-h-[65vh] overflow-y-auto pr-1">
          <div class="text-xs text-slate-600 flex flex-wrap items-center gap-1.5">
            <span>Petugas: <strong>${escapeHtml(report.cleaner?.name || '-')}</strong></span>
            <span>• Shift: <strong>${escapeHtml(report.shiftLabel || report.shiftCode)}</strong></span>
            <span>• Progres: <strong>${report.summary?.completionPct || 0}%</strong></span>
          </div>
          <div class="text-xs text-slate-700 bg-slate-100 rounded-lg p-2.5">
            <strong>Alat &amp; Chemical:</strong> ${escapeHtml(report.supplies?.status || 'Cukup')}
            ${report.supplies?.neededItems ? ` (${escapeHtml(report.supplies.neededItems)})` : ''}
            ${report.handoverNote ? `<div class="mt-1"><strong>Handover:</strong> ${escapeHtml(report.handoverNote)}</div>` : ''}
          </div>
          ${
            report.verification?.verifiedByName
              ? `<div class="text-xs rounded-lg p-2.5 ${report.status === 'approved' ? 'bg-teal-50 text-teal-900' : 'bg-rose-50 text-rose-800'}">
                  <strong>Verifikasi (${escapeHtml(report.verification.verifiedByName)}):</strong>
                  ${escapeHtml(report.verification.note || (report.status === 'approved' ? 'Disetujui' : 'Perlu revisi'))}
                </div>`
              : ''
          }
          <div class="space-y-2">${locationsHtml}</div>
        </div>
      `,
      width: '42rem',
      confirmButtonText: 'Tutup',
      confirmButtonColor: '#0f766e'
    });
  }

  async function handleVerifyReport(report, targetStatus) {
    const isApprove = targetStatus === 'approved';
    const { value: note, isConfirmed } = await Swal.fire({
      title: isApprove ? 'Setujui Laporan Kebersihan?' : 'Minta Revisi Laporan?',
      input: 'textarea',
      inputLabel: isApprove
        ? 'Catatan apresiasi / verifikasi (opsional)'
        : 'Alasan / instruksi revisi (wajib diisi)',
      inputPlaceholder: isApprove
        ? 'Contoh: Kebersihan IGD terjaga baik, terima kasih.'
        : 'Contoh: Mohon lengkapi checklist Toilet Pasien & foto bukti.',
      showCancelButton: true,
      confirmButtonText: isApprove ? 'Setujui & Kunci' : 'Kirim Permintaan Revisi',
      cancelButtonText: 'Batal',
      confirmButtonColor: isApprove ? '#0f766e' : '#e11d48',
      customClass: {
        actions: 'flex-col sm:flex-row gap-2 w-full sm:w-auto px-4 sm:px-0',
        confirmButton: 'w-full sm:w-auto',
        cancelButton: 'w-full sm:w-auto'
      },
      inputValidator: (val) => {
        if (!isApprove && !String(val || '').trim()) {
          return 'Catatan revisi wajib diisi agar cleaner tahu apa yang perlu diperbaiki.';
        }
        return null;
      }
    });
    if (!isConfirmed) return;

    try {
      await verifyCleanerReport(report.reportId, { status: targetStatus, note: note || '' }, currentUser);
      await recordAuditLog(
        {
          action: isApprove ? 'APPROVE_CLEANER_REPORT' : 'REVISION_CLEANER_REPORT',
          target: report.reportId,
          detail: `${report.unitName} - ${report.cleaner?.name || ''}`
        },
        currentUser
      );
      callbacks.onToast(
        isApprove ? 'Laporan cleaner disetujui & dikunci.' : 'Permintaan revisi dikirim ke cleaner.',
        'success'
      );
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memverifikasi laporan.', 'error');
    }
  }

  async function handleUpdateIssueModal(issue) {
    const { value: formValues, isConfirmed } = await Swal.fire({
      title: 'Update Tindak Lanjut Kerusakan',
      html: `
        <div class="text-left space-y-3 text-xs">
          <div class="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
            <div class="font-bold text-slate-800">${escapeHtml(issue.unitName)} → ${escapeHtml(issue.locationName)}</div>
            ${issue.spotDetail ? `<div class="text-slate-600">Titik: ${escapeHtml(issue.spotDetail)}</div>` : ''}
            <div class="text-slate-700 mt-1">${escapeHtml(issue.description)}</div>
          </div>
          <div>
            <label class="block font-semibold text-slate-700 mb-1">Status Perbaikan</label>
            <select id="sw-fi-status" class="swal2-input m-0 w-full text-sm">
              ${FACILITY_ISSUE_STATUSES.map(
                (s) =>
                  `<option value="${escapeHtml(s.id)}" ${issue.status === s.id ? 'selected' : ''}>${escapeHtml(s.label)}</option>`
              ).join('')}
            </select>
          </div>
          <div>
            <label class="block font-semibold text-slate-700 mb-1">Diteruskan ke / PIC (Opsional)</label>
            <input id="sw-fi-pic" type="text" class="swal2-input m-0 w-full text-sm" placeholder="Contoh: IPSRS / Teknisi Plumbing" value="${escapeHtml(issue.resolution?.forwardedTo || 'IPSRS')}" />
          </div>
          <div>
            <label class="block font-semibold text-slate-700 mb-1">Catatan Tindak Lanjut</label>
            <textarea id="sw-fi-note" rows="3" class="swal2-textarea m-0 w-full text-sm" placeholder="Catatan progres perbaikan...">${escapeHtml(issue.resolution?.note || '')}</textarea>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Simpan Status',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#0f766e',
      customClass: {
        actions: 'flex-col sm:flex-row gap-2 w-full sm:w-auto px-4 sm:px-0',
        confirmButton: 'w-full sm:w-auto',
        cancelButton: 'w-full sm:w-auto'
      },
      preConfirm: () => ({
        status: document.getElementById('sw-fi-status')?.value || 'open',
        forwardedTo: document.getElementById('sw-fi-pic')?.value || '',
        note: document.getElementById('sw-fi-note')?.value || ''
      })
    });
    if (!isConfirmed || !formValues) return;

    try {
      await updateFacilityIssueStatus(issue.issueId, formValues, currentUser);
      await recordAuditLog(
        {
          action: 'UPDATE_FACILITY_ISSUE',
          target: issue.issueId,
          detail: `${issue.unitName} - ${issue.locationName} -> ${formValues.status}`
        },
        currentUser
      );
      callbacks.onToast('Status kerusakan fasilitas berhasil diperbarui.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memperbarui status kerusakan.', 'error');
    }
  }

  function renderAll() {
    destroyCharts();
    const years = [initY - 1, initY, initY + 1];
    const activeUnits = (state.units || []).filter((u) => u.active !== false);

    const recap = computeCleanerPerformanceRecap({
      reports: localState.reports,
      issues: localState.issues,
      rosterMap: localState.rosterMap,
      users: state.users || [],
      unitId: isPersonalOnly ? 'ALL' : localState.unitId
    });

    const myPerf = isPersonalOnly
      ? recap.byCleaner.find((c) => c.uid === currentUser.uid) || {
          score: 0,
          grade: { label: 'Belum Ada Data', badgeClass: 'badge-slate' },
          submittedReports: 0,
          totalScheduledShifts: 0,
          avgCompletionPct: 0,
          approvalRatePct: 0,
          issuesReported: 0
        }
      : null;

    const openIssuesCount = localState.issues.filter((i) => i.status !== 'resolved').length;

    container.innerHTML = `
      <div class="space-y-4">
        <!-- Header & Filter Periode -->
        <div class="card p-3.5 sm:p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h2 class="text-base sm:text-lg font-bold text-slate-800">
                ${isPersonalOnly ? 'Riwayat & Kinerja Saya (Cleaner)' : 'Laporan Cleaner, Kerusakan Fasilitas & Rekap Kinerja'}
              </h2>
              <p class="text-xs text-slate-500 mt-0.5">
                Periode <strong>${escapeHtml(getMonthNameID(localState.month))} ${localState.year}</strong>
              </p>
            </div>
            ${
              isPersonalOnly
                ? `<button type="button" id="btn-back-cleaner-form" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold">
                    + Input Laporan Kebersihan / Kerusakan
                  </button>`
                : ''
            }
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select id="ch-month" class="input-field py-2 text-base sm:text-xs">
              ${MONTH_NAMES_ID.map(
                (name, i) =>
                  `<option value="${i + 1}" ${i + 1 === localState.month ? 'selected' : ''}>${escapeHtml(name)}</option>`
              ).join('')}
            </select>
            <select id="ch-year" class="input-field py-2 text-base sm:text-xs">
              ${years
                .map(
                  (y) => `<option value="${y}" ${y === localState.year ? 'selected' : ''}>${y}</option>`
                )
                .join('')}
            </select>
            ${
              !isPersonalOnly
                ? `<select id="ch-unit" class="input-field py-2 text-base sm:text-xs col-span-2 sm:col-span-2">
                    <option value="ALL" ${localState.unitId === 'ALL' ? 'selected' : ''}>Semua Ruangan</option>
                    ${[renderGroupedUnitOptions(
                        activeUnits,
                        (u) =>
                          `<option value="${escapeHtml(u.unitId)}" ${localState.unitId === u.unitId ? 'selected' : ''}>${escapeHtml(u.name)}</option>`
                      )]
                      .join('')}
                  </select>`
                : `<div class="col-span-2 flex items-center justify-end text-xs text-slate-500">
                    Total laporan bulan ini: <strong class="ml-1 text-slate-800">${localState.reports.length}</strong>
                  </div>`
            }
          </div>

          <!-- Sub-Tabs -->
          <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5 pt-1 border-t border-slate-100">
            <button
              type="button"
              data-ch-tab="reports"
              class="ch-tab-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold ${
                localState.subTab === 'reports' ? 'btn-primary' : 'btn-secondary'
              }"
            >Laporan Kebersihan (${localState.reports.length})</button>
            <button
              type="button"
              data-ch-tab="issues"
              class="ch-tab-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold ${
                localState.subTab === 'issues' ? 'btn-primary' : 'btn-secondary'
              }"
            >Kerusakan Fasilitas ${openIssuesCount > 0 ? `<span class="ml-1 inline-flex items-center justify-center rounded-full bg-rose-600 text-white px-1.5 text-[10px]">${openIssuesCount}</span>` : `(${localState.issues.length})`}</button>
            ${
              !isPersonalOnly
                ? `<button
                    type="button"
                    data-ch-tab="recap"
                    class="ch-tab-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold ${
                      localState.subTab === 'recap' ? 'btn-primary' : 'btn-secondary'
                    }"
                  >Rekap Kinerja Cleaner</button>`
                : ''
            }
          </div>
        </div>

        ${
          isPersonalOnly && myPerf
            ? `<div class="card p-4 border-teal-200 bg-gradient-to-br from-teal-50/60 to-white space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div class="text-xs font-bold uppercase tracking-wide text-teal-800">Kartu Kinerja Saya — ${escapeHtml(getMonthNameID(localState.month))} ${localState.year}</div>
                    <div class="text-xs text-slate-600 mt-0.5">${escapeHtml(currentUser.displayName || currentUser.username)}</div>
                  </div>
                  <div class="flex items-center gap-2">
                    <span class="text-2xl font-extrabold text-teal-800">${myPerf.score}</span>
                    <span class="${myPerf.grade.badgeClass}">${escapeHtml(myPerf.grade.label)}</span>
                  </div>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  <div class="rounded-xl bg-white border border-slate-200 p-2.5">
                    <div class="text-[11px] text-slate-500">Laporan Terkirim</div>
                    <div class="text-base font-bold text-slate-800">${myPerf.submittedReports}${myPerf.totalScheduledShifts > 0 ? ` / ${myPerf.totalScheduledShifts}` : ''}</div>
                  </div>
                  <div class="rounded-xl bg-white border border-slate-200 p-2.5">
                    <div class="text-[11px] text-slate-500">Rata-rata Zona</div>
                    <div class="text-base font-bold text-teal-700">${myPerf.avgCompletionPct}%</div>
                  </div>
                  <div class="rounded-xl bg-white border border-slate-200 p-2.5">
                    <div class="text-[11px] text-slate-500">Approval Mutu</div>
                    <div class="text-base font-bold text-emerald-700">${myPerf.approvalRatePct}%</div>
                  </div>
                  <div class="rounded-xl bg-white border border-slate-200 p-2.5">
                    <div class="text-[11px] text-slate-500">Lapor Kerusakan</div>
                    <div class="text-base font-bold text-amber-700">${myPerf.issuesReported}</div>
                  </div>
                </div>
              </div>`
            : ''
        }

        <div id="ch-tab-content">
          ${
            localState.loading
              ? `<div class="card p-8 text-center text-sm text-slate-500">Memuat data...</div>`
              : localState.subTab === 'issues'
                ? renderIssuesHtml()
                : localState.subTab === 'recap'
                  ? renderRecapHtml(recap)
                  : renderReportsHtml()
          }
        </div>
      </div>
    `;

    bindCommonEvents(recap);
    if (!localState.loading) {
      if (localState.subTab === 'reports') bindReportsEvents();
      else if (localState.subTab === 'issues') bindIssuesEvents();
      else if (localState.subTab === 'recap') {
        bindRecapEvents(recap);
        renderRecapCharts(recap);
      }
    }
  }

  function renderReportsHtml() {
    const filtered = localState.reports.filter((r) => {
      if (localState.statusFilter === 'HAS_ISSUE') return (r.summary?.issueLocations || 0) > 0;
      if (localState.statusFilter !== 'ALL') return r.status === localState.statusFilter;
      return true;
    });

    return `
      <div class="space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
            ${[
              { id: 'ALL', label: `Semua (${localState.reports.length})` },
              { id: 'submitted', label: 'Menunggu Verifikasi' },
              { id: 'approved', label: 'Disetujui' },
              { id: 'revision', label: 'Perlu Revisi' },
              { id: 'HAS_ISSUE', label: 'Ada Temuan' }
            ]
              .map(
                (f) =>
                  `<button type="button" data-rf="${f.id}" class="rf-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
                    localState.statusFilter === f.id ? 'bg-teal-700 text-white' : 'bg-white border border-slate-200 text-slate-700'
                  }">${escapeHtml(f.label)}</button>`
              )
              .join('')}
          </div>
          ${
            !isPersonalOnly && filtered.length > 0
              ? `<button type="button" id="btn-export-cleaner-reports-csv" class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs shrink-0">
                  Unduh CSV Laporan
                </button>`
              : ''
          }
        </div>

        ${
          filtered.length === 0
            ? `<div class="card p-8 text-center text-sm text-slate-500">Belum ada laporan kebersihan pada filter ini.</div>`
            : `
              <!-- Mobile Card List -->
              <div class="space-y-2.5 md:hidden">
                ${filtered
                  .map((r) => {
                    const canEditOwn =
                      r.cleaner?.uid === currentUser.uid && !r.verification?.locked;
                    return `
                      <div class="card p-3.5 space-y-2.5">
                        <div class="flex items-start justify-between gap-2">
                          <div class="min-w-0">
                            <div class="text-sm font-bold text-slate-800">${escapeHtml(r.unitName)}</div>
                            <div class="text-xs text-slate-500">
                              ${escapeHtml(formatDateID(r.date))} • Shift ${escapeHtml(r.shiftCode)}
                              ${!isPersonalOnly ? ` • ${escapeHtml(r.cleaner?.name || '-')}` : ''}
                            </div>
                          </div>
                          ${getCleanerStatusBadge(r.status)}
                        </div>
                        <div class="text-xs text-slate-700 flex flex-wrap gap-2">
                          <span>Zona: <strong class="text-teal-700">${r.summary?.checkedLocations || 0}/${r.summary?.totalLocations || 0} (${r.summary?.completionPct || 0}%)</strong></span>
                          <span>• Temuan: <strong class="${(r.summary?.issueLocations || 0) > 0 ? 'text-rose-700' : 'text-slate-600'}">${r.summary?.issueLocations || 0}</strong></span>
                          <span>• Chemical: <strong>${escapeHtml(r.supplies?.status || 'Cukup')}</strong></span>
                        </div>
                        ${
                          r.status === 'revision' && r.verification?.note
                            ? `<div class="rounded-lg bg-rose-50 border border-rose-200 p-2 text-xs text-rose-800">Revisi: ${escapeHtml(r.verification.note)}</div>`
                            : ''
                        }
                        <div class="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                          <button type="button" class="btn-secondary touch-manipulation flex-1 py-2 text-xs cr-detail-btn" data-id="${escapeHtml(r.reportId)}">Detail</button>
                          ${
                            canEditOwn
                              ? `<button type="button" class="btn-primary touch-manipulation flex-1 py-2 text-xs cr-edit-btn" data-id="${escapeHtml(r.reportId)}">Lanjutkan / Edit</button>`
                              : ''
                          }
                          ${
                            canVerify && r.status !== 'draft' && r.status !== 'approved'
                              ? `<button type="button" class="btn-primary touch-manipulation flex-1 py-2 text-xs cr-approve-btn" data-id="${escapeHtml(r.reportId)}">Setujui ✓</button>
                                 <button type="button" class="btn-secondary touch-manipulation flex-1 py-2 text-xs text-rose-700 border-rose-300 cr-revise-btn" data-id="${escapeHtml(r.reportId)}">Revisi</button>`
                              : ''
                          }
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>

              <!-- Desktop Table -->
              <div class="card overflow-hidden hidden md:block">
                <div class="overflow-x-auto">
                  <table class="w-full text-xs text-left">
                    <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px]">
                      <tr>
                        <th class="px-3.5 py-2.5">Tanggal / Shift</th>
                        <th class="px-3.5 py-2.5">Ruangan</th>
                        ${!isPersonalOnly ? `<th class="px-3.5 py-2.5">Petugas Cleaner</th>` : ''}
                        <th class="px-3.5 py-2.5">Kelengkapan Zona</th>
                        <th class="px-3.5 py-2.5">Temuan</th>
                        <th class="px-3.5 py-2.5">Chemical</th>
                        <th class="px-3.5 py-2.5">Status</th>
                        <th class="px-3.5 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                      ${filtered
                        .map((r) => {
                          const canEditOwn =
                            r.cleaner?.uid === currentUser.uid && !r.verification?.locked;
                          return `
                            <tr class="hover:bg-slate-50/70">
                              <td class="px-3.5 py-2.5 whitespace-nowrap">
                                <div class="font-semibold text-slate-800">${escapeHtml(formatDateID(r.date))}</div>
                                <div class="text-[11px] text-slate-500">${escapeHtml(r.shiftLabel || r.shiftCode)}</div>
                              </td>
                              <td class="px-3.5 py-2.5 font-semibold text-slate-800">${escapeHtml(r.unitName)}</td>
                              ${!isPersonalOnly ? `<td class="px-3.5 py-2.5 text-slate-700">${escapeHtml(r.cleaner?.name || '-')}</td>` : ''}
                              <td class="px-3.5 py-2.5">
                                <span class="font-bold text-teal-700">${r.summary?.completionPct || 0}%</span>
                                <span class="text-slate-500">(${r.summary?.checkedLocations || 0}/${r.summary?.totalLocations || 0})</span>
                              </td>
                              <td class="px-3.5 py-2.5">
                                ${
                                  (r.summary?.issueLocations || 0) > 0
                                    ? `<span class="badge-red text-[10px]">${r.summary.issueLocations} lokasi</span>`
                                    : `<span class="text-emerald-700 font-medium">Bersih</span>`
                                }
                              </td>
                              <td class="px-3.5 py-2.5">${escapeHtml(r.supplies?.status || 'Cukup')}</td>
                              <td class="px-3.5 py-2.5">${getCleanerStatusBadge(r.status)}</td>
                              <td class="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
                                <button type="button" class="btn-secondary text-xs px-2.5 py-1 cr-detail-btn" data-id="${escapeHtml(r.reportId)}">Detail</button>
                                ${
                                  canEditOwn
                                    ? `<button type="button" class="btn-primary text-xs px-2.5 py-1 cr-edit-btn" data-id="${escapeHtml(r.reportId)}">Edit</button>`
                                    : ''
                                }
                                ${
                                  canVerify && r.status !== 'draft' && r.status !== 'approved'
                                    ? `<button type="button" class="btn-primary text-xs px-2.5 py-1 cr-approve-btn" data-id="${escapeHtml(r.reportId)}">Setujui</button>
                                       <button type="button" class="btn-secondary text-xs px-2.5 py-1 text-rose-700 cr-revise-btn" data-id="${escapeHtml(r.reportId)}">Revisi</button>`
                                    : ''
                                }
                                ${
                                  canDelete
                                    ? `<button type="button" class="btn-secondary text-xs px-2 py-1 text-rose-700 cr-del-btn" data-id="${escapeHtml(r.reportId)}">Hapus</button>`
                                    : ''
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              </div>
            `
        }
      </div>
    `;
  }

  function renderIssuesHtml() {
    const filtered = localState.issues.filter((it) => {
      if (localState.issueStatusFilter === 'ACTIVE') return it.status !== 'resolved';
      if (localState.issueStatusFilter === 'resolved') return it.status === 'resolved';
      return true;
    });

    return `
      <div class="space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
            ${[
              { id: 'ACTIVE', label: `Aktif / Belum Selesai (${localState.issues.filter((i) => i.status !== 'resolved').length})` },
              { id: 'resolved', label: `Selesai (${localState.issues.filter((i) => i.status === 'resolved').length})` },
              { id: 'ALL', label: `Semua (${localState.issues.length})` }
            ]
              .map(
                (f) =>
                  `<button type="button" data-if="${f.id}" class="if-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
                    localState.issueStatusFilter === f.id ? 'bg-teal-700 text-white' : 'bg-white border border-slate-200 text-slate-700'
                  }">${escapeHtml(f.label)}</button>`
              )
              .join('')}
          </div>
          ${
            !isPersonalOnly && filtered.length > 0
              ? `<button type="button" id="btn-export-issues-csv" class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs shrink-0">
                  Unduh CSV Kerusakan
                </button>`
              : ''
          }
        </div>

        ${
          filtered.length === 0
            ? `<div class="card p-8 text-center text-sm text-slate-500">Tidak ada laporan kerusakan fasilitas pada filter ini.</div>`
            : `<div class="space-y-2.5">
                ${filtered
                  .map((it) => {
                    const st = getFacilityIssueStatusMeta(it.status);
                    return `
                      <div class="card p-3.5 sm:p-4 space-y-2">
                        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                          <div class="min-w-0">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <span class="text-sm font-bold text-slate-800">${escapeHtml(it.unitName)} → ${escapeHtml(it.locationName)}</span>
                              ${getUrgencyBadge(it.urgency)}
                              <span class="${st.badgeClass}">${escapeHtml(st.label)}</span>
                            </div>
                            <div class="text-xs text-slate-500 mt-0.5">
                              ${escapeHtml(formatDateID(it.date))} • Kategori: <strong>${escapeHtml(it.category)}</strong>
                              ${it.spotDetail ? ` • Titik: <strong>${escapeHtml(it.spotDetail)}</strong>` : ''}
                              • Pelapor: ${escapeHtml(it.reportedBy?.name || '-')}
                            </div>
                          </div>
                          ${
                            canVerify
                              ? `<button type="button" class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs fi-update-btn shrink-0" data-id="${escapeHtml(it.issueId)}">
                                  Update Tindak Lanjut
                                </button>`
                              : ''
                          }
                        </div>
                        <p class="text-xs text-slate-700 bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                          ${escapeHtml(it.description)}
                        </p>
                        ${
                          it.resolution?.note || it.resolution?.forwardedTo
                            ? `<div class="text-xs text-teal-900 bg-teal-50/70 rounded-lg p-2.5 border border-teal-200">
                                <strong>Tindak Lanjut${it.resolution.forwardedTo ? ` (${escapeHtml(it.resolution.forwardedTo)})` : ''}:</strong>
                                ${escapeHtml(it.resolution.note || '-')}
                                ${it.resolution.updatedByName ? `<span class="text-[11px] text-teal-700"> — oleh ${escapeHtml(it.resolution.updatedByName)}</span>` : ''}
                              </div>`
                            : ''
                        }
                        ${
                          (it.photoFileIds || []).length > 0
                            ? `<button type="button" class="text-xs text-teal-700 font-semibold hover:underline fi-view-photos-btn" data-id="${escapeHtml(it.issueId)}">
                                📷 Lihat ${it.photoFileIds.length} Foto Bukti
                              </button>`
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    `;
  }

  function renderRecapHtml(recap) {
    const o = recap.overall;
    return `
      <div class="space-y-4">
        <!-- KPI Cards -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card p-3.5">
            <div class="text-[11px] text-slate-500 font-medium">Rata-rata Skor Kinerja</div>
            <div class="text-2xl font-extrabold text-teal-700 mt-0.5">${o.avgScore}<span class="text-xs font-normal text-slate-400"> / 100</span></div>
            <div class="text-[11px] text-slate-500 mt-0.5">${o.cleanerCount} petugas cleaner</div>
          </div>
          <div class="card p-3.5">
            <div class="text-[11px] text-slate-500 font-medium">Kelengkapan Zona</div>
            <div class="text-2xl font-extrabold text-emerald-700 mt-0.5">${o.avgCompletionPct}%</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${o.totalReports} total laporan</div>
          </div>
          <div class="card p-3.5">
            <div class="text-[11px] text-slate-500 font-medium">Tingkat Approval</div>
            <div class="text-2xl font-extrabold text-sky-700 mt-0.5">${o.approvalRatePct}%</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${o.approvedReports} disetujui • ${o.revisionReports} revisi</div>
          </div>
          <div class="card p-3.5">
            <div class="text-[11px] text-slate-500 font-medium">Kerusakan Fasilitas</div>
            <div class="text-2xl font-extrabold ${o.openIssuesCount > 0 ? 'text-rose-700' : 'text-slate-700'} mt-0.5">${o.totalIssuesReported}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${o.openIssuesCount} aktif • ${o.resolvedIssuesCount} selesai</div>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p class="text-xs text-slate-500">
            Formula Skor: <strong>40% Kelengkapan Zona</strong> + <strong>30% Kepatuhan Roster</strong> + <strong>30% Kualitas Approval</strong>.
          </p>
          <div class="flex flex-col sm:flex-row gap-2 shrink-0">
            <button type="button" id="btn-copy-recap-wa" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs">
              Salin Ringkasan WA
            </button>
            <button type="button" id="btn-export-recap-csv" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs">
              Unduh CSV Rekap Kinerja
            </button>
          </div>
        </div>

        <!-- Grafik -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="card p-4">
            <h3 class="text-xs font-bold uppercase tracking-wide text-slate-700 mb-3">
              Perbandingan Skor Kinerja Cleaner
            </h3>
            <div class="h-56">
              <canvas id="cleaner-score-chart"></canvas>
            </div>
          </div>
          <div class="card p-4">
            <h3 class="text-xs font-bold uppercase tracking-wide text-slate-700 mb-3">
              Tren Kelengkapan Kebersihan Harian (%)
            </h3>
            <div class="h-56">
              <canvas id="cleaner-trend-chart"></canvas>
            </div>
          </div>
        </div>

        <!-- Peringkat & Rekap per Petugas -->
        <div class="card p-4 space-y-3">
          <h3 class="text-sm font-bold text-slate-800">Peringkat &amp; Rekap Kinerja per Petugas Cleaner</h3>
          ${
            recap.byCleaner.length === 0
              ? `<div class="py-6 text-center text-xs text-slate-500">Belum ada data kinerja cleaner pada periode ini.</div>`
              : `
                <!-- Mobile Cards -->
                <div class="space-y-2.5 md:hidden">
                  ${recap.byCleaner
                    .map(
                      (c, idx) => `
                        <div class="rounded-xl border border-slate-200 p-3 space-y-1.5">
                          <div class="flex items-start justify-between gap-2">
                            <div>
                              <div class="text-sm font-bold text-slate-800">#${idx + 1} ${escapeHtml(c.name)}</div>
                              <div class="text-[11px] text-slate-500">${escapeHtml(c.units.join(', ') || 'Belum ada laporan unit')}</div>
                            </div>
                            <div class="text-right">
                              <div class="text-lg font-extrabold text-teal-700">${c.score}</div>
                              <span class="${c.grade.badgeClass}">${escapeHtml(c.grade.label)}</span>
                            </div>
                          </div>
                          <div class="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                            <span>Laporan: <strong>${c.submittedReports}${c.totalScheduledShifts > 0 ? `/${c.totalScheduledShifts}` : ''}</strong> (${c.compliancePct}%)</span>
                            <span>Zona: <strong>${c.avgCompletionPct}%</strong></span>
                            <span>Approval: <strong>${c.approvedCount}✓ / ${c.revisionCount}⚠</strong></span>
                            <span>Lapor Rusak: <strong>${c.issuesReported}</strong></span>
                          </div>
                        </div>
                      `
                    )
                    .join('')}
                </div>

                <!-- Desktop Table -->
                <div class="overflow-x-auto hidden md:block">
                  <table class="w-full text-xs text-left">
                    <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px]">
                      <tr>
                        <th class="px-3 py-2">#</th>
                        <th class="px-3 py-2">Nama Cleaner</th>
                        <th class="px-3 py-2">Ruangan</th>
                        <th class="px-3 py-2 text-center">Kepatuhan Shift</th>
                        <th class="px-3 py-2 text-center">Kelengkapan Zona</th>
                        <th class="px-3 py-2 text-center">Approve / Revisi</th>
                        <th class="px-3 py-2 text-center">Lapor Kerusakan</th>
                        <th class="px-3 py-2 text-right">Skor &amp; Predikat</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100">
                      ${recap.byCleaner
                        .map(
                          (c, idx) => `
                            <tr class="hover:bg-slate-50">
                              <td class="px-3 py-2 font-mono text-slate-400">${idx + 1}</td>
                              <td class="px-3 py-2 font-semibold text-slate-800">${escapeHtml(c.name)}</td>
                              <td class="px-3 py-2 text-slate-600">${escapeHtml(c.units.join(', ') || '-')}</td>
                              <td class="px-3 py-2 text-center">
                                <strong>${c.compliancePct}%</strong>
                                <span class="text-slate-400">(${c.submittedReports}${c.totalScheduledShifts > 0 ? `/${c.totalScheduledShifts}` : ''})</span>
                              </td>
                              <td class="px-3 py-2 text-center font-bold text-teal-700">${c.avgCompletionPct}%</td>
                              <td class="px-3 py-2 text-center">
                                <span class="text-emerald-700 font-semibold">${c.approvedCount}</span> /
                                <span class="${c.revisionCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}">${c.revisionCount}</span>
                              </td>
                              <td class="px-3 py-2 text-center">${c.issuesReported}</td>
                              <td class="px-3 py-2 text-right whitespace-nowrap">
                                <strong class="text-sm text-teal-800 mr-1.5">${c.score}</strong>
                                <span class="${c.grade.badgeClass}">${escapeHtml(c.grade.label)}</span>
                              </td>
                            </tr>
                          `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
          }
        </div>

        <!-- Rekap per Ruangan -->
        ${
          recap.byUnit.length > 0
            ? `<div class="card p-4 space-y-2.5">
                <h3 class="text-sm font-bold text-slate-800">Ringkasan Kebersihan &amp; Kerusakan per Ruangan</h3>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  ${recap.byUnit
                    .map(
                      (u) => `
                        <div class="rounded-xl border border-slate-200 p-3 space-y-1">
                          <div class="flex items-center justify-between gap-2">
                            <span class="text-sm font-bold text-slate-800">${escapeHtml(u.unitName)}</span>
                            <span class="text-sm font-extrabold text-teal-700">${u.avgCompletionPct}%</span>
                          </div>
                          <div class="text-[11px] text-slate-600">
                            ${u.totalReports} laporan (${u.approvedCount} disetujui) •
                            ${u.issueLocationsCount} temuan kebersihan •
                            <strong class="${u.openFacilityIssues > 0 ? 'text-rose-700' : 'text-slate-600'}">${u.openFacilityIssues} kerusakan aktif</strong>
                          </div>
                        </div>
                      `
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
      </div>
    `;
  }

  function renderRecapCharts(recap) {
    const scoreCtx = container.querySelector('#cleaner-score-chart');
    if (scoreCtx && recap.byCleaner.length > 0) {
      const top = recap.byCleaner.slice(0, 10);
      perfChart = new Chart(scoreCtx, {
        type: 'bar',
        data: {
          labels: top.map((c) => c.name.slice(0, 18)),
          datasets: [
            {
              label: 'Skor Kinerja',
              data: top.map((c) => c.score),
              backgroundColor: top.map((c) =>
                c.score >= 90 ? '#0d9488' : c.score >= 75 ? '#0284c7' : '#d97706'
              ),
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, max: 100 } },
          plugins: { legend: { display: false } }
        }
      });
    }

    const trendCtx = container.querySelector('#cleaner-trend-chart');
    if (trendCtx && recap.dailyTrend.length > 0) {
      trendChart = new Chart(trendCtx, {
        type: 'line',
        data: {
          labels: recap.dailyTrend.map((d) => d.date.slice(8, 10)),
          datasets: [
            {
              label: 'Kelengkapan Zona (%)',
              data: recap.dailyTrend.map((d) => d.avgCompletionPct),
              borderColor: '#0f766e',
              backgroundColor: 'rgba(15, 118, 110, 0.12)',
              fill: true,
              tension: 0.3
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, max: 100 } },
          plugins: { legend: { display: false } }
        }
      });
    }
  }

  function bindCommonEvents() {
    container.querySelector('#btn-back-cleaner-form')?.addEventListener('click', () => {
      callbacks.onNavigate('cleaner_form');
    });

    container.querySelector('#ch-month')?.addEventListener('change', (e) => {
      localState.month = Number(e.target.value);
      loadData();
    });
    container.querySelector('#ch-year')?.addEventListener('change', (e) => {
      localState.year = Number(e.target.value);
      loadData();
    });
    container.querySelector('#ch-unit')?.addEventListener('change', (e) => {
      localState.unitId = e.target.value;
      loadData();
    });

    container.querySelectorAll('.ch-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.subTab = btn.dataset.chTab;
        renderAll();
      });
    });
  }

  function bindReportsEvents() {
    container.querySelectorAll('.rf-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.statusFilter = btn.dataset.rf;
        renderAll();
      });
    });

    container.querySelectorAll('.cr-detail-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = localState.reports.find((r) => r.reportId === btn.dataset.id);
        if (rep) showReportDetailModal(rep);
      });
    });

    container.querySelectorAll('.cr-edit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = localState.reports.find((r) => r.reportId === btn.dataset.id);
        if (!rep) return;
        state.cleanerDraftContext = {
          mode: 'checklist',
          date: rep.date,
          shiftCode: rep.shiftCode,
          unitId: rep.unitId
        };
        callbacks.onNavigate('cleaner_form');
      });
    });

    container.querySelectorAll('.cr-approve-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = localState.reports.find((r) => r.reportId === btn.dataset.id);
        if (rep) handleVerifyReport(rep, 'approved');
      });
    });

    container.querySelectorAll('.cr-revise-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = localState.reports.find((r) => r.reportId === btn.dataset.id);
        if (rep) handleVerifyReport(rep, 'revision');
      });
    });

    container.querySelectorAll('.cr-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Hapus Laporan Cleaner?',
          text: 'Laporan ini akan dihapus permanen dari database.',
          confirmText: 'Ya, Hapus',
          danger: true
        });
        if (!ok) return;
        try {
          await deleteCleanerReport(btn.dataset.id);
          callbacks.onToast('Laporan cleaner dihapus.', 'success');
          await loadData();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus laporan.', 'error');
        }
      });
    });

    container.querySelector('#btn-export-cleaner-reports-csv')?.addEventListener('click', () => {
      const rows = [
        [`LAPORAN KEBERSIHAN CLEANER — ${getMonthNameID(localState.month).toUpperCase()} ${localState.year}`],
        [],
        ['Tanggal', 'Shift', 'Ruangan', 'Petugas', 'Lokasi Dicek', 'Total Lokasi', 'Kelengkapan (%)', 'Lokasi Bermasalah', 'Alat & Chemical', 'Status', 'Verifikator']
      ];
      for (const r of localState.reports) {
        rows.push([
          r.date,
          r.shiftLabel || r.shiftCode,
          r.unitName,
          r.cleaner?.name || '-',
          r.summary?.checkedLocations || 0,
          r.summary?.totalLocations || 0,
          r.summary?.completionPct || 0,
          r.summary?.issueLocations || 0,
          r.supplies?.status || 'Cukup',
          r.status,
          r.verification?.verifiedByName || '-'
        ]);
      }
      downloadCsvFile(
        `laporan-cleaner_${localState.year}-${String(localState.month).padStart(2, '0')}.csv`,
        rows
      );
    });
  }

  function bindIssuesEvents() {
    container.querySelectorAll('.if-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.issueStatusFilter = btn.dataset.if;
        renderAll();
      });
    });

    container.querySelectorAll('.fi-update-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = localState.issues.find((x) => x.issueId === btn.dataset.id);
        if (it) handleUpdateIssueModal(it);
      });
    });

    container.querySelectorAll('.fi-view-photos-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const it = localState.issues.find((x) => x.issueId === btn.dataset.id);
        if (!it || !it.photoFileIds?.length) return;
        const urls = await Promise.all(
          it.photoFileIds.map((fid) => getFileUrl(fid).catch(() => ''))
        );
        const imgs = urls
          .filter(Boolean)
          .map(
            (u) =>
              `<a href="${escapeHtml(u)}" target="_blank" rel="noopener"><img src="${escapeHtml(u)}" alt="Foto kerusakan" class="w-full rounded-lg border border-slate-200 mb-2" /></a>`
          )
          .join('');
        await Swal.fire({
          title: `Foto Kerusakan — ${it.locationName}`,
          html: `<div class="max-h-[65vh] overflow-y-auto">${imgs || 'Foto tidak ditemukan.'}</div>`,
          confirmButtonText: 'Tutup',
          confirmButtonColor: '#0f766e'
        });
      });
    });

    container.querySelector('#btn-export-issues-csv')?.addEventListener('click', () => {
      const rows = [
        [`LAPORAN KERUSAKAN FASILITAS — ${getMonthNameID(localState.month).toUpperCase()} ${localState.year}`],
        [],
        ['Tanggal', 'Ruangan', 'Lokasi/Sub-Ruangan', 'Titik Spesifik', 'Kategori', 'Urgensi', 'Deskripsi', 'Pelapor', 'Status', 'PIC/Tindak Lanjut']
      ];
      for (const it of localState.issues) {
        rows.push([
          it.date,
          it.unitName,
          it.locationName,
          it.spotDetail || '-',
          it.category,
          it.urgency,
          it.description,
          it.reportedBy?.name || '-',
          getFacilityIssueStatusMeta(it.status).label,
          `${it.resolution?.forwardedTo || ''} ${it.resolution?.note || ''}`.trim() || '-'
        ]);
      }
      downloadCsvFile(
        `kerusakan-fasilitas_${localState.year}-${String(localState.month).padStart(2, '0')}.csv`,
        rows
      );
    });
  }

  function bindRecapEvents(recap) {
    container.querySelector('#btn-export-recap-csv')?.addEventListener('click', () => {
      const rows = [
        [`REKAP KINERJA CLEANER — ${getMonthNameID(localState.month).toUpperCase()} ${localState.year}`],
        [],
        ['Peringkat', 'Nama Cleaner', 'Ruangan', 'Jadwal Roster', 'Laporan Terkirim', 'Kepatuhan (%)', 'Kelengkapan Zona (%)', 'Disetujui', 'Revisi', 'Lapor Kerusakan', 'Skor Akhir', 'Predikat']
      ];
      recap.byCleaner.forEach((c, idx) => {
        rows.push([
          idx + 1,
          c.name,
          c.units.join('; '),
          c.totalScheduledShifts,
          c.submittedReports,
          c.compliancePct,
          c.avgCompletionPct,
          c.approvedCount,
          c.revisionCount,
          c.issuesReported,
          c.score,
          c.grade.label
        ]);
      });
      downloadCsvFile(
        `rekap-kinerja-cleaner_${localState.year}-${String(localState.month).padStart(2, '0')}.csv`,
        rows
      );
    });

    container.querySelector('#btn-copy-recap-wa')?.addEventListener('click', async () => {
      const o = recap.overall;
      const lines = [
        `*REKAP KINERJA CLEANER — ${getMonthNameID(localState.month).toUpperCase()} ${localState.year}*`,
        `• Rata-rata Skor Kinerja: *${o.avgScore}/100* (${o.cleanerCount} petugas)`,
        `• Total Laporan Kebersihan: *${o.totalReports}* (Kelengkapan Zona: *${o.avgCompletionPct}%*)`,
        `• Approval Mutu: *${o.approvalRatePct}%* (${o.approvedReports} disetujui, ${o.revisionReports} revisi)`,
        `• Kerusakan Fasilitas: *${o.totalIssuesReported}* (${o.openIssuesCount} aktif, ${o.resolvedIssuesCount} selesai)`,
        '',
        '*Top 5 Kinerja Cleaner:*',
        ...recap.byCleaner
          .slice(0, 5)
          .map(
            (c, i) =>
              `${i + 1}. ${c.name} — Skor *${c.score}* (${c.grade.label}, Zona ${c.avgCompletionPct}%, Laporan ${c.submittedReports})`
          )
      ];
      const ok = await copyToClipboard(lines.join('\n'));
      callbacks.onToast(
        ok ? 'Ringkasan rekap kinerja Cleaner disalin ke clipboard.' : 'Gagal menyalin teks.',
        ok ? 'success' : 'error'
      );
    });
  }

  loadData();
}
