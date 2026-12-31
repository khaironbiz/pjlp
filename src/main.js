import './styles/main.css';
import { isFirebaseConfigured } from './firebase.js';
import {
  DEFAULT_INSTITUTION_PROFILE,
  DEFAULT_SHIFT_SCHEDULES,
  getAnnouncement,
  getHolidays,
  getInstitutionProfile,
  getRoleShiftSchedules,
  getShiftSchedules,
  getShiftsForRole,
  recordAuditLog
} from './services/adminService.js';
import { getInstallations } from './services/installationService.js';
import { ROSTER_ROLES, getRoles } from './services/roleService.js';
import {
  getRosterByDate,
  getUserScheduledShifts,
  getUserShiftConfirmation,
  saveRosterAttendanceConfirmation
} from './services/rosterService.js';
import { attendanceConfirmationDialog } from './utils/dialog.js';
import {
  canAccessAdminPanel,
  canAccessSupervisorReport,
  canCreateReport,
  canViewReportRecap,
  isFullAccessRole,
  isGuestUser,
  listActiveUsers,
  listUsers,
  logout,
  normalizeUserRoles,
  saveActiveRole,
  subscribeAuth
} from './services/authService.js';
import { getUnitConfigs } from './services/reportService.js';
import { escapeHtml, formatDateID, getTodayISO } from './utils/format.js';
import { renderAdminView } from './views/adminView.js';
import { renderCleanerFormView } from './views/cleanerFormView.js';
import { renderCleanerHistoryView } from './views/cleanerHistoryView.js';
import { createEmptyReport, renderFormView } from './views/formView.js';
import { clearGuestWelcomeTimer, renderGuestWelcomeView } from './views/guestWelcomeView.js';
import { renderHistoryView } from './views/historyView.js';
import { renderLoginView } from './views/loginView.js';
import { renderPreviewView } from './views/previewView.js';
import { renderRegisterView } from './views/registerView.js';
import { renderRosterView } from './views/rosterView.js';

const appRoot = document.getElementById('app');

const state = {
  currentUser: null,
  units: [],
  installations: [],
  roles: [],
  users: [],
  announcement: { active: false, message: '', level: 'info' },
  institutionProfile: { ...DEFAULT_INSTITUTION_PROFILE },
  holidays: [],
  pendingGuestCount: 0,
  shiftSchedules: DEFAULT_SHIFT_SCHEDULES,
  activeTab: 'history',
  historySubTab: 'reports',
  adminSubTab: 'monitoring',
  adminSubTabs: {
    admin_dashboard: 'dashboard',
    admin_rooms: 'monitoring',
    admin_users: 'users',
    admin_data: 'shifts'
  },
  draftReport: null,
  authPage: 'login', // 'login' | 'register'
  registerToken: ''
};

function readRegisterTokenFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    return String(params.get('register') || params.get('token') || '').trim();
  } catch {
    return '';
  }
}

const initialUrlToken = readRegisterTokenFromUrl();
if (initialUrlToken) {
  state.authPage = 'register';
  state.registerToken = initialUrlToken;
}

function showToast(message, type = 'success') {
  let toastRoot = document.getElementById('toast-root');
  if (!toastRoot) {
    toastRoot = document.createElement('div');
    toastRoot.id = 'toast-root';
    toastRoot.className = 'fixed top-4 right-4 z-50 space-y-2 max-w-sm no-print';
    document.body.appendChild(toastRoot);
  }
  const el = document.createElement('div');
  const colorClass =
    type === 'error'
      ? 'bg-rose-700 text-white'
      : type === 'warning'
        ? 'bg-amber-600 text-white'
        : 'bg-teal-700 text-white';
  el.className = `${colorClass} rounded-xl px-4 py-2.5 text-sm font-medium shadow-lg transition-opacity`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.remove(), 250);
  }, 3000);
}

