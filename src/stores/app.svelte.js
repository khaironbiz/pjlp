import {
  DEFAULT_INSTITUTION_PROFILE,
  DEFAULT_SHIFT_SCHEDULES,
  getAnnouncement,
  getCachedInstitutionProfileSync,
  getHolidays,
  getInstitutionProfile,
  getLocationConfig,
  getRoleShiftSchedules,
  getShiftSchedules,
  getShiftsForRole,
  recordAuditLog
} from '../services/adminService.js';
import {
  canAccessAdminPanel,
  canAccessSupervisorReport,
  canViewReportRecap,
  isFullAccessRole,
  isGuestUser,
  listActiveUsers,
  listUsers,
  logout,
  normalizeUserRoles,
  saveActiveRole,
  subscribeAuth
} from '../services/authService.js';
import { getInstallations } from '../services/installationService.js';
import { subscribeTotalUnread } from '../services/chatService.js';
import { getUnitConfigs } from '../services/reportService.js';
import { ROSTER_ROLES, getRoles } from '../services/roleService.js';
import {
  getRosterByDate,
  getUserAttendanceConfirmationDoc,
  getUserScheduledShifts,
  getUserShiftConfirmation,
  saveRosterAttendanceConfirmation
} from '../services/rosterService.js';
import { attendanceConfirmationDialog } from '../utils/dialog.js';
import { formatDateID, getTodayISO } from '../utils/format.js';
import { createEmptyReport } from '../lib/reportDefaults.js';
import {
  getDefaultTabForUser,
  isTabAllowed,
  parseHashRoute,
  resolveAdminTarget,
  syncWindowHash
} from '../lib/router.svelte.js';

function readRegisterTokenFromUrl() {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return String(params.get('register') || params.get('token') || '').trim();
  } catch {
    return '';
  }
}

const initialUrlToken = readRegisterTokenFromUrl();

export const appState = $state({
  currentUser: null,
  loadingConfig: false,
  units: [],
  installations: [],
  roles: [],
  users: [],
  announcement: { active: false, message: '', level: 'info' },
  institutionProfile: getCachedInstitutionProfileSync(),
  locationConfig: null,
  holidays: [],
  pendingGuestCount: 0,
  chatUnreadCount: 0,
  shiftSchedules: DEFAULT_SHIFT_SCHEDULES,
  activeTab: 'shift_ops',
  historySubTab: 'shift_recap',
  adminSubTab: 'monitoring',
  adminSubTabs: {
    admin_dashboard: 'dashboard',
    admin_rooms: 'monitoring',
    admin_users: 'users',
    admin_data: 'shifts'
  },
  draftReport: null,
  authPage: initialUrlToken ? 'register' : 'login', // 'login' | 'register'
  registerToken: initialUrlToken,
  viewRevision: 0,
  toasts: []
});

let toastCounter = 0;

export function showToast(message, type = 'success') {
  toastCounter += 1;
  const id = toastCounter;
  appState.toasts = [...appState.toasts, { id, message: String(message || ''), type }];
  setTimeout(() => {
    dismissToast(id);
  }, 3250);
}

export function dismissToast(id) {
  appState.toasts = appState.toasts.filter((t) => t.id !== id);
}

export function bumpViewRevision() {
  appState.viewRevision += 1;
}

export function applyBrandingToDocument(profile) {
  if (typeof document === 'undefined') return;
  const p = profile || DEFAULT_INSTITUTION_PROFILE;
  const appName = String(p.appName || DEFAULT_INSTITUTION_PROFILE.appName).trim();
  const instName = String(p.institutionName || '').trim();
  document.title = instName ? `${appName} — ${instName}` : appName;

  if (p.logoUrl) {
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.href = p.logoUrl;
  }
}

export function updatePendingGuestCount(count) {
  appState.pendingGuestCount = Math.max(0, Number(count) || 0);
}

function getSubTabForHash(tabId) {
  if (tabId === 'history') return appState.historySubTab || '';
  if (
    tabId === 'admin_dashboard' ||
    tabId === 'admin_rooms' ||
    tabId === 'admin_users' ||
    tabId === 'admin_data'
  ) {
    return appState.adminSubTabs?.[tabId] || '';
  }
  return '';
}

