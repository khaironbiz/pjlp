<script>
  import Chart from 'chart.js/auto';
  import Swal from 'sweetalert2';
  import Modal from '../components/ui/Modal.svelte';
  import {
    formatUnitLocation,
    getDynamicLocationConfig,
    normalizeBuildingId,
    normalizeFloor
  } from '../data/defaultUnits.js';
  import { recordAuditLog } from '../services/adminService.js';
  import { canManageRole, userHasAnyRole } from '../services/authService.js';
  import {
    getCleanerPlacement,
    getPlacementStatusMeta,
    reviewCleanerPlacement
  } from '../services/cleanerPlacementService.js';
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

  let {
    state: appState,
    callbacks,
    isPersonalOnly = false,
    initialSubTab = 'reports'
  } = $props();

  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);
  const years = [initY - 1, initY, initY + 1];

  let currentUser = $derived(appState.currentUser);
  let canVerify = $derived(
    canManageRole(currentUser, 'cleaner') ||
      userHasAnyRole(currentUser, ['admin', 'karu', 'supervisor'])
  );
  let canApprovePlacement = $derived(
    canManageRole(currentUser, 'cleaner') ||
      userHasAnyRole(currentUser, ['admin', 'supervisor'])
  );
  let canDelete = $derived(currentUser?.role === 'admin');
  let activeUnits = $derived((appState.units || []).filter((u) => u.active !== false));

  let groupedUnits = $derived.by(() => {
    const locCfg = getDynamicLocationConfig();
    const bOrderMap = new Map(locCfg.buildings.map((b, i) => [b.id, i]));
    const fOrderMap = new Map(locCfg.floors.map((f, i) => [f.code, i]));
    const groups = new Map();
    for (const u of activeUnits) {
      const bId = normalizeBuildingId(u?.building);
      const fCode = normalizeFloor(u?.floor);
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
      const list = groups.get(key);
      return {
        label: key.startsWith('9999|') ? 'Lokasi belum diatur' : formatUnitLocation(list[0]),
        units: list
      };
    });
  });

  let subTab = $state('reports');
  let initializedTab = false;
  $effect(() => {
    if (initializedTab) return;
    initializedTab = true;
    subTab = initialSubTab || 'reports';
  });

  let year = $state(initY);
  let month = $state(initM);
  let unitId = $state('ALL');
  let statusFilter = $state('ALL');
  let issueStatusFilter = $state('ACTIVE');

  let reports = $state([]);
  let issues = $state([]);
  let rosterMap = $state({});
  let loading = $state(true);

  let scoreCanvasEl = $state(null);
  let trendCanvasEl = $state(null);

  // Modal detail laporan
  let detailOpen = $state(false);
  let detailReport = $state(null);
  let detailPhotoUrls = $state({});
  let detailPlacement = $state(null);
  let approvingDetailPlacement = $state(false);

  // Modal foto kerusakan
  let issuePhotosOpen = $state(false);
  let issuePhotosTitle = $state('');
  let issuePhotosList = $state([]);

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

  function statusBadgeMeta(status) {
    switch (status) {
      case 'approved':
        return { label: '✓ Disetujui', cls: 'badge-green text-[11px]' };
      case 'revision':
        return { label: '⚠ Revisi', cls: 'badge-red text-[11px]' };
      case 'submitted':
        return {
          label: 'Menunggu Verifikasi',
          cls: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold'
        };
      case 'draft':
        return { label: 'Draft', cls: 'badge-yellow text-[11px]' };
      default:
        return { label: '-', cls: 'badge-slate text-[11px]' };
    }
  }

  function urgencyBadgeMeta(urgency) {
    if (urgency === 'Darurat') return { label: '🚨 Darurat', cls: 'badge-red text-[11px]' };
    if (urgency === 'Sedang') return { label: '⚠ Sedang', cls: 'badge-yellow text-[11px]' };
    return { label: 'Ringan', cls: 'badge-slate text-[11px]' };
  }

  async function loadData() {
    if (!currentUser?.uid) return;
    loading = true;
    try {
      const [reps, iss, rMap] = await Promise.all([
        queryCleanerReports({
          year,
          month,
          unitId: isPersonalOnly ? 'ALL' : unitId,
          uid: isPersonalOnly ? currentUser.uid : ''
        }),
        queryFacilityIssues({
          year,
          month,
          unitId: isPersonalOnly ? 'ALL' : unitId,
          uid: isPersonalOnly ? currentUser.uid : ''
        }),
        getMonthlyRosters(year, month, 'cleaner').catch(() => ({}))
      ]);
      reports = reps;
      issues = iss;
      rosterMap = rMap || {};
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat data laporan cleaner.', 'error');
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void year;
    void month;
    void unitId;
    void isPersonalOnly;
    void currentUser?.uid;
    loadData();
  });

  let recap = $derived(
    computeCleanerPerformanceRecap({
      reports,
      issues,
      rosterMap,
      users: appState.users || [],
      unitId: isPersonalOnly ? 'ALL' : unitId
    })
  );

  let myPerf = $derived(
    isPersonalOnly
      ? recap.byCleaner.find((c) => c.uid === currentUser?.uid) || {
          score: 0,
          grade: { label: 'Belum Ada Data', badgeClass: 'badge-slate' },
          submittedReports: 0,
          totalScheduledShifts: 0,
          avgCompletionPct: 0,
          approvalRatePct: 0,
          issuesReported: 0
        }
      : null
  );

  let openIssuesCount = $derived(issues.filter((i) => i.status !== 'resolved').length);
  let resolvedIssuesCount = $derived(issues.filter((i) => i.status === 'resolved').length);

  let filteredReports = $derived(
    reports.filter((r) => {
      if (statusFilter === 'HAS_ISSUE') return (r.summary?.issueLocations || 0) > 0;
      if (statusFilter !== 'ALL') return r.status === statusFilter;
      return true;
    })
  );

  let filteredIssues = $derived(
    issues.filter((it) => {
      if (issueStatusFilter === 'ACTIVE') return it.status !== 'resolved';
      if (issueStatusFilter === 'resolved') return it.status === 'resolved';
      return true;
    })
  );

  // Charts lifecycle
  $effect(() => {
    if (loading || subTab !== 'recap' || !scoreCanvasEl || recap.byCleaner.length === 0) return;
    const top = recap.byCleaner.slice(0, 10);
    const chart = new Chart(scoreCanvasEl, {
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
    return () => chart.destroy();
  });

  $effect(() => {
    if (loading || subTab !== 'recap' || !trendCanvasEl || recap.dailyTrend.length === 0) return;
    const chart = new Chart(trendCanvasEl, {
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
    return () => chart.destroy();
  });

  async function openReportDetail(report) {
    detailReport = report;
    detailPhotoUrls = {};
    detailPlacement = null;
    detailOpen = true;
    const allFileIds = (report.locations || []).flatMap((l) => l.photoFileIds || []);
    const placementPromise = getCleanerPlacement({
      date: report.date,
      shiftCode: report.shiftCode,
      cleanerUid: report.cleaner?.uid
    }).catch(() => null);

    const [pl] = await Promise.all([
      placementPromise,
      allFileIds.length > 0
        ? (async () => {
            const urls = {};
            await Promise.all(
              allFileIds.map(async (fid) => {
                urls[fid] = await getFileUrl(fid).catch(() => '');
              })
            );
            detailPhotoUrls = urls;
          })()
        : Promise.resolve()
    ]);
    detailPlacement = pl;
  }

  async function handleApproveDetailPlacement() {
    if (!detailPlacement || detailPlacement.status !== 'proposed') return;
    approvingDetailPlacement = true;
    try {
      const updated = await reviewCleanerPlacement(
        {
          placementId: detailPlacement.placementId,
          decision: 'approved',
          reviewNote: `Disetujui setelah melihat hasil laporan ${detailReport?.unitName || ''}`.trim()
        },
        currentUser
      );
      detailPlacement = updated;
      await recordAuditLog(
        {
          action: 'APPROVE_CLEANER_PLACEMENT',
          target: updated.placementId,
          detail: `Menyetujui penempatan ${updated.cleaner?.name} dari detail laporan ${detailReport?.unitName || ''}`
        },
        currentUser
      );
      callbacks.onToast('Penempatan harian Cleaner disetujui.', 'success');
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyetujui penempatan.', 'error');
    } finally {
      approvingDetailPlacement = false;
    }
  }

  function editOwnReport(report) {
    appState.cleanerDraftContext = {
      mode: 'checklist',
      date: report.date,
      shiftCode: report.shiftCode,
      unitId: report.unitId
    };
    callbacks.onNavigate('cleaner_form');
  }

  async function handleVerifyReport(report, targetStatus) {
    const isApprove = targetStatus === 'approved';
    let proposedPlacement = null;
    if (isApprove && canApprovePlacement && report?.cleaner?.uid) {
      const pl = await getCleanerPlacement({
        date: report.date,
        shiftCode: report.shiftCode,
        cleanerUid: report.cleaner.uid
      }).catch(() => null);
      if (pl?.status === 'proposed') {
        proposedPlacement = pl;
      }
    }

    let note = '';
    let alsoApprovePlacement = false;

    if (isApprove && proposedPlacement) {
      const res = await Swal.fire({
        title: 'Setujui Laporan Kebersihan?',
        html: `
          <div class="text-left space-y-3 text-xs">
            <div class="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
              <div class="font-bold mb-1">Penempatan Harian Masih Menunggu Persetujuan</div>
              <div>Ruangan diajukan: <strong>${escapeHtml((proposedPlacement.units || []).map((u) => u.unitName).join(', '))}</strong></div>
              <label class="flex items-center gap-2 mt-2 cursor-pointer font-semibold">
                <input id="sw-approve-placement" type="checkbox" checked class="w-4 h-4 rounded border-amber-400 text-teal-700" />
                <span>Sekalian setujui penempatan harian Cleaner ini</span>
              </label>
            </div>
            <div>
              <label class="block font-semibold text-slate-700 mb-1">Catatan apresiasi / verifikasi (opsional)</label>
              <textarea id="sw-verify-note" rows="3" class="swal2-textarea m-0 w-full text-sm" placeholder="Contoh: Kebersihan IGD terjaga baik, terima kasih."></textarea>
            </div>
          </div>
        `,
        showCancelButton: true,
        confirmButtonText: 'Setujui & Kunci',
        cancelButtonText: 'Batal',
        confirmButtonColor: '#0f766e',
        customClass: {
          popup: 'w-[94vw] max-w-md rounded-2xl',
          actions: 'flex flex-col sm:flex-row gap-2 w-full sm:w-auto px-4 sm:px-0',
          confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation',
          cancelButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
        },
        preConfirm: () => ({
          note: String(document.getElementById('sw-verify-note')?.value || '').trim(),
          approvePlacement: Boolean(document.getElementById('sw-approve-placement')?.checked)
        })
      });
      if (!res.isConfirmed) return;
      note = res.value?.note || '';
      alsoApprovePlacement = Boolean(res.value?.approvePlacement);
    } else {
      const { value: val, isConfirmed } = await Swal.fire({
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
          popup: 'w-[94vw] max-w-md rounded-2xl',
          actions: 'flex flex-col sm:flex-row gap-2 w-full sm:w-auto px-4 sm:px-0',
          confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation',
          cancelButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
        },
        inputValidator: (v) => {
          if (!isApprove && !String(v || '').trim()) {
            return 'Catatan revisi wajib diisi agar cleaner tahu apa yang perlu diperbaiki.';
          }
          return null;
        }
      });
      if (!isConfirmed) return;
      note = val || '';
    }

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

      if (alsoApprovePlacement && proposedPlacement) {
        await reviewCleanerPlacement(
          {
            placementId: proposedPlacement.placementId,
            decision: 'approved',
            reviewNote: note || `Disetujui bersamaan dengan laporan ${report.unitName}`
          },
          currentUser
        );
        await recordAuditLog(
          {
            action: 'APPROVE_CLEANER_PLACEMENT',
            target: proposedPlacement.placementId,
            detail: `Menyetujui penempatan ${proposedPlacement.cleaner?.name} bersamaan dengan verifikasi laporan ${report.unitName}`
          },
          currentUser
        );
      }

      callbacks.onToast(
        isApprove
          ? alsoApprovePlacement
            ? 'Laporan & penempatan harian cleaner disetujui.'
            : 'Laporan cleaner disetujui & dikunci.'
          : 'Permintaan revisi dikirim ke cleaner.',
        'success'
      );
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memverifikasi laporan.', 'error');
    }
  }

  async function handleDeleteReport(reportId) {
    const ok = await confirmDialog({
      title: 'Hapus Laporan Cleaner?',
      text: 'Laporan ini akan dihapus permanen dari database.',
      confirmText: 'Ya, Hapus',
      danger: true
    });
    if (!ok) return;
    try {
      await deleteCleanerReport(reportId);
      callbacks.onToast('Laporan cleaner dihapus.', 'success');
      await loadData();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menghapus laporan.', 'error');
    }
  }

  async function handleUpdateIssue(issue) {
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
        popup: 'w-[94vw] max-w-md rounded-2xl',
        actions: 'flex flex-col sm:flex-row gap-2 w-full sm:w-auto px-4 sm:px-0',
        confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation',
        cancelButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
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

  async function openIssuePhotos(issue) {
    if (!issue?.photoFileIds?.length) return;
    issuePhotosTitle = `Foto Kerusakan — ${issue.locationName}`;
    issuePhotosList = [];
    issuePhotosOpen = true;
    const urls = await Promise.all(
      issue.photoFileIds.map((fid) => getFileUrl(fid).catch(() => ''))
    );
    issuePhotosList = urls.filter(Boolean);
  }

  function exportReportsCsv() {
    const rows = [
      [`LAPORAN KEBERSIHAN CLEANER — ${getMonthNameID(month).toUpperCase()} ${year}`],
      [],
      ['Tanggal', 'Shift', 'Ruangan', 'Petugas', 'Lokasi Dicek', 'Total Lokasi', 'Kelengkapan (%)', 'Lokasi Bermasalah', 'Alat & Chemical', 'Status', 'Verifikator']
    ];
    for (const r of reports) {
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
    downloadCsvFile(`laporan-cleaner_${year}-${String(month).padStart(2, '0')}.csv`, rows);
  }

  function exportIssuesCsv() {
    const rows = [
      [`LAPORAN KERUSAKAN FASILITAS — ${getMonthNameID(month).toUpperCase()} ${year}`],
      [],
      ['Tanggal', 'Ruangan', 'Lokasi/Sub-Ruangan', 'Titik Spesifik', 'Kategori', 'Urgensi', 'Deskripsi', 'Pelapor', 'Status', 'PIC/Tindak Lanjut']
    ];
    for (const it of issues) {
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
    downloadCsvFile(`kerusakan-fasilitas_${year}-${String(month).padStart(2, '0')}.csv`, rows);
  }

  function exportRecapCsv() {
    const rows = [
      [`REKAP KINERJA CLEANER — ${getMonthNameID(month).toUpperCase()} ${year}`],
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
    downloadCsvFile(`rekap-kinerja-cleaner_${year}-${String(month).padStart(2, '0')}.csv`, rows);
  }

  async function copyRecapWa() {
    const o = recap.overall;
    const lines = [
      `*REKAP KINERJA CLEANER — ${getMonthNameID(month).toUpperCase()} ${year}*`,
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
  }
</script>

<div class="space-y-4">
  <!-- Header & Filter Periode -->
  <div class="card p-3.5 sm:p-4 space-y-3">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div>
        <h2 class="text-base sm:text-lg font-bold text-slate-800">
          {isPersonalOnly
            ? 'Riwayat & Kinerja Saya (Cleaner)'
            : 'Laporan Cleaner, Kerusakan Fasilitas & Rekap Kinerja'}
        </h2>
        <p class="text-xs text-slate-500 mt-0.5">
          Periode <strong>{getMonthNameID(month)} {year}</strong>
        </p>
      </div>
      {#if isPersonalOnly}
        <button
          type="button"
          onclick={() => callbacks.onNavigate('cleaner_form')}
          class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold"
        >
          + Input Laporan Kebersihan / Kerusakan
        </button>
      {/if}
    </div>

    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <select bind:value={month} class="input-field py-2 text-base sm:text-xs">
        {#each MONTH_NAMES_ID as name, i (name)}
          <option value={i + 1}>{name}</option>
        {/each}
      </select>
      <select bind:value={year} class="input-field py-2 text-base sm:text-xs">
        {#each years as y (y)}
          <option value={y}>{y}</option>
        {/each}
      </select>
      {#if !isPersonalOnly}
        <select bind:value={unitId} class="input-field py-2 text-base sm:text-xs col-span-2">
          <option value="ALL">Semua Ruangan</option>
          {#each groupedUnits as grp (grp.label)}
            <optgroup label={grp.label}>
              {#each grp.units as u (u.unitId)}
                <option value={u.unitId}>{u.name}</option>
              {/each}
            </optgroup>
          {/each}
        </select>
      {:else}
        <div class="col-span-2 flex items-center justify-end text-xs text-slate-500">
          Total laporan bulan ini: <strong class="ml-1 text-slate-800">{reports.length}</strong>
        </div>
      {/if}
    </div>

    <!-- Sub-Tabs -->
    <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5 pt-1 border-t border-slate-100">
      <button
        type="button"
        onclick={() => (subTab = 'reports')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold {subTab === 'reports'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Laporan Kebersihan ({reports.length})
      </button>
      <button
        type="button"
        onclick={() => (subTab = 'issues')}
        class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold {subTab === 'issues'
          ? 'btn-primary'
          : 'btn-secondary'}"
      >
        Kerusakan Fasilitas
        {#if openIssuesCount > 0}
          <span class="ml-1 inline-flex items-center justify-center rounded-full bg-rose-600 text-white px-1.5 text-[10px]">
            {openIssuesCount}
          </span>
        {:else}
          ({issues.length})
        {/if}
      </button>
      {#if !isPersonalOnly}
        <button
          type="button"
          onclick={() => (subTab = 'recap')}
          class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold {subTab === 'recap'
            ? 'btn-primary'
            : 'btn-secondary'}"
        >
          Rekap Kinerja Cleaner
        </button>
      {/if}
    </div>
  </div>

  <!-- Kartu Kinerja Pribadi -->
  {#if isPersonalOnly && myPerf}
    <div class="card p-4 border-teal-200 bg-gradient-to-br from-teal-50/60 to-white space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="text-xs font-bold uppercase tracking-wide text-teal-800">
            Kartu Kinerja Saya — {getMonthNameID(month)} {year}
          </div>
          <div class="text-xs text-slate-600 mt-0.5">
            {currentUser?.displayName || currentUser?.username}
          </div>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-2xl font-extrabold text-teal-800">{myPerf.score}</span>
          <span class={myPerf.grade.badgeClass}>{myPerf.grade.label}</span>
        </div>
      </div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        <div class="rounded-xl bg-white border border-slate-200 p-2.5">
          <div class="text-[11px] text-slate-500">Laporan Terkirim</div>
          <div class="text-base font-bold text-slate-800">
            {myPerf.submittedReports}{myPerf.totalScheduledShifts > 0 ? ` / ${myPerf.totalScheduledShifts}` : ''}
          </div>
        </div>
        <div class="rounded-xl bg-white border border-slate-200 p-2.5">
          <div class="text-[11px] text-slate-500">Rata-rata Zona</div>
          <div class="text-base font-bold text-teal-700">{myPerf.avgCompletionPct}%</div>
        </div>
        <div class="rounded-xl bg-white border border-slate-200 p-2.5">
          <div class="text-[11px] text-slate-500">Approval Mutu</div>
          <div class="text-base font-bold text-emerald-700">{myPerf.approvalRatePct}%</div>
        </div>
        <div class="rounded-xl bg-white border border-slate-200 p-2.5">
          <div class="text-[11px] text-slate-500">Lapor Kerusakan</div>
          <div class="text-base font-bold text-amber-700">{myPerf.issuesReported}</div>
        </div>
      </div>
    </div>
  {/if}

  <!-- Content -->
  {#if loading}
    <div class="card p-8 text-center text-sm text-slate-500">Memuat data...</div>
  {:else if subTab === 'reports'}
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
          {#each [
            { id: 'ALL', label: `Semua (${reports.length})` },
            { id: 'submitted', label: 'Menunggu Verifikasi' },
            { id: 'approved', label: 'Disetujui' },
            { id: 'revision', label: 'Perlu Revisi' },
            { id: 'HAS_ISSUE', label: 'Ada Temuan' }
          ] as f (f.id)}
            <button
              type="button"
              onclick={() => (statusFilter = f.id)}
              class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {statusFilter === f.id
                ? 'bg-teal-700 text-white'
                : 'bg-white border border-slate-200 text-slate-700'}"
            >
              {f.label}
            </button>
          {/each}
        </div>
        {#if !isPersonalOnly && filteredReports.length > 0}
          <button
            type="button"
            onclick={exportReportsCsv}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs shrink-0"
          >
            Unduh CSV Laporan
          </button>
        {/if}
      </div>

      {#if filteredReports.length === 0}
        <div class="card p-8 text-center text-sm text-slate-500">
          Belum ada laporan kebersihan pada filter ini.
        </div>
      {:else}
        <!-- Mobile Card List -->
        <div class="space-y-2.5 md:hidden">
          {#each filteredReports as r (r.reportId)}
            <div class="card p-3.5 space-y-2.5">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="text-sm font-bold text-slate-800">{r.unitName}</div>
                  <div class="text-xs text-slate-500">
                    {formatDateID(r.date)} • Shift {r.shiftCode}
                    {#if !isPersonalOnly} • {r.cleaner?.name || '-'}{/if}
                  </div>
                </div>
                <span class={statusBadgeMeta(r.status).cls}>{statusBadgeMeta(r.status).label}</span>
              </div>
              <div class="text-xs text-slate-700 flex flex-wrap gap-2">
                <span>
                  Zona: <strong class="text-teal-700">{r.summary?.checkedLocations || 0}/{r.summary?.totalLocations || 0} ({r.summary?.completionPct || 0}%)</strong>
                </span>
                <span>
                  • Temuan: <strong class={(r.summary?.issueLocations || 0) > 0 ? 'text-rose-700' : 'text-slate-600'}>{r.summary?.issueLocations || 0}</strong>
                </span>
                <span>• Chemical: <strong>{r.supplies?.status || 'Cukup'}</strong></span>
              </div>
              {#if r.status === 'revision' && r.verification?.note}
                <div class="rounded-lg bg-rose-50 border border-rose-200 p-2 text-xs text-rose-800">
                  Revisi: {r.verification.note}
                </div>
              {/if}
              <div class="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  onclick={() => openReportDetail(r)}
                  class="btn-secondary touch-manipulation flex-1 py-2 text-xs"
                >
                  Detail
                </button>
                {#if r.cleaner?.uid === currentUser?.uid && !r.verification?.locked}
                  <button
                    type="button"
                    onclick={() => editOwnReport(r)}
                    class="btn-primary touch-manipulation flex-1 py-2 text-xs"
                  >
                    Lanjutkan / Edit
                  </button>
                {/if}
                {#if canVerify && r.status !== 'draft' && r.status !== 'approved'}
                  <button
                    type="button"
                    onclick={() => handleVerifyReport(r, 'approved')}
                    class="btn-primary touch-manipulation flex-1 py-2 text-xs"
                  >
                    Setujui ✓
                  </button>
                  <button
                    type="button"
                    onclick={() => handleVerifyReport(r, 'revision')}
                    class="btn-secondary touch-manipulation flex-1 py-2 text-xs text-rose-700 border-rose-300"
                  >
                    Revisi
                  </button>
                {/if}
              </div>
            </div>
          {/each}
        </div>

        <!-- Desktop Table -->
        <div class="card overflow-hidden hidden md:block">
          <div class="overflow-x-auto">
            <table class="w-full text-xs text-left">
              <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[11px]">
                <tr>
                  <th class="px-3.5 py-2.5">Tanggal / Shift</th>
                  <th class="px-3.5 py-2.5">Ruangan</th>
                  {#if !isPersonalOnly}<th class="px-3.5 py-2.5">Petugas Cleaner</th>{/if}
                  <th class="px-3.5 py-2.5">Kelengkapan Zona</th>
                  <th class="px-3.5 py-2.5">Temuan</th>
                  <th class="px-3.5 py-2.5">Chemical</th>
                  <th class="px-3.5 py-2.5">Status</th>
                  <th class="px-3.5 py-2.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                {#each filteredReports as r (r.reportId)}
                  <tr class="hover:bg-slate-50/70">
                    <td class="px-3.5 py-2.5 whitespace-nowrap">
                      <div class="font-semibold text-slate-800">{formatDateID(r.date)}</div>
                      <div class="text-[11px] text-slate-500">{r.shiftLabel || r.shiftCode}</div>
                    </td>
                    <td class="px-3.5 py-2.5 font-semibold text-slate-800">{r.unitName}</td>
                    {#if !isPersonalOnly}
                      <td class="px-3.5 py-2.5 text-slate-700">{r.cleaner?.name || '-'}</td>
                    {/if}
                    <td class="px-3.5 py-2.5">
                      <span class="font-bold text-teal-700">{r.summary?.completionPct || 0}%</span>
                      <span class="text-slate-500">
                        ({r.summary?.checkedLocations || 0}/{r.summary?.totalLocations || 0})
                      </span>
                    </td>
                    <td class="px-3.5 py-2.5">
                      {#if (r.summary?.issueLocations || 0) > 0}
                        <span class="badge-red text-[10px]">{r.summary.issueLocations} lokasi</span>
                      {:else}
                        <span class="text-emerald-700 font-medium">Bersih</span>
                      {/if}
                    </td>
                    <td class="px-3.5 py-2.5">{r.supplies?.status || 'Cukup'}</td>
                    <td class="px-3.5 py-2.5">
                      <span class={statusBadgeMeta(r.status).cls}>{statusBadgeMeta(r.status).label}</span>
                    </td>
                    <td class="px-3.5 py-2.5 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onclick={() => openReportDetail(r)}
                        class="btn-secondary text-xs px-2.5 py-1"
                      >
                        Detail
                      </button>
                      {#if r.cleaner?.uid === currentUser?.uid && !r.verification?.locked}
                        <button
                          type="button"
                          onclick={() => editOwnReport(r)}
                          class="btn-primary text-xs px-2.5 py-1"
                        >
                          Edit
                        </button>
                      {/if}
                      {#if canVerify && r.status !== 'draft' && r.status !== 'approved'}
                        <button
                          type="button"
                          onclick={() => handleVerifyReport(r, 'approved')}
                          class="btn-primary text-xs px-2.5 py-1"
                        >
                          Setujui
                        </button>
                        <button
                          type="button"
                          onclick={() => handleVerifyReport(r, 'revision')}
                          class="btn-secondary text-xs px-2.5 py-1 text-rose-700"
                        >
                          Revisi
                        </button>
                      {/if}
                      {#if canDelete}
                        <button
                          type="button"
                          onclick={() => handleDeleteReport(r.reportId)}
                          class="btn-secondary text-xs px-2 py-1 text-rose-700"
                        >
                          Hapus
                        </button>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      {/if}
    </div>
  {:else if subTab === 'issues'}
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
          {#each [
            { id: 'ACTIVE', label: `Aktif / Belum Selesai (${openIssuesCount})` },
            { id: 'resolved', label: `Selesai (${resolvedIssuesCount})` },
            { id: 'ALL', label: `Semua (${issues.length})` }
          ] as f (f.id)}
            <button
              type="button"
              onclick={() => (issueStatusFilter = f.id)}
              class="whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold {issueStatusFilter === f.id
                ? 'bg-teal-700 text-white'
                : 'bg-white border border-slate-200 text-slate-700'}"
            >
              {f.label}
            </button>
          {/each}
        </div>
        {#if !isPersonalOnly && filteredIssues.length > 0}
          <button
            type="button"
            onclick={exportIssuesCsv}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs shrink-0"
          >
            Unduh CSV Kerusakan
          </button>
        {/if}
      </div>

      {#if filteredIssues.length === 0}
        <div class="card p-8 text-center text-sm text-slate-500">
          Tidak ada laporan kerusakan fasilitas pada filter ini.
        </div>
      {:else}
        <div class="space-y-2.5">
          {#each filteredIssues as it (it.issueId)}
            <div class="card p-3.5 sm:p-4 space-y-2">
              <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm font-bold text-slate-800">{it.unitName} → {it.locationName}</span>
                    <span class={urgencyBadgeMeta(it.urgency).cls}>{urgencyBadgeMeta(it.urgency).label}</span>
                    <span class={getFacilityIssueStatusMeta(it.status).badgeClass}>
                      {getFacilityIssueStatusMeta(it.status).label}
                    </span>
                  </div>
                  <div class="text-xs text-slate-500 mt-0.5">
                    {formatDateID(it.date)} • Kategori: <strong>{it.category}</strong>
                    {#if it.spotDetail} • Titik: <strong>{it.spotDetail}</strong>{/if}
                    • Pelapor: {it.reportedBy?.name || '-'}
                  </div>
                </div>
                {#if canVerify}
                  <button
                    type="button"
                    onclick={() => handleUpdateIssue(it)}
                    class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs shrink-0"
                  >
                    Update Tindak Lanjut
                  </button>
                {/if}
              </div>
              <p class="text-xs text-slate-700 bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                {it.description}
              </p>
              {#if it.resolution?.note || it.resolution?.forwardedTo}
                <div class="text-xs text-teal-900 bg-teal-50/70 rounded-lg p-2.5 border border-teal-200">
                  <strong>
                    Tindak Lanjut{it.resolution.forwardedTo ? ` (${it.resolution.forwardedTo})` : ''}:
                  </strong>
                  {it.resolution.note || '-'}
                  {#if it.resolution.updatedByName}
                    <span class="text-[11px] text-teal-700"> — oleh {it.resolution.updatedByName}</span>
                  {/if}
                </div>
              {/if}
              {#if (it.photoFileIds || []).length > 0}
                <button
                  type="button"
                  onclick={() => openIssuePhotos(it)}
                  class="text-xs text-teal-700 font-semibold hover:underline touch-manipulation"
                >
                  📷 Lihat {it.photoFileIds.length} Foto Bukti
                </button>
              {/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <!-- Rekap Kinerja Cleaner -->
    <div class="space-y-4">
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="card p-3.5">
          <div class="text-[11px] text-slate-500 font-medium">Rata-rata Skor Kinerja</div>
          <div class="text-2xl font-extrabold text-teal-700 mt-0.5">
            {recap.overall.avgScore}<span class="text-xs font-normal text-slate-400"> / 100</span>
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">{recap.overall.cleanerCount} petugas cleaner</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] text-slate-500 font-medium">Kelengkapan Zona</div>
          <div class="text-2xl font-extrabold text-emerald-700 mt-0.5">{recap.overall.avgCompletionPct}%</div>
          <div class="text-[11px] text-slate-500 mt-0.5">{recap.overall.totalReports} total laporan</div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] text-slate-500 font-medium">Tingkat Approval</div>
          <div class="text-2xl font-extrabold text-sky-700 mt-0.5">{recap.overall.approvalRatePct}%</div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {recap.overall.approvedReports} disetujui • {recap.overall.revisionReports} revisi
          </div>
        </div>
        <div class="card p-3.5">
          <div class="text-[11px] text-slate-500 font-medium">Kerusakan Fasilitas</div>
          <div class="text-2xl font-extrabold {recap.overall.openIssuesCount > 0 ? 'text-rose-700' : 'text-slate-700'} mt-0.5">
            {recap.overall.totalIssuesReported}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">
            {recap.overall.openIssuesCount} aktif • {recap.overall.resolvedIssuesCount} selesai
          </div>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <p class="text-xs text-slate-500">
          Formula Skor: <strong>40% Kelengkapan Zona</strong> + <strong>30% Kepatuhan Roster</strong> + <strong>30% Kualitas Approval</strong>.
        </p>
        <div class="flex flex-col sm:flex-row gap-2 shrink-0">
          <button
            type="button"
            onclick={copyRecapWa}
            class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs"
          >
            Salin Ringkasan WA
          </button>
          <button
            type="button"
            onclick={exportRecapCsv}
            class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs"
          >
            Unduh CSV Rekap Kinerja
          </button>
        </div>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div class="card p-4">
          <h3 class="text-xs font-bold uppercase tracking-wide text-slate-700 mb-3">
            Perbandingan Skor Kinerja Cleaner
          </h3>
          <div class="h-56">
            <canvas bind:this={scoreCanvasEl}></canvas>
          </div>
        </div>
        <div class="card p-4">
          <h3 class="text-xs font-bold uppercase tracking-wide text-slate-700 mb-3">
            Tren Kelengkapan Kebersihan Harian (%)
          </h3>
          <div class="h-56">
            <canvas bind:this={trendCanvasEl}></canvas>
          </div>
        </div>
      </div>

      <div class="card p-4 space-y-3">
        <h3 class="text-sm font-bold text-slate-800">Peringkat &amp; Rekap Kinerja per Petugas Cleaner</h3>
        {#if recap.byCleaner.length === 0}
          <div class="py-6 text-center text-xs text-slate-500">
            Belum ada data kinerja cleaner pada periode ini.
          </div>
        {:else}
          <div class="space-y-2.5 md:hidden">
            {#each recap.byCleaner as c, idx (c.uid)}
              <div class="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="text-sm font-bold text-slate-800">#{idx + 1} {c.name}</div>
                    <div class="text-[11px] text-slate-500">
                      {c.units.join(', ') || 'Belum ada laporan unit'}
                    </div>
                  </div>
                  <div class="text-right">
                    <div class="text-lg font-extrabold text-teal-700">{c.score}</div>
                    <span class={c.grade.badgeClass}>{c.grade.label}</span>
                  </div>
                </div>
                <div class="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                  <span>
                    Laporan: <strong>{c.submittedReports}{c.totalScheduledShifts > 0 ? `/${c.totalScheduledShifts}` : ''}</strong> ({c.compliancePct}%)
                  </span>
                  <span>Zona: <strong>{c.avgCompletionPct}%</strong></span>
                  <span>Approval: <strong>{c.approvedCount}✓ / {c.revisionCount}⚠</strong></span>
                  <span>Lapor Rusak: <strong>{c.issuesReported}</strong></span>
                </div>
              </div>
            {/each}
          </div>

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
                {#each recap.byCleaner as c, idx (c.uid)}
                  <tr class="hover:bg-slate-50">
                    <td class="px-3 py-2 font-mono text-slate-400">{idx + 1}</td>
                    <td class="px-3 py-2 font-semibold text-slate-800">{c.name}</td>
                    <td class="px-3 py-2 text-slate-600">{c.units.join(', ') || '-'}</td>
                    <td class="px-3 py-2 text-center">
                      <strong>{c.compliancePct}%</strong>
                      <span class="text-slate-400">
                        ({c.submittedReports}{c.totalScheduledShifts > 0 ? `/${c.totalScheduledShifts}` : ''})
                      </span>
                    </td>
                    <td class="px-3 py-2 text-center font-bold text-teal-700">{c.avgCompletionPct}%</td>
                    <td class="px-3 py-2 text-center">
                      <span class="text-emerald-700 font-semibold">{c.approvedCount}</span> /
                      <span class={c.revisionCount > 0 ? 'text-rose-700 font-semibold' : 'text-slate-400'}>
                        {c.revisionCount}
                      </span>
                    </td>
                    <td class="px-3 py-2 text-center">{c.issuesReported}</td>
                    <td class="px-3 py-2 text-right whitespace-nowrap">
                      <strong class="text-sm text-teal-800 mr-1.5">{c.score}</strong>
                      <span class={c.grade.badgeClass}>{c.grade.label}</span>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </div>

      {#if recap.byUnit.length > 0}
        <div class="card p-4 space-y-2.5">
          <h3 class="text-sm font-bold text-slate-800">
            Ringkasan Kebersihan &amp; Kerusakan per Ruangan
          </h3>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {#each recap.byUnit as u (u.unitId)}
              <div class="rounded-xl border border-slate-200 p-3 space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-bold text-slate-800">{u.unitName}</span>
                  <span class="text-sm font-extrabold text-teal-700">{u.avgCompletionPct}%</span>
                </div>
                <div class="text-[11px] text-slate-600">
                  {u.totalReports} laporan ({u.approvedCount} disetujui) •
                  {u.issueLocationsCount} temuan kebersihan •
                  <strong class={u.openFacilityIssues > 0 ? 'text-rose-700' : 'text-slate-600'}>
                    {u.openFacilityIssues} kerusakan aktif
                  </strong>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<Modal
  bind:open={detailOpen}
  title={detailReport ? `${detailReport.unitName} — ${formatDateID(detailReport.date)}` : 'Detail Laporan'}
>
  {#if detailReport}
    <div class="space-y-3 text-xs">
      <div class="text-slate-600 flex flex-wrap items-center gap-1.5">
        <span>Petugas: <strong>{detailReport.cleaner?.name || '-'}</strong></span>
        <span>• Shift: <strong>{detailReport.shiftLabel || detailReport.shiftCode}</strong></span>
        <span>• Progres: <strong>{detailReport.summary?.completionPct || 0}%</strong></span>
      </div>
      <div class="text-slate-700 bg-slate-100 rounded-lg p-2.5">
        <strong>Alat &amp; Chemical:</strong> {detailReport.supplies?.status || 'Cukup'}
        {#if detailReport.supplies?.neededItems} ({detailReport.supplies.neededItems}){/if}
        {#if detailReport.handoverNote}
          <div class="mt-1"><strong>Handover:</strong> {detailReport.handoverNote}</div>
        {/if}
      </div>
      {#if detailPlacement}
        <div
          class="rounded-lg border p-2.5 space-y-2 {detailPlacement.status === 'proposed'
            ? 'bg-amber-50 border-amber-200 text-amber-900'
            : 'bg-teal-50/70 border-teal-200 text-teal-900'}"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong>Penempatan Harian:</strong>
              <span class="ml-1 inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold {getPlacementStatusMeta(detailPlacement.status).badgeClass}">
                {getPlacementStatusMeta(detailPlacement.status).label}
              </span>
            </div>
            {#if detailPlacement.status === 'proposed' && canApprovePlacement}
              <button
                type="button"
                onclick={handleApproveDetailPlacement}
                disabled={approvingDetailPlacement}
                class="w-full sm:w-auto rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white px-3 py-1.5 text-xs font-semibold touch-manipulation"
              >
                {approvingDetailPlacement ? 'Menyetujui...' : '✓ Setujui Penempatan Hari Ini'}
              </button>
            {/if}
          </div>
          <div class="text-[11px]">
            Area: <strong>{(detailPlacement.units || []).map((u) => u.unitName).join(', ') || '-'}</strong>
            {#if detailPlacement.note}
              <div class="mt-0.5 opacity-90">Catatan: {detailPlacement.note}</div>
            {/if}
          </div>
        </div>
      {/if}
      {#if detailReport.verification?.verifiedByName}
        <div
          class="rounded-lg p-2.5 {detailReport.status === 'approved'
            ? 'bg-teal-50 text-teal-900'
            : 'bg-rose-50 text-rose-800'}"
        >
          <strong>Verifikasi ({detailReport.verification.verifiedByName}):</strong>
          {detailReport.verification.note || (detailReport.status === 'approved' ? 'Disetujui' : 'Perlu revisi')}
        </div>
      {/if}
      <div class="space-y-2">
        {#each detailReport.locations || [] as loc (loc.locationId)}
          <div class="rounded-xl border border-slate-200 p-3 space-y-1.5 bg-slate-50/50">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <strong class="text-slate-800">
                {loc.locationName}{loc.zoneGroup ? ` (${loc.zoneGroup})` : ''}
              </strong>
              <span
                class={loc.status === 'issue'
                  ? 'badge-red text-[10px]'
                  : loc.status === 'clean'
                    ? 'badge-green text-[10px]'
                    : 'badge-yellow text-[10px]'}
              >
                {loc.status === 'issue' ? '⚠ Ada Temuan' : loc.status === 'clean' ? '✓ Bersih' : 'Belum Lengkap'}
              </span>
            </div>
            <ul class="space-y-0.5 pl-1">
              {#each loc.checks || [] as c (c.id)}
                <li
                  class={c.status === 'ok'
                    ? 'text-emerald-700'
                    : c.status === 'issue'
                      ? 'text-rose-700 font-semibold'
                      : 'text-slate-400'}
                >
                  {c.status === 'ok' ? '✓' : c.status === 'issue' ? '⚠' : '•'} {c.label}
                  {#if c.note} — <em>{c.note}</em>{/if}
                </li>
              {/each}
            </ul>
            {#if (loc.photoFileIds || []).some((fid) => detailPhotoUrls[fid])}
              <div class="flex flex-wrap gap-1.5 pt-1">
                {#each loc.photoFileIds || [] as fid (fid)}
                  {#if detailPhotoUrls[fid]}
                    <a href={detailPhotoUrls[fid]} target="_blank" rel="noopener">
                      <img
                        src={detailPhotoUrls[fid]}
                        alt="Foto bukti"
                        class="h-16 w-24 object-cover rounded border border-slate-200"
                      />
                    </a>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {/if}
</Modal>

<Modal bind:open={issuePhotosOpen} title={issuePhotosTitle}>
  {#if issuePhotosList.length === 0}
    <div class="py-6 text-center text-xs text-slate-500">Memuat foto bukti...</div>
  {:else}
    <div class="space-y-2">
      {#each issuePhotosList as url (url)}
        <a href={url} target="_blank" rel="noopener" class="block">
          <img src={url} alt="Foto kerusakan" class="w-full rounded-lg border border-slate-200" />
        </a>
      {/each}
    </div>
  {/if}
</Modal>