function getVisibleTabs(user) {
  const tabs = [];
  if (canAccessAdminPanel(user)) {
    tabs.push({ id: 'admin_dashboard', label: 'Dashboard' });
  }
  if (canViewReportRecap(user)) {
    tabs.push({ id: 'history', label: 'Laporan' });
  }
  if (user?.role === 'cleaner') {
    tabs.push({ id: 'cleaner_form', label: 'Laporan Cleaner' });
    tabs.push({ id: 'cleaner_history', label: 'Kinerja Saya' });
  }
  tabs.push({
    id: 'roster',
    label: canViewReportRecap(user) ? 'Roster Jaga' : 'My Roster'
  });
  if (canAccessAdminPanel(user)) {
    tabs.push({ id: 'admin_rooms', label: 'Master Ruangan' });
    tabs.push({ id: 'admin_users', label: 'Master Users', badge: state.pendingGuestCount });
    tabs.push({ id: 'admin_data', label: 'Master Data' });
  }
  return tabs;
}

function resolveAdminTarget(subTab) {
  if (subTab === 'dashboard') {
    return { tab: 'admin_dashboard', subTab: 'dashboard' };
  }
  if (['monitoring', 'units', 'installations'].includes(subTab)) {
    return { tab: 'admin_rooms', subTab };
  }
  if (['users', 'tokens', 'roles', 'tasks'].includes(subTab)) {
    return { tab: 'admin_users', subTab };
  }
  if (['shifts', 'audit', 'announcement', 'backup', 'institution', 'holidays'].includes(subTab)) {
    return { tab: 'admin_data', subTab };
  }
  if (subTab === 'system') {
    return { tab: 'admin_data', subTab: 'shifts' };
  }
  return { tab: 'admin_rooms', subTab: 'monitoring' };
}

function isTabAllowed(tabId, user) {
  if (tabId === 'form' || tabId === 'preview') {
    return canAccessSupervisorReport(user);
  }
  if (tabId === 'history' || tabId === 'report') {
    return canViewReportRecap(user);
  }
  if (tabId === 'cleaner_form' || tabId === 'cleaner_history') {
    return user?.role === 'cleaner' || canAccessAdminPanel(user);
  }
  if (
    tabId === 'admin' ||
    tabId === 'admin_dashboard' ||
    tabId === 'admin_rooms' ||
    tabId === 'admin_users' ||
    tabId === 'admin_data'
  ) {
    return canAccessAdminPanel(user);
  }
  return tabId === 'roster';
}

