import './styles/main.css';
import { isFirebaseConfigured } from './firebase.js';
import { DEFAULT_SHIFT_SCHEDULES, getAnnouncement, getShiftSchedules } from './services/adminService.js';
import { getInstallations } from './services/installationService.js';
import { getRoles } from './services/roleService.js';
import {
  canAccessAdminPanel,
  canCreateReport,
  isFullAccessRole,
  isGuestUser,
  listActiveUsers,
  logout,
  normalizeUserRoles,
  saveActiveRole,
  subscribeAuth
} from './services/authService.js';
import { getUnitConfigs } from './services/reportService.js';
import { escapeHtml } from './utils/format.js';
import { renderAdminView } from './views/adminView.js';
import { createEmptyReport, renderFormView } from './views/formView.js';
import { clearGuestWelcomeTimer, renderGuestWelcomeView } from './views/guestWelcomeView.js';
import { renderHistoryView } from './views/historyView.js';
import { renderLoginView } from './views/loginView.js';
import { renderPreviewView } from './views/previewView.js';
import { renderRegisterView } from './views/registerView.js';
import { renderReportView } from './views/reportView.js';
import { renderRosterView } from './views/rosterView.js';

const appRoot = document.getElementById('app');

const state = {
  currentUser: null,
  units: [],
  installations: [],
  roles: [],
  users: [],
  announcement: { active: false, message: '', level: 'info' },
  shiftSchedules: DEFAULT_SHIFT_SCHEDULES,
  activeTab: 'form',
  adminSubTab: 'monitoring',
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
  if (canCreateReport(user)) {
    tabs.push({ id: 'form', label: 'Input Laporan' });
  }
  tabs.push({ id: 'preview', label: 'Pratinjau & Cetak' });
  tabs.push({ id: 'report', label: 'Rekap Bulanan/Tahunan' });
  tabs.push({ id: 'history', label: 'Riwayat' });
  tabs.push({ id: 'roster', label: 'Roster Jaga' });
  if (canAccessAdminPanel(user)) {
    tabs.push({ id: 'admin', label: 'Kelola Ruangan & User' });
  }
  return tabs;
}

function renderActiveView() {
  const viewRoot = document.getElementById('view-root');
  if (!viewRoot || !state.currentUser) return;

  const callbacks = {
    onToast: showToast,
    onNavigate: (tabId, options = {}) => {
      state.activeTab = tabId;
      if (tabId === 'admin' && options?.subTab) {
        state.adminSubTab = options.subTab;
      }
      if (tabId === 'admin' && options?.roleId) {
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
    onUnitsUpdated: (newUnits) => {
      state.units = newUnits;
      renderActiveView();
    }
  };

  switch (state.activeTab) {
    case 'form':
      renderFormView(viewRoot, state, callbacks);
      break;
    case 'preview':
      renderPreviewView(viewRoot, state, callbacks);
      break;
    case 'report':
      renderReportView(viewRoot, state, callbacks);
      break;
    case 'history':
      renderHistoryView(viewRoot, state, callbacks);
      break;
    case 'roster':
      renderRosterView(viewRoot, state, callbacks);
      break;
    case 'admin':
      if (canAccessAdminPanel(state.currentUser)) {
        renderAdminView(viewRoot, state, callbacks);
      } else {
        state.activeTab = 'report';
        renderReportView(viewRoot, state, callbacks);
      }
      break;
    default:
      renderReportView(viewRoot, state, callbacks);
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
  if (!tabs.some((t) => t.id === state.activeTab)) {
    state.activeTab = tabs[0].id;
  }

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
          <nav class="flex gap-1 overflow-x-auto pb-2 -mx-1 px-1" aria-label="Navigasi Utama">
            ${tabs
              .map(
                (t) => `
              <button
                type="button"
                data-tab="${t.id}"
                class="nav-tab whitespace-nowrap rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                  state.activeTab === t.id
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'text-teal-100 hover:bg-white/10'
                }"
              >
                ${escapeHtml(t.label)}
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
    if (allowedUnits.length > 0 && !allowedUnits.some((u) => u.unitId === state.draftReport?.unitId)) {
      state.draftReport = createEmptyReport(allowedUnits[0], state.currentUser, state.shiftSchedules);
    }
    showToast(`Role aktif diganti ke ${nextRole.toUpperCase()}.`, 'success');
    renderShell();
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
    const [units, installations, roles, users, announcement, shiftSchedules] = await Promise.all([
      getUnitConfigs(),
      getInstallations().catch(() => []),
      getRoles().catch(() => []),
      listActiveUsers().catch(() => []),
      getAnnouncement().catch(() => ({ active: false, message: '', level: 'info' })),
      getShiftSchedules().catch(() => DEFAULT_SHIFT_SCHEDULES)
    ]);
    state.units = units;
    state.installations = installations;
    state.roles = roles;
    state.users = users;
    state.announcement = announcement;
    state.shiftSchedules = shiftSchedules;
  } catch (err) {
    console.error('Gagal memuat konfigurasi:', err);
    state.units = [];
    state.installations = [];
    state.roles = [];
    state.users = [];
    state.announcement = { active: false, message: '', level: 'info' };
    state.shiftSchedules = DEFAULT_SHIFT_SCHEDULES;
  }

  const activeUnits = state.units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(user.role)
    ? activeUnits
    : activeUnits.filter((u) => (user.units || []).includes(u.unitId));

  state.draftReport = createEmptyReport(allowedUnits[0] || activeUnits[0], user, state.shiftSchedules);
  state.activeTab = canCreateReport(user) ? 'form' : 'report';
  renderShell();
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
