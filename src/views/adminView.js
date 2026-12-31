import Swal from 'sweetalert2';
import {
  CLEANER_LOCATION_TYPES,
  DEFAULT_SDM_CATEGORIES,
  BUILDING_OPTIONS,
  FLOOR_OPTIONS,
  formatUnitLocation,
  formatFloorLabel,
  normalizeFloor,
  buildTemplateCleanerLocations,
  getDefaultCheckItemsForLocationType
} from '../data/defaultUnits.js';
import { isFirebaseConfigured } from '../firebase.js';
import {
  DEFAULT_ROLE_SHIFT_LIST,
  computeShiftDurations,
  formatHoursID,
  getAnnouncement,
  getAuditLogs,
  getBackupRestoreHistory,
  getClientIpAddress,
  getDefaultIndonesiaHolidays,
  getExtraBackupCollections,
  getHolidays,
  getInstitutionProfile,
  getRoleShiftSchedules,
  getShiftSchedules,
  normalizeShiftCode,
  recordAuditLog,
  recordBackupRestoreHistory,
  restoreSystemBackup,
  saveAnnouncement,
  saveHolidays,
  saveInstitutionProfile,
  saveRoleShiftSchedules
} from '../services/adminService.js';
import {
  ALL_ROLES,
  changeCurrentPassword,
  deleteUserProfile,
  getAvailableRoleIds,
  invalidateUsersCache,
  isGuestUser,
  listUsers,
  normalizeUserRoles,
  saveUserProfile,
  sendUserPasswordReset
} from '../services/authService.js';
import { computePlanMetrics, queryDailyActivityPlans } from '../services/activityService.js';
import { getUserDocuments } from '../services/userDocumentService.js';
import { renderTokenManagementSection } from './tokenManagementView.js';
import { renderRoleTaskAdminSection } from './roleTaskAdminView.js';
import {
  saveInstallation,
  seedDefaultInstallationsToFirestore,
  toggleInstallationActive
} from '../services/installationService.js';
import {
  PERMISSION_DEFINITIONS,
  ROSTER_ROLES,
  deleteRoleConfig,
  saveRoleConfig,
  seedDefaultRolesToFirestore,
  toggleRoleActive
} from '../services/roleService.js';
import {
  queryShiftReports,
  queryShiftReportsByDate,
  saveUnitCleanerLocations,
  saveUnitConfig,
  seedDefaultUnitsToFirestore,
  toggleUnitActive
} from '../services/reportService.js';
import {
  getAllRosters,
  getRosterByDate,
  normalizeShiftSlots,
  restoreRostersMap
} from '../services/rosterService.js';
import { confirmDialog } from '../utils/dialog.js';
import {
  buildMissingReminderWhatsAppText,
  copyToClipboard,
  downloadAuditLogsCsv,
  downloadJsonBackup,
  downloadReportsListCsv,
  downloadUsersCsv
} from '../utils/exporters.js';
import { escapeHtml, formatDateID, getTodayISO } from '../utils/format.js';

function parseCsvLine(line) {
  const result = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  result.push(cur.trim());
  return result;
}

const ADMIN_SECTION_SUBTABS = {
  admin_dashboard: [
    { id: 'dashboard', label: 'Ringkasan Admin' }
  ],
  admin_rooms: [
    { id: 'monitoring', label: 'Monitoring Harian' },
    { id: 'units', label: 'Master Ruangan' },
    { id: 'installations', label: 'Master Instalasi' }
  ],
  admin_users: [
    { id: 'users', label: 'Users' },
    { id: 'tokens', label: 'New Users : Token & Validasi', hasPendingBadge: true },
    { id: 'roles', label: 'Role' },
    { id: 'tasks', label: 'Uraian Tugas' }
  ],
  admin_data: [
    { id: 'shifts', label: 'Jam Jaga' },
    { id: 'audit', label: 'Audit Log' },
    { id: 'announcement', label: 'Pengumuman' },
    { id: 'backup', label: 'Backup' },
    { id: 'institution', label: 'Identitas Instansi' },
    { id: 'holidays', label: 'Hari Libur' }
  ]
};