function updateNavPendingBadge(count) {
  state.pendingGuestCount = Math.max(0, Number(count) || 0);
  const badge = document.getElementById('nav-pending-users-badge');
  if (!badge) return;
  if (state.pendingGuestCount > 0) {
    badge.textContent = String(state.pendingGuestCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderActiveView() {
  const viewRoot = document.getElementById('view-root');
  if (!viewRoot || !state.currentUser) return;

  const callbacks = {
    onToast: showToast,
    onNavigate: (tabId, options = {}) => {
      if (tabId === 'report') {
        state.activeTab = 'history';
        state.historySubTab = 'annual';
      } else if (tabId === 'admin') {
        const resolved = resolveAdminTarget(options?.subTab);
        state.activeTab = resolved.tab;
        state.adminSubTabs[resolved.tab] = resolved.subTab;
        state.adminSubTab = resolved.subTab;
      } else if (
        tabId === 'admin_dashboard' ||
        tabId === 'admin_rooms' ||
        tabId === 'admin_users' ||
        tabId === 'admin_data'
      ) {
        state.activeTab = tabId;
        if (options?.subTab) {
          state.adminSubTabs[tabId] = options.subTab;
          state.adminSubTab = options.subTab;
        }
      } else {
        state.activeTab = tabId;
      }
      if (tabId === 'history' && options?.subTab) {
        state.historySubTab = options.subTab;
      }
      if (
        (tabId === 'admin' ||
          tabId === 'admin_dashboard' ||
          tabId === 'admin_rooms' ||
          tabId === 'admin_users' ||
          tabId === 'admin_data') &&
        options?.roleId
      ) {
        state.adminShiftRoleId = options.roleId;
      }
      renderShell();
    },
    onDraftChange: (updated) => {
      state.draftReport = updated;
    },
    onReportSaved: () => {
      // Tetap di form dengan data tersimpan
    },
    onLoadReport: (report, targetTab = 'form') => {
      state.draftReport = structuredClone(report);
      state.activeTab = targetTab;
      renderShell();
    },
    onRefreshUnits: async () => {
      state.units = await getUnitConfigs();
    },
    onRefreshInstallations: async () => {
      state.installations = await getInstallations();
    },
    onInstallationsUpdated: (newInstallations) => {
      state.installations = newInstallations;
      renderActiveView();
    },
    onRefreshRoles: async () => {
      state.roles = await getRoles();
    },
    onRolesUpdated: (newRoles) => {
      state.roles = newRoles;
      renderShell();
    },
    onRefreshUsers: async () => {
      try {
        state.users = await listActiveUsers();
      } catch (err) {
        console.error('Gagal memuat daftar user:', err);
      }
    },
    onCurrentUserRolesUpdated: (newRoles) => {
      if (!state.currentUser) return;
      state.currentUser.roles = newRoles;
      if (!newRoles.includes(state.currentUser.role)) {
        state.currentUser.role = newRoles[0];
        saveActiveRole(state.currentUser.uid, newRoles[0]);
      }
      renderShell();
    },
    onAnnouncementUpdated: (ann) => {
      state.announcement = ann;
      renderShell();
    },
    onInstitutionUpdated: (prof) => {
      state.institutionProfile = prof;
    },
    onHolidaysUpdated: (hols) => {
      state.holidays = hols;
    },
    onPendingGuestCountChange: (count) => {
      updateNavPendingBadge(count);
    },
    onUnitsUpdated: (newUnits) => {
      state.units = newUnits;
      renderActiveView();
    }
  };

  switch (state.activeTab) {
    case 'form':
      if (canAccessSupervisorReport(state.currentUser)) {
        renderFormView(viewRoot, state, callbacks);
      } else {
        state.activeTab = canViewReportRecap(state.currentUser) ? 'history' : 'roster';
        renderShell();
      }
      break;
    case 'preview':
      if (canAccessSupervisorReport(state.currentUser)) {
        renderPreviewView(viewRoot, state, callbacks);
      } else {
        state.activeTab = canViewReportRecap(state.currentUser) ? 'history' : 'roster';
        renderShell();
      }
      break;
    case 'report':
      if (canViewReportRecap(state.currentUser)) {
        state.activeTab = 'history';
        state.historySubTab = 'annual';
        renderHistoryView(viewRoot, state, callbacks);
      } else {
        state.activeTab = 'roster';
        renderShell();
      }
      break;
    case 'history':
      if (canViewReportRecap(state.currentUser)) {
        renderHistoryView(viewRoot, state, callbacks);
      } else {
        state.activeTab = 'roster';
        renderShell();
      }
      break;
    case 'cleaner_form':
      if (state.currentUser?.role === 'cleaner' || canAccessAdminPanel(state.currentUser)) {
        renderCleanerFormView(viewRoot, state, callbacks);
      } else {
        state.activeTab = 'roster';
        renderShell();
      }
      break;
    case 'cleaner_history':
      if (state.currentUser?.role === 'cleaner' || canAccessAdminPanel(state.currentUser)) {
        renderCleanerHistoryView(viewRoot, state, callbacks, {
          isPersonalOnly: state.currentUser?.role === 'cleaner'
        });
      } else {
        state.activeTab = 'roster';
        renderShell();
      }
      break;
    case 'roster':
      renderRosterView(viewRoot, state, callbacks);
      break;
    case 'admin':
    case 'admin_dashboard':
    case 'admin_rooms':
    case 'admin_users':
    case 'admin_data':
      if (canAccessAdminPanel(state.currentUser)) {
        const adminSection =
          state.activeTab === 'admin_dashboard' ||
          state.activeTab === 'admin_users' ||
          state.activeTab === 'admin_data'
            ? state.activeTab
            : 'admin_rooms';
        renderAdminView(viewRoot, state, callbacks, adminSection);
      } else {
        state.activeTab = canViewReportRecap(state.currentUser) ? 'history' : 'roster';
        renderShell();
      }
      break;
    default:
      renderRosterView(viewRoot, state, callbacks);
  }
}

function renderShell() {
  if (!state.currentUser) {
    clearGuestWelcomeTimer();
    if (state.authPage === 'register') {
      renderRegisterView(appRoot, {
        initialToken: state.registerToken,
        onSuccess: (user) => {
          state.authPage = 'login';
          state.registerToken = '';
          showToast('Pendaftaran berhasil! Akun Anda menunggu persetujuan Admin.', 'success');
          if (user) {
            loginRendered = false;
            initAuthenticatedApp(user);
          }
        },
        onBackToLogin: () => {
          state.authPage = 'login';
          state.registerToken = '';
          if (window.history?.replaceState && window.location.search) {
            window.history.replaceState({}, '', window.location.pathname);
          }
          renderShell();
        }
      });
      return;
    }

    renderLoginView(appRoot, {
      onSuccess: () => {
        showToast('Login berhasil! Selamat datang.', 'success');
      },
      onOpenRegister: () => {
        state.authPage = 'register';
        state.registerToken = '';
        renderShell();
      }
    });
    return;
  }

  // Role Guest hanya boleh melihat halaman Welcome / Menunggu Persetujuan Admin
  if (isGuestUser(state.currentUser)) {
    renderGuestWelcomeView(appRoot, state.currentUser, {
      onStatusApproved: (freshUser) => {
        initAuthenticatedApp(freshUser);
      },
      onLogout: () => {
        state.currentUser = null;
        state.draftReport = null;
        showToast('Anda telah keluar dari sistem.', 'success');
      },
      onToast: showToast
    });
    return;
  }

  clearGuestWelcomeTimer();

  const tabs = getVisibleTabs(state.currentUser);
  if (!isTabAllowed(state.activeTab, state.currentUser)) {
    state.activeTab = tabs[0].id;
  }
  const highlightedNavTab =
    state.activeTab === 'form' || state.activeTab === 'preview' || state.activeTab === 'report'
      ? 'history'
      : state.activeTab;

  appRoot.innerHTML = `
    <div class="min-h-screen flex flex-col">
      <!-- Top Header -->
      <header class="bg-teal-800 text-white shadow-sm no-print sticky top-0 z-20">
        <div class="max-w-7xl mx-auto px-3 sm:px-6">
          <div class="flex items-center justify-between py-3 gap-3">
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="font-bold text-sm sm:text-base truncate">Sistem Manajemen Kinerja PJLP</span>
                <span class="hidden sm:inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/15">
                  ${isFirebaseConfigured ? 'Firebase' : 'Mode Lokal'}
                </span>
              </div>
              <div class="text-[11px] text-teal-100 truncate">
                ${escapeHtml(state.currentUser.displayName || state.currentUser.username)} • Role: <span class="uppercase font-semibold">${escapeHtml(state.currentUser.role)}</span>
              </div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
              ${(() => {
                const userRoles = normalizeUserRoles(state.currentUser);
                if (userRoles.length <= 1) return '';
                return `
                  <select
                    id="role-switcher"
                    aria-label="Ganti Role Aktif"
                    class="rounded-lg bg-teal-900/70 border border-white/25 text-white text-xs font-semibold uppercase px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-white/40"
                  >
                    ${userRoles
                      .map(
                        (r) =>
                          `<option value="${escapeHtml(r)}" class="text-slate-900" ${r === state.currentUser.role ? 'selected' : ''}>Role: ${escapeHtml(r.toUpperCase())}</option>`
                      )
                      .join('')}
                  </select>
                `;
              })()}
              <button type="button" id="btn-logout" class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition-colors shrink-0">
                Keluar
              </button>
            </div>
          </div>

          <!-- Navigation Tabs -->
          <nav class="flex gap-1 overflow-x-auto flex-nowrap pb-2 -mx-1 px-1" aria-label="Navigasi Utama">
            ${tabs
              .map(
                (t) => `
              <button
                type="button"
                data-tab="${t.id}"
                class="nav-tab whitespace-nowrap shrink-0 touch-manipulation rounded-lg px-3 py-2 sm:py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                  highlightedNavTab === t.id
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'text-teal-100 hover:bg-white/10'
                }"
              >
                ${escapeHtml(t.label)}
                ${
                  t.id === 'admin_users'
                    ? `<span id="nav-pending-users-badge" class="${state.pendingGuestCount > 0 ? '' : 'hidden'} ml-1 inline-flex items-center justify-center rounded-full bg-amber-500 text-white text-[10px] font-bold px-1.5 py-0.2 min-w-[18px]">${state.pendingGuestCount}</span>`
                    : ''
                }
              </button>
            `
              )
              .join('')}
          </nav>
        </div>
      </header>

      <!-- Banner Pengumuman Sistem (Broadcast Admin) -->
      ${
        state.announcement?.active && state.announcement?.message
          ? (() => {
              const lvl = state.announcement.level || 'info';
              const styleClass =
                lvl === 'danger'
                  ? 'bg-rose-600 text-white'
                  : lvl === 'warning'
                    ? 'bg-amber-400 text-slate-900'
                    : 'bg-sky-600 text-white';
              return `
                <div class="${styleClass} no-print px-3 sm:px-6 py-2 text-xs sm:text-sm font-medium">
                  <div class="max-w-7xl mx-auto flex items-center gap-2">
                    <span class="font-bold uppercase tracking-wide text-[10px] px-1.5 py-0.5 rounded bg-black/15 shrink-0">Pengumuman</span>
                    <span class="leading-snug">${escapeHtml(state.announcement.message)}</span>
                  </div>
                </div>
              `;
            })()
          : ''
      }

      <!-- Main Content -->
      <main id="view-root" class="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6"></main>
    </div>
  `;

  appRoot.querySelector('#role-switcher')?.addEventListener('change', (e) => {
    const nextRole = e.target.value;
    state.currentUser.role = nextRole;
    saveActiveRole(state.currentUser.uid, nextRole);
    const activeUnits = state.units.filter((u) => u.active !== false);
    const allowedUnits = isFullAccessRole(nextRole)
      ? activeUnits
      : activeUnits.filter((u) => (state.currentUser.units || []).includes(u.unitId));
    if (canAccessSupervisorReport(state.currentUser)) {
      if (allowedUnits.length > 0 && !allowedUnits.some((u) => u.unitId === state.draftReport?.unitId)) {
        state.draftReport = createEmptyReport(allowedUnits[0], state.currentUser, state.shiftSchedules);
      }
    } else {
      state.draftReport = null;
    }
    showToast(`Role aktif diganti ke ${nextRole.toUpperCase()}.`, 'success');
    renderShell();
    checkAndPromptTodayAttendance(state.currentUser);
  });

  appRoot.querySelector('#btn-logout')?.addEventListener('click', async () => {
    await logout();
    state.draftReport = null;
    showToast('Anda telah keluar dari sistem.', 'success');
  });

  appRoot.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      renderShell();
    });
  });

  renderActiveView();
}

