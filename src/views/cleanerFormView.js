import {
  CLEANER_LOCATION_TYPES,
  FACILITY_ISSUE_CATEGORIES,
  FACILITY_ISSUE_URGENCIES,
  buildTemplateCleanerLocations
} from '../data/defaultUnits.js';
import {
  DEFAULT_ROLE_SHIFT_LIST,
  getRoleShiftSchedules,
  getShiftsForRole,
  recordAuditLog
} from '../services/adminService.js';
import {
  computeCleanerReportSummary,
  getCleanerReportById,
  getCleanerReportDocId,
  saveCleanerReport
} from '../services/cleanerReportService.js';
import {
  createFacilityIssue,
  getActiveFacilityIssuesForLocation,
  getFacilityIssueStatusMeta
} from '../services/facilityIssueService.js';
import { getCachedFileUrl, getFileUrl, uploadFile } from '../services/fileService.js';
import { getRosterByDate, getUserScheduledShifts } from '../services/rosterService.js';
import { confirmDialog } from '../utils/dialog.js';
import { escapeHtml, formatDateID, getTodayISO } from '../utils/format.js';

function getReportStatusBadge(status) {
  switch (status) {
    case 'approved':
      return `<span class="badge-green text-[11px]">✓ Disetujui &amp; Terkunci</span>`;
    case 'revision':
      return `<span class="badge-red text-[11px]">⚠ Perlu Revisi</span>`;
    case 'submitted':
      return `<span class="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold">Terkirim • Menunggu Verifikasi</span>`;
    case 'draft':
      return `<span class="badge-yellow text-[11px]">Draft Tersimpan</span>`;
    default:
      return `<span class="badge-slate text-[11px]">Belum Disimpan</span>`;
  }
}

function buildLocationsDraftFromUnit(unit, existingReport = null) {
  const mappedLocs = Array.isArray(unit?.cleanerLocations)
    ? unit.cleanerLocations.filter((l) => l.active !== false)
    : [];
  const sourceLocs =
    mappedLocs.length > 0 ? mappedLocs : buildTemplateCleanerLocations(unit?.unitId || 'unit');

  const existingById = Object.fromEntries(
    (existingReport?.locations || []).map((l) => [l.locationId, l])
  );

  return sourceLocs.map((loc) => {
    const prev = existingById[loc.locationId];
    const prevChecksById = Object.fromEntries(
      (prev?.checks || []).map((c) => [c.id, c])
    );
    const checks = (loc.checkItems || []).map((item) => {
      const savedChk = prevChecksById[item.id];
      return {
        id: item.id,
        label: item.label,
        status: savedChk?.status === 'ok' || savedChk?.status === 'issue' ? savedChk.status : 'pending',
        note: savedChk?.note || ''
      };
    });
    const hasIssue = checks.some((c) => c.status === 'issue');
    const allChecked = checks.length > 0 && checks.every((c) => c.status !== 'pending');
    return {
      locationId: loc.locationId,
      locationName: loc.name,
      locationType: loc.locationType || 'umum',
      zoneGroup: loc.zoneGroup || '',
      checkedAt: prev?.checkedAt || null,
      status: hasIssue ? 'issue' : allChecked ? 'clean' : 'pending',
      checks,
      photoFileIds: Array.isArray(prev?.photoFileIds) ? [...prev.photoFileIds] : []
    };
  });
}

