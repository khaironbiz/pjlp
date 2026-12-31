import { renderGroupedUnitOptions } from '../data/defaultUnits.js';
import Swal from 'sweetalert2';
import {
  computePlanMetrics,
  getRoleExtraFields,
  queryDailyActivityPlans,
  verifyDailyActivityPlan
} from '../services/activityService.js';
import { recordAuditLog } from '../services/adminService.js';
import { ROSTER_ROLES } from '../services/roleService.js';
import {
  canAccessSupervisorReport,
  canBulkLockReports,
  canDeleteReport,
  canEditReport,
  canLockReport,
  canViewAllSupervisors,
  isFullAccessRole,
  userHasAnyRole
} from '../services/authService.js';
import {
  bulkLockReports,
  deleteShiftReport,
  queryShiftReports,
  setReportLockStatus
} from '../services/reportService.js';
import { getMonthlyRosters } from '../services/rosterService.js';
import { confirmDialog } from '../utils/dialog.js';
import { downloadDailyPlansCsv, downloadReportsListCsv } from '../utils/exporters.js';
import {
  MONTH_NAMES_ID,
  SHIFT_OPTIONS,
  escapeHtml,
  formatDateID,
  formatPct,
  getShiftLabel
} from '../utils/format.js';
import { computeReportMetrics } from '../utils/kpi.js';
import { createEmptyReport } from './formView.js';
import { renderCleanerHistoryView } from './cleanerHistoryView.js';
import { renderReportView } from './reportView.js';