export function renderAdminView(container, state, callbacks, section = 'admin_rooms') {
  const { currentUser } = state;
  const sectionKey = ADMIN_SECTION_SUBTABS[section] ? section : 'admin_rooms';
  const sectionTabs = ADMIN_SECTION_SUBTABS[sectionKey];
  const validSubTabs = sectionTabs.map((t) => t.id);
  const preferredSubTab = state.adminSubTabs?.[sectionKey] || state.adminSubTab;
  let activeSubTab = validSubTabs.includes(preferredSubTab) ? preferredSubTab : validSubTabs[0];
  if (!state.adminSubTabs) state.adminSubTabs = {};
  state.adminSubTabs[sectionKey] = activeSubTab;
  state.adminSubTab = activeSubTab;
  let editingInstallation = null;
  let editingUnit = null;
  let mappingCleanerUnitId = null;
  let mappingCleanerDraft = [];
  let editingCleanerLocIdx = -1;
  let editingUser = null;
  let editingRole = null;
  let usersList = [];

  // Monitoring state
  let monitorDate = getTodayISO();
  let monitorReminderShift = 'ALL';
  let monitorInstallationId = 'ALL';

  // Master filter state
  let unitInstallationFilter = 'ALL';
  let unitBuildingFilter = 'ALL';
  const instFilter = {
    search: '',
    status: 'ALL'
  };

  // User filter state
  const userFilter = {
    search: '',
    role: 'ALL',
    status: 'ALL'
  };

  const getInstallationsMap = () =>
    Object.fromEntries((state.installations || []).map((i) => [i.installationId, i]));

  function updatePendingBadge(count) {
    callbacks.onPendingGuestCountChange?.(count);
    const badge = container.querySelector('#adm-pending-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = String(count);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  async function renderSubContent() {
    const host = container.querySelector('#admin-subcontent');
    if (!host) return;

    if (activeSubTab === 'dashboard') {
      await renderAdminDashboardSection(host);
    } else if (activeSubTab === 'monitoring') {
      await renderMonitoringSection(host);
    } else if (activeSubTab === 'installations') {
      renderInstallationsSection(host);
    } else if (activeSubTab === 'units') {
      renderUnitsSection(host);
    } else if (activeSubTab === 'users') {
      host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat daftar pengguna...</div>`;
      try {
        usersList = await listUsers();
        const pendingCnt = usersList.filter((u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected').length;
        updatePendingBadge(pendingCnt);
        renderUsersSection(host);
      } catch (err) {
        host.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat pengguna.')}</div>`;
      }
    } else if (activeSubTab === 'tokens') {
      await renderTokenManagementSection(host, state, callbacks, updatePendingBadge);
    } else if (activeSubTab === 'roles') {
      host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat manajemen role...</div>`;
      try {
        usersList = await listUsers();
        renderRolesSection(host);
      } catch (err) {
        renderRolesSection(host);
      }
    } else if (activeSubTab === 'tasks') {
      await renderRoleTaskAdminSection(host, state, callbacks);
    } else if (activeSubTab === 'shifts') {
      await renderShiftsSection(host);
    } else if (activeSubTab === 'audit') {
      await renderAuditSection(host);
    } else if (activeSubTab === 'announcement') {
      await renderAnnouncementSection(host);
    } else if (activeSubTab === 'backup') {
      await renderBackupSection(host);
    } else if (activeSubTab === 'institution') {
      await renderInstitutionSection(host);
    } else if (activeSubTab === 'holidays') {
      await renderHolidaysSection(host);
    }
  }

  // ==================== 0. DASHBOARD RINGKAS ADMIN ====================
  async function renderAdminDashboardSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat ringkasan dashboard admin...</div>`;
    const todayISO = getTodayISO();
    const [yStr, mStr] = todayISO.split('-');

    const [allUsers, todayReports, todayRoster, backupHist, holidays, todayPjlpPlans] = await Promise.all([
      listUsers().catch(() => []),
      queryShiftReportsByDate(todayISO, currentUser).catch(() => []),
      getRosterByDate(todayISO).catch(() => null),
      getBackupRestoreHistory(20).catch(() => []),
      getHolidays().catch(() => state.holidays || []),
      queryDailyActivityPlans({ date: todayISO }).catch(() => [])
    ]);

    const pjlpSubmittedToday = todayPjlpPlans.filter((p) => p.status === 'submitted' || p.status === 'approved').length;
    const pjlpPendingVerify = todayPjlpPlans.filter((p) => p.status === 'submitted').length;
    const pjlpRoleCounts = ROSTER_ROLES.filter((r) => r.roleId !== 'supervisor').map((r) => {
      const list = todayPjlpPlans.filter((p) => p.roleId === r.roleId);
      const done = list.filter((p) => p.status === 'submitted' || p.status === 'approved').length;
      return { roleId: r.roleId, label: r.label, total: list.length, done };
    });

    const pendingGuests = allUsers.filter((u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected');
    const activeUsersCount = allUsers.filter((u) => !u.isInvite && !isGuestUser(u) && u.active !== false).length;
    updatePendingBadge(pendingGuests.length);

    const activeUnits = (state.units || []).filter((u) => u.active !== false);
    const uniqueReportKeys = new Set(todayReports.map((r) => `${r.unitId}_${r.shiftCode}`));
    const expectedShifts = activeUnits.length * 3;
    const compliancePct = expectedShifts > 0 ? Math.round((uniqueReportKeys.size / expectedShifts) * 100) : 0;

    let scheduledSlots = 0;
    let confirmedSlots = 0;
    if (todayRoster?.shifts) {
      for (const [code, rawSlots] of Object.entries(todayRoster.shifts)) {
        const slots = normalizeShiftSlots(rawSlots);
        scheduledSlots += slots.length;
        const confMap = todayRoster.confirmations?.[code] || {};
        for (const sl of slots) {
          if (sl.uid && confMap[sl.uid]?.status === 'confirmed') confirmedSlots += 1;
        }
      }
    }

    const lastBackup = backupHist.find((b) => b.type === 'backup') || null;
    const daysSinceBackup = lastBackup?.timestamp
      ? Math.floor((Date.now() - new Date(lastBackup.timestamp).getTime()) / (1000 * 60 * 60 * 24))
      : null;
    const backupNeedAlert = daysSinceBackup === null || daysSinceBackup > 7;

    const upcomingHolidays = holidays.filter((h) => h.date >= todayISO).slice(0, 5);
    const todayHoliday = holidays.find((h) => h.date === todayISO) || null;

    host.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 class="text-base sm:text-lg font-bold text-slate-800">Dashboard Ringkas Admin</h2>
            <p class="text-xs text-slate-500">
              ${escapeHtml(formatDateID(todayISO))}
              ${todayHoliday ? ` • <span class="font-semibold text-rose-600">Hari Libur: ${escapeHtml(todayHoliday.name)}</span>` : ''}
            </p>
          </div>
          <button type="button" id="dash-refresh-btn" class="btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs">Muat Ulang Data</button>
        </div>

        ${
          backupNeedAlert
            ? `
          <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <div>
              <strong>Pengingat Backup Berkala:</strong>
              ${
                daysSinceBackup === null
                  ? 'Belum ada riwayat backup database. Disarankan melakukan backup JSON secara rutin.'
                  : `Backup terakhir dilakukan <strong>${daysSinceBackup} hari yang lalu</strong>. Disarankan melakukan backup minimal 1x seminggu.`
              }
            </div>
            <button type="button" id="dash-go-backup-banner" class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0">Buka Backup →</button>
          </div>
        `
            : ''
        }

        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <button type="button" data-dash-nav="admin_users" data-dash-sub="tokens" class="dash-kpi-card card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation">
            <div class="text-[11px] font-semibold uppercase text-slate-500">Menunggu Validasi</div>
            <div class="mt-1 flex items-baseline gap-2">
              <span class="text-2xl font-extrabold ${pendingGuests.length > 0 ? 'text-amber-600' : 'text-teal-700'}">${pendingGuests.length}</span>
              <span class="text-xs text-slate-500">pendaftar</span>
            </div>
            <div class="mt-1 text-[11px] text-teal-700 font-medium">Validasi di Master Users →</div>
          </button>

          <button type="button" data-dash-nav="admin_rooms" data-dash-sub="monitoring" class="dash-kpi-card card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation">
            <div class="text-[11px] font-semibold uppercase text-slate-500">Kepatuhan Laporan Hari Ini</div>
            <div class="mt-1 flex items-baseline gap-2">
              <span class="text-2xl font-extrabold text-teal-700">${compliancePct}%</span>
              <span class="text-xs text-slate-500">${uniqueReportKeys.size}/${expectedShifts} shift</span>
            </div>
            <div class="mt-1 text-[11px] text-teal-700 font-medium">Lihat Monitoring Harian →</div>
          </button>

          <button type="button" data-dash-nav="roster" data-dash-sub="" class="dash-kpi-card card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation">
            <div class="text-[11px] font-semibold uppercase text-slate-500">Roster Supervisor Hari Ini</div>
            <div class="mt-1 flex items-baseline gap-2">
              <span class="text-2xl font-extrabold text-indigo-700">${scheduledSlots}</span>
              <span class="text-xs text-slate-500">${confirmedSlots} konfirmasi hadir</span>
            </div>
            <div class="mt-1 text-[11px] text-teal-700 font-medium">Buka Roster Jaga →</div>
          </button>

          <button type="button" data-dash-nav="admin_data" data-dash-sub="backup" class="dash-kpi-card card p-4 text-left hover:border-teal-400 transition-colors touch-manipulation">
            <div class="text-[11px] font-semibold uppercase text-slate-500">Status Backup Terakhir</div>
            <div class="mt-1 text-sm font-bold ${backupNeedAlert ? 'text-amber-700' : 'text-emerald-700'}">
              ${
                lastBackup?.timestamp
                  ? escapeHtml(new Date(lastBackup.timestamp).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }))
                  : 'Belum Pernah'
              }
            </div>
            <div class="mt-1 text-[11px] text-slate-500">
              ${daysSinceBackup === null ? 'Segera lakukan backup' : daysSinceBackup === 0 ? 'Hari ini (Aman)' : `${daysSinceBackup} hari lalu`}
            </div>
          </button>
        </div>

        <div class="card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div>
              <h3 class="text-sm font-bold text-slate-800">Laporan Kegiatan PJLP Hari Ini (per Role)</h3>
              <p class="text-xs text-slate-500">
                Total tercatat: <strong>${todayPjlpPlans.length}</strong> • Terkirim/Disetujui: <strong class="text-emerald-700">${pjlpSubmittedToday}</strong>
                ${pjlpPendingVerify > 0 ? ` • <strong class="text-sky-700">${pjlpPendingVerify} menunggu verifikasi</strong>` : ''}
              </p>
            </div>
            <button type="button" data-dash-nav="history" data-dash-sub="pjlp_activities" class="dash-kpi-card btn-secondary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0">
              Buka Rekap Kegiatan PJLP →
            </button>
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
            ${pjlpRoleCounts
              .map(
                (rc) => `
              <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5">
                <div class="text-[11px] font-semibold text-slate-600 truncate">${escapeHtml(rc.label)}</div>
                <div class="mt-1 flex items-baseline gap-1">
                  <span class="text-base font-extrabold text-teal-700">${rc.done}</span>
                  <span class="text-[11px] text-slate-500">/ ${rc.total} lapor</span>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="card p-4 lg:col-span-7 space-y-3">
            <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Ringkasan Sistem & Akses Cepat</h3>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div class="text-slate-500">User Aktif</div>
                <div class="text-lg font-bold text-slate-800">${activeUsersCount}</div>
              </div>
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div class="text-slate-500">Ruangan Aktif</div>
                <div class="text-lg font-bold text-slate-800">${activeUnits.length}</div>
              </div>
              <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 col-span-2 sm:col-span-1">
                <div class="text-slate-500">Instalasi Aktif</div>
                <div class="text-lg font-bold text-slate-800">${(state.installations || []).filter((i) => i.active !== false).length}</div>
              </div>
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" data-dash-nav="admin_users" data-dash-sub="users" class="dash-kpi-card btn-secondary touch-manipulation text-xs py-2 px-3">Kelola Users</button>
              <button type="button" data-dash-nav="admin_rooms" data-dash-sub="units" class="dash-kpi-card btn-secondary touch-manipulation text-xs py-2 px-3">Master Ruangan</button>
              <button type="button" data-dash-nav="admin_data" data-dash-sub="shifts" class="dash-kpi-card btn-secondary touch-manipulation text-xs py-2 px-3">Atur Jam Jaga</button>
              <button type="button" data-dash-nav="admin_data" data-dash-sub="institution" class="dash-kpi-card btn-secondary touch-manipulation text-xs py-2 px-3">Identitas Instansi</button>
              <button type="button" data-dash-nav="admin_data" data-dash-sub="audit" class="dash-kpi-card btn-secondary touch-manipulation text-xs py-2 px-3">Audit Log</button>
            </div>
          </div>

          <div class="card p-4 lg:col-span-5 space-y-3">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">Hari Libur Terdekat</h3>
              <button type="button" data-dash-nav="admin_data" data-dash-sub="holidays" class="dash-kpi-card text-xs font-semibold text-teal-700 hover:underline">Kelola →</button>
            </div>
            ${
              upcomingHolidays.length === 0
                ? `<div class="text-xs text-slate-500 py-4 text-center">Belum ada jadwal hari libur terdaftar.</div>`
                : `
              <div class="divide-y divide-slate-100 text-xs">
                ${upcomingHolidays
                  .map(
                    (h) => `
                  <div class="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div class="font-semibold text-slate-800">${escapeHtml(h.name)}</div>
                      <div class="text-[11px] text-slate-500">${escapeHtml(formatDateID(h.date))}</div>
                    </div>
                    <span class="badge-red shrink-0">${h.type === 'cuti_bersama' ? 'Cuti Bersama' : h.type === 'instansi' ? 'Instansi' : 'Nasional'}</span>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            }
          </div>
        </div>
      </div>
    `;

    host.querySelector('#dash-refresh-btn')?.addEventListener('click', () => renderAdminDashboardSection(host));
    host.querySelector('#dash-go-backup-banner')?.addEventListener('click', () => {
      callbacks.onNavigate('admin_data', { subTab: 'backup' });
    });
    host.querySelectorAll('.dash-kpi-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.dataset.dashNav;
        const sub = btn.dataset.dashSub;
        callbacks.onNavigate(nav, sub ? { subTab: sub } : {});
      });
    });
  }

  // ==================== 1. MONITORING HARIAN ====================
  async function renderMonitoringSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat matriks kepatuhan laporan harian...</div>`;
    let dayReports = [];
    let dayRoster = null;
    try {
      const [reportsForDate, rosterDoc] = await Promise.all([
        queryShiftReportsByDate(monitorDate, currentUser),
        getRosterByDate(monitorDate)
      ]);
      dayReports = reportsForDate;
      dayRoster = rosterDoc;
    } catch (err) {
      host.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat data monitoring.')}</div>`;
      return;
    }

    const scheduledByShift = {
      P: normalizeShiftSlots(dayRoster?.shifts?.P).map((s) => s.name).filter(Boolean).join(', '),
      S: normalizeShiftSlots(dayRoster?.shifts?.S).map((s) => s.name).filter(Boolean).join(', '),
      M: normalizeShiftSlots(dayRoster?.shifts?.M).map((s) => s.name).filter(Boolean).join(', ')
    };

    const instMap = getInstallationsMap();
    const allActiveUnits = state.units.filter((u) => u.active !== false);
    const activeUnits = allActiveUnits.filter((u) => {
      if (monitorInstallationId === 'ALL') return true;
      if (monitorInstallationId === 'NONE') return !u.installationId;
      return u.installationId === monitorInstallationId;
    });
    const reportMap = {};
    for (const r of dayReports) {
      const key = `${r.unitId}_${r.shiftCode}`;
      if (!reportMap[key]) reportMap[key] = r;
    }

    const missingByShift = { P: [], S: [], M: [] };
    let totalSubmitted = 0;
    let totalLocked = 0;
    let totalMissing = 0;

    for (const u of activeUnits) {
      for (const code of ['P', 'S', 'M']) {
        const rep = reportMap[`${u.unitId}_${code}`];
        if (!rep) {
          missingByShift[code].push(u);
          totalMissing += 1;
        } else {
          totalSubmitted += 1;
          if (rep.validation?.locked) totalLocked += 1;
        }
      }
    }

    host.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 flex flex-wrap items-end justify-between gap-3">
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="label-field">Tanggal Monitoring</label>
              <input id="mon-date" type="date" class="input-field w-44" value="${escapeHtml(monitorDate)}" />
            </div>
            <div>
              <label class="label-field">Instalasi</label>
              <select id="mon-installation" class="input-field w-52">
                <option value="ALL" ${monitorInstallationId === 'ALL' ? 'selected' : ''}>Semua Instalasi</option>
                ${(state.installations || [])
                  .filter((i) => i.active !== false)
                  .map(
                    (i) =>
                      `<option value="${escapeHtml(i.installationId)}" ${monitorInstallationId === i.installationId ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
                  )
                  .join('')}
                <option value="NONE" ${monitorInstallationId === 'NONE' ? 'selected' : ''}>Belum Ada Instalasi</option>
              </select>
            </div>
            <div>
              <label class="label-field">Shift Pengingat WA</label>
              <select id="mon-shift" class="input-field w-40">
                <option value="ALL" ${monitorReminderShift === 'ALL' ? 'selected' : ''}>Semua Shift</option>
                <option value="P" ${monitorReminderShift === 'P' ? 'selected' : ''}>Pagi (P)</option>
                <option value="S" ${monitorReminderShift === 'S' ? 'selected' : ''}>Siang (S)</option>
                <option value="M" ${monitorReminderShift === 'M' ? 'selected' : ''}>Malam (M)</option>
              </select>
            </div>
          </div>
          <button type="button" id="btn-copy-reminder-wa" class="btn-primary text-xs sm:text-sm">
            Salin Pengingat WA (Belum Lapor)
          </button>
        </div>

        <!-- Ringkasan Status -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Ruangan Aktif</div>
            <div class="text-2xl font-bold text-slate-800 mt-1">${activeUnits.length}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Shift Sudah Lapor</div>
            <div class="text-2xl font-bold text-teal-700 mt-1">${totalSubmitted} / ${activeUnits.length * 3}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Sudah Disetujui / Kunci</div>
            <div class="text-2xl font-bold text-emerald-700 mt-1">${totalLocked}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Belum Lapor</div>
            <div class="text-2xl font-bold text-rose-700 mt-1">${totalMissing}</div>
          </div>
        </div>

        <!-- Matriks Ruangan x 3 Shift -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-800">Matriks Kepatuhan Laporan — ${formatDateID(monitorDate)}</h3>
            <div class="flex flex-wrap gap-2 text-[11px]">
              <span class="badge-green">Disetujui / Kunci</span>
              <span class="badge-yellow">Tersimpan (Belum Kunci)</span>
              <span class="badge-red">Belum Lapor</span>
            </div>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs sm:text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Ruangan</th>
                  <th class="py-2 px-2 text-center">
                    Pagi (P)
                    ${scheduledByShift.P ? `<div class="text-[10px] font-semibold text-teal-700 normal-case">Jaga: ${escapeHtml(scheduledByShift.P)}</div>` : ''}
                  </th>
                  <th class="py-2 px-2 text-center">
                    Siang (S)
                    ${scheduledByShift.S ? `<div class="text-[10px] font-semibold text-teal-700 normal-case">Jaga: ${escapeHtml(scheduledByShift.S)}</div>` : ''}
                  </th>
                  <th class="py-2 px-2 text-center">
                    Malam (M)
                    ${scheduledByShift.M ? `<div class="text-[10px] font-semibold text-teal-700 normal-case">Jaga: ${escapeHtml(scheduledByShift.M)}</div>` : ''}
                  </th>
                </tr>
              </thead>
              <tbody>
                ${activeUnits
                  .map(
                    (u) => `
                  <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                    <td class="py-2.5 px-2 font-semibold text-slate-800">
                      ${escapeHtml(u.name)}
                      <div class="text-[11px] font-normal text-slate-400">
                        ${u.installationId && instMap[u.installationId] ? `<span class="text-teal-700 font-medium">${escapeHtml(instMap[u.installationId].name)}</span> • ` : ''}${escapeHtml(u.group || '')}
                      </div>
                    </td>
                    ${['P', 'S', 'M']
                      .map((code) => {
                        const rep = reportMap[`${u.unitId}_${code}`];
                        if (!rep) {
                          return `<td class="py-2.5 px-2 text-center"><span class="badge-red">Belum Lapor</span></td>`;
                        }
                        const locked = Boolean(rep.validation?.locked);
                        return `
                          <td class="py-2.5 px-2 text-center">
                            <button
                              type="button"
                              class="mon-open-report ${locked ? 'badge-green' : 'badge-yellow'} hover:opacity-80 cursor-pointer"
                              data-id="${escapeHtml(rep.id)}"
                              title="Klik untuk melihat laporan oleh ${escapeHtml(rep.supervisor?.name || '-')}"
                            >
                              ${locked ? 'Disetujui' : 'Tersimpan'}
                            </button>
                            <div class="text-[10px] text-slate-500 mt-0.5 truncate max-w-[120px] mx-auto">${escapeHtml(rep.supervisor?.name || '')}</div>
                          </td>
                        `;
                      })
                      .join('')}
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    host.querySelector('#mon-date')?.addEventListener('change', (e) => {
      monitorDate = e.target.value || getTodayISO();
      renderMonitoringSection(host);
    });
    host.querySelector('#mon-installation')?.addEventListener('change', (e) => {
      monitorInstallationId = e.target.value || 'ALL';
      renderMonitoringSection(host);
    });
    host.querySelector('#mon-shift')?.addEventListener('change', (e) => {
      monitorReminderShift = e.target.value;
    });
    host.querySelector('#btn-copy-reminder-wa')?.addEventListener('click', async () => {
      const text = buildMissingReminderWhatsAppText({
        date: monitorDate,
        shiftCode: monitorReminderShift,
        missingByShift,
        scheduledByShift
      });
      const ok = await copyToClipboard(text);
      callbacks.onToast(
        ok ? 'Pesan pengingat WA berhasil disalin!' : 'Gagal menyalin teks pengingat.',
        ok ? 'success' : 'error'
      );
    });
    host.querySelectorAll('.mon-open-report').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rep = dayReports.find((r) => r.id === btn.dataset.id);
        if (rep) callbacks.onLoadReport(rep, 'preview');
      });
    });
  }

  // ==================== 1B. MASTER INSTALASI ====================
  function renderInstallationsSection(host) {
    const allInsts = state.installations || [];
    const formInst = editingInstallation || {
      installationId: '',
      name: '',
      code: '',
      headName: '',
      description: '',
      active: true
    };

    const unitsByInst = {};
    for (const u of state.units || []) {
      const key = u.installationId || '';
      if (!key) continue;
      if (!unitsByInst[key]) unitsByInst[key] = [];
      unitsByInst[key].push(u);
    }

    const q = instFilter.search.trim().toLowerCase();
    const filteredInsts = allInsts.filter((inst) => {
      if (instFilter.status === 'ACTIVE' && inst.active === false) return false;
      if (instFilter.status === 'ARCHIVED' && inst.active !== false) return false;
      if (q) {
        const hay = `${inst.name || ''} ${inst.code || ''} ${inst.installationId || ''} ${inst.headName || ''} ${inst.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const mappingUnit = mappingCleanerUnitId
      ? state.units.find((u) => u.unitId === mappingCleanerUnitId) || null
      : null;

    const editingLocObj =
      editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]
        ? mappingCleanerDraft[editingCleanerLocIdx]
        : null;

    const cleanerMappingPanelHtml = mappingUnit
      ? `
        <div class="card p-4 border-2 border-teal-500 bg-teal-50/20 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge-green text-[11px]">Mapping Area Cleaner</span>
                <span class="text-xs font-mono text-slate-500">${escapeHtml(mappingUnit.unitId)}</span>
              </div>
              <h3 class="text-base font-bold text-slate-800 mt-1">
                Zona / Sub-Ruangan Cleaner — ${escapeHtml(mappingUnit.name)}
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                Atur daftar sub-ruangan (location) beserta parameter checklist kebersihan agar petugas Cleaner langsung mengenali area tugasnya.
              </p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2 shrink-0">
              <button type="button" id="btn-fill-cleaner-loc-template" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Isi Template Standar
              </button>
              <button type="button" id="btn-close-cleaner-loc" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Tutup Mapping
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form id="cleaner-loc-form" class="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 h-fit">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  ${editingLocObj ? `Edit Lokasi: ${escapeHtml(editingLocObj.name)}` : 'Tambah Sub-Ruangan (Location)'}
                </h4>
                ${
                  editingLocObj
                    ? `<button type="button" id="btn-cancel-edit-loc" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>`
                    : ''
                }
              </div>
              <div>
                <label class="label-field">Nama Sub-Ruangan / Location</label>
                <input
                  id="cloc-name"
                  type="text"
                  required
                  class="input-field"
                  placeholder="Contoh: Ruang Triase, Toilet Pasien, Koridor IGD"
                  value="${escapeHtml(editingLocObj?.name || '')}"
                />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="label-field">Tipe Lokasi</label>
                  <select id="cloc-type" class="input-field">
                    ${CLEANER_LOCATION_TYPES.map(
                      (t) =>
                        `<option value="${escapeHtml(t.id)}" ${(editingLocObj?.locationType || 'ruang_tindakan') === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                    ).join('')}
                  </select>
                </div>
                <div>
                  <label class="label-field">Kelompok Zona (Opsional)</label>
                  <input
                    id="cloc-zone"
                    type="text"
                    class="input-field"
                    placeholder="Contoh: Zona A / Zona B"
                    value="${escapeHtml(editingLocObj?.zoneGroup || '')}"
                  />
                </div>
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <label class="label-field mb-0">Parameter Checklist (1 item per baris)</label>
                  <button type="button" id="btn-reset-cloc-checks" class="text-[11px] text-teal-700 hover:underline font-medium">
                    Reset sesuai Tipe
                  </button>
                </div>
                <textarea
                  id="cloc-checks"
                  rows="5"
                  class="input-field text-base sm:text-xs"
                  placeholder="Kondisi Lantai&#10;Kondisi Dinding&#10;Kondisi Langit-langit&#10;Aroma / Bau"
                >${escapeHtml(
                  (
                    editingLocObj?.checkItems ||
                    getDefaultCheckItemsForLocationType(editingLocObj?.locationType || 'ruang_tindakan')
                  )
                    .map((c) => c.label)
                    .join('\n')
                )}</textarea>
                <p class="text-[11px] text-slate-400 mt-0.5">
                  Standar wajib: Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
                </p>
              </div>
              <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 text-sm">
                ${editingLocObj ? 'Perbarui Lokasi di Daftar' : '+ Tambah Lokasi ke Daftar'}
              </button>
            </form>

            <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Daftar Sub-Ruangan (${mappingCleanerDraft.length} Lokasi)
                </h4>
                <button type="button" id="btn-save-cleaner-locs" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                  Simpan Mapping ke Database
                </button>
              </div>
              ${
                mappingCleanerDraft.length === 0
                  ? `<div class="py-8 text-center text-xs text-slate-500">
                      Belum ada sub-ruangan yang di-mapping untuk <strong>${escapeHtml(mappingUnit.name)}</strong>.<br/>
                      Klik <strong>Isi Template Standar</strong> atau tambah manual di formulir samping.
                    </div>`
                  : `<div class="divide-y divide-slate-100">
                      ${mappingCleanerDraft
                        .map((loc, idx) => {
                          const typeMeta = CLEANER_LOCATION_TYPES.find((t) => t.id === loc.locationType);
                          return `
                            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div class="min-w-0">
                                <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                                  <span class="text-xs font-mono text-slate-400">${idx + 1}.</span>
                                  <span>${escapeHtml(loc.name)}</span>
                                  ${loc.zoneGroup ? `<span class="badge-slate text-[10px]">${escapeHtml(loc.zoneGroup)}</span>` : ''}
                                  <span class="${loc.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">${loc.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                                </div>
                                <div class="text-[11px] text-slate-500 mt-0.5">
                                  ${escapeHtml(typeMeta?.label || loc.locationType || 'Umum')} •
                                  ${(loc.checkItems || []).length} parameter: ${escapeHtml((loc.checkItems || []).map((c) => c.label).join(', '))}
                                </div>
                              </div>
                              <div class="flex flex-wrap items-center gap-1 shrink-0">
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naik">↑</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-down" data-idx="${idx}" ${idx === mappingCleanerDraft.length - 1 ? 'disabled' : ''} title="Turun">↓</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-edit-btn" data-idx="${idx}">Edit</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-toggle-btn" data-idx="${idx}">${loc.active !== false ? 'Nonaktif' : 'Aktifkan'}</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-rose-700 cloc-del-btn" data-idx="${idx}">Hapus</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          </div>
        </div>
      `
      : '';

    host.innerHTML = `
      <div class="space-y-4">
      ${cleanerMappingPanelHtml}
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
          <div class="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">
              ${editingInstallation ? `Edit Instalasi: ${escapeHtml(editingInstallation.name)}` : 'Tambah Instalasi Baru'}
            </h3>
            ${editingInstallation ? `<button type="button" id="cancel-edit-inst" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
          </div>
          <form id="inst-form" class="space-y-3">
            <div>
              <label class="label-field">Nama Instalasi</label>
              <input id="inst-name" type="text" required class="input-field" placeholder="Contoh: Instalasi Rawat Inap" value="${escapeHtml(formInst.name)}" />
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="label-field">ID Instalasi (slug unik)</label>
                <input id="inst-id" type="text" required class="input-field font-mono text-xs" placeholder="contoh: inst-rawat-inap" value="${escapeHtml(formInst.installationId)}" ${editingInstallation ? 'readonly' : ''} />
              </div>
              <div>
                <label class="label-field">Kode Singkat (Opsional)</label>
                <input id="inst-code" type="text" class="input-field uppercase" placeholder="Contoh: IRNA" value="${escapeHtml(formInst.code || '')}" />
              </div>
            </div>
            <div>
              <label class="label-field">Kepala Instalasi (Opsional)</label>
              <input id="inst-head" type="text" class="input-field" placeholder="Nama Kepala Instalasi" value="${escapeHtml(formInst.headName || '')}" />
            </div>
            <div>
              <label class="label-field">Keterangan (Opsional)</label>
              <textarea id="inst-desc" rows="3" class="input-field" placeholder="Deskripsi ruang lingkup instalasi...">${escapeHtml(formInst.description || '')}</textarea>
            </div>
            <button type="submit" class="btn-primary w-full">Simpan Instalasi</button>
          </form>
        </div>

        <div class="card p-4 lg:col-span-7 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">Master Instalasi (${filteredInsts.length} / ${allInsts.length})</h3>
            ${
              isFirebaseConfigured
                ? `<button type="button" id="btn-seed-insts" class="btn-secondary text-xs">Seed Instalasi Default</button>`
                : ''
            }
          </div>
          <p class="text-xs text-slate-500">
            Setiap ruangan dapat terhubung ke <strong>satu instalasi</strong> melalui menu <strong>Master Ruangan</strong>. Nonaktifkan instalasi yang tidak lagi digunakan (<em>soft-delete</em>) agar data historis tetap aman.
          </p>
          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input id="inst-search" type="search" class="input-field sm:col-span-8" placeholder="Cari nama, kode, atau kepala instalasi..." value="${escapeHtml(instFilter.search)}" />
            <select id="inst-filter-status" class="input-field sm:col-span-4">
              <option value="ALL" ${instFilter.status === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="ACTIVE" ${instFilter.status === 'ACTIVE' ? 'selected' : ''}>Aktif</option>
              <option value="ARCHIVED" ${instFilter.status === 'ARCHIVED' ? 'selected' : ''}>Arsip</option>
            </select>
          </div>
          <div class="divide-y divide-slate-100">
            ${
              filteredInsts.length === 0
                ? `<div class="py-6 text-center text-sm text-slate-500">Tidak ada instalasi yang cocok dengan filter.</div>`
                : filteredInsts
                    .map((inst) => {
                      const linkedUnits = unitsByInst[inst.installationId] || [];
                      return `
                        <div class="py-3 flex flex-wrap items-start justify-between gap-2">
                          <div class="min-w-0 flex-1 space-y-1">
                            <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                              <span>${escapeHtml(inst.name)}</span>
                              ${inst.code ? `<span class="badge-slate font-mono">${escapeHtml(inst.code)}</span>` : ''}
                              <span class="text-xs font-mono text-slate-400">${escapeHtml(inst.installationId)}</span>
                              <span class="${inst.active !== false ? 'badge-green' : 'badge-slate'}">${inst.active !== false ? 'Aktif' : 'Arsip'}</span>
                            </div>
                            ${
                              inst.headName || inst.description
                                ? `<div class="text-xs text-slate-500">
                                    ${inst.headName ? `Ka. Instalasi: <strong>${escapeHtml(inst.headName)}</strong>` : ''}
                                    ${inst.headName && inst.description ? ' • ' : ''}
                                    ${inst.description ? escapeHtml(inst.description) : ''}
                                  </div>`
                                : ''
                            }
                            <div class="flex flex-wrap items-center gap-1 pt-0.5">
                              <span class="text-[11px] font-semibold text-teal-800">${linkedUnits.length} Ruangan:</span>
                              ${
                                linkedUnits.length === 0
                                  ? `<span class="text-[11px] text-slate-400 italic">Belum ada ruangan terhubung</span>`
                                  : linkedUnits
                                      .map(
                                        (u) =>
                                          `<span class="inline-flex items-center rounded-md bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[11px] text-teal-800">${escapeHtml(u.name)}</span>`
                                      )
                                      .join('')
                              }
                            </div>
                          </div>
                          <div class="flex gap-1.5 shrink-0">
                            <button type="button" class="btn-secondary text-xs px-2.5 py-1 edit-inst-btn" data-id="${escapeHtml(inst.installationId)}">Edit</button>
                            <button type="button" class="btn-secondary text-xs px-2.5 py-1 toggle-inst-btn" data-id="${escapeHtml(inst.installationId)}" data-active="${inst.active !== false}">
                              ${inst.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    host.querySelector('#cancel-edit-inst')?.addEventListener('click', () => {
      editingInstallation = null;
      renderInstallationsSection(host);
    });

    host.querySelector('#inst-name')?.addEventListener('input', (e) => {
      const idInput = host.querySelector('#inst-id');
      if (idInput && !editingInstallation && !idInput.dataset.touched) {
        const slug = e.target.value
          .toLowerCase()
          .replace(/^instalasi\s+/i, 'inst-')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '');
        idInput.value = slug;
      }
    });
    host.querySelector('#inst-id')?.addEventListener('input', (e) => {
      e.target.dataset.touched = '1';
    });

    host.querySelector('#inst-search')?.addEventListener('input', (e) => {
      instFilter.search = e.target.value;
      renderInstallationsSection(host);
    });
    host.querySelector('#inst-filter-status')?.addEventListener('change', (e) => {
      instFilter.status = e.target.value;
      renderInstallationsSection(host);
    });

    host.querySelector('#btn-seed-insts')?.addEventListener('click', async () => {
      try {
        const seeded = await seedDefaultInstallationsToFirestore();
        await recordAuditLog(
          { action: 'SEED_INSTALLATIONS', target: 'installations', detail: `Seed ${seeded.length} instalasi default` },
          currentUser
        );
        callbacks.onInstallationsUpdated?.(seeded);
        callbacks.onToast('Instalasi default berhasil di-seed ke Firestore.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal seed instalasi.', 'error');
      }
    });

    host.querySelector('#inst-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const installationId = host.querySelector('#inst-id').value;
      const name = host.querySelector('#inst-name').value;
      const code = host.querySelector('#inst-code').value;
      const headName = host.querySelector('#inst-head').value;
      const description = host.querySelector('#inst-desc').value;

      try {
        const saved = await saveInstallation({
          installationId,
          name,
          code,
          headName,
          description,
          active: editingInstallation ? editingInstallation.active !== false : true
        });
        await recordAuditLog(
          {
            action: editingInstallation ? 'EDIT_INSTALLATION' : 'ADD_INSTALLATION',
            target: saved.installationId,
            detail: `${saved.name}${saved.code ? ` (${saved.code})` : ''}`
          },
          currentUser
        );
        editingInstallation = null;
        await callbacks.onRefreshInstallations?.();
        callbacks.onToast('Data instalasi berhasil disimpan.', 'success');
        renderInstallationsSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan instalasi.', 'error');
      }
    });

    host.querySelectorAll('.edit-inst-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingInstallation = (state.installations || []).find((i) => i.installationId === btn.dataset.id) || null;
        renderInstallationsSection(host);
      });
    });

    host.querySelectorAll('.toggle-inst-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextActive = btn.dataset.active !== 'true';
        try {
          await toggleInstallationActive(btn.dataset.id, nextActive);
          await recordAuditLog(
            { action: nextActive ? 'ACTIVATE_INSTALLATION' : 'ARCHIVE_INSTALLATION', target: btn.dataset.id },
            currentUser
          );
          await callbacks.onRefreshInstallations?.();
          callbacks.onToast(nextActive ? 'Instalasi diaktifkan kembali.' : 'Instalasi diarsipkan.', 'success');
          renderInstallationsSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status instalasi.', 'error');
        }
      });
    });
  }

  // ==================== 2. MASTER RUANGAN ====================
  function renderUnitsSection(host) {
    const instList = state.installations || [];
    const instMap = getInstallationsMap();
    const formUnit = editingUnit || {
      unitId: '',
      name: '',
      group: 'Pelayanan Umum',
      installationId: '',
      building: '',
      floor: null,
      active: true,
      checklistItems: [
        { id: 'c1', label: 'Kebersihan area pelayanan & toilet' },
        { id: 'c2', label: 'Kesiapan alat & fasilitas utama' }
      ],
      sdmCategories: DEFAULT_SDM_CATEGORIES
    };

    const selectableInsts = instList.filter(
      (i) => i.active !== false || i.installationId === formUnit.installationId
    );
    const visibleUnits = state.units.filter((u) => {
      if (unitBuildingFilter === 'NONE' && u.building && u.floor) return false;
      if (unitBuildingFilter !== 'ALL' && unitBuildingFilter !== 'NONE' && u.building !== unitBuildingFilter) return false;
      if (unitInstallationFilter === 'ALL') return true;
      if (unitInstallationFilter === 'NONE') return !u.installationId;
      return u.installationId === unitInstallationFilter;
    });

    const mappingUnit = mappingCleanerUnitId
      ? state.units.find((u) => u.unitId === mappingCleanerUnitId) || null
      : null;

    const editingLocObj =
      editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]
        ? mappingCleanerDraft[editingCleanerLocIdx]
        : null;

    const cleanerMappingPanelHtml = mappingUnit
      ? `
        <div class="card p-4 border-2 border-teal-500 bg-teal-50/20 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge-green text-[11px]">Mapping Area Cleaner</span>
                <span class="text-xs font-mono text-slate-500">${escapeHtml(mappingUnit.unitId)}</span>
              </div>
              <h3 class="text-base font-bold text-slate-800 mt-1">
                Zona / Sub-Ruangan Cleaner — ${escapeHtml(mappingUnit.name)}
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                Atur daftar sub-ruangan (location) beserta parameter checklist kebersihan agar petugas Cleaner langsung mengenali area tugasnya.
              </p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2 shrink-0">
              <button type="button" id="btn-fill-cleaner-loc-template" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Isi Template Standar
              </button>
              <button type="button" id="btn-close-cleaner-loc" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Tutup Mapping
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form id="cleaner-loc-form" class="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 h-fit">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  ${editingLocObj ? `Edit Lokasi: ${escapeHtml(editingLocObj.name)}` : 'Tambah Sub-Ruangan (Location)'}
                </h4>
                ${
                  editingLocObj
                    ? `<button type="button" id="btn-cancel-edit-loc" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>`
                    : ''
                }
              </div>
              <div>
                <label class="label-field">Nama Sub-Ruangan / Location</label>
                <input
                  id="cloc-name"
                  type="text"
                  required
                  class="input-field"
                  placeholder="Contoh: Ruang Triase, Toilet Pasien, Koridor IGD"
                  value="${escapeHtml(editingLocObj?.name || '')}"
                />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="label-field">Tipe Lokasi</label>
                  <select id="cloc-type" class="input-field">
                    ${CLEANER_LOCATION_TYPES.map(
                      (t) =>
                        `<option value="${escapeHtml(t.id)}" ${(editingLocObj?.locationType || 'ruang_tindakan') === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                    ).join('')}
                  </select>
                </div>
                <div>
                  <label class="label-field">Kelompok Zona (Opsional)</label>
                  <input
                    id="cloc-zone"
                    type="text"
                    class="input-field"
                    placeholder="Contoh: Zona A / Zona B"
                    value="${escapeHtml(editingLocObj?.zoneGroup || '')}"
                  />
                </div>
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <label class="label-field mb-0">Parameter Checklist (1 item per baris)</label>
                  <button type="button" id="btn-reset-cloc-checks" class="text-[11px] text-teal-700 hover:underline font-medium">
                    Reset sesuai Tipe
                  </button>
                </div>
                <textarea
                  id="cloc-checks"
                  rows="5"
                  class="input-field text-base sm:text-xs"
                  placeholder="Kondisi Lantai&#10;Kondisi Dinding&#10;Kondisi Langit-langit&#10;Aroma / Bau"
                >${escapeHtml(
                  (
                    editingLocObj?.checkItems ||
                    getDefaultCheckItemsForLocationType(editingLocObj?.locationType || 'ruang_tindakan')
                  )
                    .map((c) => c.label)
                    .join('\n')
                )}</textarea>
                <p class="text-[11px] text-slate-400 mt-0.5">
                  Standar wajib: Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
                </p>
              </div>
              <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 text-sm">
                ${editingLocObj ? 'Perbarui Lokasi di Daftar' : '+ Tambah Lokasi ke Daftar'}
              </button>
            </form>

            <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Daftar Sub-Ruangan (${mappingCleanerDraft.length} Lokasi)
                </h4>
                <button type="button" id="btn-save-cleaner-locs" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                  Simpan Mapping ke Database
                </button>
              </div>
              ${
                mappingCleanerDraft.length === 0
                  ? `<div class="py-8 text-center text-xs text-slate-500">
                      Belum ada sub-ruangan yang di-mapping untuk <strong>${escapeHtml(mappingUnit.name)}</strong>.<br/>
                      Klik <strong>Isi Template Standar</strong> atau tambah manual di formulir samping.
                    </div>`
                  : `<div class="divide-y divide-slate-100">
                      ${mappingCleanerDraft
                        .map((loc, idx) => {
                          const typeMeta = CLEANER_LOCATION_TYPES.find((t) => t.id === loc.locationType);
                          return `
                            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div class="min-w-0">
                                <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                                  <span class="text-xs font-mono text-slate-400">${idx + 1}.</span>
                                  <span>${escapeHtml(loc.name)}</span>
                                  ${loc.zoneGroup ? `<span class="badge-slate text-[10px]">${escapeHtml(loc.zoneGroup)}</span>` : ''}
                                  <span class="${loc.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">${loc.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                                </div>
                                <div class="text-[11px] text-slate-500 mt-0.5">
                                  ${escapeHtml(typeMeta?.label || loc.locationType || 'Umum')} •
                                  ${(loc.checkItems || []).length} parameter: ${escapeHtml((loc.checkItems || []).map((c) => c.label).join(', '))}
                                </div>
                              </div>
                              <div class="flex flex-wrap items-center gap-1 shrink-0">
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naik">↑</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-down" data-idx="${idx}" ${idx === mappingCleanerDraft.length - 1 ? 'disabled' : ''} title="Turun">↓</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-edit-btn" data-idx="${idx}">Edit</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-toggle-btn" data-idx="${idx}">${loc.active !== false ? 'Nonaktif' : 'Aktifkan'}</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-rose-700 cloc-del-btn" data-idx="${idx}">Hapus</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          </div>
        </div>
      `
      : '';

    host.innerHTML = `
      <div class="space-y-4">
      ${cleanerMappingPanelHtml}
      ${(() => {
        const missing = (state.units || []).filter((u) => !u.building || !u.floor).length;
        return missing > 0
          ? `<div class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <span><strong>${missing} ruangan</strong> belum memiliki Gedung/Lantai. Setiap ruangan wajib memiliki Gedung &amp; Lantai.</span>
              <button type="button" id="btn-show-missing-loc" class="btn-secondary touch-manipulation text-xs py-2 px-3 w-full sm:w-auto">Tampilkan &amp; Lengkapi</button>
            </div>`
          : '';
      })()}
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
          <div class="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">${editingUnit ? `Edit Ruangan: ${escapeHtml(editingUnit.name)}` : 'Tambah Ruangan Baru'}</h3>
            ${editingUnit ? `<button type="button" id="cancel-edit-unit" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
          </div>
          <form id="unit-form" class="space-y-3">
            <div>
              <label class="label-field">ID Ruangan (slug unik)</label>
              <input id="u-id" type="text" required class="input-field" placeholder="contoh: igd, icu, poli-saraf" value="${escapeHtml(formUnit.unitId)}" ${editingUnit ? 'readonly' : ''} />
            </div>
            <div>
              <label class="label-field">Nama Ruangan</label>
              <input id="u-name" type="text" required class="input-field" placeholder="Contoh: IGD / Poliklinik Saraf" value="${escapeHtml(formUnit.name)}" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="label-field">Gedung <span class="text-rose-600">*</span></label>
                <select id="u-building" required class="input-field touch-manipulation">
                  <option value="">-- Pilih --</option>
                  ${BUILDING_OPTIONS.map((b) => `<option value="${b.id}" ${formUnit.building === b.id ? 'selected' : ''}>${b.label}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="label-field">Lantai <span class="text-rose-600">*</span></label>
                <select id="u-floor" required class="input-field touch-manipulation">
                  <option value="">-- Pilih --</option>
                  ${FLOOR_OPTIONS.map((f) => `<option value="${f}" ${normalizeFloor(formUnit.floor) === f ? 'selected' : ''}>${formatFloorLabel(f)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div>
              <label class="label-field">Instalasi (1 Ruangan = 1 Instalasi)</label>
              <select id="u-installation" class="input-field">
                <option value="">-- Belum ditentukan --</option>
                ${selectableInsts
                  .map(
                    (inst) =>
                      `<option value="${escapeHtml(inst.installationId)}" ${formUnit.installationId === inst.installationId ? 'selected' : ''}>${escapeHtml(inst.name)}${inst.code ? ` (${escapeHtml(inst.code)})` : ''}${inst.active === false ? ' [Arsip]' : ''}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div>
              <label class="label-field">Kelompok Layanan</label>
              <input id="u-group" type="text" class="input-field" placeholder="Pelayanan Kritis / Rawat Inap / Penunjang" value="${escapeHtml(formUnit.group || '')}" />
            </div>
            <div>
              <label class="label-field">Kategori SDM Ruangan (1 kategori per baris)</label>
              <textarea id="u-sdm" rows="4" class="input-field font-mono text-xs" placeholder="Format: id | Label (atau cukup Label saja)">${escapeHtml((formUnit.sdmCategories && formUnit.sdmCategories.length ? formUnit.sdmCategories : DEFAULT_SDM_CATEGORIES).map((c) => `${c.id} | ${c.label}`).join('\n'))}</textarea>
              <p class="text-[11px] text-slate-400 mt-0.5">Contoh: <code>asper | SDM Asper</code>. Jika tanpa <code>|</code>, ID dibuat otomatis.</p>
            </div>
            <div>
              <label class="label-field">Item Ceklis Kritis (1 item per baris)</label>
              <textarea id="u-checklist" rows="5" class="input-field" placeholder="Tulis satu item ceklis per baris...">${escapeHtml((formUnit.checklistItems || []).map((c) => c.label).join('\n'))}</textarea>
            </div>
            <button type="submit" class="btn-primary w-full">Simpan Konfigurasi Ruangan</button>
          </form>
        </div>

        <div class="card p-4 lg:col-span-7 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">Master Ruangan (${visibleUnits.length} / ${state.units.length} Unit)</h3>
            <div class="flex flex-wrap items-center gap-2">
              <select id="unit-filter-building" class="input-field py-1.5 text-xs w-full sm:w-36">
                <option value="ALL" ${unitBuildingFilter === 'ALL' ? 'selected' : ''}>Semua Gedung</option>
                ${BUILDING_OPTIONS.map((b) => `<option value="${b.id}" ${unitBuildingFilter === b.id ? 'selected' : ''}>${b.label}</option>`).join('')}
                <option value="NONE" ${unitBuildingFilter === 'NONE' ? 'selected' : ''}>Belum Ada Gedung/Lantai</option>
              </select>
              <select id="unit-filter-inst" class="input-field py-1.5 text-xs w-full sm:w-48">
                <option value="ALL" ${unitInstallationFilter === 'ALL' ? 'selected' : ''}>Semua Instalasi</option>
                ${instList
                  .map(
                    (i) =>
                      `<option value="${escapeHtml(i.installationId)}" ${unitInstallationFilter === i.installationId ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
                  )
                  .join('')}
                <option value="NONE" ${unitInstallationFilter === 'NONE' ? 'selected' : ''}>Belum Ada Instalasi</option>
              </select>
              ${
                isFirebaseConfigured
                  ? `<button type="button" id="btn-seed-units" class="btn-secondary text-xs">Seed 15 Ruangan Default</button>`
                  : ''
              }
            </div>
          </div>
          <p class="text-xs text-slate-500">
            Nonaktifkan ruangan yang sudah tidak digunakan (<em>soft-delete</em>) agar histori laporan bulanan & tahunan tetap utuh.
          </p>
          <div class="divide-y divide-slate-100">
            ${
              visibleUnits.length === 0
                ? `<div class="py-6 text-center text-sm text-slate-500">Tidak ada ruangan pada instalasi yang dipilih.</div>`
                : visibleUnits
                    .map((u) => {
                      const inst = u.installationId ? instMap[u.installationId] : null;
                      return `
                        <div class="py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                              <span>${escapeHtml(u.name)}</span>
                              <span class="text-xs font-mono text-slate-400">${escapeHtml(u.unitId)}</span>
                              <span class="${u.active !== false ? 'badge-green' : 'badge-slate'}">${u.active !== false ? 'Aktif' : 'Arsip'}</span>
                            </div>
                            <div class="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                              ${
                                formatUnitLocation(u)
                                  ? `<span class="inline-flex items-center rounded bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800">${escapeHtml(formatUnitLocation(u))}</span>`
                                  : `<span class="inline-flex items-center rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[11px] text-rose-800">Gedung/Lantai belum diisi</span>`
                              }
                              ${
                                inst
                                  ? `<span class="inline-flex items-center rounded bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[11px] font-medium text-teal-800">${escapeHtml(inst.name)}</span>`
                                  : `<span class="inline-flex items-center rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[11px] text-amber-800">Belum ada instalasi</span>`
                              }
                              <span>${escapeHtml(u.group || '-')} • ${(u.sdmCategories || DEFAULT_SDM_CATEGORIES).length} kategori SDM • ${(u.checklistItems || []).length} ceklis kritis • <strong class="${(u.cleanerLocations || []).filter((l) => l.active !== false).length > 0 ? 'text-teal-700' : 'text-amber-700'}">${(u.cleanerLocations || []).filter((l) => l.active !== false).length} zona cleaner</strong></span>
                            </div>
                          </div>
                          <div class="flex flex-wrap gap-1.5">
                            <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-teal-800 border-teal-300 bg-teal-50/60 hover:bg-teal-100 map-cleaner-loc-btn" data-id="${escapeHtml(u.unitId)}">Zona Cleaner (${(u.cleanerLocations || []).filter((l) => l.active !== false).length})</button>
                            <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 edit-unit-btn" data-id="${escapeHtml(u.unitId)}">Edit</button>
                            <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 toggle-unit-btn" data-id="${escapeHtml(u.unitId)}" data-active="${u.active !== false}">
                              ${u.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>
                          </div>
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>
        </div>
      </div>
      </div>
    `;

    host.querySelector('#cancel-edit-unit')?.addEventListener('click', () => {
      editingUnit = null;
      renderUnitsSection(host);
    });

    host.querySelector('#btn-show-missing-loc')?.addEventListener('click', () => {
      unitBuildingFilter = 'NONE';
      unitInstallationFilter = 'ALL';
      renderUnitsSection(host);
    });

    host.querySelector('#unit-filter-building')?.addEventListener('change', (e) => {
      unitBuildingFilter = e.target.value || 'ALL';
      renderUnitsSection(host);
    });

    host.querySelector('#unit-filter-inst')?.addEventListener('change', (e) => {
      unitInstallationFilter = e.target.value || 'ALL';
      renderUnitsSection(host);
    });

    host.querySelector('#btn-seed-units')?.addEventListener('click', async () => {
      try {
        const seeded = await seedDefaultUnitsToFirestore();
        await recordAuditLog({ action: 'SEED_UNITS', target: 'unit_configs', detail: 'Seed 15 ruangan default' }, currentUser);
        callbacks.onUnitsUpdated(seeded);
        callbacks.onToast('15 ruangan default berhasil di-seed ke Firestore.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal seed ruangan.', 'error');
      }
    });

    host.querySelector('#unit-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const unitId = host.querySelector('#u-id').value;
      const name = host.querySelector('#u-name').value;
      const installationId = host.querySelector('#u-installation')?.value || '';
      const building = host.querySelector('#u-building')?.value || '';
      const floor = normalizeFloor(host.querySelector('#u-floor')?.value);
      if (!building || !floor) {
        callbacks.onToast('Gedung dan Lantai wajib dipilih untuk setiap ruangan.', 'error');
        return;
      }
      const group = host.querySelector('#u-group').value;
      const lines = host
        .querySelector('#u-checklist')
        .value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const checklistItems = lines.map((label, idx) => ({ id: `c${idx + 1}`, label }));

      const sdmLines = host
        .querySelector('#u-sdm')
        .value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const usedSdmIds = new Set();
      const parsedSdmCategories = sdmLines
        .map((line, idx) => {
          const parts = line.split('|');
          let rawId = '';
          let label = '';
          if (parts.length >= 2) {
            rawId = parts[0].trim();
            label = parts.slice(1).join('|').trim();
          } else {
            label = line;
            rawId = line;
          }
          if (!label) return null;
          let slug = rawId
            .toLowerCase()
            .replace(/^sdm\s+/i, '')
            .replace(/[^a-z0-9]+/g, '')
            .slice(0, 24);
          if (!slug) slug = `sdm${idx + 1}`;
          let uniqueId = slug;
          let suffix = 2;
          while (usedSdmIds.has(uniqueId)) {
            uniqueId = `${slug}${suffix}`;
            suffix += 1;
          }
          usedSdmIds.add(uniqueId);
          return { id: uniqueId, label };
        })
        .filter(Boolean);
      const sdmCategories =
        parsedSdmCategories.length > 0 ? parsedSdmCategories : DEFAULT_SDM_CATEGORIES;

      try {
        await saveUnitConfig({
          unitId,
          name,
          group,
          installationId,
          building,
          floor,
          active: editingUnit ? editingUnit.active !== false : true,
          checklistItems,
          sdmCategories
        });
        const instName = installationId && instMap[installationId] ? instMap[installationId].name : 'Tanpa Instalasi';
        await recordAuditLog(
          {
            action: editingUnit ? 'EDIT_UNIT' : 'ADD_UNIT',
            target: unitId,
            detail: `${name} | Gedung ${building} ${formatFloorLabel(floor)} | Instalasi: ${instName} (${sdmCategories.length} SDM, ${checklistItems.length} ceklis)`
          },
          currentUser
        );
        editingUnit = null;
        await callbacks.onRefreshUnits();
        callbacks.onToast('Konfigurasi ruangan berhasil disimpan.', 'success');
        renderUnitsSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan ruangan.', 'error');
      }
    });

    host.querySelectorAll('.map-cleaner-loc-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetUnit = state.units.find((u) => u.unitId === btn.dataset.id);
        if (!targetUnit) return;
        mappingCleanerUnitId = targetUnit.unitId;
        mappingCleanerDraft = structuredClone(
          Array.isArray(targetUnit.cleanerLocations) ? targetUnit.cleanerLocations : []
        );
        editingCleanerLocIdx = -1;
        renderUnitsSection(host);
        host.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    if (mappingUnit) {
      host.querySelector('#btn-close-cleaner-loc')?.addEventListener('click', () => {
        mappingCleanerUnitId = null;
        mappingCleanerDraft = [];
        editingCleanerLocIdx = -1;
        renderUnitsSection(host);
      });

      host.querySelector('#btn-cancel-edit-loc')?.addEventListener('click', () => {
        editingCleanerLocIdx = -1;
        renderUnitsSection(host);
      });

      const clocTypeEl = host.querySelector('#cloc-type');
      const clocChecksEl = host.querySelector('#cloc-checks');
      host.querySelector('#btn-reset-cloc-checks')?.addEventListener('click', () => {
        const items = getDefaultCheckItemsForLocationType(clocTypeEl?.value || 'umum');
        if (clocChecksEl) clocChecksEl.value = items.map((c) => c.label).join('\n');
      });
      clocTypeEl?.addEventListener('change', () => {
        if (editingCleanerLocIdx < 0 && clocChecksEl) {
          const items = getDefaultCheckItemsForLocationType(clocTypeEl.value);
          clocChecksEl.value = items.map((c) => c.label).join('\n');
        }
      });

      host.querySelector('#btn-fill-cleaner-loc-template')?.addEventListener('click', () => {
        const tpl = buildTemplateCleanerLocations(mappingUnit.unitId);
        const existingNames = new Set(mappingCleanerDraft.map((l) => l.name.toLowerCase()));
        let added = 0;
        for (const item of tpl) {
          if (!existingNames.has(item.name.toLowerCase())) {
            mappingCleanerDraft.push({ ...item, order: mappingCleanerDraft.length + 1 });
            added += 1;
          }
        }
        callbacks.onToast(
          added > 0
            ? `${added} lokasi standar ditambahkan ke daftar. Klik "Simpan Mapping ke Database" untuk menyimpan.`
            : 'Semua lokasi template standar sudah ada di daftar.',
          added > 0 ? 'success' : 'warning'
        );
        renderUnitsSection(host);
      });

      host.querySelector('#cleaner-loc-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = String(host.querySelector('#cloc-name')?.value || '').trim();
        const locationType = String(clocTypeEl?.value || 'umum').trim();
        const zoneGroup = String(host.querySelector('#cloc-zone')?.value || '').trim();
        const checkLines = String(clocChecksEl?.value || '')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!name) {
          callbacks.onToast('Nama sub-ruangan wajib diisi.', 'error');
          return;
        }
        const checkItems = (
          checkLines.length > 0
            ? checkLines
            : getDefaultCheckItemsForLocationType(locationType).map((c) => c.label)
        ).map((label, idx) => ({
          id: label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 28) || `chk_${idx + 1}`,
          label
        }));

        if (editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]) {
          const prev = mappingCleanerDraft[editingCleanerLocIdx];
          mappingCleanerDraft[editingCleanerLocIdx] = {
            ...prev,
            name,
            locationType,
            zoneGroup,
            checkItems
          };
          editingCleanerLocIdx = -1;
          callbacks.onToast('Sub-ruangan diperbarui di daftar. Klik "Simpan Mapping ke Database".', 'success');
        } else {
          const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || `loc-${Date.now()}`;
          mappingCleanerDraft.push({
            locationId: `${mappingUnit.unitId}-${slug}`,
            name,
            locationType,
            zoneGroup,
            order: mappingCleanerDraft.length + 1,
            active: true,
            checkItems
          });
          callbacks.onToast('Sub-ruangan ditambahkan ke daftar. Klik "Simpan Mapping ke Database".', 'success');
        }
        renderUnitsSection(host);
      });

      host.querySelectorAll('.cloc-edit-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          editingCleanerLocIdx = Number(btn.dataset.idx);
          renderUnitsSection(host);
        });
      });

      host.querySelectorAll('.cloc-toggle-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (!mappingCleanerDraft[idx]) return;
          mappingCleanerDraft[idx].active = mappingCleanerDraft[idx].active === false;
          renderUnitsSection(host);
        });
      });

      host.querySelectorAll('.cloc-del-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          mappingCleanerDraft.splice(idx, 1);
          mappingCleanerDraft.forEach((l, i) => {
            l.order = i + 1;
          });
          if (editingCleanerLocIdx === idx) editingCleanerLocIdx = -1;
          renderUnitsSection(host);
        });
      });

      host.querySelectorAll('.cloc-move-up').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (idx <= 0) return;
          [mappingCleanerDraft[idx - 1], mappingCleanerDraft[idx]] = [
            mappingCleanerDraft[idx],
            mappingCleanerDraft[idx - 1]
          ];
          mappingCleanerDraft.forEach((l, i) => {
            l.order = i + 1;
          });
          renderUnitsSection(host);
        });
      });

      host.querySelectorAll('.cloc-move-down').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          if (idx < 0 || idx >= mappingCleanerDraft.length - 1) return;
          [mappingCleanerDraft[idx + 1], mappingCleanerDraft[idx]] = [
            mappingCleanerDraft[idx],
            mappingCleanerDraft[idx + 1]
          ];
          mappingCleanerDraft.forEach((l, i) => {
            l.order = i + 1;
          });
          renderUnitsSection(host);
        });
      });

      host.querySelector('#btn-save-cleaner-locs')?.addEventListener('click', async () => {
        try {
          const saved = await saveUnitCleanerLocations(mappingUnit.unitId, mappingCleanerDraft);
          await recordAuditLog(
            {
              action: 'MAP_CLEANER_LOCATIONS',
              target: mappingUnit.unitId,
              detail: `${mappingUnit.name} (${saved.length} zona/sub-ruangan cleaner)`
            },
            currentUser
          );
          await callbacks.onRefreshUnits();
          mappingCleanerDraft = structuredClone(saved);
          editingCleanerLocIdx = -1;
          callbacks.onToast(`Mapping ${saved.length} zona cleaner untuk ${mappingUnit.name} berhasil disimpan.`, 'success');
          renderUnitsSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menyimpan mapping zona cleaner.', 'error');
        }
      });
    }

    host.querySelectorAll('.edit-unit-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingUnit = state.units.find((u) => u.unitId === btn.dataset.id) || null;
        renderUnitsSection(host);
      });
    });

    host.querySelectorAll('.toggle-unit-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextActive = btn.dataset.active !== 'true';
        try {
          await toggleUnitActive(btn.dataset.id, nextActive);
          await recordAuditLog(
            { action: nextActive ? 'ACTIVATE_UNIT' : 'ARCHIVE_UNIT', target: btn.dataset.id },
            currentUser
          );
          await callbacks.onRefreshUnits();
          callbacks.onToast(nextActive ? 'Ruangan diaktifkan kembali.' : 'Ruangan diarsipkan.', 'success');
          renderUnitsSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status ruangan.', 'error');
        }
      });
    });
  }

  // ==================== 3. KELOLA USER (SEARCH, FILTER, CSV IMPORT) ====================
  function getFilteredUsers() {
    const q = userFilter.search.trim().toLowerCase();
    return usersList.filter((u) => {
      const roles = normalizeUserRoles(u);
      if (userFilter.role !== 'ALL' && !roles.includes(userFilter.role)) return false;
      if (userFilter.status === 'ACTIVE' && (u.isInvite || u.active === false || isGuestUser(u))) return false;
      if (userFilter.status === 'GUEST' && (u.isInvite || !isGuestUser(u))) return false;
      if (userFilter.status === 'INVITE' && !u.isInvite) return false;
      if (userFilter.status === 'INACTIVE' && (u.isInvite || u.active !== false)) return false;
      if (q) {
        const hay = `${u.displayName || ''} ${u.username || ''} ${u.email || ''} ${u.nip || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderUsersListDom(host) {
    const listWrap = host.querySelector('#users-list-wrap');
    const countBadge = host.querySelector('#users-filtered-count');
    if (!listWrap) return;

    const filtered = getFilteredUsers();
    if (countBadge) countBadge.textContent = `${filtered.length} / ${usersList.length}`;

    if (filtered.length === 0) {
      listWrap.innerHTML = `<div class="py-6 text-center text-sm text-slate-500">Tidak ada pengguna yang cocok dengan pencarian/filter.</div>`;
      return;
    }

    listWrap.innerHTML = filtered
      .map((u) => {
        const isSelf = u.uid === currentUser.uid;
        const uRoles = normalizeUserRoles(u);
        const hasAllUnitRole = uRoles.includes('admin') || uRoles.includes('manajemen');
        return `
          <div class="py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div class="min-w-0">
              <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                <span>${escapeHtml(u.displayName || u.username)}</span>
                <span class="text-xs font-mono text-slate-400">@${escapeHtml(u.username || u.uid)}</span>
                ${uRoles.map((r) => `<span class="badge-slate uppercase">${escapeHtml(r)}</span>`).join('')}
                ${
                  u.isInvite
                    ? `<span class="badge-yellow">Menunggu Login Google</span>`
                    : isGuestUser(u)
                      ? `<span class="badge-yellow">${u.approvalStatus === 'rejected' ? 'Ditolak (Guest)' : `Menunggu Validasi (${escapeHtml((u.requestedRole || '').toUpperCase())})`}</span>`
                      : `<span class="${u.active !== false ? 'badge-green' : 'badge-red'}">${u.active !== false ? 'Aktif' : 'Nonaktif'}</span>`
                }
              </div>
              <div class="text-xs text-slate-600 flex flex-wrap gap-x-3">
                ${u.email ? `<span class="text-teal-700 font-medium">${escapeHtml(u.email)}</span>` : ''}
                ${u.nip ? `<span>NIP: ${escapeHtml(u.nip)}</span>` : ''}
                ${u.gender ? `<span>${escapeHtml(u.gender)}</span>` : ''}
              </div>
              <div class="text-xs text-slate-500">
                Ruangan: ${hasAllUnitRole ? 'Semua Ruangan' : (u.units || []).join(', ') || '-'}
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              ${
                !u.isInvite && u.uid
                  ? `<button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 view-user-docs-btn" data-uid="${escapeHtml(u.uid)}" title="Lihat berkas KTP & NPWP">Berkas</button>`
                  : ''
              }
              ${
                u.email && !u.isInvite
                  ? `<button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 reset-user-pw-btn" data-uid="${escapeHtml(u.uid)}" title="Kirim email reset password">Reset PW</button>`
                  : ''
              }
              <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 edit-user-btn" data-uid="${escapeHtml(u.uid)}">Edit</button>
              ${
                isSelf
                  ? ''
                  : `<button type="button" class="btn-danger touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 delete-user-btn" data-uid="${escapeHtml(u.uid)}">Hapus</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    listWrap.querySelectorAll('.view-user-docs-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = usersList.find((u) => u.uid === btn.dataset.uid);
        if (!target) return;
        const label = target.displayName || target.username || target.email;
        btn.disabled = true;
        try {
          const docData = await getUserDocuments(target.uid);
          const ktp = docData?.ktp;
          const npwp = docData?.npwp;
          await Swal.fire({
            title: `Berkas: ${label}`,
            width: '620px',
            confirmButtonText: 'Tutup',
            confirmButtonColor: '#0d9488',
            customClass: {
              popup: 'w-[94vw] max-w-xl rounded-2xl',
              confirmButton: 'w-full sm:w-auto py-2.5 touch-manipulation'
            },
            html: `
              <div class="text-left space-y-3 text-xs">
                <div class="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="font-bold text-slate-800">1. File KTP</span>
                    <span class="${ktp?.base64 ? 'badge-green' : 'badge-slate'}">${ktp?.base64 ? 'Tersedia' : 'Belum diunggah'}</span>
                  </div>
                  ${
                    ktp?.base64
                      ? `
                        <img src="${escapeHtml(ktp.base64)}" alt="KTP ${escapeHtml(label)}" class="w-full max-h-60 object-contain rounded-lg border border-slate-200 bg-slate-50" />
                        <div class="text-[11px] text-slate-500">
                          ${escapeHtml(ktp.originalName || 'ktp.jpg')}${ktp.updatedAt ? ` • Diperbarui: ${escapeHtml(new Date(ktp.updatedAt).toLocaleString('id-ID'))}` : ''}
                        </div>
                      `
                      : `<div class="text-slate-500">Pengguna belum mengunggah foto KTP.</div>`
                  }
                </div>
                <div class="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div class="flex items-center justify-between">
                    <span class="font-bold text-slate-800">2. NPWP</span>
                    <span class="${npwp?.number || npwp?.base64 ? 'badge-green' : 'badge-slate'}">${npwp?.number || npwp?.base64 ? 'Tersedia' : 'Belum diisi'}</span>
                  </div>
                  <div class="text-slate-700">Nomor NPWP: <strong class="font-mono">${escapeHtml(npwp?.number || '-')}</strong></div>
                  ${
                    npwp?.base64
                      ? `<img src="${escapeHtml(npwp.base64)}" alt="NPWP ${escapeHtml(label)}" class="w-full max-h-60 object-contain rounded-lg border border-slate-200 bg-slate-50" />`
                      : `<div class="text-slate-500">Foto/scan kartu NPWP belum diunggah.</div>`
                  }
                </div>
              </div>
            `
          });
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal memuat berkas pengguna.', 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    listWrap.querySelectorAll('.reset-user-pw-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = usersList.find((u) => u.uid === btn.dataset.uid);
        if (!target?.email) return;
        const label = target.displayName || target.username || target.email;
        const okReset = await confirmDialog({
          title: 'Kirim Email Reset Password?',
          text: `Kirim tautan reset password ke ${target.email} (${label})?`,
          confirmText: 'Ya, Kirim Email',
          icon: 'question'
        });
        if (!okReset) return;
        try {
          const res = await sendUserPasswordReset(target.email);
          await recordAuditLog(
            { action: 'SEND_PASSWORD_RESET', target: target.email, detail: label },
            currentUser
          );
          if (res.mode === 'firebase') {
            callbacks.onToast(`Email reset password terkirim ke ${target.email}.`, 'success');
          } else {
            callbacks.onToast(`Mode lokal: gunakan Edit User untuk mengubah akses ${target.email}.`, 'warning');
          }
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengirim email reset password.', 'error');
        }
      });
    });

    listWrap.querySelectorAll('.edit-user-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingUser = usersList.find((u) => u.uid === btn.dataset.uid) || null;
        renderUsersSection(host);
      });
    });

    listWrap.querySelectorAll('.delete-user-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = usersList.find((u) => u.uid === btn.dataset.uid);
        if (!target) return;
        const label = target.displayName || target.email || target.username;
        const okDelUser = await confirmDialog({
          title: 'Hapus Pengguna?',
          text: `Hapus akses pengguna "${label}"?`,
          confirmText: 'Ya, Hapus',
          icon: 'warning',
          danger: true
        });
        if (!okDelUser) return;
        try {
          await deleteUserProfile(target, currentUser);
          await recordAuditLog(
            { action: 'DELETE_USER', target: target.email || target.username || target.uid, detail: label },
            currentUser
          );
          if (editingUser?.uid === target.uid) editingUser = null;
          usersList = await listUsers();
          await callbacks.onRefreshUsers?.();
          callbacks.onToast(`Pengguna "${label}" berhasil dihapus.`, 'success');
          renderUsersListDom(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus pengguna.', 'error');
        }
      });
    });
  }

  function renderUsersSection(host) {
    const formUser = editingUser || {
      uid: '',
      email: '',
      username: '',
      displayName: '',
      nip: '',
      role: 'supervisor',
      roles: ['supervisor'],
      units: ['igd'],
      active: true
    };
    const assignedSet = new Set(formUser.units || []);
    const assignedRolesSet = new Set(normalizeUserRoles(formUser));
    const roleConfigs = state.roles && state.roles.length > 0
      ? state.roles
      : ALL_ROLES.map((r) => ({ roleId: r, name: r.toUpperCase(), active: true }));
    const selectableRoles = roleConfigs.filter(
      (r) => r.active !== false || assignedRolesSet.has(r.roleId)
    );

    const mappingUnit = mappingCleanerUnitId
      ? state.units.find((u) => u.unitId === mappingCleanerUnitId) || null
      : null;

    const editingLocObj =
      editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]
        ? mappingCleanerDraft[editingCleanerLocIdx]
        : null;

    const cleanerMappingPanelHtml = mappingUnit
      ? `
        <div class="card p-4 border-2 border-teal-500 bg-teal-50/20 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge-green text-[11px]">Mapping Area Cleaner</span>
                <span class="text-xs font-mono text-slate-500">${escapeHtml(mappingUnit.unitId)}</span>
              </div>
              <h3 class="text-base font-bold text-slate-800 mt-1">
                Zona / Sub-Ruangan Cleaner — ${escapeHtml(mappingUnit.name)}
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                Atur daftar sub-ruangan (location) beserta parameter checklist kebersihan agar petugas Cleaner langsung mengenali area tugasnya.
              </p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2 shrink-0">
              <button type="button" id="btn-fill-cleaner-loc-template" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Isi Template Standar
              </button>
              <button type="button" id="btn-close-cleaner-loc" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Tutup Mapping
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form id="cleaner-loc-form" class="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 h-fit">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  ${editingLocObj ? `Edit Lokasi: ${escapeHtml(editingLocObj.name)}` : 'Tambah Sub-Ruangan (Location)'}
                </h4>
                ${
                  editingLocObj
                    ? `<button type="button" id="btn-cancel-edit-loc" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>`
                    : ''
                }
              </div>
              <div>
                <label class="label-field">Nama Sub-Ruangan / Location</label>
                <input
                  id="cloc-name"
                  type="text"
                  required
                  class="input-field"
                  placeholder="Contoh: Ruang Triase, Toilet Pasien, Koridor IGD"
                  value="${escapeHtml(editingLocObj?.name || '')}"
                />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="label-field">Tipe Lokasi</label>
                  <select id="cloc-type" class="input-field">
                    ${CLEANER_LOCATION_TYPES.map(
                      (t) =>
                        `<option value="${escapeHtml(t.id)}" ${(editingLocObj?.locationType || 'ruang_tindakan') === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                    ).join('')}
                  </select>
                </div>
                <div>
                  <label class="label-field">Kelompok Zona (Opsional)</label>
                  <input
                    id="cloc-zone"
                    type="text"
                    class="input-field"
                    placeholder="Contoh: Zona A / Zona B"
                    value="${escapeHtml(editingLocObj?.zoneGroup || '')}"
                  />
                </div>
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <label class="label-field mb-0">Parameter Checklist (1 item per baris)</label>
                  <button type="button" id="btn-reset-cloc-checks" class="text-[11px] text-teal-700 hover:underline font-medium">
                    Reset sesuai Tipe
                  </button>
                </div>
                <textarea
                  id="cloc-checks"
                  rows="5"
                  class="input-field text-base sm:text-xs"
                  placeholder="Kondisi Lantai&#10;Kondisi Dinding&#10;Kondisi Langit-langit&#10;Aroma / Bau"
                >${escapeHtml(
                  (
                    editingLocObj?.checkItems ||
                    getDefaultCheckItemsForLocationType(editingLocObj?.locationType || 'ruang_tindakan')
                  )
                    .map((c) => c.label)
                    .join('\n')
                )}</textarea>
                <p class="text-[11px] text-slate-400 mt-0.5">
                  Standar wajib: Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
                </p>
              </div>
              <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 text-sm">
                ${editingLocObj ? 'Perbarui Lokasi di Daftar' : '+ Tambah Lokasi ke Daftar'}
              </button>
            </form>

            <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Daftar Sub-Ruangan (${mappingCleanerDraft.length} Lokasi)
                </h4>
                <button type="button" id="btn-save-cleaner-locs" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                  Simpan Mapping ke Database
                </button>
              </div>
              ${
                mappingCleanerDraft.length === 0
                  ? `<div class="py-8 text-center text-xs text-slate-500">
                      Belum ada sub-ruangan yang di-mapping untuk <strong>${escapeHtml(mappingUnit.name)}</strong>.<br/>
                      Klik <strong>Isi Template Standar</strong> atau tambah manual di formulir samping.
                    </div>`
                  : `<div class="divide-y divide-slate-100">
                      ${mappingCleanerDraft
                        .map((loc, idx) => {
                          const typeMeta = CLEANER_LOCATION_TYPES.find((t) => t.id === loc.locationType);
                          return `
                            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div class="min-w-0">
                                <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                                  <span class="text-xs font-mono text-slate-400">${idx + 1}.</span>
                                  <span>${escapeHtml(loc.name)}</span>
                                  ${loc.zoneGroup ? `<span class="badge-slate text-[10px]">${escapeHtml(loc.zoneGroup)}</span>` : ''}
                                  <span class="${loc.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">${loc.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                                </div>
                                <div class="text-[11px] text-slate-500 mt-0.5">
                                  ${escapeHtml(typeMeta?.label || loc.locationType || 'Umum')} •
                                  ${(loc.checkItems || []).length} parameter: ${escapeHtml((loc.checkItems || []).map((c) => c.label).join(', '))}
                                </div>
                              </div>
                              <div class="flex flex-wrap items-center gap-1 shrink-0">
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naik">↑</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-down" data-idx="${idx}" ${idx === mappingCleanerDraft.length - 1 ? 'disabled' : ''} title="Turun">↓</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-edit-btn" data-idx="${idx}">Edit</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-toggle-btn" data-idx="${idx}">${loc.active !== false ? 'Nonaktif' : 'Aktifkan'}</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-rose-700 cloc-del-btn" data-idx="${idx}">Hapus</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          </div>
        </div>
      `
      : '';

    host.innerHTML = `
      <div class="space-y-4">
      ${cleanerMappingPanelHtml}
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="space-y-4 lg:col-span-5">
          <!-- Form Tambah / Edit User -->
          <div class="card p-4 space-y-3">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">${editingUser ? `Edit User: ${escapeHtml(editingUser.displayName || editingUser.username)}` : 'Tambah User Baru (Login Google)'}</h3>
              ${editingUser ? `<button type="button" id="cancel-edit-user" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
            </div>
            <form id="user-form" class="space-y-3">
              <div>
                <label class="label-field">Email Google ${isFirebaseConfigured ? '(Wajib & Unik)' : '(Opsional & Unik)'}</label>
                <input id="usr-email" type="email" ${isFirebaseConfigured && !editingUser ? 'required' : ''} class="input-field" placeholder="contoh: nama.petugas@gmail.com" value="${escapeHtml(formUser.email || '')}" />
              </div>
              <div>
                <label class="label-field">Username</label>
                <input id="usr-username" type="text" required class="input-field" placeholder="contoh: spv.igd" value="${escapeHtml(formUser.username || '')}" />
              </div>
              <div>
                <label class="label-field">Nama Lengkap</label>
                <input id="usr-name" type="text" required class="input-field" placeholder="Ns. Budi Santoso" value="${escapeHtml(formUser.displayName || '')}" />
              </div>
              <div>
                <label class="label-field">NIP (Unik / Tidak Boleh Duplikat)</label>
                <input id="usr-nip" type="text" class="input-field" placeholder="Nomor Induk Pegawai" value="${escapeHtml(formUser.nip || '')}" />
              </div>
              <div>
                <label class="label-field">Role (Bisa Pilih Lebih dari Satu)</label>
                <div class="grid grid-cols-2 gap-2 border border-slate-200 rounded-lg p-2.5 text-xs bg-slate-50/50">
                  ${selectableRoles
                    .map(
                      (r) => `
                    <label class="flex items-center gap-2 cursor-pointer font-medium text-slate-700" title="${escapeHtml(r.name || r.roleId)}">
                      <input type="checkbox" class="usr-role-cb rounded text-teal-600" value="${escapeHtml(r.roleId)}" ${assignedRolesSet.has(r.roleId) ? 'checked' : ''} />
                      <span class="truncate"><span class="uppercase font-semibold">${escapeHtml(r.roleId)}</span>${r.active === false ? ' <span class="text-rose-500">(Nonaktif)</span>' : ''}</span>
                    </label>
                  `
                    )
                    .join('')}
                </div>
              </div>
              ${
                !isFirebaseConfigured
                  ? `<div>
                      <label class="label-field">Password ${editingUser ? '(kosongkan jika tidak diubah)' : '(wajib, min. 6 karakter)'}</label>
                      <input id="usr-password" type="password" class="input-field" placeholder="Minimal 6 karakter" />
                    </div>`
                  : `<p class="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-2.5">
                      Cukup masukkan <strong>Email Google</strong> petugas di atas lalu simpan. Petugas dapat langsung klik tombol <strong>Masuk dengan Google</strong> di halaman login.
                    </p>`
              }
              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="label-field mb-0">Penugasan Ruangan</label>
                  <div class="flex gap-2 text-[11px]">
                    <button type="button" id="btn-units-all" class="text-teal-700 font-semibold hover:underline">Pilih Semua</button>
                    <button type="button" id="btn-units-none" class="text-slate-500 hover:underline">Kosongkan</button>
                  </div>
                </div>
                <div class="max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
                  ${state.units
                    .map(
                      (u) => `
                    <label class="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" class="usr-unit-cb rounded text-teal-600" value="${escapeHtml(u.unitId)}" ${assignedSet.has(u.unitId) ? 'checked' : ''} />
                      <span>${escapeHtml(u.name)}</span>
                    </label>
                  `
                    )
                    .join('')}
                </div>
              </div>
              <label class="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input id="usr-active" type="checkbox" class="rounded text-teal-600" ${formUser.active !== false ? 'checked' : ''} />
                <span>Akun Aktif</span>
              </label>
              <button type="submit" class="btn-primary w-full">Simpan Profil User</button>
            </form>
          </div>

          <!-- Import Massal User CSV -->
          <div class="card p-4 space-y-2.5">
            <div class="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 class="text-sm font-bold text-slate-800">Import Massal User (CSV)</h3>
              <button type="button" id="btn-dl-csv-tpl" class="text-xs font-semibold text-teal-700 hover:underline">Unduh Template</button>
            </div>
            <p class="text-[11px] text-slate-500">
              Format kolom: <code>email,username,displayName,nip,roles,units</code> (pisahkan multi-role/unit dengan <code>;</code>, mis. <code>supervisor;karu</code>).
            </p>
            <input id="csv-user-file" type="file" accept=".csv,text/csv" class="block w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100" />
            <div id="csv-import-result" class="hidden text-xs rounded-lg p-2.5"></div>
          </div>

          <!-- Ganti Password Sendiri -->
          <div class="card p-4 space-y-3">
            <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Ganti Password Akun Saya (${escapeHtml(currentUser.username)})</h3>
            <form id="change-pwd-form" class="flex gap-2">
              <input id="new-pwd-input" type="password" minlength="6" required class="input-field" placeholder="Password baru (min. 6 karakter)" />
              <button type="submit" class="btn-secondary shrink-0">Ubah</button>
            </form>
          </div>
        </div>

        <!-- Daftar User dengan Search & Filter -->
        <div class="card p-4 lg:col-span-7 space-y-3 h-fit">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-bold text-slate-800">Daftar Pengguna</h3>
              <span id="users-filtered-count" class="badge-slate">0 / 0</span>
            </div>
            <button type="button" id="btn-export-users-csv" class="btn-secondary touch-manipulation text-xs px-3 py-1.5 sm:py-1">Unduh CSV</button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input id="usr-search" type="search" class="input-field sm:col-span-6" placeholder="Cari nama, email, atau NIP..." value="${escapeHtml(userFilter.search)}" />
            <select id="usr-filter-role" class="input-field sm:col-span-3">
              <option value="ALL">Semua Role</option>
              ${roleConfigs.map((r) => `<option value="${escapeHtml(r.roleId)}" ${userFilter.role === r.roleId ? 'selected' : ''}>${escapeHtml(r.roleId.toUpperCase())}</option>`).join('')}
            </select>
            <select id="usr-filter-status" class="input-field sm:col-span-3">
              <option value="ALL" ${userFilter.status === 'ALL' ? 'selected' : ''}>Semua Status</option>
              <option value="ACTIVE" ${userFilter.status === 'ACTIVE' ? 'selected' : ''}>Aktif</option>
              <option value="GUEST" ${userFilter.status === 'GUEST' ? 'selected' : ''}>Menunggu Validasi (Guest)</option>
              <option value="INVITE" ${userFilter.status === 'INVITE' ? 'selected' : ''}>Menunggu Google</option>
              <option value="INACTIVE" ${userFilter.status === 'INACTIVE' ? 'selected' : ''}>Nonaktif</option>
            </select>
          </div>

          <div id="users-list-wrap" class="divide-y divide-slate-100"></div>
        </div>
      </div>
    `;

    renderUsersListDom(host);

    host.querySelector('#usr-search')?.addEventListener('input', (e) => {
      userFilter.search = e.target.value;
      renderUsersListDom(host);
    });
    host.querySelector('#usr-filter-role')?.addEventListener('change', (e) => {
      userFilter.role = e.target.value;
      renderUsersListDom(host);
    });
    host.querySelector('#usr-filter-status')?.addEventListener('change', (e) => {
      userFilter.status = e.target.value;
      renderUsersListDom(host);
    });
    host.querySelector('#btn-export-users-csv')?.addEventListener('click', () => {
      const filtered = getFilteredUsers();
      downloadUsersCsv(filtered, `daftar-users-pjlp_${getTodayISO()}.csv`);
      callbacks.onToast(`${filtered.length} data pengguna berhasil diunduh (CSV).`, 'success');
    });

    host.querySelector('#btn-units-all')?.addEventListener('click', () => {
      host.querySelectorAll('.usr-unit-cb').forEach((cb) => {
        cb.checked = true;
      });
    });
    host.querySelector('#btn-units-none')?.addEventListener('click', () => {
      host.querySelectorAll('.usr-unit-cb').forEach((cb) => {
        cb.checked = false;
      });
    });

    host.querySelector('#cancel-edit-user')?.addEventListener('click', () => {
      editingUser = null;
      renderUsersSection(host);
    });

    host.querySelector('#usr-email')?.addEventListener('input', (e) => {
      const unameInput = host.querySelector('#usr-username');
      if (unameInput && !editingUser && !unameInput.dataset.touched) {
        const prefix = e.target.value.split('@')[0] || '';
        unameInput.value = prefix.toLowerCase().replace(/[^a-z0-9._-]/g, '');
      }
    });
    host.querySelector('#usr-username')?.addEventListener('input', (e) => {
      e.target.dataset.touched = '1';
    });

    host.querySelector('#user-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const selectedUnits = Array.from(host.querySelectorAll('.usr-unit-cb:checked')).map((el) => el.value);
      const selectedRoles = Array.from(host.querySelectorAll('.usr-role-cb:checked')).map((el) => el.value);
      if (selectedRoles.length === 0) {
        callbacks.onToast('Pilih minimal satu role untuk pengguna.', 'error');
        return;
      }
      const pwdEl = host.querySelector('#usr-password');
      const emailVal = host.querySelector('#usr-email').value;
      const nameVal = host.querySelector('#usr-name').value;
      try {
        await saveUserProfile({
          uid: editingUser?.uid || '',
          originalEmail: editingUser?.email || '',
          email: emailVal,
          username: host.querySelector('#usr-username').value,
          displayName: nameVal,
          nip: host.querySelector('#usr-nip').value,
          role: selectedRoles[0],
          roles: selectedRoles,
          units: selectedUnits,
          active: host.querySelector('#usr-active').checked,
          password: pwdEl ? pwdEl.value : ''
        });
        await recordAuditLog(
          {
            action: editingUser ? 'EDIT_USER' : 'ADD_USER',
            target: emailVal || nameVal,
            detail: `Roles: ${selectedRoles.join(', ')}`
          },
          currentUser
        );
        const editedSelf = editingUser?.uid === currentUser.uid;
        editingUser = null;
        usersList = await listUsers();
        await callbacks.onRefreshUsers?.();
        if (editedSelf) {
          callbacks.onCurrentUserRolesUpdated?.(selectedRoles);
        }
        callbacks.onToast('Data pengguna berhasil disimpan.', 'success');
        renderUsersSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan pengguna.', 'error');
      }
    });

    host.querySelector('#btn-dl-csv-tpl')?.addEventListener('click', () => {
      const tpl =
        '\uFEFFemail,username,displayName,nip,roles,units\r\n' +
        'budi.spv@gmail.com,budi.spv,Ns. Budi Santoso,199001012015011001,supervisor,igd;icu\r\n' +
        'siti.karu@gmail.com,siti.karu,Ns. Siti Rahmawati,198705122012012002,karu;supervisor,igd\r\n';
      const blob = new Blob([tpl], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'template-import-user.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    });

    host.querySelector('#csv-user-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const resultBox = host.querySelector('#csv-import-result');
      resultBox.classList.remove('hidden');
      resultBox.className = 'text-xs rounded-lg p-2.5 bg-slate-100 text-slate-700';
      resultBox.textContent = 'Memproses file CSV...';

      const text = await file.text();
      const lines = text
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);

      if (lines.length < 2) {
        resultBox.className = 'text-xs rounded-lg p-2.5 bg-rose-50 text-rose-700';
        resultBox.textContent = 'File CSV kosong atau hanya berisi header.';
        return;
      }

      let successCount = 0;
      const errors = [];
      const validRoleIds = new Set(getAvailableRoleIds(true));
      for (let i = 1; i < lines.length; i += 1) {
        const cols = parseCsvLine(lines[i]);
        const [email, username, displayName, nip, rolesRaw, unitsRaw] = cols;
        const roles = (rolesRaw || 'supervisor')
          .split(/[;|]/)
          .map((s) => s.trim().toLowerCase())
          .filter((r) => validRoleIds.has(r));
        const assignedUnits = (unitsRaw || '')
          .split(/[;|]/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);

        try {
          await saveUserProfile({
            email,
            username,
            displayName,
            nip,
            role: roles[0] || 'supervisor',
            roles: roles.length ? roles : ['supervisor'],
            units: assignedUnits,
            active: true,
            password: !isFirebaseConfigured ? 'petugas123' : ''
          });
          successCount += 1;
        } catch (err) {
          errors.push(`Baris ${i + 1} (${email || username || '-'}): ${err?.message}`);
        }
      }

      if (successCount > 0) {
        await recordAuditLog(
          { action: 'IMPORT_USERS_CSV', target: file.name, detail: `${successCount} berhasil, ${errors.length} gagal` },
          currentUser
        );
        usersList = await listUsers();
        await callbacks.onRefreshUsers?.();
        renderUsersListDom(host);
      }

      resultBox.className =
        errors.length === 0
          ? 'text-xs rounded-lg p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-200'
          : 'text-xs rounded-lg p-2.5 bg-amber-50 text-amber-800 border border-amber-200';
      resultBox.innerHTML = `
        <div class="font-semibold">Import selesai: ${successCount} berhasil, ${errors.length} dilewati.</div>
        ${errors.length ? `<ul class="list-disc pl-4 mt-1 space-y-0.5">${errors.slice(0, 5).map((er) => `<li>${escapeHtml(er)}</li>`).join('')}</ul>` : ''}
      `;
      e.target.value = '';
    });

    host.querySelector('#change-pwd-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = host.querySelector('#new-pwd-input');
      try {
        await changeCurrentPassword(input.value, currentUser);
        input.value = '';
        callbacks.onToast('Password berhasil diperbarui.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengganti password.', 'error');
      }
    });
  }

  // ==================== 3B. MANAJEMEN ROLE ====================
  function renderRolesSection(host) {
    const rolesList = state.roles || [];
    const formRole = editingRole || {
      roleId: '',
      name: '',
      description: '',
      system: false,
      active: true,
      permissions: {
        allUnits: false,
        createReport: true,
        editOwnReport: true,
        editAnyReport: false,
        lockReport: false,
        deleteReport: false,
        viewAllSupervisors: false,
        manageRoster: false,
        accessAdminPanel: false
      }
    };
    const isEditingAdmin = editingRole?.roleId === 'admin';

    const userCountByRole = {};
    for (const u of usersList || []) {
      for (const r of normalizeUserRoles(u)) {
        userCountByRole[r] = (userCountByRole[r] || 0) + 1;
      }
    }

    const mappingUnit = mappingCleanerUnitId
      ? state.units.find((u) => u.unitId === mappingCleanerUnitId) || null
      : null;

    const editingLocObj =
      editingCleanerLocIdx >= 0 && mappingCleanerDraft[editingCleanerLocIdx]
        ? mappingCleanerDraft[editingCleanerLocIdx]
        : null;

    const cleanerMappingPanelHtml = mappingUnit
      ? `
        <div class="card p-4 border-2 border-teal-500 bg-teal-50/20 space-y-4">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
            <div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge-green text-[11px]">Mapping Area Cleaner</span>
                <span class="text-xs font-mono text-slate-500">${escapeHtml(mappingUnit.unitId)}</span>
              </div>
              <h3 class="text-base font-bold text-slate-800 mt-1">
                Zona / Sub-Ruangan Cleaner — ${escapeHtml(mappingUnit.name)}
              </h3>
              <p class="text-xs text-slate-600 mt-0.5">
                Atur daftar sub-ruangan (location) beserta parameter checklist kebersihan agar petugas Cleaner langsung mengenali area tugasnya.
              </p>
            </div>
            <div class="flex flex-col sm:flex-row gap-2 shrink-0">
              <button type="button" id="btn-fill-cleaner-loc-template" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Isi Template Standar
              </button>
              <button type="button" id="btn-close-cleaner-loc" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                Tutup Mapping
              </button>
            </div>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form id="cleaner-loc-form" class="lg:col-span-5 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3 h-fit">
              <div class="flex items-center justify-between">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  ${editingLocObj ? `Edit Lokasi: ${escapeHtml(editingLocObj.name)}` : 'Tambah Sub-Ruangan (Location)'}
                </h4>
                ${
                  editingLocObj
                    ? `<button type="button" id="btn-cancel-edit-loc" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>`
                    : ''
                }
              </div>
              <div>
                <label class="label-field">Nama Sub-Ruangan / Location</label>
                <input
                  id="cloc-name"
                  type="text"
                  required
                  class="input-field"
                  placeholder="Contoh: Ruang Triase, Toilet Pasien, Koridor IGD"
                  value="${escapeHtml(editingLocObj?.name || '')}"
                />
              </div>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label class="label-field">Tipe Lokasi</label>
                  <select id="cloc-type" class="input-field">
                    ${CLEANER_LOCATION_TYPES.map(
                      (t) =>
                        `<option value="${escapeHtml(t.id)}" ${(editingLocObj?.locationType || 'ruang_tindakan') === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`
                    ).join('')}
                  </select>
                </div>
                <div>
                  <label class="label-field">Kelompok Zona (Opsional)</label>
                  <input
                    id="cloc-zone"
                    type="text"
                    class="input-field"
                    placeholder="Contoh: Zona A / Zona B"
                    value="${escapeHtml(editingLocObj?.zoneGroup || '')}"
                  />
                </div>
              </div>
              <div>
                <div class="flex items-center justify-between gap-2 mb-1">
                  <label class="label-field mb-0">Parameter Checklist (1 item per baris)</label>
                  <button type="button" id="btn-reset-cloc-checks" class="text-[11px] text-teal-700 hover:underline font-medium">
                    Reset sesuai Tipe
                  </button>
                </div>
                <textarea
                  id="cloc-checks"
                  rows="5"
                  class="input-field text-base sm:text-xs"
                  placeholder="Kondisi Lantai&#10;Kondisi Dinding&#10;Kondisi Langit-langit&#10;Aroma / Bau"
                >${escapeHtml(
                  (
                    editingLocObj?.checkItems ||
                    getDefaultCheckItemsForLocationType(editingLocObj?.locationType || 'ruang_tindakan')
                  )
                    .map((c) => c.label)
                    .join('\n')
                )}</textarea>
                <p class="text-[11px] text-slate-400 mt-0.5">
                  Standar wajib: Kondisi Lantai, Kondisi Dinding, Kondisi Langit-langit, Aroma / Bau.
                </p>
              </div>
              <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 text-sm">
                ${editingLocObj ? 'Perbarui Lokasi di Daftar' : '+ Tambah Lokasi ke Daftar'}
              </button>
            </form>

            <div class="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-3.5 space-y-3">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <h4 class="text-xs font-bold uppercase tracking-wide text-slate-700">
                  Daftar Sub-Ruangan (${mappingCleanerDraft.length} Lokasi)
                </h4>
                <button type="button" id="btn-save-cleaner-locs" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 text-xs">
                  Simpan Mapping ke Database
                </button>
              </div>
              ${
                mappingCleanerDraft.length === 0
                  ? `<div class="py-8 text-center text-xs text-slate-500">
                      Belum ada sub-ruangan yang di-mapping untuk <strong>${escapeHtml(mappingUnit.name)}</strong>.<br/>
                      Klik <strong>Isi Template Standar</strong> atau tambah manual di formulir samping.
                    </div>`
                  : `<div class="divide-y divide-slate-100">
                      ${mappingCleanerDraft
                        .map((loc, idx) => {
                          const typeMeta = CLEANER_LOCATION_TYPES.find((t) => t.id === loc.locationType);
                          return `
                            <div class="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                              <div class="min-w-0">
                                <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                                  <span class="text-xs font-mono text-slate-400">${idx + 1}.</span>
                                  <span>${escapeHtml(loc.name)}</span>
                                  ${loc.zoneGroup ? `<span class="badge-slate text-[10px]">${escapeHtml(loc.zoneGroup)}</span>` : ''}
                                  <span class="${loc.active !== false ? 'badge-green' : 'badge-slate'} text-[10px]">${loc.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                                </div>
                                <div class="text-[11px] text-slate-500 mt-0.5">
                                  ${escapeHtml(typeMeta?.label || loc.locationType || 'Umum')} •
                                  ${(loc.checkItems || []).length} parameter: ${escapeHtml((loc.checkItems || []).map((c) => c.label).join(', '))}
                                </div>
                              </div>
                              <div class="flex flex-wrap items-center gap-1 shrink-0">
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''} title="Naik">↑</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2 py-1.5 cloc-move-down" data-idx="${idx}" ${idx === mappingCleanerDraft.length - 1 ? 'disabled' : ''} title="Turun">↓</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-edit-btn" data-idx="${idx}">Edit</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 cloc-toggle-btn" data-idx="${idx}">${loc.active !== false ? 'Nonaktif' : 'Aktifkan'}</button>
                                <button type="button" class="btn-secondary touch-manipulation text-xs px-2.5 py-1.5 text-rose-700 cloc-del-btn" data-idx="${idx}">Hapus</button>
                              </div>
                            </div>
                          `;
                        })
                        .join('')}
                    </div>`
              }
            </div>
          </div>
        </div>
      `
      : '';

    host.innerHTML = `
      <div class="space-y-4">
      ${cleanerMappingPanelHtml}
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
          <div class="flex items-center justify-between border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">
              ${editingRole ? `Edit Role: ${escapeHtml(editingRole.name)}` : 'Tambah Role Baru'}
            </h3>
            ${editingRole ? `<button type="button" id="cancel-edit-role" class="text-xs text-slate-500 hover:text-slate-800">Batal</button>` : ''}
          </div>
          <form id="role-form" class="space-y-3">
            <div>
              <label class="label-field">Nama Role</label>
              <input id="role-name" type="text" required class="input-field" placeholder="Contoh: Koordinator Shift" value="${escapeHtml(formRole.name)}" />
            </div>
            <div>
              <label class="label-field">ID Role (slug unik, huruf kecil)</label>
              <input id="role-id" type="text" required class="input-field font-mono text-xs" placeholder="contoh: koordinator" value="${escapeHtml(formRole.roleId)}" ${editingRole ? 'readonly' : ''} />
            </div>
            <div>
              <label class="label-field">Deskripsi Role</label>
              <textarea id="role-desc" rows="2" class="input-field" placeholder="Tugas & tanggung jawab role ini...">${escapeHtml(formRole.description || '')}</textarea>
            </div>
            <div>
              <label class="label-field">Matriks Hak Akses (Permissions)</label>
              ${
                isEditingAdmin
                  ? `<p class="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-2 mb-2">Role <strong>admin</strong> selalu memiliki seluruh hak akses sistem agar tidak terkunci.</p>`
                  : ''
              }
              <div class="space-y-1.5 border border-slate-200 rounded-lg p-2.5 bg-slate-50/50 max-h-64 overflow-y-auto">
                ${PERMISSION_DEFINITIONS.map(
                  (perm) => `
                  <label class="flex items-start gap-2 text-xs ${isEditingAdmin ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}">
                    <input
                      type="checkbox"
                      class="role-perm-cb mt-0.5 rounded text-teal-600"
                      value="${escapeHtml(perm.key)}"
                      ${isEditingAdmin || formRole.permissions?.[perm.key] ? 'checked' : ''}
                      ${isEditingAdmin ? 'disabled' : ''}
                    />
                    <div class="leading-tight">
                      <div class="font-semibold text-slate-700">${escapeHtml(perm.label)}</div>
                      <div class="text-[11px] text-slate-500">${escapeHtml(perm.desc)}</div>
                    </div>
                  </label>
                `
                ).join('')}
              </div>
            </div>
            <label class="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input id="role-active" type="checkbox" class="rounded text-teal-600" ${formRole.active !== false ? 'checked' : ''} ${isEditingAdmin ? 'disabled' : ''} />
              <span>Role Aktif</span>
            </label>
            <button type="submit" class="btn-primary w-full">Simpan Konfigurasi Role</button>
          </form>
        </div>

        <div class="card p-4 lg:col-span-7 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <h3 class="text-sm font-bold text-slate-800">Daftar Role (${rolesList.length})</h3>
            ${
              isFirebaseConfigured
                ? `<button type="button" id="btn-seed-roles" class="btn-secondary text-xs">Seed Role Default</button>`
                : ''
            }
          </div>
          <p class="text-xs text-slate-500">
            Atur hak akses untuk setiap role bawaan maupun role kustom baru. Role yang aktif akan otomatis muncul pada pilihan role di menu <strong>Kelola User</strong>.
          </p>
          <div class="divide-y divide-slate-100">
            ${rolesList
              .map((r) => {
                const countUsers = userCountByRole[r.roleId] || 0;
                const enabledPerms = PERMISSION_DEFINITIONS.filter((p) => r.permissions?.[p.key]);
                const isAdminRole = r.roleId === 'admin';
                return `
                  <div class="py-3 flex flex-wrap items-start justify-between gap-2">
                    <div class="min-w-0 flex-1 space-y-1.5">
                      <div class="text-sm font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                        <span>${escapeHtml(r.name)}</span>
                        <span class="text-xs font-mono text-slate-400 uppercase">${escapeHtml(r.roleId)}</span>
                        <span class="${r.system ? 'badge-slate' : 'badge-yellow'}">${r.system ? 'Bawaan' : 'Kustom'}</span>
                        <span class="${r.active !== false ? 'badge-green' : 'badge-red'}">${r.active !== false ? 'Aktif' : 'Nonaktif'}</span>
                        <span class="text-[11px] font-medium text-teal-700">${countUsers} user</span>
                      </div>
                      ${r.description ? `<div class="text-xs text-slate-500">${escapeHtml(r.description)}</div>` : ''}
                      <div class="flex flex-wrap gap-1 pt-0.5">
                        ${
                          enabledPerms.length === 0
                            ? `<span class="text-[11px] text-slate-400 italic">Read-only terbatas</span>`
                            : enabledPerms
                                .map(
                                  (p) =>
                                    `<span class="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">${escapeHtml(p.label)}</span>`
                                )
                                .join('')
                        }
                      </div>
                    </div>
                    <div class="flex flex-wrap gap-1.5 shrink-0">
                      <button type="button" class="btn-secondary text-xs px-2.5 py-1 edit-role-btn" data-id="${escapeHtml(r.roleId)}">Edit</button>
                      ${
                        isAdminRole
                          ? ''
                          : `<button type="button" class="btn-secondary text-xs px-2.5 py-1 toggle-role-btn" data-id="${escapeHtml(r.roleId)}" data-active="${r.active !== false}">
                              ${r.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                            </button>`
                      }
                      ${
                        r.system
                          ? ''
                          : `<button type="button" class="btn-danger text-xs px-2.5 py-1 delete-role-btn" data-id="${escapeHtml(r.roleId)}">Hapus</button>`
                      }
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      </div>
    `;

    host.querySelector('#cancel-edit-role')?.addEventListener('click', () => {
      editingRole = null;
      renderRolesSection(host);
    });

    host.querySelector('#role-name')?.addEventListener('input', (e) => {
      const idInput = host.querySelector('#role-id');
      if (idInput && !editingRole && !idInput.dataset.touched) {
        idInput.value = e.target.value
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_|_$/g, '');
      }
    });
    host.querySelector('#role-id')?.addEventListener('input', (e) => {
      e.target.dataset.touched = '1';
    });

    host.querySelector('#btn-seed-roles')?.addEventListener('click', async () => {
      try {
        const seeded = await seedDefaultRolesToFirestore();
        await recordAuditLog(
          { action: 'SEED_ROLES', target: 'roles', detail: `Seed ${seeded.length} role default` },
          currentUser
        );
        callbacks.onRolesUpdated?.(seeded);
        callbacks.onToast('Role default berhasil di-seed ke Firestore.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal seed role.', 'error');
      }
    });

    host.querySelector('#role-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const roleId = host.querySelector('#role-id').value;
      const name = host.querySelector('#role-name').value;
      const description = host.querySelector('#role-desc').value;
      const active = host.querySelector('#role-active').checked;
      const permissions = {};
      host.querySelectorAll('.role-perm-cb').forEach((cb) => {
        permissions[cb.value] = cb.checked;
      });

      try {
        const saved = await saveRoleConfig({
          roleId,
          name,
          description,
          system: editingRole?.system || false,
          active,
          permissions
        });
        await recordAuditLog(
          {
            action: editingRole ? 'EDIT_ROLE' : 'ADD_ROLE',
            target: saved.roleId,
            detail: `${saved.name} (${Object.values(saved.permissions || {}).filter(Boolean).length} izin aktif)`
          },
          currentUser
        );
        editingRole = null;
        await callbacks.onRefreshRoles?.();
        callbacks.onToast('Konfigurasi role berhasil disimpan.', 'success');
        renderRolesSection(host);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan role.', 'error');
      }
    });

    host.querySelectorAll('.edit-role-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        editingRole = (state.roles || []).find((r) => r.roleId === btn.dataset.id) || null;
        renderRolesSection(host);
      });
    });

    host.querySelectorAll('.toggle-role-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextActive = btn.dataset.active !== 'true';
        try {
          await toggleRoleActive(btn.dataset.id, nextActive);
          await recordAuditLog(
            { action: nextActive ? 'ACTIVATE_ROLE' : 'DEACTIVATE_ROLE', target: btn.dataset.id },
            currentUser
          );
          await callbacks.onRefreshRoles?.();
          callbacks.onToast(nextActive ? 'Role diaktifkan kembali.' : 'Role dinonaktifkan.', 'success');
          renderRolesSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status role.', 'error');
        }
      });
    });

    host.querySelectorAll('.delete-role-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const roleId = btn.dataset.id;
        const usedCount = userCountByRole[roleId] || 0;
        if (usedCount > 0) {
          callbacks.onToast(
            `Role "${roleId}" masih digunakan oleh ${usedCount} user. Ubah role user terlebih dahulu atau nonaktifkan role ini.`,
            'warning'
          );
          return;
        }
        const okDelRole = await confirmDialog({
          title: 'Hapus Role Kustom?',
          text: `Hapus role kustom "${roleId}" secara permanen?`,
          confirmText: 'Ya, Hapus',
          icon: 'warning',
          danger: true
        });
        if (!okDelRole) return;
        try {
          await deleteRoleConfig(roleId);
          await recordAuditLog({ action: 'DELETE_ROLE', target: roleId }, currentUser);
          if (editingRole?.roleId === roleId) editingRole = null;
          await callbacks.onRefreshRoles?.();
          callbacks.onToast(`Role "${roleId}" berhasil dihapus.`, 'success');
          renderRolesSection(host);
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus role.', 'error');
        }
      });
    });
  }

  // ==================== 4. MASTER DATA: JAM JAGA ====================
  async function renderShiftsSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat pengaturan jam jaga...</div>`;
    const roleShiftSchedules = await getRoleShiftSchedules();

    let activeShiftRoleId = ROSTER_ROLES.some((r) => r.roleId === state.adminShiftRoleId)
      ? state.adminShiftRoleId
      : 'supervisor';
    let draftRoleShifts = (roleShiftSchedules[activeShiftRoleId] || DEFAULT_ROLE_SHIFT_LIST).map(
      (s) => ({ ...s })
    );

    function readDraftShiftsFromDom() {
      const cards = host.querySelectorAll('.role-shift-card');
      if (cards.length === 0) return draftRoleShifts;
      return Array.from(cards).map((card) => ({
        code: card.querySelector('.rs-code')?.value || '',
        label: card.querySelector('.rs-label')?.value || '',
        start: card.querySelector('.rs-start')?.value || '07:00',
        end: card.querySelector('.rs-end')?.value || '14:00',
        breakMinutes: Math.max(0, parseInt(card.querySelector('.rs-break')?.value, 10) || 0)
      }));
    }

    function renderRoleShiftEditorDom() {
      const editorHost = host.querySelector('#role-shift-editor-host');
      if (!editorHost) return;
      const roleMeta = ROSTER_ROLES.find((r) => r.roleId === activeShiftRoleId) || {
        roleId: activeShiftRoleId,
        label: activeShiftRoleId
      };
      const otherRoles = ROSTER_ROLES.filter((r) => r.roleId !== activeShiftRoleId);

      editorHost.innerHTML = `
        <div class="space-y-3">
          <div class="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 pb-1">
            ${ROSTER_ROLES.map((r) => {
              const cnt = (roleShiftSchedules[r.roleId] || []).length;
              const isAct = r.roleId === activeShiftRoleId;
              return `
                <button
                  type="button"
                  data-shift-role="${escapeHtml(r.roleId)}"
                  class="rs-role-tab whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 sm:py-1.5 text-xs font-semibold transition-colors ${
                    isAct
                      ? 'bg-teal-700 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }"
                >
                  ${escapeHtml(r.label)} <span class="${isAct ? 'text-teal-100' : 'text-slate-400'}">(${cnt})</span>
                </button>
              `;
            }).join('')}
          </div>

          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
            <div class="text-slate-700">
              Konfigurasi shift untuk role: <strong class="text-teal-800">${escapeHtml(roleMeta.label)}</strong>
              ${
                activeShiftRoleId === 'supervisor'
                  ? `<span class="text-slate-500 ml-1">(Shift P, S, M tersinkron ke form laporan shift)</span>`
                  : ''
              }
            </div>
            <div class="flex flex-col sm:flex-row sm:items-center gap-1.5">
              <select id="rs-copy-from" class="input-field py-2 sm:py-1 text-base sm:text-xs w-full sm:w-48">
                <option value="">Salin dari role lain...</option>
                ${otherRoles
                  .map(
                    (r) =>
                      `<option value="${escapeHtml(r.roleId)}">Salin dari ${escapeHtml(r.label)} (${(roleShiftSchedules[r.roleId] || []).length} shift)</option>`
                  )
                  .join('')}
              </select>
              <button type="button" id="btn-rs-add" class="btn-secondary touch-manipulation text-xs px-3 py-2.5 sm:py-1.5 w-full sm:w-auto">+ Tambah Shift</button>
            </div>
          </div>

          <form id="role-shift-form" class="space-y-3">
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              ${draftRoleShifts
                .map((s, idx) => {
                  const d = computeShiftDurations(s);
                  return `
                    <div class="role-shift-card rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5" data-idx="${idx}">
                      <div class="flex items-center justify-between gap-2">
                        <span class="rs-preview badge-green text-[10px]">Efektif: ${formatHoursID(d.effectiveHours)}</span>
                        ${
                          draftRoleShifts.length > 1
                            ? `<button type="button" class="rs-remove touch-manipulation text-xs font-semibold text-rose-600 hover:underline py-1 px-1" data-idx="${idx}">Hapus</button>`
                            : `<span class="text-[10px] text-slate-400">Minimal 1 shift</span>`
                        }
                      </div>
                      <div class="grid grid-cols-5 gap-2">
                        <div class="col-span-2">
                          <label class="label-field">Kode</label>
                          <input type="text" class="input-field rs-code uppercase font-mono text-base sm:text-xs" maxlength="12" placeholder="P / MID" value="${escapeHtml(s.code)}" required />
                        </div>
                        <div class="col-span-3">
                          <label class="label-field">Nama Shift</label>
                          <input type="text" class="input-field rs-label text-base sm:text-xs" placeholder="Pagi (P)" value="${escapeHtml(s.label)}" required />
                        </div>
                      </div>
                      <div class="grid grid-cols-2 gap-2">
                        <div>
                          <label class="label-field">Jam Masuk</label>
                          <input type="time" class="input-field rs-start rs-dur-input text-base sm:text-xs" value="${escapeHtml(s.start)}" required />
                        </div>
                        <div>
                          <label class="label-field">Jam Keluar</label>
                          <input type="time" class="input-field rs-end rs-dur-input text-base sm:text-xs" value="${escapeHtml(s.end)}" required />
                        </div>
                      </div>
                      <div>
                        <label class="label-field">Istirahat (Menit)</label>
                        <input type="number" inputmode="numeric" min="0" max="480" class="input-field rs-break rs-dur-input text-base sm:text-xs" value="${s.breakMinutes}" required />
                      </div>
                      <div class="rs-detail text-[11px] text-slate-600">
                        Jam Kerja: <strong>${formatHoursID(d.grossHours)}</strong> • Istirahat: <strong>${formatHoursID(d.breakHours)}</strong>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <span class="text-[11px] text-slate-500">Contoh kode shift: <code>P</code> (Pagi), <code>S</code> (Siang), <code>M</code> (Malam), <code>MID</code> (Middle), <code>LS</code> (Long Shift), <code>NS</code> (Non-Shift).</span>
              <button type="submit" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm px-5">Simpan Shift ${escapeHtml(roleMeta.label)}</button>
            </div>
          </form>
        </div>
      `;

      editorHost.querySelectorAll('.rs-role-tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeShiftRoleId = btn.dataset.shiftRole;
          state.adminShiftRoleId = activeShiftRoleId;
          draftRoleShifts = (roleShiftSchedules[activeShiftRoleId] || DEFAULT_ROLE_SHIFT_LIST).map(
            (s) => ({ ...s })
          );
          renderRoleShiftEditorDom();
        });
      });

      editorHost.querySelector('#rs-copy-from')?.addEventListener('change', (e) => {
        const srcRole = e.target.value;
        if (!srcRole) return;
        const srcShifts = roleShiftSchedules[srcRole] || DEFAULT_ROLE_SHIFT_LIST;
        draftRoleShifts = srcShifts.map((s) => ({ ...s }));
        renderRoleShiftEditorDom();
        callbacks.onToast(`Shift disalin dari ${srcRole}. Klik Simpan untuk menerapkan.`, 'success');
      });

      editorHost.querySelector('#btn-rs-add')?.addEventListener('click', () => {
        draftRoleShifts = readDraftShiftsFromDom();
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
          nextItem = { code: `SH${n}`, label: `Shift ${n} (SH${n})`, start: '07:00', end: '14:00', breakMinutes: 60 };
        }
        draftRoleShifts.push(nextItem);
        renderRoleShiftEditorDom();
      });

      editorHost.querySelectorAll('.rs-remove').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.idx);
          draftRoleShifts = readDraftShiftsFromDom();
          if (draftRoleShifts.length <= 1) return;
          draftRoleShifts.splice(idx, 1);
          renderRoleShiftEditorDom();
        });
      });

      editorHost.querySelectorAll('.rs-dur-input').forEach((el) => {
        el.addEventListener('input', () => {
          const card = el.closest('.role-shift-card');
          if (!card) return;
          const start = card.querySelector('.rs-start')?.value || '07:00';
          const end = card.querySelector('.rs-end')?.value || '14:00';
          const breakMinutes = Number(card.querySelector('.rs-break')?.value) || 0;
          const d = computeShiftDurations({ start, end, breakMinutes });
          const prevEl = card.querySelector('.rs-preview');
          const detEl = card.querySelector('.rs-detail');
          if (prevEl) prevEl.textContent = `Efektif: ${formatHoursID(d.effectiveHours)}`;
          if (detEl) {
            detEl.innerHTML = `Jam Kerja: <strong>${formatHoursID(d.grossHours)}</strong> • Istirahat: <strong>${formatHoursID(d.breakHours)}</strong>`;
          }
        });
      });

      editorHost.querySelector('#role-shift-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const collected = readDraftShiftsFromDom();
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

        try {
          const saved = await saveRoleShiftSchedules(activeShiftRoleId, collected, currentUser);
          roleShiftSchedules[activeShiftRoleId] = saved;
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
          renderRoleShiftEditorDom();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menyimpan shift role.', 'error');
        }
      });
    }

    host.innerHTML = `
      <div class="card p-4 space-y-3 border-teal-200">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <h3 class="text-sm font-bold text-slate-800">Relasi Role & Shift Jaga (Masuk, Keluar & Istirahat)</h3>
            <p class="text-xs text-slate-500">
              Atur daftar shift yang dimiliki masing-masing role (bisa sama atau berbeda antar role). Digunakan pada Roster Jaga dan perhitungan <strong>Jam Kerja Efektif</strong>.
            </p>
          </div>
        </div>
        <div id="role-shift-editor-host"></div>
      </div>
    `;

    renderRoleShiftEditorDom();
  }

  // ==================== 5. MASTER DATA: AUDIT LOG ====================
  async function renderAuditSection(host, auditLimit = 50, forceRefresh = false) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat audit log aktivitas...</div>`;
    const logs = await getAuditLogs(auditLimit, { forceRefresh }).catch(() => []);

    const logFilter = {
      search: '',
      action: 'ALL',
      dateFrom: '',
      dateTo: ''
    };
    const distinctActions = [...new Set(logs.map((l) => l.action).filter(Boolean))].sort();

    function getFilteredLogs() {
      const q = logFilter.search.trim().toLowerCase();
      return logs.filter((l) => {
        if (logFilter.action !== 'ALL' && l.action !== logFilter.action) return false;
        const isoDate = l.timestamp ? String(l.timestamp).slice(0, 10) : '';
        if (logFilter.dateFrom && isoDate && isoDate < logFilter.dateFrom) return false;
        if (logFilter.dateTo && isoDate && isoDate > logFilter.dateTo) return false;
        if (q) {
          const hay = `${l.actorName || ''} ${l.actorRole || ''} ${l.action || ''} ${l.target || ''} ${l.detail || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function renderAuditTableDom() {
      const tbody = host.querySelector('#audit-logs-tbody');
      const mobileList = host.querySelector('#audit-logs-mobile');
      const countEl = host.querySelector('#audit-logs-count');
      const filtered = getFilteredLogs();
      if (countEl) countEl.textContent = `${filtered.length} / ${logs.length}`;

      if (tbody) {
        if (filtered.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-slate-500">Tidak ada aktivitas yang cocok dengan filter.</td></tr>`;
        } else {
          tbody.innerHTML = filtered
            .map((l) => {
              const dt = l.timestamp ? new Date(l.timestamp).toLocaleString('id-ID') : '-';
              return `
                <tr class="border-b border-slate-100">
                  <td class="py-2 px-2 whitespace-nowrap text-slate-500">${escapeHtml(dt)}</td>
                  <td class="py-2 px-2 font-medium text-slate-800">${escapeHtml(l.actorName || '-')} <span class="text-[10px] uppercase text-slate-400">(${escapeHtml(l.actorRole || '')})</span></td>
                  <td class="py-2 px-2"><span class="badge-slate">${escapeHtml(l.action || '-')}</span></td>
                  <td class="py-2 px-2 font-mono text-slate-600">${escapeHtml(l.target || '-')}</td>
                  <td class="py-2 px-2 text-slate-600">${escapeHtml(l.detail || '-')}</td>
                </tr>
              `;
            })
            .join('');
        }
      }

      if (mobileList) {
        if (filtered.length === 0) {
          mobileList.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">Tidak ada aktivitas yang cocok dengan filter.</div>`;
        } else {
          mobileList.innerHTML = filtered
            .map((l) => {
              const dt = l.timestamp ? new Date(l.timestamp).toLocaleString('id-ID') : '-';
              return `
                <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-1.5 text-xs">
                  <div class="flex items-center justify-between gap-2">
                    <span class="badge-slate">${escapeHtml(l.action || '-')}</span>
                    <span class="text-[11px] text-slate-500">${escapeHtml(dt)}</span>
                  </div>
                  <div class="font-semibold text-slate-800">
                    ${escapeHtml(l.actorName || '-')}
                    <span class="text-[10px] uppercase text-slate-400 font-normal">(${escapeHtml(l.actorRole || '')})</span>
                  </div>
                  <div class="text-[11px] text-slate-600 break-words">
                    <span class="font-mono text-slate-500">${escapeHtml(l.target || '-')}</span>
                    ${l.detail ? ` — ${escapeHtml(l.detail)}` : ''}
                  </div>
                </div>
              `;
            })
            .join('');
        }
      }
    }

    host.innerHTML = `
      <div class="card p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-bold text-slate-800">Audit Log Aktivitas Terbaru</h3>
            <span id="audit-logs-count" class="badge-slate">${logs.length} / ${logs.length}</span>
          </div>
          <div class="flex flex-wrap gap-1.5 w-full sm:w-auto">
            ${
              logs.length >= auditLimit && auditLimit < 200
                ? `<button type="button" id="btn-load-more-logs" class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1">Muat +50 Lagi</button>`
                : ''
            }
            <button type="button" id="btn-export-logs-csv" class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1">Unduh CSV</button>
            <button type="button" id="btn-refresh-logs" class="btn-secondary touch-manipulation flex-1 sm:flex-none text-xs px-3 py-2 sm:py-1">Muat Ulang</button>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input id="log-search" type="search" class="input-field sm:col-span-4" placeholder="Cari petugas, target, atau keterangan..." />
          <select id="log-action" class="input-field sm:col-span-3">
            <option value="ALL">Semua Aksi</option>
            ${distinctActions.map((act) => `<option value="${escapeHtml(act)}">${escapeHtml(act)}</option>`).join('')}
          </select>
          <input id="log-from" type="date" class="input-field sm:col-span-2" title="Dari tanggal" />
          <input id="log-to" type="date" class="input-field sm:col-span-3" title="Sampai tanggal" />
        </div>
        <div id="audit-logs-mobile" class="md:hidden space-y-2"></div>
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
            <tbody id="audit-logs-tbody"></tbody>
          </table>
        </div>
      </div>
    `;

    renderAuditTableDom();

    host.querySelector('#log-search')?.addEventListener('input', (e) => {
      logFilter.search = e.target.value;
      renderAuditTableDom();
    });
    host.querySelector('#log-action')?.addEventListener('change', (e) => {
      logFilter.action = e.target.value;
      renderAuditTableDom();
    });
    host.querySelector('#log-from')?.addEventListener('change', (e) => {
      logFilter.dateFrom = e.target.value;
      renderAuditTableDom();
    });
    host.querySelector('#log-to')?.addEventListener('change', (e) => {
      logFilter.dateTo = e.target.value;
      renderAuditTableDom();
    });
    host.querySelector('#btn-export-logs-csv')?.addEventListener('click', () => {
      const filtered = getFilteredLogs();
      downloadAuditLogsCsv(filtered, `audit-log_${getTodayISO()}.csv`);
      callbacks.onToast(`${filtered.length} baris audit log berhasil diekspor ke CSV.`, 'success');
    });
    host.querySelector('#btn-load-more-logs')?.addEventListener('click', () => {
      renderAuditSection(host, Math.min(200, auditLimit + 50), false);
    });
    host.querySelector('#btn-refresh-logs')?.addEventListener('click', () => renderAuditSection(host, auditLimit, true));
  }

  // ==================== 6. MASTER DATA: PENGUMUMAN ====================
  async function renderAnnouncementSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat pengaturan pengumuman...</div>`;
    const ann = await getAnnouncement();

    host.innerHTML = `
      <div class="card p-4 space-y-3 max-w-2xl">
        <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Banner Pengumuman Sistem (Broadcast)</h3>
        <p class="text-xs text-slate-500">Pesan ini akan tampil di bagian atas aplikasi seluruh user yang login.</p>
        <form id="ann-form" class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
            <label class="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer py-1">
              <input id="ann-active" type="checkbox" class="w-5 h-5 sm:w-4 sm:h-4 rounded text-teal-600" ${ann.active ? 'checked' : ''} />
              <span>Tampilkan Banner Pengumuman</span>
            </label>
            <div>
              <select id="ann-level" class="input-field">
                <option value="info" ${ann.level === 'info' ? 'selected' : ''}>Info (Teal / Biru)</option>
                <option value="warning" ${ann.level === 'warning' ? 'selected' : ''}>Peringatan (Kuning)</option>
                <option value="danger" ${ann.level === 'danger' ? 'selected' : ''}>Penting / Mendesak (Merah)</option>
              </select>
            </div>
          </div>
          <div>
            <textarea id="ann-message" rows="3" class="input-field" placeholder="Contoh: Batas akhir verifikasi laporan bulanan tgl 2 pukul 12.00 WIB.">${escapeHtml(ann.message || '')}</textarea>
          </div>
          <button type="submit" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm">Simpan Pengumuman</button>
        </form>
      </div>
    `;

    host.querySelector('#ann-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const active = host.querySelector('#ann-active').checked;
      const level = host.querySelector('#ann-level').value;
      const message = host.querySelector('#ann-message').value;
      try {
        const saved = await saveAnnouncement({ active, level, message }, currentUser);
        await recordAuditLog(
          { action: 'UPDATE_ANNOUNCEMENT', target: 'announcement', detail: saved.active ? saved.message : 'Dinonaktifkan' },
          currentUser
        );
        callbacks.onAnnouncementUpdated?.(saved);
        callbacks.onToast('Pengumuman sistem berhasil diperbarui.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan pengumuman.', 'error');
      }
    });
  }

  // ==================== 7. MASTER DATA: BACKUP & RESTORE ====================
  async function renderBackupSection(host) {
    let historyItems = [];
    let historyTypeFilter = 'ALL';

    function formatBackupDateTime(ts) {
      if (!ts) return '-';
      const dt = new Date(ts);
      if (Number.isNaN(dt.getTime())) return String(ts);
      return dt.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    }

    function renderHistoryDom() {
      const tbody = host.querySelector('#backup-history-tbody');
      const mobileList = host.querySelector('#backup-history-mobile');
      const countEl = host.querySelector('#backup-history-count');

      const filtered = historyItems.filter((item) => {
        if (historyTypeFilter === 'ALL') return true;
        return item.type === historyTypeFilter;
      });

      if (countEl) countEl.textContent = `${filtered.length} / ${historyItems.length}`;

      if (tbody) {
        if (filtered.length === 0) {
          tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-slate-500">Belum ada riwayat backup atau restore.</td></tr>`;
        } else {
          tbody.innerHTML = filtered
            .map((item) => {
              const isRestore = item.type === 'restore';
              const typeBadge = isRestore
                ? `<span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">Restore</span>`
                : `<span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2 py-0.5 text-[11px] font-semibold">Backup</span>`;
              const formatTag = item.format
                ? `<span class="ml-1 text-[10px] font-mono text-slate-500">${escapeHtml(item.format)}</span>`
                : '';
              return `
                <tr class="border-b border-slate-100">
                  <td class="py-2.5 px-2 whitespace-nowrap text-slate-700">${escapeHtml(formatBackupDateTime(item.timestamp))}</td>
                  <td class="py-2.5 px-2 whitespace-nowrap">${typeBadge}${formatTag}</td>
                  <td class="py-2.5 px-2 font-medium text-slate-800">
                    ${escapeHtml(item.actorName || '-')}
                    <span class="text-[10px] uppercase text-slate-400">(${escapeHtml(item.actorRole || '-')})</span>
                  </td>
                  <td class="py-2.5 px-2 whitespace-nowrap font-mono text-slate-600">${escapeHtml(item.ipAddress || '-')}</td>
                  <td class="py-2.5 px-2 text-slate-600">${escapeHtml(item.detail || item.target || '-')}</td>
                </tr>
              `;
            })
            .join('');
        }
      }

      if (mobileList) {
        if (filtered.length === 0) {
          mobileList.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">Belum ada riwayat backup atau restore.</div>`;
        } else {
          mobileList.innerHTML = filtered
            .map((item) => {
              const isRestore = item.type === 'restore';
              const typeBadge = isRestore
                ? `<span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">Restore</span>`
                : `<span class="inline-flex items-center rounded-full bg-teal-100 text-teal-800 px-2 py-0.5 text-[11px] font-semibold">Backup</span>`;
              const formatTag = item.format
                ? `<span class="text-[10px] font-mono text-slate-500">${escapeHtml(item.format)}</span>`
                : '';
              return `
                <div class="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-1.5 text-xs">
                  <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5">${typeBadge}${formatTag}</div>
                    <span class="text-[11px] text-slate-500">${escapeHtml(formatBackupDateTime(item.timestamp))}</span>
                  </div>
                  <div class="font-semibold text-slate-800">
                    ${escapeHtml(item.actorName || '-')}
                    <span class="text-[10px] uppercase text-slate-400 font-normal">(${escapeHtml(item.actorRole || '-')})</span>
                  </div>
                  <div class="flex items-center gap-1.5 text-[11px] text-slate-600">
                    <span class="text-slate-400">IP:</span>
                    <span class="font-mono text-slate-700">${escapeHtml(item.ipAddress || '-')}</span>
                  </div>
                  ${
                    item.detail || item.target
                      ? `<div class="text-[11px] text-slate-600 break-words">${escapeHtml(item.detail || item.target)}</div>`
                      : ''
                  }
                </div>
              `;
            })
            .join('');
        }
      }
    }

    function renderBackupReminderBanner() {
      const banner = host.querySelector('#backup-reminder-banner');
      if (!banner) return;
      const lastBackup = historyItems.find((item) => item.type === 'backup');
      if (!lastBackup?.timestamp) {
        banner.className = 'rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900';
        banner.innerHTML = `<strong>Pengingat Backup Berkala:</strong> Belum ada riwayat backup database. Disarankan mengunduh Backup Lengkap (JSON) secara rutin minimal 1x seminggu.`;
        return;
      }
      const daysAgo = Math.floor((Date.now() - new Date(lastBackup.timestamp).getTime()) / (1000 * 60 * 60 * 24));
      if (daysAgo > 7) {
        banner.className = 'rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900';
        banner.innerHTML = `<strong>Pengingat Backup Berkala:</strong> Backup terakhir dilakukan <strong>${daysAgo} hari yang lalu</strong> (${escapeHtml(formatBackupDateTime(lastBackup.timestamp))} oleh ${escapeHtml(lastBackup.actorName || '-')}). Segera lakukan backup terbaru.`;
      } else {
        banner.className = 'rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900';
        banner.innerHTML = `<strong>Status Backup Aman:</strong> Backup terakhir dilakukan ${daysAgo === 0 ? 'hari ini' : `${daysAgo} hari yang lalu`} (${escapeHtml(formatBackupDateTime(lastBackup.timestamp))} oleh ${escapeHtml(lastBackup.actorName || '-')}).`;
      }
    }

    async function loadBackupHistory(forceRefresh = false) {
      const mobileList = host.querySelector('#backup-history-mobile');
      const tbody = host.querySelector('#backup-history-tbody');
      if (mobileList) {
        mobileList.innerHTML = `<div class="py-4 text-center text-xs text-slate-500">Memuat riwayat backup & restore...</div>`;
      }
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="5" class="py-4 text-center text-slate-500">Memuat riwayat backup & restore...</td></tr>`;
      }
      historyItems = await getBackupRestoreHistory(100, { forceRefresh }).catch(() => []);
      renderBackupReminderBanner();
      renderHistoryDom();
    }

    host.innerHTML = `
      <div class="space-y-4">
        <div id="backup-reminder-banner" class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          Memeriksa status backup terakhir...
        </div>

        <div class="card p-4 space-y-3 max-w-xl">
          <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Backup & Restore Database</h3>
          <p class="text-xs text-slate-500">
            Unduh salinan lengkap (laporan, ruangan, instalasi, user, role, uraian tugas, kegiatan harian, token registrasi, roster jaga, jam jaga, identitas instansi, hari libur, pengumuman & audit log) atau pulihkan data dari file backup JSON.
          </p>
          <div class="space-y-2 pt-1">
            <button type="button" id="btn-backup-json" class="btn-primary touch-manipulation w-full py-2.5 sm:py-2 text-xs sm:text-sm">Unduh Backup Lengkap (JSON)</button>
            <button type="button" id="btn-backup-csv" class="btn-secondary touch-manipulation w-full py-2.5 sm:py-2 text-xs sm:text-sm">Unduh Semua Laporan Shift (CSV)</button>
          </div>
          <div class="border-t border-slate-100 pt-2.5 space-y-1.5">
            <label class="label-field mb-0">Restore dari File Backup (JSON)</label>
            <input id="restore-json-file" type="file" accept=".json,application/json" class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-amber-50 file:text-amber-800 hover:file:bg-amber-100" />
            <div id="restore-json-result" class="hidden text-xs rounded-lg p-2.5"></div>
          </div>
        </div>

        <div class="card p-4 space-y-3">
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2">
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-bold text-slate-800">Riwayat Backup & Restore</h3>
              <span id="backup-history-count" class="badge-slate">0 / 0</span>
            </div>
            <div class="flex items-center gap-2 w-full sm:w-auto">
              <select id="backup-history-filter" class="input-field py-2 sm:py-1 text-base sm:text-xs flex-1 sm:w-40">
                <option value="ALL">Semua Jenis</option>
                <option value="backup">Backup</option>
                <option value="restore">Restore</option>
              </select>
              <button type="button" id="btn-refresh-backup-history" class="btn-secondary touch-manipulation shrink-0 text-xs px-3 py-2 sm:py-1">Muat Ulang</button>
            </div>
          </div>
          <div id="backup-history-mobile" class="md:hidden space-y-2"></div>
          <div class="hidden md:block overflow-x-auto">
            <table class="w-full text-xs">
              <thead>
                <tr class="border-b border-slate-200 uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Tanggal &amp; Jam</th>
                  <th class="py-2 px-2 text-left">Jenis</th>
                  <th class="py-2 px-2 text-left">Nama Pelaku</th>
                  <th class="py-2 px-2 text-left">IP</th>
                  <th class="py-2 px-2 text-left">Keterangan</th>
                </tr>
              </thead>
              <tbody id="backup-history-tbody"></tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    host.querySelector('#backup-history-filter')?.addEventListener('change', (e) => {
      historyTypeFilter = e.target.value;
      renderHistoryDom();
    });

    host.querySelector('#btn-refresh-backup-history')?.addEventListener('click', () => {
      loadBackupHistory(true);
    });

    host.querySelector('#btn-backup-json')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Menyiapkan Backup...';
      try {
        const [
          allReports,
          allUsers,
          allRosters,
          latestScheds,
          latestRoleScheds,
          latestAnn,
          latestInstProfile,
          latestHolidays,
          extraCols,
          latestLogs,
          clientIp
        ] = await Promise.all([
          queryShiftReports({ unitId: 'ALL' }, currentUser),
          listUsers(),
          getAllRosters(),
          getShiftSchedules(),
          getRoleShiftSchedules(),
          getAnnouncement(),
          getInstitutionProfile(),
          getHolidays(),
          getExtraBackupCollections(),
          getAuditLogs(500).catch(() => []),
          getClientIpAddress()
        ]);
        const payload = {
          version: 6,
          exportedAt: new Date().toISOString(),
          exportedBy: currentUser.displayName || currentUser.username,
          roles: state.roles || [],
          installations: state.installations || [],
          units: state.units,
          users: allUsers,
          shift_reports: allReports,
          shift_rosters: allRosters,
          role_tasks: extraCols.role_tasks || [],
          daily_activity_plans: extraCols.daily_activity_plans || [],
          cleaner_reports: extraCols.cleaner_reports || [],
          facility_issues: extraCols.facility_issues || [],
          registration_tokens: extraCols.registration_tokens || [],
          app_settings: {
            shift_schedules: latestScheds,
            role_shift_schedules: latestRoleScheds,
            announcement: latestAnn,
            institution_profile: latestInstProfile,
            holidays: latestHolidays
          },
          audit_logs: latestLogs
        };
        const fileName = `backup-pjlp_${getTodayISO()}.json`;
        const detailText = `${fileName} (${allReports.length} laporan, ${allUsers.length} user, ${Object.keys(allRosters).length} roster, ${(extraCols.role_tasks || []).length} uraian tugas, ${(extraCols.daily_activity_plans || []).length} kegiatan)`;
        downloadJsonBackup(payload, fileName);
        await Promise.all([
          recordAuditLog(
            {
              action: 'BACKUP_JSON',
              target: 'all_collections',
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          ),
          recordBackupRestoreHistory(
            {
              type: 'backup',
              format: 'JSON',
              target: fileName,
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          )
        ]);
        callbacks.onToast('Backup JSON lengkap berhasil diunduh.', 'success');
        await loadBackupHistory();
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal membuat backup.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Unduh Backup Lengkap (JSON)';
      }
    });

    host.querySelector('#restore-json-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const resultBox = host.querySelector('#restore-json-result');
      resultBox.classList.remove('hidden');

      let parsed = null;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        resultBox.className = 'text-xs rounded-lg p-2.5 bg-rose-50 text-rose-700 border border-rose-200';
        resultBox.textContent = 'File bukan JSON yang valid.';
        e.target.value = '';
        return;
      }

      const cntRoles = Array.isArray(parsed.roles) ? parsed.roles.length : 0;
      const cntInsts = Array.isArray(parsed.installations) ? parsed.installations.length : 0;
      const cntUnits = Array.isArray(parsed.units) ? parsed.units.length : 0;
      const cntReports = Array.isArray(parsed.shift_reports) ? parsed.shift_reports.length : 0;
      const cntRosters = parsed.shift_rosters
        ? Array.isArray(parsed.shift_rosters)
          ? parsed.shift_rosters.length
          : Object.keys(parsed.shift_rosters).length
        : 0;
      const cntRoleTasks = Array.isArray(parsed.role_tasks) ? parsed.role_tasks.length : 0;
      const cntDailyPlans = Array.isArray(parsed.daily_activity_plans) ? parsed.daily_activity_plans.length : 0;
      const cntTokens = Array.isArray(parsed.registration_tokens) ? parsed.registration_tokens.length : 0;

      const okRestore = await confirmDialog({
        title: 'Pulihkan Data Backup?',
        html: `
          <div class="text-left text-sm space-y-1.5">
            <p>Pulihkan data dari <strong>${escapeHtml(file.name)}</strong>?</p>
            <ul class="list-disc pl-5 text-xs text-slate-600 space-y-0.5">
              <li>${cntRoles} role, ${cntInsts} instalasi, ${cntUnits} ruangan</li>
              <li>${cntReports} laporan shift, ${cntRosters} tanggal roster</li>
              <li>${cntRoleTasks} uraian tugas, ${cntDailyPlans} rencana kegiatan, ${cntTokens} token registrasi</li>
              <li>Pengaturan jam jaga, identitas instansi, hari libur &amp; pengumuman (jika ada)</li>
            </ul>
            <p class="text-xs text-slate-500 pt-1">Data dengan ID sama akan digabung/diperbarui (merge).</p>
          </div>
        `,
        confirmText: 'Ya, Pulihkan',
        icon: 'warning'
      });
      if (!okRestore) {
        resultBox.classList.add('hidden');
        e.target.value = '';
        return;
      }

      resultBox.className = 'text-xs rounded-lg p-2.5 bg-slate-100 text-slate-700';
      resultBox.textContent = 'Memulihkan data backup...';

      try {
        const [sum, clientIp] = await Promise.all([
          restoreSystemBackup(parsed, currentUser, {
            saveRoleConfig,
            saveInstallation,
            saveUnitConfig,
            restoreRostersMap
          }),
          getClientIpAddress()
        ]);
        const detailText = `${file.name} (${sum.roles} role, ${sum.installations} instalasi, ${sum.units} ruangan, ${sum.reports} laporan, ${sum.rosters} roster, ${sum.roleTasks || 0} tugas, ${sum.dailyPlans || 0} kegiatan, ${sum.tokens || 0} token, ${sum.settings} pengaturan)`;
        await Promise.all([
          recordAuditLog(
            {
              action: 'RESTORE_JSON',
              target: file.name,
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          ),
          recordBackupRestoreHistory(
            {
              type: 'restore',
              format: 'JSON',
              target: file.name,
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          )
        ]);
        await Promise.all([
          callbacks.onRefreshRoles?.(),
          callbacks.onRefreshInstallations?.(),
          callbacks.onRefreshUnits?.()
        ]);
        const [latestAnn, latestProfile, latestHols] = await Promise.all([
          getAnnouncement().catch(() => null),
          getInstitutionProfile().catch(() => null),
          getHolidays().catch(() => null)
        ]);
        if (latestAnn) callbacks.onAnnouncementUpdated?.(latestAnn);
        if (latestProfile) callbacks.onInstitutionUpdated?.(latestProfile);
        if (latestHols) callbacks.onHolidaysUpdated?.(latestHols);

        resultBox.className = 'text-xs rounded-lg p-2.5 bg-emerald-50 text-emerald-800 border border-emerald-200';
        resultBox.textContent = `Restore selesai: ${sum.roles} role, ${sum.installations} instalasi, ${sum.units} ruangan, ${sum.reports} laporan, ${sum.rosters} roster, ${sum.roleTasks || 0} uraian tugas, ${sum.dailyPlans || 0} kegiatan, ${sum.tokens || 0} token, ${sum.settings} pengaturan dipulihkan.`;
        callbacks.onToast('Restore backup JSON berhasil.', 'success');
        await loadBackupHistory();
      } catch (err) {
        resultBox.className = 'text-xs rounded-lg p-2.5 bg-rose-50 text-rose-700 border border-rose-200';
        resultBox.textContent = err?.message || 'Gagal melakukan restore backup.';
        callbacks.onToast(err?.message || 'Gagal melakukan restore backup.', 'error');
      } finally {
        e.target.value = '';
      }
    });

    host.querySelector('#btn-backup-csv')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const [allReports, clientIp] = await Promise.all([
          queryShiftReports({ unitId: 'ALL' }, currentUser),
          getClientIpAddress()
        ]);
        const fileName = `backup-laporan-shift_${getTodayISO()}.csv`;
        const detailText = `${fileName} (${allReports.length} laporan)`;
        downloadReportsListCsv(allReports, fileName);
        await Promise.all([
          recordAuditLog(
            {
              action: 'BACKUP_CSV',
              target: 'shift_reports',
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          ),
          recordBackupRestoreHistory(
            {
              type: 'backup',
              format: 'CSV',
              target: fileName,
              detail: detailText,
              ipAddress: clientIp
            },
            currentUser
          )
        ]);
        callbacks.onToast('Backup CSV semua laporan berhasil diunduh.', 'success');
        await loadBackupHistory();
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal mengunduh CSV.', 'error');
      } finally {
        btn.disabled = false;
      }
    });

    await loadBackupHistory();
  }

  // ==================== 8. MASTER DATA: IDENTITAS INSTANSI & KOP CETAK ====================
  async function renderInstitutionSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat identitas instansi...</div>`;
    const prof = await getInstitutionProfile();

    host.innerHTML = `
      <div class="card p-4 space-y-3 max-w-2xl">
        <div class="border-b border-slate-100 pb-2">
          <h3 class="text-sm font-bold text-slate-800">Identitas Instansi & Kop Cetak Laporan</h3>
          <p class="text-xs text-slate-500">Digunakan sebagai kop header, penandatangan, dan catatan kaki pada halaman Pratinjau Cetak / PDF laporan.</p>
        </div>
        <form id="institution-form" class="space-y-3">
          <div>
            <label class="label-field">Nama Instansi / Rumah Sakit</label>
            <input id="inst-prof-name" type="text" required class="input-field" placeholder="Contoh: Rumah Sakit Pusat Otak Nasional" value="${escapeHtml(prof.institutionName || '')}" />
          </div>
          <div>
            <label class="label-field">Sub-Judul / Unit Kerja</label>
            <input id="inst-prof-sub" type="text" class="input-field" placeholder="Contoh: Sistem Pelaporan Operasional Multi-Ruangan PJLP" value="${escapeHtml(prof.unitSubtitle || '')}" />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="label-field">Alamat Instansi</label>
              <input id="inst-prof-addr" type="text" class="input-field" placeholder="Jl. MT Haryono Kav. 11, Jakarta Timur" value="${escapeHtml(prof.address || '')}" />
            </div>
            <div>
              <label class="label-field">Telepon / Email</label>
              <input id="inst-prof-contact" type="text" class="input-field" placeholder="(021) 29373377 / info@rspon.go.id" value="${escapeHtml(prof.contact || '')}" />
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="label-field">Jabatan Penandatangan</label>
              <input id="inst-prof-sig-title" type="text" class="input-field" placeholder="Koordinator / Ka.Ru" value="${escapeHtml(prof.signatoryTitle || '')}" />
            </div>
            <div>
              <label class="label-field">Nama Pejabat Default</label>
              <input id="inst-prof-sig-name" type="text" class="input-field" placeholder="Opsional" value="${escapeHtml(prof.signatoryName || '')}" />
            </div>
            <div>
              <label class="label-field">NIP Pejabat Default</label>
              <input id="inst-prof-sig-nip" type="text" class="input-field" placeholder="Opsional" value="${escapeHtml(prof.signatoryNip || '')}" />
            </div>
          </div>
          <div>
            <label class="label-field">Catatan Footer Cetak (Opsional)</label>
            <input id="inst-prof-footer" type="text" class="input-field" placeholder="Contoh: Dokumen ini dicetak dari Sistem Manajemen Kinerja PJLP" value="${escapeHtml(prof.printFooterNote || '')}" />
          </div>
          <button type="submit" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 text-xs sm:text-sm">Simpan Identitas Instansi</button>
        </form>
      </div>
    `;

    host.querySelector('#institution-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const saved = await saveInstitutionProfile(
          {
            institutionName: host.querySelector('#inst-prof-name').value,
            unitSubtitle: host.querySelector('#inst-prof-sub').value,
            address: host.querySelector('#inst-prof-addr').value,
            contact: host.querySelector('#inst-prof-contact').value,
            signatoryTitle: host.querySelector('#inst-prof-sig-title').value,
            signatoryName: host.querySelector('#inst-prof-sig-name').value,
            signatoryNip: host.querySelector('#inst-prof-sig-nip').value,
            printFooterNote: host.querySelector('#inst-prof-footer').value
          },
          currentUser
        );
        await recordAuditLog(
          { action: 'UPDATE_INSTITUTION_PROFILE', target: 'institution_profile', detail: saved.institutionName },
          currentUser
        );
        callbacks.onInstitutionUpdated?.(saved);
        callbacks.onToast('Identitas instansi & kop cetak berhasil disimpan.', 'success');
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan identitas instansi.', 'error');
      }
    });
  }

  // ==================== 9. MASTER DATA: HARI LIBUR / TANGGAL MERAH ====================
  async function renderHolidaysSection(host) {
    host.innerHTML = `<div class="card p-6 text-center text-sm text-slate-500">Memuat daftar hari libur...</div>`;
    let holidaysList = await getHolidays();
    let filterYear = String(new Date().getFullYear());

    function renderHolidaysDom() {
      const years = [...new Set([String(new Date().getFullYear()), ...holidaysList.map((h) => h.date.slice(0, 4))])].sort();
      const filtered = filterYear === 'ALL' ? holidaysList : holidaysList.filter((h) => h.date.startsWith(filterYear));

      host.innerHTML = `
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
            <h3 class="text-sm font-bold text-slate-800 border-b border-slate-100 pb-2">Tambah Hari Libur / Tanggal Merah</h3>
            <form id="holiday-form" class="space-y-3">
              <div>
                <label class="label-field">Tanggal</label>
                <input id="hol-date" type="date" required class="input-field" value="${escapeHtml(getTodayISO())}" />
              </div>
              <div>
                <label class="label-field">Nama Hari Libur</label>
                <input id="hol-name" type="text" required class="input-field" placeholder="Contoh: Hari Raya Idul Fitri" />
              </div>
              <div>
                <label class="label-field">Jenis</label>
                <select id="hol-type" class="input-field">
                  <option value="nasional">Libur Nasional</option>
                  <option value="cuti_bersama">Cuti Bersama</option>
                  <option value="instansi">Libur Instansi</option>
                </select>
              </div>
              <button type="submit" class="btn-primary touch-manipulation w-full py-2.5 sm:py-2 text-xs sm:text-sm">Simpan Hari Libur</button>
            </form>
            <div class="border-t border-slate-100 pt-2.5">
              <button type="button" id="btn-seed-holidays" class="btn-secondary touch-manipulation w-full py-2 text-xs">
                + Isi Libur Nasional Tetap (${escapeHtml(filterYear === 'ALL' ? String(new Date().getFullYear()) : filterYear)})
              </button>
            </div>
          </div>

          <div class="card p-4 lg:col-span-7 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
              <div class="flex items-center gap-2">
                <h3 class="text-sm font-bold text-slate-800">Daftar Hari Libur</h3>
                <span class="badge-slate">${filtered.length}</span>
              </div>
              <select id="hol-year-filter" class="input-field py-1.5 sm:py-1 text-base sm:text-xs w-32">
                <option value="ALL" ${filterYear === 'ALL' ? 'selected' : ''}>Semua Tahun</option>
                ${years.map((y) => `<option value="${y}" ${filterYear === y ? 'selected' : ''}>${y}</option>`).join('')}
              </select>
            </div>
            ${
              filtered.length === 0
                ? `<div class="py-6 text-center text-xs text-slate-500">Belum ada hari libur untuk tahun ini.</div>`
                : `
              <div class="divide-y divide-slate-100">
                ${filtered
                  .map(
                    (h) => `
                  <div class="py-2.5 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                      <div class="text-xs sm:text-sm font-semibold text-slate-800">${escapeHtml(h.name)}</div>
                      <div class="text-xs text-slate-500 flex items-center gap-2">
                        <span>${escapeHtml(formatDateID(h.date))}</span>
                        <span class="badge-red text-[10px]">${h.type === 'cuti_bersama' ? 'Cuti Bersama' : h.type === 'instansi' ? 'Instansi' : 'Nasional'}</span>
                      </div>
                    </div>
                    <button type="button" class="btn-danger touch-manipulation text-xs px-2.5 py-1.5 sm:py-1 del-hol-btn shrink-0" data-date="${escapeHtml(h.date)}">Hapus</button>
                  </div>
                `
                  )
                  .join('')}
              </div>
            `
            }
          </div>
        </div>
      `;

      host.querySelector('#hol-year-filter')?.addEventListener('change', (e) => {
        filterYear = e.target.value;
        renderHolidaysDom();
      });

      host.querySelector('#holiday-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const date = host.querySelector('#hol-date').value;
        const name = host.querySelector('#hol-name').value.trim();
        const type = host.querySelector('#hol-type').value;
        if (!date || !name) return;
        try {
          const next = [...holidaysList.filter((h) => h.date !== date), { date, name, type }];
          holidaysList = await saveHolidays(next, currentUser);
          await recordAuditLog({ action: 'SAVE_HOLIDAY', target: date, detail: name }, currentUser);
          callbacks.onHolidaysUpdated?.(holidaysList);
          callbacks.onToast(`Hari libur "${name}" berhasil disimpan.`, 'success');
          renderHolidaysDom();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menyimpan hari libur.', 'error');
        }
      });

      host.querySelector('#btn-seed-holidays')?.addEventListener('click', async () => {
        const y = filterYear === 'ALL' ? new Date().getFullYear() : Number(filterYear);
        try {
          const defaults = getDefaultIndonesiaHolidays(y);
          const merged = [...holidaysList];
          for (const d of defaults) {
            if (!merged.some((x) => x.date === d.date)) merged.push(d);
          }
          holidaysList = await saveHolidays(merged, currentUser);
          await recordAuditLog({ action: 'SEED_HOLIDAYS', target: String(y), detail: `${defaults.length} libur tetap` }, currentUser);
          callbacks.onHolidaysUpdated?.(holidaysList);
          callbacks.onToast(`Libur nasional tetap tahun ${y} berhasil ditambahkan.`, 'success');
          renderHolidaysDom();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengisi libur nasional.', 'error');
        }
      });

      host.querySelectorAll('.del-hol-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const targetDate = btn.dataset.date;
          const target = holidaysList.find((h) => h.date === targetDate);
          if (!target) return;
          const ok = await confirmDialog({
            title: 'Hapus Hari Libur?',
            text: `Hapus "${target.name}" (${formatDateID(target.date)})?`,
            confirmText: 'Ya, Hapus',
            icon: 'warning',
            danger: true
          });
          if (!ok) return;
          try {
            holidaysList = await saveHolidays(holidaysList.filter((h) => h.date !== targetDate), currentUser);
            await recordAuditLog({ action: 'DELETE_HOLIDAY', target: targetDate, detail: target.name }, currentUser);
            callbacks.onHolidaysUpdated?.(holidaysList);
            callbacks.onToast('Hari libur dihapus.', 'success');
            renderHolidaysDom();
          } catch (err) {
            callbacks.onToast(err?.message || 'Gagal menghapus hari libur.', 'error');
          }
        });
      });
    }

    renderHolidaysDom();
  }

  container.innerHTML = `
    <div class="space-y-4">
      ${
        sectionTabs.length > 1
          ? `
        <div class="card p-2 flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1.5 w-full sm:w-fit">
          ${sectionTabs
            .map(
              (tab) => `
            <button
              type="button"
              data-sub="${tab.id}"
              class="adm-sub-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 ${
                activeSubTab === tab.id ? 'btn-primary' : 'btn-secondary'
              } text-xs"
            >
              <span>${escapeHtml(tab.label)}</span>
              ${
                tab.hasPendingBadge
                  ? `<span id="adm-pending-badge" class="hidden ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.2 min-w-[18px]">0</span>`
                  : ''
              }
            </button>
          `
            )
            .join('')}
        </div>
      `
          : ''
      }
      <div id="admin-subcontent"></div>
    </div>
  `;

  container.querySelectorAll('.adm-sub-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSubTab = btn.dataset.sub;
      state.adminSubTabs[sectionKey] = activeSubTab;
      state.adminSubTab = activeSubTab;
      container.querySelectorAll('.adm-sub-btn').forEach((b) => {
        b.className = `adm-sub-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 ${
          b.dataset.sub === activeSubTab ? 'btn-primary' : 'btn-secondary'
        } text-xs`;
      });
      renderSubContent();
    });
  });

  renderSubContent();

  // Muat badge jumlah pendaftar guest yang menunggu validasi pada tab Master Users
  if (sectionKey === 'admin_users' && activeSubTab !== 'tokens') {
    listUsers()
      .then((list) => {
        const pendingCnt = list.filter(
          (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
        ).length;
        updatePendingBadge(pendingCnt);
      })
      .catch(() => {});
  }
}