async function initAuthenticatedApp(user) {
  state.currentUser = user;

  // Guest tidak perlu memuat konfigurasi operasional ruangan / roster
  if (isGuestUser(user)) {
    renderShell();
    return;
  }

  appRoot.innerHTML = `<div class="min-h-screen flex items-center justify-center text-sm text-slate-500">Memuat konfigurasi ruangan...</div>`;
  try {
    const isAdmin = canAccessAdminPanel(user);
    const [units, installations, roles, usersOrAll, announcement, shiftSchedules, institutionProfile, holidays] =
      await Promise.all([
        getUnitConfigs(),
        getInstallations().catch(() => []),
        getRoles().catch(() => []),
        (isAdmin ? listUsers() : listActiveUsers()).catch(() => []),
        getAnnouncement().catch(() => ({ active: false, message: '', level: 'info' })),
        getShiftSchedules().catch(() => DEFAULT_SHIFT_SCHEDULES),
        getInstitutionProfile().catch(() => ({ ...DEFAULT_INSTITUTION_PROFILE })),
        getHolidays().catch(() => [])
      ]);
    state.units = units;
    state.installations = installations;
    state.roles = roles;
    if (isAdmin) {
      state.users = usersOrAll.filter((u) => !u.isInvite && u.active !== false && !isGuestUser(u));
      state.pendingGuestCount = usersOrAll.filter(
        (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
      ).length;
    } else {
      state.users = usersOrAll;
      state.pendingGuestCount = 0;
    }
    state.announcement = announcement;
    state.shiftSchedules = shiftSchedules;
    state.institutionProfile = institutionProfile;
    state.holidays = holidays;
  } catch (err) {
    console.error('Gagal memuat konfigurasi:', err);
    state.units = [];
    state.installations = [];
    state.roles = [];
    state.users = [];
    state.pendingGuestCount = 0;
    state.announcement = { active: false, message: '', level: 'info' };
    state.shiftSchedules = DEFAULT_SHIFT_SCHEDULES;
    state.institutionProfile = { ...DEFAULT_INSTITUTION_PROFILE };
    state.holidays = [];
  }

  const activeUnits = state.units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(user.role)
    ? activeUnits
    : activeUnits.filter((u) => (user.units || []).includes(u.unitId));

  if (canAccessSupervisorReport(user)) {
    state.draftReport = createEmptyReport(allowedUnits[0] || activeUnits[0], user, state.shiftSchedules);
  } else {
    state.draftReport = null;
  }
  state.activeTab = canAccessAdminPanel(user)
    ? 'admin_dashboard'
    : canViewReportRecap(user)
      ? 'history'
      : 'roster';
  state.historySubTab = 'reports';
  renderShell();
  checkAndPromptTodayAttendance(user);
}

let attendancePromptInFlight = false;

function getAttendanceDismissKey(uid, dateISO, roleId, shiftCode) {
  return `pjlp_attendance_dismissed_${uid}_${dateISO}_${roleId}_${shiftCode}`;
}

function isAttendanceDismissed(uid, dateISO, roleId, shiftCode) {
  try {
    return sessionStorage.getItem(getAttendanceDismissKey(uid, dateISO, roleId, shiftCode)) === '1';
  } catch {
    return false;
  }
}

function markAttendanceDismissed(uid, dateISO, roleId, shiftCode) {
  try {
    sessionStorage.setItem(getAttendanceDismissKey(uid, dateISO, roleId, shiftCode), '1');
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
}

async function checkAndPromptTodayAttendance(user) {
  if (!user || !user.uid || isGuestUser(user) || attendancePromptInFlight) return;
  const rosterRoleIds = ROSTER_ROLES.map((r) => r.roleId);
  const targetRoles = rosterRoleIds.includes(user.role)
    ? [user.role]
    : normalizeUserRoles(user).filter((r) => rosterRoleIds.includes(r));

  if (targetRoles.length === 0) return;

  attendancePromptInFlight = true;
  try {
    const todayISO = getTodayISO();
    const roleShiftSchedulesMap = await getRoleShiftSchedules().catch(() => ({}));
    let anyUpdated = false;

    for (const roleId of targetRoles) {
      if (!state.currentUser || state.currentUser.uid !== user.uid) break;
      const rosterDoc = await getRosterByDate(todayISO, roleId);
      if (!rosterDoc) continue;

      const roleShifts = getShiftsForRole(roleId, roleShiftSchedulesMap);
      const shiftCodes = roleShifts.map((s) => s.code);
      const scheduledCodes = getUserScheduledShifts(rosterDoc, user.uid, shiftCodes);
      // Tangkap juga shift kustom jika ada
      const extraCodes = getUserScheduledShifts(rosterDoc, user.uid).filter(
        (c) => !scheduledCodes.includes(c)
      );
      const allScheduled = [...scheduledCodes, ...extraCodes];
      if (allScheduled.length === 0) continue;

      const roleMeta = ROSTER_ROLES.find((r) => r.roleId === roleId) || { label: roleId };

      for (const shiftCode of allScheduled) {
        if (!state.currentUser || state.currentUser.uid !== user.uid) break;
        const existingConf = getUserShiftConfirmation(rosterDoc, shiftCode, user.uid);
        if (existingConf && (existingConf.status === 'confirmed' || existingConf.status === 'declined')) {
          continue;
        }
        if (isAttendanceDismissed(user.uid, todayISO, roleId, shiftCode)) {
          continue;
        }

        const shiftCfg = roleShifts.find((s) => s.code === shiftCode) || {
          code: shiftCode,
          label: `Shift ${shiftCode}`,
          start: '-',
          end: '-'
        };

        const result = await attendanceConfirmationDialog({
          dateLabel: formatDateID(todayISO),
          roleLabel: roleMeta.label,
          shiftLabel: shiftCfg.label,
          startTime: shiftCfg.start,
          endTime: shiftCfg.end
        });

        if (result.action === 'confirmed' || result.action === 'declined') {
          try {
            await saveRosterAttendanceConfirmation(
              {
                date: todayISO,
                roleId,
                shiftCode,
                status: result.action,
                reason: result.reason || ''
              },
              user
            );
            anyUpdated = true;
            await recordAuditLog(
              {
                action: result.action === 'confirmed' ? 'roster_confirm_attend' : 'roster_confirm_decline',
                targetType: 'shift_roster',
                targetId: `${roleId}__${todayISO}__${shiftCode}`,
                detail:
                  result.action === 'confirmed'
                    ? `Konfirmasi hadir ${roleMeta.label} shift ${shiftCfg.label} (${shiftCfg.start}–${shiftCfg.end})`
                    : `Konfirmasi tidak hadir ${roleMeta.label} shift ${shiftCfg.label}${result.reason ? ` — Alasan: ${result.reason}` : ''}`
              },
              user
            );
            showToast(
              result.action === 'confirmed'
                ? `Kehadiran shift ${shiftCfg.label} berhasil dikonfirmasi.`
                : `Status tidak hadir shift ${shiftCfg.label} telah dicatat.`,
              result.action === 'confirmed' ? 'success' : 'warning'
            );
          } catch (err) {
            console.error('Gagal menyimpan konfirmasi kehadiran:', err);
            showToast(err?.message || 'Gagal menyimpan konfirmasi kehadiran.', 'error');
          }
        } else {
          markAttendanceDismissed(user.uid, todayISO, roleId, shiftCode);
        }
      }
    }

    if (anyUpdated && state.activeTab === 'roster' && state.currentUser?.uid === user.uid) {
      renderActiveView();
    }
  } catch (err) {
    console.error('Gagal memeriksa jadwal kehadiran hari ini:', err);
  } finally {
    attendancePromptInFlight = false;
  }
}

let loginRendered = false;

// Auth Guard — seluruh halaman wajib login
subscribeAuth((user) => {
  if (!user) {
    const wasLoggedIn = Boolean(state.currentUser);
    state.currentUser = null;
    state.draftReport = null;
    if (wasLoggedIn || !loginRendered) {
      loginRendered = true;
      renderShell();
    }
    return;
  }
  loginRendered = false;
  initAuthenticatedApp(user);
});