export function renderHistoryView(container, state, callbacks) {
  const { currentUser, units, users = [] } = state;
  const fullAccess = isFullAccessRole(currentUser.role);
  const canSeeAllSupervisors = canViewAllSupervisors(currentUser);
  const allowedUnits = fullAccess
    ? units
    : units.filter((u) => (currentUser.units || []).includes(u.unitId));
  const unitsById = Object.fromEntries(units.map((u) => [u.unitId, u]));

  let activeSubTab = ['reports', 'assignments', 'pjlp_activities', 'cleaner_monitoring', 'annual'].includes(state.historySubTab)
    ? state.historySubTab
    : 'reports'; // 'reports' | 'assignments' | 'pjlp_activities' | 'cleaner_monitoring' | 'annual'
  let allLoadedReports = [];
  let filteredReports = [];

  const filter = {
    unitId: 'ALL',
    shiftCode: 'ALL',
    findingStatus: 'ALL',
    dateFrom: '',
    dateTo: ''
  };

  const now = new Date();
  const assignFilter = {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    supervisorUid: canSeeAllSupervisors ? 'ALL' : currentUser.uid,
    status: 'ALL' // 'ALL' | 'DONE' | 'PENDING'
  };

  // ==================== SUB-TAB 1: RIWAYAT LAPORAN ====================
  function applyClientFilters(host) {
    filteredReports = allLoadedReports.filter((r) => {
      if (filter.unitId !== 'ALL' && r.unitId !== filter.unitId) return false;
      if (filter.shiftCode !== 'ALL' && r.shiftCode !== filter.shiftCode) return false;
      if (filter.dateFrom && r.date < filter.dateFrom) return false;
      if (filter.dateTo && r.date > filter.dateTo) return false;
      const m = computeReportMetrics(r);
      if (filter.findingStatus === 'OPEN' && m.openFindings === 0) return false;
      if (filter.findingStatus === 'CLOSED' && m.openFindings > 0) return false;
      return true;
    });
    renderReportsTable(host);
  }

  function renderReportsTable(host) {
    const tbody = host.querySelector('#history-tbody');
    const countEl = host.querySelector('#history-count');
    if (countEl) countEl.textContent = `${filteredReports.length} laporan`;
    if (!tbody) return;

    if (filteredReports.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="py-8 text-center text-sm text-slate-500">
            Tidak ada data laporan yang sesuai filter.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filteredReports
      .map((r) => {
        const m = computeReportMetrics(r);
        const locked = Boolean(r.validation?.locked);
        const editable = canEditReport(currentUser, r);
        const lockable = canLockReport(currentUser, r);
        const deletable = canDeleteReport(currentUser);

        return `
          <tr class="border-b border-slate-100 hover:bg-slate-50/70">
            <td class="py-2.5 px-2 whitespace-nowrap font-medium text-slate-800">${formatDateID(r.date)}</td>
            <td class="py-2.5 px-2 whitespace-nowrap">${escapeHtml(r.shift)}</td>
            <td class="py-2.5 px-2 font-semibold text-teal-800">${escapeHtml(r.unit || r.unitId)}</td>
            <td class="py-2.5 px-2">${escapeHtml(r.supervisor?.name || '-')}</td>
            <td class="py-2.5 px-2 text-center text-xs">
              <div>Rapi: <strong>${formatPct(m.pctRapi)}</strong></div>
              <div>Lkp: <strong>${formatPct(m.pctLengkap)}</strong> | Brf: <strong>${formatPct(m.pctBriefing)}</strong></div>
            </td>
            <td class="py-2.5 px-2 text-center">
              <span class="${m.openFindings > 0 ? 'badge-red' : 'badge-green'}">
                ${m.openFindings > 0 ? `${m.openFindings} Terbuka` : `${m.totalFindings} Selesai`}
              </span>
            </td>
            <td class="py-2.5 px-2 text-center">
              <span class="${locked ? 'badge-green' : 'badge-yellow'}">
                ${locked ? 'Disetujui / Kunci' : 'Terbuka'}
              </span>
            </td>
            <td class="py-2.5 px-2 text-right whitespace-nowrap space-x-1">
              ${
                canAccessSupervisorReport(currentUser)
                  ? `<button type="button" class="btn-secondary text-xs px-2.5 py-1 act-load" data-id="${escapeHtml(r.id)}">
                      ${editable ? 'Muat / Edit' : 'Lihat'}
                    </button>
                    <button type="button" class="btn-secondary text-xs px-2.5 py-1 act-preview" data-id="${escapeHtml(r.id)}">
                      Cetak
                    </button>`
                  : ''
              }
              ${
                lockable
                  ? `<button type="button" class="btn-secondary text-xs px-2.5 py-1 act-lock" data-id="${escapeHtml(r.id)}" data-locked="${locked}">
                      ${locked ? 'Buka Kunci' : 'Setujui / Kunci'}
                    </button>`
                  : ''
              }
              ${
                deletable
                  ? `<button type="button" class="btn-danger text-xs px-2.5 py-1 act-delete" data-id="${escapeHtml(r.id)}">
                      Hapus
                    </button>`
                  : ''
              }
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.act-load').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = filteredReports.find((r) => r.id === btn.dataset.id);
        if (rep) callbacks.onLoadReport(rep, 'form');
      });
    });

    tbody.querySelectorAll('.act-preview').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = filteredReports.find((r) => r.id === btn.dataset.id);
        if (rep) callbacks.onLoadReport(rep, 'preview');
      });
    });

    tbody.querySelectorAll('.act-lock').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.id;
        const currentlyLocked = btn.dataset.locked === 'true';
        const nextLocked = !currentlyLocked;
        try {
          await setReportLockStatus(id, nextLocked, currentUser);
          await recordAuditLog(
            {
              action: nextLocked ? 'LOCK_REPORT' : 'UNLOCK_REPORT',
              target: id
            },
            currentUser
          );
          callbacks.onToast(
            nextLocked ? 'Laporan disetujui dan dikunci.' : 'Kunci laporan dibuka kembali.',
            'success'
          );
          await reloadReports(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status kunci.', 'error');
        }
      });
    });

    tbody.querySelectorAll('.act-delete').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const okDelete = await confirmDialog({
          title: 'Hapus Laporan?',
          text: 'Hapus laporan ini secara permanen?',
          confirmText: 'Ya, Hapus',
          icon: 'warning',
          danger: true
        });
        if (!okDelete) return;
        try {
          await deleteShiftReport(btn.dataset.id);
          await recordAuditLog(
            { action: 'DELETE_REPORT', target: btn.dataset.id },
            currentUser
          );
          callbacks.onToast('Laporan berhasil dihapus.', 'success');
          await reloadReports(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus laporan.', 'error');
        }
      });
    });
  }

  async function reloadReports(host) {
    const tbody = host.querySelector('#history-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-sm text-slate-500">Memuat laporan...</td></tr>`;
    }
    try {
      allLoadedReports = await queryShiftReports({ unitId: 'ALL' }, currentUser);
      applyClientFilters(host);
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-sm text-rose-600">${escapeHtml(err?.message || 'Gagal memuat laporan.')}</td></tr>`;
      }
    }
  }

  function renderReportsTab(host) {
    host.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label class="label-field">Ruangan</label>
            <select id="hist-unit" class="input-field">
              <option value="ALL">Semua Ruangan Akses</option>
              ${renderGroupedUnitOptions(allowedUnits, (u) => `<option value="${escapeHtml(u.unitId)}" ${filter.unitId === u.unitId ? 'selected' : ''}>${escapeHtml(u.name)}</option>`)}
            </select>
          </div>
          <div>
            <label class="label-field">Shift</label>
            <select id="hist-shift" class="input-field">
              <option value="ALL">Semua Shift</option>
              ${SHIFT_OPTIONS.map((s) => `<option value="${s.code}" ${filter.shiftCode === s.code ? 'selected' : ''}>${s.label}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Dari Tanggal</label>
            <input id="hist-from" type="date" class="input-field" value="${escapeHtml(filter.dateFrom)}" />
          </div>
          <div>
            <label class="label-field">Sampai Tanggal</label>
            <input id="hist-to" type="date" class="input-field" value="${escapeHtml(filter.dateTo)}" />
          </div>
          <div>
            <label class="label-field">Status Temuan</label>
            <select id="hist-finding" class="input-field">
              <option value="ALL" ${filter.findingStatus === 'ALL' ? 'selected' : ''}>Semua</option>
              <option value="OPEN" ${filter.findingStatus === 'OPEN' ? 'selected' : ''}>Ada Temuan Terbuka</option>
              <option value="CLOSED" ${filter.findingStatus === 'CLOSED' ? 'selected' : ''}>Selesai / Nihil</option>
            </select>
          </div>
        </div>

        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <h2 class="text-base font-bold text-slate-800">Daftar Laporan</h2>
              <span id="history-count" class="badge-slate">0 laporan</span>
            </div>
            <div class="flex flex-wrap gap-2">
              ${
                canBulkLockReports(currentUser)
                  ? `<button type="button" id="hist-bulk-lock" class="btn-primary text-xs">Kunci Semua (Sesuai Filter)</button>`
                  : ''
              }
              <button type="button" id="hist-export-csv" class="btn-secondary text-xs">Ekspor Semua ke CSV</button>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs sm:text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Tanggal</th>
                  <th class="py-2 px-2 text-left">Shift</th>
                  <th class="py-2 px-2 text-left">Ruangan</th>
                  <th class="py-2 px-2 text-left">Supervisor</th>
                  <th class="py-2 px-2 text-center">Ringkasan KPI</th>
                  <th class="py-2 px-2 text-center">Temuan</th>
                  <th class="py-2 px-2 text-center">Status</th>
                  <th class="py-2 px-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody id="history-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    host.querySelector('#hist-unit').addEventListener('change', (e) => {
      filter.unitId = e.target.value;
      applyClientFilters(host);
    });
    host.querySelector('#hist-shift').addEventListener('change', (e) => {
      filter.shiftCode = e.target.value;
      applyClientFilters(host);
    });
    host.querySelector('#hist-from').addEventListener('input', (e) => {
      filter.dateFrom = e.target.value;
      applyClientFilters(host);
    });
    host.querySelector('#hist-to').addEventListener('input', (e) => {
      filter.dateTo = e.target.value;
      applyClientFilters(host);
    });
    host.querySelector('#hist-finding').addEventListener('change', (e) => {
      filter.findingStatus = e.target.value;
      applyClientFilters(host);
    });

    host.querySelector('#hist-bulk-lock')?.addEventListener('click', async (e) => {
      const unlockedIds = filteredReports
        .filter((r) => !r.validation?.locked && canLockReport(currentUser, r))
        .map((r) => r.id);
      if (unlockedIds.length === 0) {
        callbacks.onToast('Semua laporan pada filter ini sudah terkunci.', 'warning');
        return;
      }
      const okBulkLock = await confirmDialog({
        title: 'Kunci Semua Laporan?',
        text: `Setujui dan kunci ${unlockedIds.length} laporan yang belum terkunci pada filter saat ini?`,
        confirmText: `Ya, Kunci (${unlockedIds.length})`,
        icon: 'question'
      });
      if (!okBulkLock) {
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Mengunci...';
      try {
        const total = await bulkLockReports(unlockedIds, true, currentUser);
        await recordAuditLog(
          { action: 'BULK_LOCK_REPORTS', target: `${total} laporan`, detail: `Unit: ${filter.unitId}, ${filter.dateFrom || '*'} s/d ${filter.dateTo || '*'}` },
          currentUser
        );
        callbacks.onToast(`${total} laporan berhasil disetujui & dikunci.`, 'success');
        await reloadReports(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengunci laporan massal.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Kunci Semua (Sesuai Filter)';
      }
    });

    host.querySelector('#hist-export-csv').addEventListener('click', () => {
      downloadReportsListCsv(filteredReports, 'riwayat-laporan-shift.csv');
      callbacks.onToast('Riwayat berhasil diekspor ke CSV.', 'success');
    });

    reloadReports(host);
  }

  // ==================== SUB-TAB 2: RIWAYAT PENUGASAN USER ====================
  async function renderAssignmentsTab(host) {
    const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];
    const supervisors = users
      .filter((u) => userHasAnyRole(u, ['supervisor']))
      .sort((a, b) =>
        String(a.displayName || a.username || '').localeCompare(
          String(b.displayName || b.username || ''),
          'id'
        )
      );

    host.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
          <div>
            <label class="label-field">Bulan</label>
            <select id="asg-month" class="input-field">
              ${MONTH_NAMES_ID.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === assignFilter.month ? 'selected' : ''}>${name}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Tahun</label>
            <select id="asg-year" class="input-field">
              ${years.map((y) => `<option value="${y}" ${y === assignFilter.year ? 'selected' : ''}>${y}</option>`).join('')}
            </select>
          </div>
          ${
            canSeeAllSupervisors
              ? `<div>
                  <label class="label-field">Supervisor</label>
                  <select id="asg-spv" class="input-field">
                    <option value="ALL" ${assignFilter.supervisorUid === 'ALL' ? 'selected' : ''}>Semua Supervisor</option>
                    ${supervisors
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.uid)}" ${assignFilter.supervisorUid === s.uid ? 'selected' : ''}>${escapeHtml(s.displayName || s.username)}</option>`
                      )
                      .join('')}
                  </select>
                </div>`
              : `<div>
                  <label class="label-field">Supervisor</label>
                  <input type="text" class="input-field bg-slate-50" value="${escapeHtml(currentUser.displayName || currentUser.username)}" readonly />
                </div>`
          }
          <div>
            <label class="label-field">Status Laporan</label>
            <select id="asg-status" class="input-field">
              <option value="ALL" ${assignFilter.status === 'ALL' ? 'selected' : ''}>Semua</option>
              <option value="DONE" ${assignFilter.status === 'DONE' ? 'selected' : ''}>Sudah Dilaporkan</option>
              <option value="PENDING" ${assignFilter.status === 'PENDING' ? 'selected' : ''}>Belum Dilaporkan</option>
            </select>
          </div>
        </div>

        <div id="assignments-body">
          <div class="card p-8 text-center text-sm text-slate-500">Memuat riwayat penugasan supervisi...</div>
        </div>
      </div>
    `;

    host.querySelector('#asg-month')?.addEventListener('change', (e) => {
      assignFilter.month = Number(e.target.value);
      loadAssignmentsData(host);
    });
    host.querySelector('#asg-year')?.addEventListener('change', (e) => {
      assignFilter.year = Number(e.target.value);
      loadAssignmentsData(host);
    });
    host.querySelector('#asg-spv')?.addEventListener('change', (e) => {
      assignFilter.supervisorUid = e.target.value;
      loadAssignmentsData(host);
    });
    host.querySelector('#asg-status')?.addEventListener('change', (e) => {
      assignFilter.status = e.target.value;
      loadAssignmentsData(host);
    });

    await loadAssignmentsData(host);
  }

  async function loadAssignmentsData(host) {
    const bodyEl = host.querySelector('#assignments-body');
    if (!bodyEl) return;
    bodyEl.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat riwayat penugasan supervisi...</div>`;

    try {
      const [rosterMap, monthReports] = await Promise.all([
        getMonthlyRosters(assignFilter.year, assignFilter.month),
        queryShiftReports(
          { unitId: 'ALL', year: assignFilter.year, month: assignFilter.month },
          currentUser
        )
      ]);

      // Indeks laporan berdasarkan (date, shiftCode, unitId, supervisor.uid) dan fallback (date, shiftCode, unitId)
      const exactReportMap = {};
      const unitShiftReportMap = {};
      for (const r of monthReports) {
        exactReportMap[`${r.date}_${r.shiftCode}_${r.unitId}_${r.supervisor?.uid || ''}`] = r;
        if (!unitShiftReportMap[`${r.date}_${r.shiftCode}_${r.unitId}`]) {
          unitShiftReportMap[`${r.date}_${r.shiftCode}_${r.unitId}`] = r;
        }
      }

      const rows = [];
      for (const [dateKey, rosterDoc] of Object.entries(rosterMap)) {
        const assignments = rosterDoc?.assignments || {};
        for (const shiftCode of ['P', 'S', 'M']) {
          const shiftMap = assignments[shiftCode] || {};
          for (const [unitId, owner] of Object.entries(shiftMap)) {
            if (!owner?.uid) continue;
            if (assignFilter.supervisorUid !== 'ALL' && owner.uid !== assignFilter.supervisorUid) {
              continue;
            }
            const matchedReport =
              exactReportMap[`${dateKey}_${shiftCode}_${unitId}_${owner.uid}`] ||
              unitShiftReportMap[`${dateKey}_${shiftCode}_${unitId}`] ||
              null;

            if (assignFilter.status === 'DONE' && !matchedReport) continue;
            if (assignFilter.status === 'PENDING' && matchedReport) continue;

            rows.push({
              date: dateKey,
              shiftCode,
              shiftLabel: getShiftLabel(shiftCode),
              unitId,
              unitName: unitsById[unitId]?.name || unitId,
              ownerUid: owner.uid,
              ownerName: owner.name || owner.uid,
              report: matchedReport
            });
          }
        }
      }

      rows.sort((a, b) => {
        const cmp = String(b.date).localeCompare(String(a.date));
        if (cmp !== 0) return cmp;
        return a.unitName.localeCompare(b.unitName, 'id');
      });

      const totalCount = rows.length;
      const doneCount = rows.filter((r) => Boolean(r.report)).length;
      const pendingCount = totalCount - doneCount;
      const pctDone = totalCount > 0 ? (doneCount / totalCount) * 100 : 0;

      bodyEl.innerHTML = `
        <div class="space-y-4">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Total Penugasan</div>
              <div class="text-2xl font-bold text-slate-800 mt-1">${totalCount}</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Sudah Dilaporkan</div>
              <div class="text-2xl font-bold text-emerald-700 mt-1">${doneCount}</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Belum Dilaporkan</div>
              <div class="text-2xl font-bold text-rose-700 mt-1">${pendingCount}</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Kepatuhan Input</div>
              <div class="text-2xl font-bold text-teal-700 mt-1">${formatPct(pctDone)}</div>
            </div>
          </div>

          <div class="card p-4 space-y-3">
            <div class="flex items-center justify-between">
              <h3 class="text-sm font-bold text-slate-800">Daftar Riwayat Penugasan Supervisi</h3>
              <span class="badge-slate">${totalCount} penugasan</span>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Tanggal</th>
                    <th class="py-2 px-2 text-left">Shift</th>
                    <th class="py-2 px-2 text-left">Supervisor</th>
                    <th class="py-2 px-2 text-left">Ruangan Ditugaskan</th>
                    <th class="py-2 px-2 text-center">Status Laporan</th>
                    <th class="py-2 px-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    rows.length === 0
                      ? `<tr><td colspan="6" class="py-8 text-center text-slate-500">Belum ada riwayat penugasan ruangan pada periode ini.</td></tr>`
                      : rows
                          .map((row, idx) => {
                            const rep = row.report;
                            const locked = Boolean(rep?.validation?.locked);
                            const canInputNow =
                              !rep && (row.ownerUid === currentUser.uid || currentUser.role === 'admin');
                            const canEditNow = rep && canEditReport(currentUser, rep);

                            return `
                              <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                                <td class="py-2.5 px-2 whitespace-nowrap font-medium text-slate-800">${formatDateID(row.date)}</td>
                                <td class="py-2.5 px-2 whitespace-nowrap">${escapeHtml(row.shiftLabel)}</td>
                                <td class="py-2.5 px-2">${escapeHtml(row.ownerName)}</td>
                                <td class="py-2.5 px-2 font-semibold text-teal-800">${escapeHtml(row.unitName)}</td>
                                <td class="py-2.5 px-2 text-center">
                                  ${
                                    rep
                                      ? `<span class="${locked ? 'badge-green' : 'badge-yellow'}">${locked ? 'Disetujui / Kunci' : 'Sudah Dilaporkan'}</span>`
                                      : `<span class="badge-red">Belum Lapor</span>`
                                  }
                                </td>
                                <td class="py-2.5 px-2 text-right whitespace-nowrap space-x-1">
                                  ${
                                    rep
                                      ? `
                                        <button type="button" class="btn-primary text-xs px-2.5 py-1 asg-view-report" data-idx="${idx}">Lihat Laporan</button>
                                        ${
                                          canEditNow
                                            ? `<button type="button" class="btn-secondary text-xs px-2.5 py-1 asg-edit-report" data-idx="${idx}">Edit</button>`
                                            : ''
                                        }
                                      `
                                      : canInputNow
                                        ? `<button type="button" class="btn-secondary text-xs px-2.5 py-1 asg-input-now" data-idx="${idx}">Input Laporan</button>`
                                        : `<span class="text-xs text-slate-400">-</span>`
                                  }
                                </td>
                              </tr>
                            `;
                          })
                          .join('')
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;

      bodyEl.querySelectorAll('.asg-view-report').forEach((btn) => {
        btn.addEventListener('click', () => {
          const row = rows[Number(btn.dataset.idx)];
          if (row?.report) callbacks.onLoadReport(row.report, 'preview');
        });
      });

      bodyEl.querySelectorAll('.asg-edit-report').forEach((btn) => {
        btn.addEventListener('click', () => {
          const row = rows[Number(btn.dataset.idx)];
          if (row?.report) callbacks.onLoadReport(row.report, 'form');
        });
      });

      bodyEl.querySelectorAll('.asg-input-now').forEach((btn) => {
        btn.addEventListener('click', () => {
          const row = rows[Number(btn.dataset.idx)];
          if (!row) return;
          const unitCfg = unitsById[row.unitId];
          const fresh = createEmptyReport(unitCfg, currentUser);
          fresh.date = row.date;
          fresh.shiftCode = row.shiftCode;
          fresh.shift = row.shiftLabel;
          callbacks.onLoadReport(fresh, 'form');
        });
      });
    } catch (err) {
      bodyEl.innerHTML = `<div class="card p-6 text-sm text-rose-700 bg-rose-50">${escapeHtml(err?.message || 'Gagal memuat riwayat penugasan.')}</div>`;
    }
  }

  const pjlpFilter = {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    roleId: 'ALL',
    status: 'ALL',
    search: ''
  };
  let pjlpPlans = [];

  function getPjlpStatusBadge(status) {
    switch (status) {
      case 'approved':
        return `<span class="badge-green">✓ Disetujui</span>`;
      case 'revision':
        return `<span class="badge-red">⚠ Revisi</span>`;
      case 'submitted':
        return `<span class="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold">Menunggu Verifikasi</span>`;
      case 'draft_realization':
        return `<span class="badge-yellow">Draft Realisasi</span>`;
      default:
        return `<span class="badge-slate">Perencanaan</span>`;
    }
  }

  async function renderPjlpActivitiesTab(host) {
    const canVerify = userHasAnyRole(currentUser, ['admin', 'karu', 'supervisor']);
    const curYear = now.getFullYear();
    const yearOpts = [curYear - 1, curYear, curYear + 1];

    host.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h2 class="text-sm sm:text-base font-bold text-slate-800">Rekap &amp; Verifikasi Laporan Kegiatan PJLP</h2>
              <p class="text-xs text-slate-500">Pantau target vs realisasi harian per role (Cleaner, Asper, Pramu Saji, Porter, Keamanan, Supervisor).</p>
            </div>
            <div class="flex flex-wrap gap-2 w-full sm:w-auto">
              <button type="button" id="btn-pjlp-export-csv" class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs py-2 sm:py-1.5 px-3">Unduh CSV</button>
              <button type="button" id="btn-pjlp-reload" class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs py-2 sm:py-1.5 px-3">Muat Ulang</button>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-12 gap-2">
            <select id="pjlp-month" class="input-field sm:col-span-2">
              ${MONTH_NAMES_ID.map((m, idx) => `<option value="${idx + 1}" ${pjlpFilter.month === idx + 1 ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
            <select id="pjlp-year" class="input-field sm:col-span-2">
              ${yearOpts.map((y) => `<option value="${y}" ${pjlpFilter.year === y ? 'selected' : ''}>${y}</option>`).join('')}
            </select>
            <select id="pjlp-role" class="input-field sm:col-span-3">
              <option value="ALL">Semua Role</option>
              ${ROSTER_ROLES.map((r) => `<option value="${escapeHtml(r.roleId)}" ${pjlpFilter.roleId === r.roleId ? 'selected' : ''}>${escapeHtml(r.label)}</option>`).join('')}
            </select>
            <select id="pjlp-status" class="input-field sm:col-span-2">
              <option value="ALL" ${pjlpFilter.status === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="submitted" ${pjlpFilter.status === 'submitted' ? 'selected' : ''}>Menunggu Verifikasi</option>
              <option value="approved" ${pjlpFilter.status === 'approved' ? 'selected' : ''}>Disetujui</option>
              <option value="revision" ${pjlpFilter.status === 'revision' ? 'selected' : ''}>Perlu Revisi</option>
              <option value="draft_realization" ${pjlpFilter.status === 'draft_realization' ? 'selected' : ''}>Draft Realisasi</option>
              <option value="planned" ${pjlpFilter.status === 'planned' ? 'selected' : ''}>Perencanaan</option>
            </select>
            <input id="pjlp-search" type="search" class="input-field col-span-2 sm:col-span-3" placeholder="Cari nama petugas..." value="${escapeHtml(pjlpFilter.search)}" />
          </div>
        </div>

        <div id="pjlp-kpi-strip" class="grid grid-cols-2 lg:grid-cols-4 gap-3"></div>
        <div id="pjlp-list-body">
          <div class="card p-6 text-center text-sm text-slate-500">Memuat laporan kegiatan PJLP...</div>
        </div>
      </div>
    `;

    function getFilteredPjlp() {
      const q = pjlpFilter.search.trim().toLowerCase();
      return pjlpPlans.filter((p) => {
        if (pjlpFilter.roleId !== 'ALL' && p.roleId !== pjlpFilter.roleId) return false;
        if (pjlpFilter.status !== 'ALL' && p.status !== pjlpFilter.status) return false;
        if (q) {
          const hay = `${p.userName || ''} ${p.roleId || ''} ${p.note || ''} ${p.realizationNote || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderPjlpListDom() {
      const kpiEl = host.querySelector('#pjlp-kpi-strip');
      const bodyEl = host.querySelector('#pjlp-list-body');
      const filtered = getFilteredPjlp();

      const totalCount = filtered.length;
      const submittedCount = filtered.filter((p) => p.status === 'submitted').length;
      const approvedCount = filtered.filter((p) => p.status === 'approved').length;
      const withReal = filtered.map((p) => computePlanMetrics(p)).filter((m) => m.hasRealization);
      const avgPct =
        withReal.length > 0
          ? Math.round(withReal.reduce((s, m) => s + m.achievementPct, 0) / withReal.length)
          : 0;

      if (kpiEl) {
        kpiEl.innerHTML = `
          <div class="card p-3">
            <div class="text-[11px] uppercase font-semibold text-slate-500">Total Laporan</div>
            <div class="text-xl font-extrabold text-slate-800 mt-0.5">${totalCount}</div>
          </div>
          <div class="card p-3">
            <div class="text-[11px] uppercase font-semibold text-slate-500">Menunggu Verifikasi</div>
            <div class="text-xl font-extrabold text-sky-700 mt-0.5">${submittedCount}</div>
          </div>
          <div class="card p-3">
            <div class="text-[11px] uppercase font-semibold text-slate-500">Disetujui</div>
            <div class="text-xl font-extrabold text-emerald-700 mt-0.5">${approvedCount}</div>
          </div>
          <div class="card p-3">
            <div class="text-[11px] uppercase font-semibold text-slate-500">Rata-rata Capaian</div>
            <div class="text-xl font-extrabold text-teal-700 mt-0.5">${avgPct}%</div>
          </div>
        `;
      }

      if (!bodyEl) return;
      if (filtered.length === 0) {
        bodyEl.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Belum ada laporan kegiatan PJLP untuk periode &amp; filter ini.</div>`;
        return;
      }

      const roleLabelMap = Object.fromEntries(ROSTER_ROLES.map((r) => [r.roleId, r.label]));

      bodyEl.innerHTML = `
        <div class="md:hidden space-y-2.5">
          ${filtered
            .map((p, idx) => {
              const m = computePlanMetrics(p);
              const rLabel = roleLabelMap[p.roleId] || (p.roleId || '').toUpperCase();
              const showVerify = canVerify && p.status !== 'approved';
              return `
                <div class="card p-3.5 space-y-2 text-xs">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-slate-800">${escapeHtml(formatDateID(p.date))} • ${escapeHtml(p.shiftLabel || p.shiftCode)}</span>
                    ${getPjlpStatusBadge(p.status)}
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-semibold text-slate-800">${escapeHtml(p.userName || '-')}</span>
                    <span class="badge-slate">${escapeHtml(rLabel)}</span>
                    ${p.photoBase64 ? `<span class="badge-green text-[10px]">📷 Foto</span>` : ''}
                  </div>
                  <div class="text-slate-600">
                    ${m.totalTasks} kegiatan • Target: <strong>${m.totalPlannedQty}</strong> • Realisasi: <strong>${m.totalActualQty}</strong>
                    (<strong class="text-teal-700">${m.achievementPct}%</strong>)
                  </div>
                  ${
                    p.verifiedByName
                      ? `<div class="text-[11px] text-slate-500">Verifikator: ${escapeHtml(p.verifiedByName)}</div>`
                      : ''
                  }
                  <div class="flex flex-wrap gap-1.5 pt-1">
                    <button type="button" class="pjlp-detail-btn btn-secondary touch-manipulation flex-1 py-2 text-xs" data-idx="${idx}">Detail</button>
                    ${
                      showVerify
                        ? `
                          <button type="button" class="pjlp-approve-btn btn-primary touch-manipulation flex-1 py-2 text-xs" data-idx="${idx}">Setujui</button>
                          <button type="button" class="pjlp-revision-btn btn-danger touch-manipulation flex-1 py-2 text-xs" data-idx="${idx}">Revisi</button>
                        `
                        : ''
                    }
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="hidden md:block card p-3 overflow-x-auto">
          <table class="w-full text-xs">
            <thead>
              <tr class="border-b border-slate-200 uppercase text-slate-500">
                <th class="py-2 px-2 text-left">Tanggal &amp; Shift</th>
                <th class="py-2 px-2 text-left">Petugas &amp; Role</th>
                <th class="py-2 px-2 text-center">Target / Realisasi</th>
                <th class="py-2 px-2 text-center">Capaian</th>
                <th class="py-2 px-2 text-center">Status</th>
                <th class="py-2 px-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>
              ${filtered
                .map((p, idx) => {
                  const m = computePlanMetrics(p);
                  const rLabel = roleLabelMap[p.roleId] || (p.roleId || '').toUpperCase();
                  const showVerify = canVerify && p.status !== 'approved';
                  return `
                    <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                      <td class="py-2.5 px-2 whitespace-nowrap">
                        <div class="font-semibold text-slate-800">${escapeHtml(formatDateID(p.date))}</div>
                        <div class="text-[11px] text-slate-500">${escapeHtml(p.shiftLabel || p.shiftCode)}</div>
                      </td>
                      <td class="py-2.5 px-2">
                        <div class="font-semibold text-slate-800">${escapeHtml(p.userName || '-')}</div>
                        <div class="flex items-center gap-1 mt-0.5">
                          <span class="badge-slate text-[10px]">${escapeHtml(rLabel)}</span>
                          ${p.photoBase64 ? `<span class="badge-green text-[10px]">📷 Foto</span>` : ''}
                        </div>
                      </td>
                      <td class="py-2.5 px-2 text-center whitespace-nowrap">
                        <strong>${m.totalActualQty}</strong> / ${m.totalPlannedQty}
                        <div class="text-[10px] text-slate-400">${m.totalTasks} kegiatan</div>
                      </td>
                      <td class="py-2.5 px-2 text-center">
                        <span class="font-bold ${m.achievementPct >= 80 ? 'text-emerald-700' : m.achievementPct >= 50 ? 'text-amber-700' : 'text-slate-600'}">${m.achievementPct}%</span>
                      </td>
                      <td class="py-2.5 px-2 text-center">
                        ${getPjlpStatusBadge(p.status)}
                        ${p.verifiedByName ? `<div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(p.verifiedByName)}</div>` : ''}
                      </td>
                      <td class="py-2.5 px-2 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-1">
                          <button type="button" class="pjlp-detail-btn btn-secondary text-xs px-2.5 py-1" data-idx="${idx}">Detail</button>
                          ${
                            showVerify
                              ? `
                                <button type="button" class="pjlp-approve-btn btn-primary text-xs px-2.5 py-1" data-idx="${idx}">Setujui</button>
                                <button type="button" class="pjlp-revision-btn btn-danger text-xs px-2.5 py-1" data-idx="${idx}">Revisi</button>
                              `
                              : ''
                          }
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      bodyEl.querySelectorAll('.pjlp-detail-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const p = filtered[Number(btn.dataset.idx)];
          if (!p) return;
          const m = computePlanMetrics(p);
          const extraDefs = getRoleExtraFields(p.roleId);
          const extrasHtml = extraDefs
            .map((f) => {
              const val = p.roleExtras?.[f.key];
              return val
                ? `<div><span class="text-slate-500">${escapeHtml(f.label)}:</span> <strong>${escapeHtml(val)}</strong></div>`
                : '';
            })
            .filter(Boolean)
            .join('');

          await Swal.fire({
            title: `Detail Laporan — ${p.userName || '-'}`,
            width: '680px',
            confirmButtonText: 'Tutup',
            confirmButtonColor: '#0d9488',
            customClass: {
              popup: 'w-[94vw] max-w-2xl rounded-2xl',
              confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
            },
            html: `
              <div class="text-left text-xs space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div>
                    <div class="font-bold text-slate-800">${escapeHtml(formatDateID(p.date))} • ${escapeHtml(p.shiftLabel || p.shiftCode)}</div>
                    <div class="text-slate-500">Role: <strong class="uppercase">${escapeHtml(p.roleId || '-')}</strong> • Capaian: <strong class="text-teal-700">${m.achievementPct}% (${m.totalActualQty}/${m.totalPlannedQty})</strong></div>
                  </div>
                  ${getPjlpStatusBadge(p.status)}
                </div>

                <div class="overflow-x-auto border border-slate-200 rounded-lg">
                  <table class="w-full text-xs">
                    <thead class="bg-slate-50 border-b border-slate-200">
                      <tr>
                        <th class="py-1.5 px-2 text-left">Kegiatan</th>
                        <th class="py-1.5 px-2 text-center">Target</th>
                        <th class="py-1.5 px-2 text-center">Realisasi</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${(p.items || [])
                        .map(
                          (it) => `
                        <tr class="border-b border-slate-100">
                          <td class="py-1.5 px-2">${escapeHtml(it.title)}</td>
                          <td class="py-1.5 px-2 text-center whitespace-nowrap">${it.plannedQty} ${escapeHtml(it.unitLabel || '')}</td>
                          <td class="py-1.5 px-2 text-center whitespace-nowrap font-bold text-teal-800">${it.actualQty || 0} ${escapeHtml(it.unitLabel || '')}</td>
                        </tr>
                      `
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>

                ${extrasHtml ? `<div class="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1">${extrasHtml}</div>` : ''}
                ${p.note ? `<div><span class="text-slate-500">Catatan Perencanaan:</span> ${escapeHtml(p.note)}</div>` : ''}
                ${p.realizationNote ? `<div><span class="text-slate-500">Catatan Realisasi:</span> ${escapeHtml(p.realizationNote)}</div>` : ''}
                ${
                  p.verificationNote
                    ? `<div class="rounded-lg bg-amber-50 border border-amber-200 p-2 text-amber-900"><strong>Catatan Verifikasi (${escapeHtml(p.verifiedByName || '-')}):</strong> ${escapeHtml(p.verificationNote)}</div>`
                    : ''
                }
                ${
                  p.photoBase64
                    ? `
                  <div class="space-y-1">
                    <div class="font-semibold text-slate-700">Foto Bukti Kegiatan:</div>
                    <img src="${escapeHtml(p.photoBase64)}" alt="Bukti kegiatan" class="w-full max-h-72 object-contain rounded-lg border border-slate-200 bg-slate-50" />
                  </div>
                `
                    : ''
                }
              </div>
            `
          });
        });
      });

      bodyEl.querySelectorAll('.pjlp-approve-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const p = filtered[Number(btn.dataset.idx)];
          if (!p) return;
          const ok = await confirmDialog({
            title: 'Setujui Laporan Kegiatan?',
            text: `Setujui laporan ${p.userName} (${formatDateID(p.date)} — ${p.shiftLabel || p.shiftCode})?`,
            confirmText: 'Ya, Setujui',
            icon: 'question'
          });
          if (!ok) return;
          try {
            const patch = await verifyDailyActivityPlan(p.planId, { status: 'approved', note: '' }, currentUser);
            Object.assign(p, patch);
            await recordAuditLog(
              { action: 'APPROVE_DAILY_ACTIVITY', target: p.planId, detail: `${p.userName} (${p.date})` },
              currentUser
            );
            callbacks.onToast(`Laporan ${p.userName} disetujui.`, 'success');
            renderPjlpListDom();
          } catch (err) {
            callbacks.onToast(err?.message || 'Gagal menyetujui laporan.', 'error');
          }
        });
      });

      bodyEl.querySelectorAll('.pjlp-revision-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const p = filtered[Number(btn.dataset.idx)];
          if (!p) return;
          const res = await Swal.fire({
            title: 'Minta Revisi Laporan',
            input: 'textarea',
            inputLabel: `Catatan revisi untuk ${p.userName}`,
            inputPlaceholder: 'Contoh: Mohon lengkapi realisasi Qty atau unggah foto bukti...',
            showCancelButton: true,
            confirmButtonText: 'Kirim Permintaan Revisi',
            cancelButtonText: 'Batal',
            confirmButtonColor: '#e11d48',
            customClass: {
              popup: 'w-[94vw] max-w-md rounded-2xl',
              actions: 'flex flex-col sm:flex-row w-full gap-2 px-4 sm:px-0',
              confirmButton: 'w-full sm:w-auto m-0 py-2.5 touch-manipulation',
              cancelButton: 'w-full sm:w-auto m-0 py-2.5 touch-manipulation'
            }
          });
          if (!res.isConfirmed) return;
          try {
            const patch = await verifyDailyActivityPlan(
              p.planId,
              { status: 'revision', note: res.value || 'Mohon lengkapi realisasi kegiatan.' },
              currentUser
            );
            Object.assign(p, patch);
            await recordAuditLog(
              { action: 'REVISION_DAILY_ACTIVITY', target: p.planId, detail: `${p.userName}: ${res.value || ''}` },
              currentUser
            );
            callbacks.onToast(`Permintaan revisi dikirim ke ${p.userName}.`, 'warning');
            renderPjlpListDom();
          } catch (err) {
            callbacks.onToast(err?.message || 'Gagal mengirim permintaan revisi.', 'error');
          }
        });
      });
    }

    async function loadPjlpData() {
      const bodyEl = host.querySelector('#pjlp-list-body');
      if (bodyEl) {
        bodyEl.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat laporan kegiatan PJLP...</div>`;
      }
      pjlpPlans = await queryDailyActivityPlans({
        year: pjlpFilter.year,
        month: pjlpFilter.month
      }).catch(() => []);
      renderPjlpListDom();
    }

    host.querySelector('#pjlp-month')?.addEventListener('change', (e) => {
      pjlpFilter.month = Number(e.target.value);
      loadPjlpData();
    });
    host.querySelector('#pjlp-year')?.addEventListener('change', (e) => {
      pjlpFilter.year = Number(e.target.value);
      loadPjlpData();
    });
    host.querySelector('#pjlp-role')?.addEventListener('change', (e) => {
      pjlpFilter.roleId = e.target.value;
      renderPjlpListDom();
    });
    host.querySelector('#pjlp-status')?.addEventListener('change', (e) => {
      pjlpFilter.status = e.target.value;
      renderPjlpListDom();
    });
    host.querySelector('#pjlp-search')?.addEventListener('input', (e) => {
      pjlpFilter.search = e.target.value;
      renderPjlpListDom();
    });
    host.querySelector('#btn-pjlp-reload')?.addEventListener('click', loadPjlpData);
    host.querySelector('#btn-pjlp-export-csv')?.addEventListener('click', () => {
      const filtered = getFilteredPjlp();
      downloadDailyPlansCsv(
        filtered,
        `rekap-kegiatan-pjlp_${pjlpFilter.year}-${String(pjlpFilter.month).padStart(2, '0')}.csv`
      );
      callbacks.onToast(`${filtered.length} baris rekap kegiatan PJLP diunduh (CSV).`, 'success');
    });

    await loadPjlpData();
  }

  function renderActiveSub() {
    const host = container.querySelector('#history-subcontent');
    if (!host) return;
    if (activeSubTab === 'reports') {
      renderReportsTab(host);
    } else if (activeSubTab === 'assignments') {
      renderAssignmentsTab(host);
    } else if (activeSubTab === 'pjlp_activities') {
      renderPjlpActivitiesTab(host);
    } else if (activeSubTab === 'cleaner_monitoring') {
      renderCleanerHistoryView(host, state, callbacks, {
        isPersonalOnly: false,
        initialSubTab: 'reports'
      });
    } else {
      renderReportView(host, state, callbacks);
    }
  }

  function getSubBtnClass(subId) {
    const base = 'hist-sub-btn whitespace-nowrap shrink-0 py-2.5 touch-manipulation text-xs';
    return subId === activeSubTab ? `${base} btn-primary` : `${base} btn-secondary`;
  }

  container.innerHTML = `
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 no-print">
        <div class="card p-1.5 flex items-center gap-1.5 overflow-x-auto flex-nowrap sm:flex-wrap w-full sm:w-fit">
          <button type="button" data-sub="reports" class="${getSubBtnClass('reports')}">Daftar Laporan</button>
          <button type="button" data-sub="assignments" class="${getSubBtnClass('assignments')}">Penugasan Supervisi</button>
          <button type="button" data-sub="pjlp_activities" class="${getSubBtnClass('pjlp_activities')}">Kegiatan PJLP</button>
          <button type="button" data-sub="cleaner_monitoring" class="${getSubBtnClass('cleaner_monitoring')}">Laporan &amp; Kinerja Cleaner</button>
          <button type="button" data-sub="annual" class="${getSubBtnClass('annual')}">Laporan Tahunan</button>
        </div>
        ${
          canAccessSupervisorReport(currentUser)
            ? `<button type="button" id="btn-open-input-laporan" class="btn-primary w-full sm:w-auto py-2.5 touch-manipulation text-xs sm:text-sm shrink-0">
                + Input Laporan
              </button>`
            : ''
        }
      </div>
      <div id="history-subcontent"></div>
    </div>
  `;

  container.querySelectorAll('.hist-sub-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSubTab = btn.dataset.sub;
      state.historySubTab = activeSubTab;
      container.querySelectorAll('.hist-sub-btn').forEach((b) => {
        b.className = getSubBtnClass(b.dataset.sub);
      });
      renderActiveSub();
    });
  });

  container.querySelector('#btn-open-input-laporan')?.addEventListener('click', () => {
    const activeAllowed = allowedUnits.filter((u) => u.active !== false);
    const activeAll = units.filter((u) => u.active !== false);
    const defaultUnit = activeAllowed[0] || allowedUnits[0] || activeAll[0] || units[0];
    const fresh = createEmptyReport(defaultUnit, currentUser, state.shiftSchedules);
    callbacks.onLoadReport(fresh, 'form');
  });

  renderActiveSub();
}