export function navigate(tabId, options = {}, { pushHash = true } = {}) {
  let targetTab = tabId;
  if (tabId === 'report') {
    targetTab = 'history';
    appState.historySubTab = options?.subTab || 'shift_recap';
  } else if (tabId === 'admin') {
    const resolved = resolveAdminTarget(options?.subTab);
    targetTab = resolved.tab;
    appState.adminSubTabs[resolved.tab] = resolved.subTab;
    appState.adminSubTab = resolved.subTab;
  } else if (
    tabId === 'admin_dashboard' ||
    tabId === 'admin_rooms' ||
    tabId === 'admin_users' ||
    tabId === 'admin_data'
  ) {
    if (options?.subTab) {
      appState.adminSubTabs[tabId] = options.subTab;
      appState.adminSubTab = options.subTab;
    }
  }

  if (tabId === 'history' && options?.subTab) {
    appState.historySubTab = options.subTab;
  }
  if (tabId === 'shift_ops') {
    if (options?.date) appState.shiftOpsDate = options.date;
    if (options?.shiftCode) appState.shiftOpsShift = options.shiftCode;
    if (options?.stage) appState.shiftOpsStage = options.stage;
  }
  if (
    (tabId === 'admin' ||
      tabId === 'admin_dashboard' ||
      tabId === 'admin_rooms' ||
      tabId === 'admin_users' ||
      tabId === 'admin_data') &&
    options?.roleId
  ) {
    appState.adminShiftRoleId = options.roleId;
  }

  if (
    appState.currentUser &&
    !isTabAllowed(targetTab, appState.currentUser, appState.institutionProfile)
  ) {
    targetTab = getDefaultTabForUser(appState.currentUser, appState.institutionProfile);
    if (targetTab === 'history') {
      appState.historySubTab = 'shift_recap';
    }
  }

  appState.activeTab = targetTab;
  if (pushHash) {
    syncWindowHash(targetTab, getSubTabForHash(targetTab));
  }
  bumpViewRevision();
}

export function switchActiveRole(nextRole) {
  if (!appState.currentUser || !nextRole) return;
  appState.currentUser.role = nextRole;
  saveActiveRole(appState.currentUser.uid, nextRole);
  const activeUnits = appState.units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(nextRole)
    ? activeUnits
    : activeUnits.filter((u) => (appState.currentUser.units || []).includes(u.unitId));
  if (canAccessSupervisorReport(appState.currentUser)) {
    if (allowedUnits.length > 0 && !allowedUnits.some((u) => u.unitId === appState.draftReport?.unitId)) {
      appState.draftReport = createEmptyReport(allowedUnits[0], appState.currentUser, appState.shiftSchedules);
    }
  } else {
    appState.draftReport = null;
  }
  if (!isTabAllowed(appState.activeTab, appState.currentUser, appState.institutionProfile)) {
    appState.activeTab = getDefaultTabForUser(appState.currentUser, appState.institutionProfile);
    if (appState.activeTab === 'history') {
      appState.historySubTab = 'shift_recap';
    }
    syncWindowHash(appState.activeTab, getSubTabForHash(appState.activeTab));
  }
  showToast(`Role aktif diganti ke ${nextRole.toUpperCase()}.`, 'success');
  bumpViewRevision();
  checkAndPromptTodayAttendance(appState.currentUser);
}

export async function handleLogout() {
  await logout();
  appState.currentUser = null;
  appState.draftReport = null;
  appState.chatUnreadCount = 0;
  if (typeof unsubChatUnread === 'function') {
    unsubChatUnread();
    unsubChatUnread = null;
  }
  showToast('Anda telah keluar dari sistem.', 'success');
}

let unsubChatUnread = null;