export function renderCleanerFormView(container, state, callbacks, options = {}) {
  const currentUser = state.currentUser;
  const activeUnits = (state.units || []).filter((u) => u.active !== false);
  const userUnitIds = Array.isArray(currentUser?.units) ? currentUser.units : [];
  const prioritizedUnits =
    userUnitIds.length > 0
      ? [
          ...activeUnits.filter((u) => userUnitIds.includes(u.unitId)),
          ...activeUnits.filter((u) => !userUnitIds.includes(u.unitId))
        ]
      : activeUnits;

  const defaultUnitId =
    options.unitId ||
    state.cleanerDraftContext?.unitId ||
    prioritizedUnits[0]?.unitId ||
    '';

  const localState = {
    mode: options.mode || state.cleanerDraftContext?.mode || 'checklist', // 'checklist' | 'issue'
    date: options.date || state.cleanerDraftContext?.date || getTodayISO(),
    shiftCode: options.shiftCode || state.cleanerDraftContext?.shiftCode || 'P',
    unitId: defaultUnitId,
    shiftsCfg: DEFAULT_ROLE_SHIFT_LIST,
    scheduledShifts: [],
    zoneFilter: 'ALL',
    statusFilter: 'ALL',
    expandedLocId: '',
    existingReport: null,
    locations: [],
    suppliesStatus: 'Cukup',
    suppliesNeeded: '',
    handoverNote: '',
    uploadingLocId: '',
    saving: false,
    // State form kerusakan fasilitas
    issueForm: {
      unitId: defaultUnitId,
      locationId: '',
      customLocationName: '',
      spotDetail: '',
      category: FACILITY_ISSUE_CATEGORIES[0],
      urgency: 'Sedang',
      description: '',
      photoFileIds: [],
      sourceReportId: null,
      uploading: false,
      submitting: false,
      activeIssuesWarning: []
    }
  };

  // Clear one-shot context after reading
  if (state.cleanerDraftContext) {
    state.cleanerDraftContext = null;
  }

  function getSelectedUnit(uid = localState.unitId) {
    return activeUnits.find((u) => u.unitId === uid) || prioritizedUnits[0] || null;
  }

  function getShiftLabel(code) {
    const found = localState.shiftsCfg.find((s) => s.code === code);
    return found ? `${found.label} (${found.code})` : code;
  }

  async function hydratePhotoUrls(fileIds = []) {
    const urls = {};
    await Promise.all(
      fileIds.map(async (fid) => {
        if (!fid) return;
        const cached = getCachedFileUrl(fid);
        urls[fid] = cached || (await getFileUrl(fid).catch(() => ''));
      })
    );
    return urls;
  }

  async function loadChecklistData({ detectRosterShift = false } = {}) {
    const host = container.querySelector('#cleaner-form-body');
    if (host) {
      host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat data lokasi &amp; laporan cleaner...</div>`;
    }

    try {
      const [allScheds, rosterDoc] = await Promise.all([
        getRoleShiftSchedules().catch(() => null),
        getRosterByDate(localState.date, 'cleaner').catch(() => null)
      ]);
      localState.shiftsCfg = getShiftsForRole('cleaner', allScheds);
      localState.scheduledShifts = getUserScheduledShifts(rosterDoc, currentUser.uid);

      if (detectRosterShift && localState.scheduledShifts.length > 0) {
        if (!options.shiftCode) {
          localState.shiftCode = localState.scheduledShifts[0];
        }
      }
      if (!localState.shiftsCfg.some((s) => s.code === localState.shiftCode)) {
        localState.shiftCode = localState.shiftsCfg[0]?.code || 'P';
      }

      const unit = getSelectedUnit();
      if (unit) {
        localState.unitId = unit.unitId;
        if (!localState.issueForm.unitId) localState.issueForm.unitId = unit.unitId;
      }

      const docId = getCleanerReportDocId(
        localState.unitId,
        localState.date,
        localState.shiftCode,
        currentUser.uid
      );
      const existing = await getCleanerReportById(docId);
      localState.existingReport = existing;
      localState.locations = buildLocationsDraftFromUnit(unit, existing);
      localState.suppliesStatus = existing?.supplies?.status || 'Cukup';
      localState.suppliesNeeded = existing?.supplies?.neededItems || '';
      localState.handoverNote = existing?.handoverNote || '';
      localState.zoneFilter = 'ALL';
      localState.statusFilter = 'ALL';
      if (!localState.expandedLocId && localState.locations.length > 0) {
        localState.expandedLocId = localState.locations[0].locationId;
      }

      const allPhotoIds = localState.locations.flatMap((l) => l.photoFileIds || []);
      if (allPhotoIds.length > 0) {
        await hydratePhotoUrls(allPhotoIds);
      }

      renderBody();
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal memuat form laporan cleaner.', 'error');
      renderBody();
    }
  }

  async function refreshActiveIssueWarning() {
    const { unitId, locationId } = localState.issueForm;
    if (!unitId || !locationId || locationId === '__OTHER__') {
      localState.issueForm.activeIssuesWarning = [];
      return;
    }
    localState.issueForm.activeIssuesWarning = await getActiveFacilityIssuesForLocation(
      unitId,
      locationId
    ).catch(() => []);
  }

  function renderShell() {
    container.innerHTML = `
      <div class="space-y-4">
        <div class="card p-3.5 sm:p-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <h2 class="text-base sm:text-lg font-bold text-slate-800">Input Laporan Cleaner</h2>
              <p class="text-xs text-slate-500 mt-0.5">
                Checklist kebersihan per sub-ruangan (location) &amp; pelaporan kerusakan fasilitas.
              </p>
            </div>
            <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
              <button
                type="button"
                data-cleaner-mode="checklist"
                class="cleaner-mode-tab whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold ${
                  localState.mode === 'checklist' ? 'btn-primary' : 'btn-secondary'
                }"
              >
                1. Checklist Kebersihan
              </button>
              <button
                type="button"
                data-cleaner-mode="issue"
                class="cleaner-mode-tab whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold ${
                  localState.mode === 'issue' ? 'btn-primary' : 'btn-secondary'
                }"
              >
                2. Lapor Kerusakan Fasilitas
              </button>
              <button
                type="button"
                id="btn-goto-cleaner-history"
                class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-2 px-3.5 rounded-lg text-xs font-semibold btn-secondary"
              >
                Riwayat &amp; Kinerja Saya →
              </button>
            </div>
          </div>
        </div>

        <div id="cleaner-form-body"></div>
      </div>
    `;

    container.querySelectorAll('.cleaner-mode-tab').forEach((btn) => {
      btn.addEventListener('click', async () => {
        localState.mode = btn.dataset.cleanerMode;
        if (localState.mode === 'issue') {
          if (!localState.issueForm.unitId) localState.issueForm.unitId = localState.unitId;
          await refreshActiveIssueWarning();
        }
        renderShell();
        renderBody();
      });
    });

    container.querySelector('#btn-goto-cleaner-history')?.addEventListener('click', () => {
      callbacks.onNavigate('cleaner_history');
    });
  }

  function renderBody() {
    const host = container.querySelector('#cleaner-form-body');
    if (!host) return;
    if (localState.mode === 'issue') {
      renderFacilityIssueForm(host);
    } else {
      renderChecklistForm(host);
    }
  }

  function renderChecklistForm(host) {
    const unit = getSelectedUnit();
    const isMappedByAdmin = Array.isArray(unit?.cleanerLocations) && unit.cleanerLocations.some((l) => l.active !== false);
    const isLocked = Boolean(localState.existingReport?.verification?.locked);
    const isRevision = localState.existingReport?.status === 'revision';
    const summary = computeCleanerReportSummary(localState.locations);

    const uniqueZones = [
      ...new Set(localState.locations.map((l) => l.zoneGroup).filter(Boolean))
    ];

    const visibleLocations = localState.locations.filter((loc) => {
      if (localState.zoneFilter !== 'ALL' && loc.zoneGroup !== localState.zoneFilter) return false;
      if (localState.statusFilter === 'pending' && loc.status !== 'pending') return false;
      if (localState.statusFilter === 'issue' && loc.status !== 'issue') return false;
      if (localState.statusFilter === 'clean' && loc.status !== 'clean') return false;
      return true;
    });

    const issueSummaryList = [];
    for (const loc of localState.locations) {
      for (const chk of loc.checks || []) {
        if (chk.status === 'issue') {
          issueSummaryList.push({
            locationId: loc.locationId,
            locationName: loc.locationName,
            checkLabel: chk.label,
            note: chk.note || ''
          });
        }
      }
    }

    host.innerHTML = `
      <div class="space-y-4">
        <!-- Identitas & Penugasan -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="text-xs font-bold uppercase tracking-wide text-slate-700">A. Informasi Tugas</span>
              ${getReportStatusBadge(localState.existingReport?.status)}
            </div>
            ${
              localState.scheduledShifts.length > 0
                ? `<span class="badge-green text-[11px]">Terjadwal Roster: ${escapeHtml(localState.scheduledShifts.join(', '))}</span>`
                : `<span class="badge-slate text-[11px]">Mode Input Langsung</span>`
            }
          </div>

          ${
            isRevision
              ? `<div class="rounded-xl bg-rose-50 border border-rose-300 p-3 text-xs text-rose-800">
                  <strong>Perlu Revisi dari ${escapeHtml(localState.existingReport?.verification?.verifiedByName || 'Supervisor')}:</strong>
                  ${escapeHtml(localState.existingReport?.verification?.note || 'Mohon periksa kembali hasil checklist lalu kirim ulang.')}
                </div>`
              : ''
          }

          ${
            isLocked
              ? `<div class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs text-teal-900">
                  <strong>Laporan sudah disetujui &amp; dikunci</strong> oleh <strong>${escapeHtml(localState.existingReport?.verification?.verifiedByName || 'Verifikator')}</strong>.
                  ${localState.existingReport?.verification?.note ? `<div class="mt-0.5">Catatan: ${escapeHtml(localState.existingReport.verification.note)}</div>` : ''}
                </div>`
              : ''
          }

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="label-field">Tanggal</label>
              <input id="cl-date" type="date" class="input-field" value="${escapeHtml(localState.date)}" />
            </div>
            <div>
              <label class="label-field">Shift</label>
              <select id="cl-shift" class="input-field">
                ${localState.shiftsCfg
                  .map(
                    (s) =>
                      `<option value="${escapeHtml(s.code)}" ${s.code === localState.shiftCode ? 'selected' : ''}>${escapeHtml(s.label)} (${escapeHtml(s.start)}–${escapeHtml(s.end)})</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div>
              <label class="label-field">Ruangan / Unit Tugas</label>
              <select id="cl-unit" class="input-field">
                ${prioritizedUnits
                  .map((u) => {
                    const locCnt = (u.cleanerLocations || []).filter((l) => l.active !== false).length;
                    const isAssigned = userUnitIds.includes(u.unitId);
                    return `<option value="${escapeHtml(u.unitId)}" ${u.unitId === localState.unitId ? 'selected' : ''}>${escapeHtml(u.name)}${isAssigned ? ' ★' : ''} (${locCnt} zona)</option>`;
                  })
                  .join('')}
              </select>
            </div>
          </div>

          ${
            !isMappedByAdmin
              ? `<div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-800">
                  Admin belum me-mapping sub-ruangan khusus untuk <strong>${escapeHtml(unit?.name || '-')}</strong>.
                  Menampilkan <strong>template zona standar</strong> agar Anda tetap bisa melapor. Admin dapat menyesuaikannya di <em>Master Ruangan → Zona Cleaner</em>.
                </div>`
              : ''
          }
        </div>

        <!-- Progress Bar & Filter Zona -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div class="text-sm font-bold text-slate-800">
                B. Checklist Kebersihan — ${escapeHtml(unit?.name || '-')}
              </div>
              <div class="text-xs text-slate-500 mt-0.5">
                Selesai dicek: <strong class="text-teal-700">${summary.checkedLocations} / ${summary.totalLocations} lokasi (${summary.completionPct}%)</strong>
                • Bersih: <strong class="text-emerald-700">${summary.cleanLocations}</strong>
                • Ada Temuan: <strong class="${summary.issueLocations > 0 ? 'text-rose-700' : 'text-slate-600'}">${summary.issueLocations}</strong>
              </div>
            </div>
            ${
              !isLocked
                ? `<button type="button" id="btn-mark-all-locations-ok" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs font-semibold text-emerald-800 border-emerald-300 bg-emerald-50/70">
                    ✓ Tandai Semua Lokasi Baik
                  </button>`
                : ''
            }
          </div>

          <div class="w-full h-2.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              class="h-full rounded-full transition-all duration-300 ${
                summary.completionPct === 100 ? 'bg-emerald-500' : 'bg-teal-600'
              }"
              style="width: ${summary.completionPct}%"
            ></div>
          </div>

          <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
            ${
              uniqueZones.length > 0
                ? [
                    `<button type="button" data-zone-filter="ALL" class="zone-filter-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
                      localState.zoneFilter === 'ALL' ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'
                    }">Semua Zona (${localState.locations.length})</button>`,
                    ...uniqueZones.map(
                      (z) =>
                        `<button type="button" data-zone-filter="${escapeHtml(z)}" class="zone-filter-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
                          localState.zoneFilter === z ? 'bg-teal-700 text-white' : 'bg-slate-100 text-slate-700'
                        }">${escapeHtml(z)}</button>`
                    )
                  ].join('')
                : ''
            }
            <button type="button" data-status-filter="ALL" class="status-filter-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
              localState.statusFilter === 'ALL' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-700'
            }">Semua Status</button>
            <button type="button" data-status-filter="pending" class="status-filter-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
              localState.statusFilter === 'pending' ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-700'
            }">Belum Dicek</button>
            <button type="button" data-status-filter="issue" class="status-filter-btn whitespace-nowrap shrink-0 touch-manipulation px-3 py-1.5 rounded-full text-xs font-semibold ${
              localState.statusFilter === 'issue' ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
            }">Ada Temuan (${summary.issueLocations})</button>
          </div>
        </div>

        <!-- Daftar Kartu Location -->
        <div class="space-y-3">
          ${
            visibleLocations.length === 0
              ? `<div class="card p-6 text-center text-sm text-slate-500">Tidak ada lokasi yang cocok dengan filter.</div>`
              : visibleLocations
                  .map((loc) => {
                    const isExpanded = localState.expandedLocId === loc.locationId;
                    const doneChecks = (loc.checks || []).filter((c) => c.status !== 'pending').length;
                    const totalChecks = (loc.checks || []).length;
                    const borderClass =
                      loc.status === 'issue'
                        ? 'border-rose-300 bg-rose-50/15'
                        : loc.status === 'clean'
                          ? 'border-emerald-300 bg-emerald-50/15'
                          : 'border-slate-200 bg-white';
                    const statusBadge =
                      loc.status === 'issue'
                        ? `<span class="badge-red text-[10px]">⚠ Ada Temuan</span>`
                        : loc.status === 'clean'
                          ? `<span class="badge-green text-[10px]">✓ Bersih</span>`
                          : `<span class="badge-yellow text-[10px]">Belum Selesai (${doneChecks}/${totalChecks})</span>`;
                    const typeMeta = CLEANER_LOCATION_TYPES.find((t) => t.id === loc.locationType);

                    return `
                      <div class="card border ${borderClass} overflow-hidden">
                        <div class="p-3.5 flex items-start justify-between gap-2 cursor-pointer loc-accordion-toggle touch-manipulation" data-loc-id="${escapeHtml(loc.locationId)}">
                          <div class="min-w-0 flex-1">
                            <div class="flex flex-wrap items-center gap-1.5">
                              <span class="text-sm font-bold text-slate-800">${escapeHtml(loc.locationName)}</span>
                              ${loc.zoneGroup ? `<span class="badge-slate text-[10px]">${escapeHtml(loc.zoneGroup)}</span>` : ''}
                              ${statusBadge}
                            </div>
                            <div class="text-[11px] text-slate-500 mt-0.5">
                              ${escapeHtml(typeMeta?.label || 'Area')} • ${doneChecks}/${totalChecks} parameter dicek
                              ${(loc.photoFileIds || []).length > 0 ? ` • 📷 ${loc.photoFileIds.length} foto` : ''}
                            </div>
                          </div>
                          <div class="flex items-center gap-1.5 shrink-0">
                            ${
                              !isLocked && loc.status !== 'clean'
                                ? `<button
                                    type="button"
                                    class="loc-quick-ok btn-secondary touch-manipulation text-[11px] px-2.5 py-1.5 text-emerald-800 border-emerald-300 bg-emerald-50"
                                    data-loc-id="${escapeHtml(loc.locationId)}"
                                  >Semua Baik ✓</button>`
                                : ''
                            }
                            <span class="text-slate-400 text-xs font-bold px-1">${isExpanded ? '▲' : '▼'}</span>
                          </div>
                        </div>

                        ${
                          isExpanded
                            ? `
                              <div class="border-t border-slate-200/80 p-3.5 bg-white space-y-3">
                                <div class="divide-y divide-slate-100">
                                  ${(loc.checks || [])
                                    .map((chk) => `
                                      <div class="py-2.5 first:pt-0 last:pb-0 space-y-2">
                                        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                          <div class="text-sm font-medium text-slate-800">
                                            ${escapeHtml(chk.label)}
                                          </div>
                                          <div class="grid grid-cols-2 sm:flex gap-2 shrink-0">
                                            <button
                                              type="button"
                                              class="chk-status-btn touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold border transition-colors ${
                                                chk.status === 'ok'
                                                  ? 'bg-emerald-600 text-white border-emerald-600'
                                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-emerald-50'
                                              }"
                                              data-loc-id="${escapeHtml(loc.locationId)}"
                                              data-chk-id="${escapeHtml(chk.id)}"
                                              data-status="ok"
                                              ${isLocked ? 'disabled' : ''}
                                            >✓ Baik / Bersih</button>
                                            <button
                                              type="button"
                                              class="chk-status-btn touch-manipulation py-2.5 sm:py-1.5 px-3.5 rounded-lg text-xs font-semibold border transition-colors ${
                                                chk.status === 'issue'
                                                  ? 'bg-rose-600 text-white border-rose-600'
                                                  : 'bg-white text-slate-700 border-slate-300 hover:bg-rose-50'
                                              }"
                                              data-loc-id="${escapeHtml(loc.locationId)}"
                                              data-chk-id="${escapeHtml(chk.id)}"
                                              data-status="issue"
                                              ${isLocked ? 'disabled' : ''}
                                            >⚠ Bermasalah</button>
                                          </div>
                                        </div>

                                        ${
                                          chk.status === 'issue'
                                            ? `
                                              <div class="bg-rose-50/70 border border-rose-200 rounded-xl p-2.5 space-y-2">
                                                <input
                                                  type="text"
                                                  class="chk-note-input input-field bg-white"
                                                  data-loc-id="${escapeHtml(loc.locationId)}"
                                                  data-chk-id="${escapeHtml(chk.id)}"
                                                  placeholder="Jelaskan kondisi bermasalah (cth: plafon rembes, lantai licin, bau pesing)..."
                                                  value="${escapeHtml(chk.note || '')}"
                                                  ${isLocked ? 'disabled' : ''}
                                                />
                                                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                                  <span class="text-[11px] text-rose-700">Jika ini kerusakan fisik/fasilitas, Anda bisa langsung laporkan ke IPSRS:</span>
                                                  <button
                                                    type="button"
                                                    class="btn-escalate-issue btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1 px-3 text-xs font-semibold text-rose-800 border-rose-300 bg-white"
                                                    data-loc-id="${escapeHtml(loc.locationId)}"
                                                    data-chk-id="${escapeHtml(chk.id)}"
                                                  >🔧 Buat Laporan Kerusakan Fasilitas →</button>
                                                </div>
                                              </div>
                                            `
                                            : ''
                                        }
                                      </div>
                                    `)
                                    .join('')}
                                </div>

                                <!-- Foto Bukti Lokasi -->
                                <div class="pt-2 border-t border-slate-100 space-y-2">
                                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <span class="text-xs font-semibold text-slate-700">
                                      Foto Bukti Lokasi (Opsional, maks. 4 foto)
                                    </span>
                                    ${
                                      !isLocked && (loc.photoFileIds || []).length < 4
                                        ? `<label class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 px-3 text-xs text-center cursor-pointer">
                                            ${localState.uploadingLocId === loc.locationId ? 'Mengunggah foto...' : '📷 Ambil / Pilih Foto'}
                                            <input
                                              type="file"
                                              accept="image/*"
                                              capture="environment"
                                              class="hidden loc-photo-input"
                                              data-loc-id="${escapeHtml(loc.locationId)}"
                                              ${localState.uploadingLocId === loc.locationId ? 'disabled' : ''}
                                            />
                                          </label>`
                                        : ''
                                    }
                                  </div>
                                  ${
                                    (loc.photoFileIds || []).length > 0
                                      ? `<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                          ${(loc.photoFileIds || [])
                                            .map((fid) => {
                                              const url = getCachedFileUrl(fid);
                                              return `
                                                <div class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-video">
                                                  ${
                                                    url
                                                      ? `<img src="${escapeHtml(url)}" alt="Foto bukti" class="w-full h-full object-cover" />`
                                                      : `<div class="w-full h-full flex items-center justify-center text-[11px] text-slate-400">Memuat foto...</div>`
                                                  }
                                                  ${
                                                    !isLocked
                                                      ? `<button
                                                          type="button"
                                                          class="loc-photo-del absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 text-xs font-bold shadow"
                                                          data-loc-id="${escapeHtml(loc.locationId)}"
                                                          data-file-id="${escapeHtml(fid)}"
                                                          title="Hapus foto"
                                                        >×</button>`
                                                      : ''
                                                  }
                                                </div>
                                              `;
                                            })
                                            .join('')}
                                        </div>`
                                      : ''
                                  }
                                </div>
                              </div>
                            `
                            : ''
                        }
                      </div>
                    `;
                  })
                  .join('')
          }
        </div>

        <!-- Ringkasan Temuan Otomatis -->
        ${
          issueSummaryList.length > 0
            ? `<div class="card p-4 border-rose-200 bg-rose-50/40 space-y-2">
                <div class="text-xs font-bold uppercase tracking-wide text-rose-800">
                  Ringkasan Temuan Bermasalah (${issueSummaryList.length})
                </div>
                <ul class="space-y-1 text-xs text-rose-900 list-disc pl-4">
                  ${issueSummaryList
                    .map(
                      (it) =>
                        `<li><strong>${escapeHtml(it.locationName)} — ${escapeHtml(it.checkLabel)}:</strong> ${escapeHtml(it.note || 'Belum ada keterangan')}</li>`
                    )
                    .join('')}
                </ul>
              </div>`
            : ''
        }

        <!-- C. Alat, Chemical & Handover -->
        <div class="card p-4 space-y-3">
          <div class="text-xs font-bold uppercase tracking-wide text-slate-700 border-b border-slate-100 pb-2">
            C. Status Alat, Chemical &amp; Catatan Handover
          </div>
          <div>
            <label class="label-field">Status Stok Alat &amp; Chemical</label>
            <div class="grid grid-cols-3 gap-2">
              ${['Cukup', 'Hampir Habis', 'Perlu Refill']
                .map(
                  (st) => `
                    <button
                      type="button"
                      class="supply-status-btn touch-manipulation py-2.5 px-2 rounded-lg text-xs font-semibold border text-center ${
                        localState.suppliesStatus === st
                          ? st === 'Cukup'
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-700 border-slate-300'
                      }"
                      data-status="${escapeHtml(st)}"
                      ${isLocked ? 'disabled' : ''}
                    >${escapeHtml(st)}</button>
                  `
                )
                .join('')}
            </div>
          </div>

          ${
            localState.suppliesStatus !== 'Cukup'
              ? `<div>
                  <label class="label-field">Rincian Alat / Chemical yang Dibutuhkan</label>
                  <input
                    id="cl-supplies-needed"
                    type="text"
                    class="input-field"
                    placeholder="Contoh: Plastik kuning, sabun cuci tangan, tisu toilet, disinfektan"
                    value="${escapeHtml(localState.suppliesNeeded)}"
                    ${isLocked ? 'disabled' : ''}
                  />
                </div>`
              : ''
          }

          <div>
            <label class="label-field">Catatan Handover Shift Berikutnya (Opsional)</label>
            <textarea
              id="cl-handover-note"
              rows="2"
              class="input-field"
              placeholder="Catatan kebersihan untuk shift berikutnya (jangan cantumkan nama/RM pasien)..."
              ${isLocked ? 'disabled' : ''}
            >${escapeHtml(localState.handoverNote)}</textarea>
          </div>

          ${
            !isLocked
              ? `<div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    id="btn-save-cleaner-draft"
                    class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold"
                    ${localState.saving ? 'disabled' : ''}
                  >Simpan Draft</button>
                  <button
                    type="button"
                    id="btn-submit-cleaner-report"
                    class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-6 text-sm font-semibold"
                    ${localState.saving ? 'disabled' : ''}
                  >${localState.saving ? 'Menyimpan...' : 'Kirim Laporan Kebersihan'}</button>
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    bindChecklistEvents(host, unit, isLocked);
  }

  function bindChecklistEvents(host, unit, isLocked) {
    host.querySelector('#cl-date')?.addEventListener('change', (e) => {
      localState.date = e.target.value || getTodayISO();
      localState.expandedLocId = '';
      loadChecklistData({ detectRosterShift: true });
    });

    host.querySelector('#cl-shift')?.addEventListener('change', (e) => {
      localState.shiftCode = e.target.value;
      localState.expandedLocId = '';
      loadChecklistData({ detectRosterShift: false });
    });

    host.querySelector('#cl-unit')?.addEventListener('change', (e) => {
      localState.unitId = e.target.value;
      localState.expandedLocId = '';
      loadChecklistData({ detectRosterShift: false });
    });

    host.querySelectorAll('.zone-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.zoneFilter = btn.dataset.zoneFilter;
        renderBody();
      });
    });

    host.querySelectorAll('.status-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.statusFilter = btn.dataset.statusFilter;
        renderBody();
      });
    });

    host.querySelectorAll('.loc-accordion-toggle').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.loc-quick-ok')) return;
        const locId = el.dataset.locId;
        localState.expandedLocId = localState.expandedLocId === locId ? '' : locId;
        renderBody();
      });
    });

    if (isLocked) return;

    host.querySelector('#btn-mark-all-locations-ok')?.addEventListener('click', () => {
      const nowIso = new Date().toISOString();
      localState.locations.forEach((loc) => {
        loc.checks.forEach((c) => {
          if (c.status === 'pending') c.status = 'ok';
        });
        const hasIssue = loc.checks.some((c) => c.status === 'issue');
        loc.status = hasIssue ? 'issue' : 'clean';
        loc.checkedAt = loc.checkedAt || nowIso;
      });
      callbacks.onToast('Semua parameter yang belum dicek ditandai Baik.', 'success');
      renderBody();
    });

    host.querySelectorAll('.loc-quick-ok').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const loc = localState.locations.find((l) => l.locationId === btn.dataset.locId);
        if (!loc) return;
        loc.checks.forEach((c) => {
          c.status = 'ok';
          c.note = '';
        });
        loc.status = 'clean';
        loc.checkedAt = new Date().toISOString();
        renderBody();
      });
    });

    host.querySelectorAll('.chk-status-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loc = localState.locations.find((l) => l.locationId === btn.dataset.locId);
        const chk = loc?.checks?.find((c) => c.id === btn.dataset.chkId);
        if (!loc || !chk) return;
        chk.status = btn.dataset.status;
        if (chk.status === 'ok') chk.note = '';
        const hasIssue = loc.checks.some((c) => c.status === 'issue');
        const allDone = loc.checks.every((c) => c.status !== 'pending');
        loc.status = hasIssue ? 'issue' : allDone ? 'clean' : 'pending';
        if (allDone) loc.checkedAt = new Date().toISOString();
        renderBody();
      });
    });

    host.querySelectorAll('.chk-note-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const loc = localState.locations.find((l) => l.locationId === inp.dataset.locId);
        const chk = loc?.checks?.find((c) => c.id === inp.dataset.chkId);
        if (chk) chk.note = inp.value;
      });
    });

    host.querySelectorAll('.btn-escalate-issue').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const loc = localState.locations.find((l) => l.locationId === btn.dataset.locId);
        const chk = loc?.checks?.find((c) => c.id === btn.dataset.chkId);
        if (!loc || !chk) return;
        localState.issueForm.unitId = localState.unitId;
        localState.issueForm.locationId = loc.locationId;
        localState.issueForm.customLocationName = '';
        localState.issueForm.spotDetail = chk.label;
        localState.issueForm.description = chk.note || `${chk.label} bermasalah di ${loc.locationName}`;
        localState.issueForm.photoFileIds = [...(loc.photoFileIds || [])].slice(0, 3);
        localState.issueForm.sourceReportId = getCleanerReportDocId(
          localState.unitId,
          localState.date,
          localState.shiftCode,
          currentUser.uid
        );
        localState.mode = 'issue';
        await refreshActiveIssueWarning();
        renderShell();
        renderBody();
      });
    });

    host.querySelectorAll('.loc-photo-input').forEach((inp) => {
      inp.addEventListener('change', async () => {
        const file = inp.files?.[0];
        const loc = localState.locations.find((l) => l.locationId === inp.dataset.locId);
        if (!file || !loc) return;
        localState.uploadingLocId = loc.locationId;
        renderBody();
        try {
          const uploaded = await uploadFile(
            file,
            {
              module: 'cleaner_report',
              unitId: localState.unitId,
              date: localState.date,
              entityId: loc.locationId
            },
            currentUser
          );
          loc.photoFileIds = [...(loc.photoFileIds || []), uploaded.fileId].slice(0, 4);
          callbacks.onToast('Foto bukti berhasil diunggah.', 'success');
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
        } finally {
          localState.uploadingLocId = '';
          renderBody();
        }
      });
    });

    host.querySelectorAll('.loc-photo-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        const loc = localState.locations.find((l) => l.locationId === btn.dataset.locId);
        if (!loc) return;
        loc.photoFileIds = (loc.photoFileIds || []).filter((id) => id !== btn.dataset.fileId);
        renderBody();
      });
    });

    host.querySelectorAll('.supply-status-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        localState.suppliesStatus = btn.dataset.status;
        if (localState.suppliesStatus === 'Cukup') localState.suppliesNeeded = '';
        renderBody();
      });
    });

    host.querySelector('#cl-supplies-needed')?.addEventListener('input', (e) => {
      localState.suppliesNeeded = e.target.value;
    });

    host.querySelector('#cl-handover-note')?.addEventListener('input', (e) => {
      localState.handoverNote = e.target.value;
    });

    async function handleSave(targetStatus) {
      const summary = computeCleanerReportSummary(localState.locations);
      if (targetStatus === 'submitted' && summary.checkedLocations === 0) {
        callbacks.onToast('Minimal selesaikan checklist pada 1 lokasi sebelum mengirim laporan.', 'error');
        return;
      }
      if (targetStatus === 'submitted' && summary.checkedLocations < summary.totalLocations) {
        const ok = await confirmDialog({
          title: 'Belum Semua Lokasi Dicek',
          text: `Baru ${summary.checkedLocations} dari ${summary.totalLocations} lokasi yang selesai dicek. Tetap kirim laporan sekarang?`,
          confirmText: 'Ya, Kirim Laporan',
          cancelText: 'Lengkapi Dulu'
        });
        if (!ok) return;
      }

      localState.saving = true;
      renderBody();
      try {
        const saved = await saveCleanerReport(
          {
            date: localState.date,
            shiftCode: localState.shiftCode,
            shiftLabel: getShiftLabel(localState.shiftCode),
            unitId: localState.unitId,
            unitName: unit?.name || localState.unitId,
            zoneGroup: localState.zoneFilter,
            locations: localState.locations,
            supplies: {
              status: localState.suppliesStatus,
              neededItems: localState.suppliesNeeded
            },
            handoverNote: localState.handoverNote,
            status: targetStatus
          },
          currentUser
        );
        localState.existingReport = saved;
        await recordAuditLog(
          {
            action: targetStatus === 'submitted' ? 'SUBMIT_CLEANER_REPORT' : 'SAVE_CLEANER_DRAFT',
            target: saved.reportId,
            detail: `${saved.unitName} | ${saved.date} Shift ${saved.shiftCode} (${saved.summary.completionPct}%)`
          },
          currentUser
        );
        callbacks.onToast(
          targetStatus === 'submitted'
            ? 'Laporan kebersihan berhasil dikirim untuk verifikasi.'
            : 'Draft laporan kebersihan tersimpan.',
          'success'
        );
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan laporan kebersihan.', 'error');
      } finally {
        localState.saving = false;
        renderBody();
      }
    }

    host.querySelector('#btn-save-cleaner-draft')?.addEventListener('click', () => handleSave('draft'));
    host.querySelector('#btn-submit-cleaner-report')?.addEventListener('click', () => handleSave('submitted'));
  }

  function renderFacilityIssueForm(host) {
    const f = localState.issueForm;
    const selectedUnit = getSelectedUnit(f.unitId);
    const mappedLocs = Array.isArray(selectedUnit?.cleanerLocations)
      ? selectedUnit.cleanerLocations.filter((l) => l.active !== false)
      : [];
    const locOptions =
      mappedLocs.length > 0
        ? mappedLocs
        : buildTemplateCleanerLocations(selectedUnit?.unitId || 'unit');

    if (!f.locationId && locOptions.length > 0) {
      f.locationId = locOptions[0].locationId;
    }

    host.innerHTML = `
      <form id="facility-issue-form" class="card p-4 space-y-4">
        <div class="border-b border-slate-100 pb-2.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="badge-red text-[11px]">🔧 Laporan Kerusakan Fasilitas</span>
            <span class="text-xs text-slate-500">${escapeHtml(formatDateID(localState.date))} • Shift ${escapeHtml(localState.shiftCode)}</span>
          </div>
          <p class="text-xs text-slate-600 mt-1">
            Laporkan kerusakan fisik/fasilitas (keran bocor, plafon rembes, lampu mati, kunci rusak, dll.) beserta lokasi jelasnya agar segera ditindaklanjuti Supervisor &amp; IPSRS.
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="label-field">Ruangan / Unit</label>
            <select id="fi-unit" class="input-field">
              ${prioritizedUnits
                .map(
                  (u) =>
                    `<option value="${escapeHtml(u.unitId)}" ${u.unitId === f.unitId ? 'selected' : ''}>${escapeHtml(u.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Lokasi / Sub-Ruangan</label>
            <select id="fi-location" class="input-field">
              ${locOptions
                .map(
                  (l) =>
                    `<option value="${escapeHtml(l.locationId)}" ${l.locationId === f.locationId ? 'selected' : ''}>${escapeHtml(l.name)}${l.zoneGroup ? ` (${escapeHtml(l.zoneGroup)})` : ''}</option>`
                )
                .join('')}
              <option value="__OTHER__" ${f.locationId === '__OTHER__' ? 'selected' : ''}>+ Lokasi Lainnya (Tulis Manual)</option>
            </select>
          </div>
        </div>

        ${
          f.locationId === '__OTHER__'
            ? `<div>
                <label class="label-field">Nama Lokasi Lainnya</label>
                <input
                  id="fi-custom-loc"
                  type="text"
                  required
                  class="input-field"
                  placeholder="Contoh: Tangga Darurat Lt.2 / Area Parkir IGD"
                  value="${escapeHtml(f.customLocationName)}"
                />
              </div>`
            : ''
        }

        ${
          f.activeIssuesWarning.length > 0
            ? `<div class="rounded-xl bg-amber-50 border border-amber-300 p-3 space-y-1.5 text-xs text-amber-900">
                <div class="font-bold">⚠ Sudah ada ${f.activeIssuesWarning.length} laporan kerusakan aktif di lokasi ini:</div>
                <ul class="list-disc pl-4 space-y-0.5">
                  ${f.activeIssuesWarning
                    .slice(0, 3)
                    .map((it) => {
                      const st = getFacilityIssueStatusMeta(it.status);
                      return `<li><strong>${escapeHtml(it.category)}</strong> (${escapeHtml(st.label)}): ${escapeHtml(it.description)}</li>`;
                    })
                    .join('')}
                </ul>
                <div class="text-[11px] text-amber-800">Pastikan kerusakan yang akan Anda laporkan berbeda agar tidak terjadi laporan ganda.</div>
              </div>`
            : ''
        }

        <div>
          <label class="label-field">Titik Spesifik Kerusakan (Opsional)</label>
          <input
            id="fi-spot"
            type="text"
            class="input-field"
            placeholder="Contoh: Wastafel sebelah kiri, Pintu bilik 2, Lampu sudut utara"
            value="${escapeHtml(f.spotDetail)}"
          />
        </div>

        <div>
          <label class="label-field">Kategori Kerusakan</label>
          <div class="flex flex-wrap gap-1.5">
            ${FACILITY_ISSUE_CATEGORIES.map(
              (cat) => `
                <button
                  type="button"
                  class="fi-cat-btn touch-manipulation py-2 px-3 rounded-lg text-xs font-semibold border ${
                    f.category === cat
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }"
                  data-cat="${escapeHtml(cat)}"
                >${escapeHtml(cat)}</button>
              `
            ).join('')}
          </div>
        </div>

        <div>
          <label class="label-field">Tingkat Urgensi</label>
          <div class="grid grid-cols-3 gap-2">
            ${FACILITY_ISSUE_URGENCIES.map(
              (u) => `
                <button
                  type="button"
                  class="fi-urg-btn touch-manipulation py-2.5 px-2 rounded-lg text-xs font-semibold border text-center ${
                    f.urgency === u.id
                      ? u.id === 'Darurat'
                        ? 'bg-rose-600 text-white border-rose-600'
                        : u.id === 'Sedang'
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-300'
                  }"
                  data-urg="${escapeHtml(u.id)}"
                >${escapeHtml(u.label)}</button>
              `
            ).join('')}
          </div>
        </div>

        <div>
          <label class="label-field">Deskripsi Kerusakan</label>
          <textarea
            id="fi-desc"
            rows="3"
            required
            class="input-field"
            placeholder="Jelaskan kerusakan secara singkat & jelas (dilarang mencantumkan nama/RM pasien)..."
          >${escapeHtml(f.description)}</textarea>
        </div>

        <div class="space-y-2">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <label class="label-field mb-0">Foto Bukti Kerusakan (Opsional, maks. 3 foto)</label>
            ${
              f.photoFileIds.length < 3
                ? `<label class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs text-center cursor-pointer">
                    ${f.uploading ? 'Mengunggah foto...' : '📷 Ambil / Pilih Foto Kerusakan'}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      class="hidden"
                      id="fi-photo-input"
                      ${f.uploading ? 'disabled' : ''}
                    />
                  </label>`
                : ''
            }
          </div>
          ${
            f.photoFileIds.length > 0
              ? `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  ${f.photoFileIds
                    .map((fid) => {
                      const url = getCachedFileUrl(fid);
                      return `
                        <div class="relative rounded-lg overflow-hidden border border-slate-200 bg-slate-100 aspect-video">
                          ${
                            url
                              ? `<img src="${escapeHtml(url)}" alt="Foto kerusakan" class="w-full h-full object-cover" />`
                              : `<div class="w-full h-full flex items-center justify-center text-[11px] text-slate-400">Memuat foto...</div>`
                          }
                          <button
                            type="button"
                            class="fi-photo-del absolute top-1 right-1 bg-rose-600 text-white rounded-full w-6 h-6 text-xs font-bold shadow"
                            data-file-id="${escapeHtml(fid)}"
                          >×</button>
                        </div>
                      `;
                    })
                    .join('')}
                </div>`
              : ''
          }
        </div>

        <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            id="btn-fi-reset"
            class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-4 text-sm"
          >Bersihkan Form</button>
          <button
            type="submit"
            class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-6 text-sm font-semibold"
            ${f.submitting ? 'disabled' : ''}
          >${f.submitting ? 'Mengirim...' : 'Kirim Laporan Kerusakan'}</button>
        </div>
      </form>
    `;

    host.querySelector('#fi-unit')?.addEventListener('change', async (e) => {
      f.unitId = e.target.value;
      const u = getSelectedUnit(f.unitId);
      const locs =
        Array.isArray(u?.cleanerLocations) && u.cleanerLocations.some((l) => l.active !== false)
          ? u.cleanerLocations.filter((l) => l.active !== false)
          : buildTemplateCleanerLocations(u?.unitId || 'unit');
      f.locationId = locs[0]?.locationId || '__OTHER__';
      await refreshActiveIssueWarning();
      renderBody();
    });

    host.querySelector('#fi-location')?.addEventListener('change', async (e) => {
      f.locationId = e.target.value;
      await refreshActiveIssueWarning();
      renderBody();
    });

    host.querySelector('#fi-custom-loc')?.addEventListener('input', (e) => {
      f.customLocationName = e.target.value;
    });
    host.querySelector('#fi-spot')?.addEventListener('input', (e) => {
      f.spotDetail = e.target.value;
    });
    host.querySelector('#fi-desc')?.addEventListener('input', (e) => {
      f.description = e.target.value;
    });

    host.querySelectorAll('.fi-cat-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        f.category = btn.dataset.cat;
        renderBody();
      });
    });

    host.querySelectorAll('.fi-urg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        f.urgency = btn.dataset.urg;
        renderBody();
      });
    });

    host.querySelector('#fi-photo-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      f.uploading = true;
      renderBody();
      try {
        const uploaded = await uploadFile(
          file,
          {
            module: 'facility_issue',
            unitId: f.unitId,
            date: localState.date,
            entityId: f.locationId
          },
          currentUser
        );
        f.photoFileIds = [...f.photoFileIds, uploaded.fileId].slice(0, 3);
        callbacks.onToast('Foto kerusakan berhasil diunggah.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
      } finally {
        f.uploading = false;
        renderBody();
      }
    });

    host.querySelectorAll('.fi-photo-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        f.photoFileIds = f.photoFileIds.filter((id) => id !== btn.dataset.fileId);
        renderBody();
      });
    });

    host.querySelector('#btn-fi-reset')?.addEventListener('click', () => {
      f.spotDetail = '';
      f.description = '';
      f.photoFileIds = [];
      f.sourceReportId = null;
      renderBody();
    });

    host.querySelector('#facility-issue-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const matchedLoc = locOptions.find((l) => l.locationId === f.locationId);
      const locationName =
        f.locationId === '__OTHER__'
          ? f.customLocationName.trim()
          : matchedLoc?.name || '';
      if (!locationName) {
        callbacks.onToast('Lokasi kerusakan wajib diisi.', 'error');
        return;
      }
      if (!f.description.trim()) {
        callbacks.onToast('Deskripsi kerusakan wajib diisi.', 'error');
        return;
      }
      f.submitting = true;
      renderBody();
      try {
        const created = await createFacilityIssue(
          {
            date: localState.date,
            shiftCode: localState.shiftCode,
            unitId: f.unitId,
            unitName: selectedUnit?.name || f.unitId,
            locationId: f.locationId === '__OTHER__' ? '' : f.locationId,
            locationName,
            spotDetail: f.spotDetail,
            category: f.category,
            urgency: f.urgency,
            description: f.description,
            photoFileIds: f.photoFileIds,
            sourceReportId: f.sourceReportId
          },
          currentUser
        );
        await recordAuditLog(
          {
            action: 'CREATE_FACILITY_ISSUE',
            target: created.issueId,
            detail: `${created.unitName} - ${created.locationName} (${created.category} / ${created.urgency})`
          },
          currentUser
        );
        f.spotDetail = '';
        f.description = '';
        f.photoFileIds = [];
        f.sourceReportId = null;
        await refreshActiveIssueWarning();
        callbacks.onToast('Laporan kerusakan fasilitas berhasil dikirim.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengirim laporan kerusakan.', 'error');
      } finally {
        f.submitting = false;
        renderBody();
      }
    });
  }

  renderShell();
  loadChecklistData({ detectRosterShift: true });
}
