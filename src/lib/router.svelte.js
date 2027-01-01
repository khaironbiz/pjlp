import {
  canAccessAdminPanel,
  canAccessSupervisorReport,
  canViewReportRecap,
  userHasAnyRole
} from '../services/authService.js';

const KNOWN_TABS = new Set([
  'admin_dashboard',
  'admin_rooms',
  'admin_users',
  'admin_data',
  'admin',
  'shift_ops',
  'history',
  'report',
  'form',
  'preview',
  'cleaner_form',
  'cleaner_history',
  'asper_report',
  'roster'
]);

export function resolveAdminTarget(subTab) {
  if (subTab === 'dashboard') {
    return { tab: 'admin_dashboard', subTab: 'dashboard' };
  }
  if (['monitoring', 'units', 'instruments', 'locations', 'installations'].includes(subTab)) {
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

/**
 * Menu khusus role lapangan (cleaner/asper) mengikuti ROLE AKTIF (`user.role`)
 * agar user multi-role tidak melihat menu role lain sekaligus.
 */
function isActiveFieldRole(user, roleId) {
  if (!user) return false;
  if (user.role) return String(user.role).toLowerCase() === roleId;
  return userHasAnyRole(user, [roleId]);
}

export function isTabAllowed(tabId, user) {
  if (!user) return false;
  if (tabId === 'form' || tabId === 'preview') {
    return canAccessSupervisorReport(user);
  }
  if (tabId === 'history' || tabId === 'report' || tabId === 'shift_ops') {
    return canViewReportRecap(user);
  }
  if (tabId === 'asper_report') {
    return isActiveFieldRole(user, 'asper') || canAccessAdminPanel(user);
  }
  if (tabId === 'cleaner_form' || tabId === 'cleaner_history') {
    return isActiveFieldRole(user, 'cleaner') || canAccessAdminPanel(user);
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

export function getDefaultTabForUser(user) {
  if (canAccessAdminPanel(user)) return 'admin_dashboard';
  if (canViewReportRecap(user)) return 'shift_ops';
  return 'roster';
}

export function getVisibleTabs(user, pendingGuestCount = 0) {
  const tabs = [];
  if (canAccessAdminPanel(user)) {
    tabs.push({ id: 'admin_dashboard', label: 'Dashboard' });
  }
  if (canViewReportRecap(user)) {
    tabs.push({ id: 'shift_ops', label: 'Operasional Shift' });
    tabs.push({ id: 'history', label: 'Laporan' });
  }
  if (isActiveFieldRole(user, 'cleaner')) {
    tabs.push({ id: 'cleaner_form', label: 'Laporan Cleaner' });
    tabs.push({ id: 'cleaner_history', label: 'Kinerja Saya' });
  }
  if (isActiveFieldRole(user, 'asper')) {
    tabs.push({ id: 'asper_report', label: 'Laporan Asper' });
  }
  tabs.push({
    id: 'roster',
    label: canViewReportRecap(user) ? 'Roster Jaga' : 'My Roster'
  });
  if (canAccessAdminPanel(user)) {
    tabs.push({ id: 'admin_rooms', label: 'Master Ruangan' });
    tabs.push({ id: 'admin_users', label: 'Master Users', badge: pendingGuestCount });
    tabs.push({ id: 'admin_data', label: 'Master Data' });
  }
  return tabs;
}

export function parseHashRoute(hashStr = '') {
  const clean = String(hashStr || '').replace(/^#\/?/, '').trim();
  if (!clean) return null;
  const parts = clean.split('/').filter(Boolean);
  const rawTab = parts[0] || '';
  const subTab = parts[1] || '';
  if (!KNOWN_TABS.has(rawTab)) return null;
  return { tab: rawTab, subTab };
}

export function buildHashRoute(tabId, subTab = '') {
  const cleanTab = String(tabId || '').trim();
  const cleanSub = String(subTab || '').trim();
  if (!cleanTab) return '';
  return cleanSub ? `#/${cleanTab}/${cleanSub}` : `#/${cleanTab}`;
}

export function syncWindowHash(tabId, subTab = '') {
  if (typeof window === 'undefined') return;
  const nextHash = buildHashRoute(tabId, subTab);
  if (!nextHash) return;
  if (window.location.hash !== nextHash) {
    try {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
    } catch {
      window.location.hash = nextHash;
    }
  }
}