export function createViewCallbacks() {
  return {
    onToast: showToast,
    onNavigate: (tabId, options = {}) => navigate(tabId, options),
    onDraftChange: (updated) => {
      appState.draftReport = updated;
    },
    onReportSaved: () => {
      // Tetap di form dengan data tersimpan
    },
    onLoadReport: (report, targetTab = 'form') => {
      appState.draftReport = structuredClone(report);
      navigate(targetTab);
    },
    onRefreshUnits: async () => {
      appState.units = await getUnitConfigs();
    },
    onRefreshInstallations: async () => {
      appState.installations = await getInstallations();
    },
    onInstallationsUpdated: (newInstallations) => {
      appState.installations = newInstallations;
      bumpViewRevision();
    },
    onRefreshRoles: async () => {
      appState.roles = await getRoles();
    },
    onRolesUpdated: (newRoles) => {
      appState.roles = newRoles;
      bumpViewRevision();
    },
    onRefreshUsers: async () => {
      try {
        appState.users = await listActiveUsers();
      } catch (err) {
        console.error('Gagal memuat daftar user:', err);
      }
    },
    onCurrentUserRolesUpdated: (newRoles) => {
      if (!appState.currentUser) return;
      appState.currentUser.roles = newRoles;
      if (!newRoles.includes(appState.currentUser.role)) {
        appState.currentUser.role = newRoles[0];
        saveActiveRole(appState.currentUser.uid, newRoles[0]);
      }
      bumpViewRevision();
    },
    onProfileUpdated: (patch) => {
      if (!appState.currentUser || !patch) return;
      const merged = { ...appState.currentUser, ...patch };
      appState.currentUser = merged;
      appState.users = appState.users.map((u) =>
        u.uid === merged.uid
          ? {
              ...u,
              displayName: merged.displayName || u.displayName,
              username: merged.username || u.username,
              photoUrl: merged.photoUrl !== undefined ? merged.photoUrl : u.photoUrl
            }
          : u
      );
    },
    onAnnouncementUpdated: (ann) => {
      appState.announcement = ann;
    },
    onInstitutionUpdated: (prof) => {
      appState.institutionProfile = prof;
      applyBrandingToDocument(prof);
    },
    onLocationConfigUpdated: (loc) => {
      appState.locationConfig = loc;
    },
    onHolidaysUpdated: (hols) => {
      appState.holidays = hols;
    },
    onPendingGuestCountChange: (count) => {
      updatePendingGuestCount(count);
    },
    onUnitsUpdated: (newUnits) => {
      appState.units = newUnits;
      bumpViewRevision();
    }
  };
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

export async function checkAndPromptTodayAttendance(user) {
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
      if (!appState.currentUser || appState.currentUser.uid !== user.uid) break;
      const rosterDoc = await getRosterByDate(todayISO, roleId);
      if (!rosterDoc) continue;

      const roleShifts = getShiftsForRole(roleId, roleShiftSchedulesMap);
      const shiftCodes = roleShifts.map((s) => s.code);
      const scheduledCodes = getUserScheduledShifts(rosterDoc, user.uid, shiftCodes);
      const extraCodes = getUserScheduledShifts(rosterDoc, user.uid).filter(
        (c) => !scheduledCodes.includes(c)
      );
      const allScheduled = [...scheduledCodes, ...extraCodes];
      if (allScheduled.length === 0) continue;

      const roleMeta = ROSTER_ROLES.find((r) => r.roleId === roleId) || { label: roleId };

      for (const shiftCode of allScheduled) {
        if (!appState.currentUser || appState.currentUser.uid !== user.uid) break;
        const existingConf =
          (await getUserAttendanceConfirmationDoc(todayISO, roleId, shiftCode, user.uid)) ||
          getUserShiftConfirmation(rosterDoc, shiftCode, user.uid);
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
                reason: result.reason || '',
                rosterDoc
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

    if (anyUpdated && appState.activeTab === 'roster' && appState.currentUser?.uid === user.uid) {
      bumpViewRevision();
    }
  } catch (err) {
    console.error('Gagal memeriksa jadwal kehadiran hari ini:', err);
  } finally {
    attendancePromptInFlight = false;
  }
}

export async function initAuthenticatedApp(user) {
  appState.currentUser = user;
  if (typeof unsubChatUnread === 'function') {
    unsubChatUnread();
    unsubChatUnread = null;
  }
  appState.chatUnreadCount = 0;

  if (isGuestUser(user)) {
    appState.loadingConfig = false;
    return;
  }

  unsubChatUnread = subscribeTotalUnread(user.uid, (count) => {
    appState.chatUnreadCount = Number(count || 0);
  });

  appState.loadingConfig = true;
  try {
    const isAdmin = canAccessAdminPanel(user);
    const [
      units,
      installations,
      roles,
      usersOrAll,
      announcement,
      shiftSchedules,
      institutionProfile,
      locationConfig,
      holidays
    ] = await Promise.all([
      getUnitConfigs(),
      getInstallations().catch(() => []),
      getRoles().catch(() => []),
      (isAdmin ? listUsers() : listActiveUsers()).catch(() => []),
      getAnnouncement().catch(() => ({ active: false, message: '', level: 'info' })),
      getShiftSchedules().catch(() => DEFAULT_SHIFT_SCHEDULES),
      getInstitutionProfile().catch(() => ({ ...DEFAULT_INSTITUTION_PROFILE })),
      getLocationConfig().catch(() => null),
      getHolidays().catch(() => [])
    ]);
    appState.units = units;
    appState.installations = installations;
    appState.roles = roles;
    if (isAdmin) {
      appState.users = usersOrAll.filter((u) => !u.isInvite && u.active !== false && !isGuestUser(u));
      appState.pendingGuestCount = usersOrAll.filter(
        (u) => !u.isInvite && isGuestUser(u) && u.approvalStatus !== 'rejected'
      ).length;
    } else {
      appState.users = usersOrAll;
      appState.pendingGuestCount = 0;
    }
    appState.announcement = announcement;
    appState.shiftSchedules = shiftSchedules;
    appState.institutionProfile = institutionProfile;
    appState.locationConfig = locationConfig;
    applyBrandingToDocument(institutionProfile);
    appState.holidays = holidays;
  } catch (err) {
    console.error('Gagal memuat konfigurasi:', err);
    appState.units = [];
    appState.installations = [];
    appState.roles = [];
    appState.users = [];
    appState.pendingGuestCount = 0;
    appState.announcement = { active: false, message: '', level: 'info' };
    appState.shiftSchedules = DEFAULT_SHIFT_SCHEDULES;
    appState.institutionProfile = { ...DEFAULT_INSTITUTION_PROFILE };
    appState.holidays = [];
  }

  const activeUnits = appState.units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(user.role)
    ? activeUnits
    : activeUnits.filter((u) => (user.units || []).includes(u.unitId));

  if (canAccessSupervisorReport(user)) {
    appState.draftReport = createEmptyReport(allowedUnits[0] || activeUnits[0], user, appState.shiftSchedules);
  } else {
    appState.draftReport = null;
  }

  // Hormati hash route bila diizinkan untuk role user; jika tidak, pakai default tab
  const parsedHash = typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : null;
  if (parsedHash && isTabAllowed(parsedHash.tab, user, appState.institutionProfile)) {
    navigate(parsedHash.tab, parsedHash.subTab ? { subTab: parsedHash.subTab } : {}, { pushHash: true });
  } else {
    const defaultTab = getDefaultTabForUser(user, appState.institutionProfile);
    appState.historySubTab = 'shift_recap';
    navigate(
      defaultTab,
      defaultTab === 'history' ? { subTab: 'shift_recap' } : {},
      { pushHash: true }
    );
  }

  appState.loadingConfig = false;
  checkAndPromptTodayAttendance(user);
}

let lifecycleStarted = false;

export function startAppLifecycle() {
  if (lifecycleStarted) return () => {};
  lifecycleStarted = true;

  applyBrandingToDocument(appState.institutionProfile);

  // Muat branding terbaru secara publik untuk halaman Login / Register / Guest
  getInstitutionProfile({ forceRefresh: true })
    .then((freshProfile) => {
      appState.institutionProfile = freshProfile;
      applyBrandingToDocument(freshProfile);
    })
    .catch(() => {
      // Gunakan cache / default
    });

  const handleHashChange = () => {
    if (!appState.currentUser || isGuestUser(appState.currentUser) || appState.loadingConfig) return;
    const parsed = parseHashRoute(window.location.hash);
    if (!parsed) return;
    if (isTabAllowed(parsed.tab, appState.currentUser, appState.institutionProfile)) {
      navigate(parsed.tab, parsed.subTab ? { subTab: parsed.subTab } : {}, { pushHash: false });
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('hashchange', handleHashChange);
  }

  const unsubAuth = subscribeAuth((user) => {
    if (!user) {
      appState.currentUser = null;
      appState.draftReport = null;
      appState.loadingConfig = false;
      return;
    }
    initAuthenticatedApp(user);
  });

  return () => {
    lifecycleStarted = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('hashchange', handleHashChange);
    }
    if (typeof unsubAuth === 'function') {
      unsubAuth();
    }
  };
}
