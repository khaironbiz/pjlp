import './styles/main.css';
import { isFirebaseConfigured } from './firebase.js';
import { canCreateReport, isFullAccessRole, logout, subscribeAuth } from './services/authService.js';
import { getUnitConfigs } from './services/reportService.js';
import { escapeHtml } from './utils/format.js';
import { renderAdminView } from './views/adminView.js';
import { createEmptyReport, renderFormView } from './views/formView.js';
import { renderHistoryView } from './views/historyView.js';
import { renderLoginView } from './views/loginView.js';
import { renderPreviewView } from './views/previewView.js';
import { renderReportView } from './views/reportView.js';

const appRoot = document.getElementById('app');

const state = {
  currentUser: null,
  units: [],
  activeTab: 'form',
  draftReport: null
};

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
  if (user.role === 'admin') {
    tabs.push({ id: 'admin', label: 'Kelola Ruangan & User' });
  }
  return tabs;
}

function renderActiveView() {
  const viewRoot = document.getElementById('view-root');
  if (!viewRoot || !state.currentUser) return;

  const callbacks = {
    onToast: showToast,
    onNavigate: (tabId) => {
      state.activeTab = tabId;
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
    case 'admin':
      if (state.currentUser.role === 'admin') {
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
    renderLoginView(appRoot, {
      onSuccess: () => {
        showToast('Login berhasil! Selamat datang.', 'success');
      }
    });
    return;
  }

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
                <span class="font-bold text-sm sm:text-base truncate">Laporan Supervisor Shift</span>
                <span class="hidden sm:inline-flex text-[10px] font-semibold px-2 py-0.5 rounded-full bg-white/15">
                  ${isFirebaseConfigured ? 'Firebase' : 'Mode Lokal'}
                </span>
              </div>
              <div class="text-[11px] text-teal-100 truncate">
                ${escapeHtml(state.currentUser.displayName || state.currentUser.username)} • Role: <span class="uppercase font-semibold">${escapeHtml(state.currentUser.role)}</span>
              </div>
            </div>
            <button type="button" id="btn-logout" class="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1.5 text-xs font-semibold transition-colors shrink-0">
              Keluar
            </button>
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

      <!-- Main Content -->
      <main id="view-root" class="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6"></main>
    </div>
  `;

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
  appRoot.innerHTML = `<div class="min-h-screen flex items-center justify-center text-sm text-slate-500">Memuat konfigurasi ruangan...</div>`;
  try {
    state.units = await getUnitConfigs();
  } catch (err) {
    console.error('Gagal memuat unit_configs:', err);
    state.units = [];
  }

  const activeUnits = state.units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(user.role)
    ? activeUnits
    : activeUnits.filter((u) => (user.units || []).includes(u.unitId));

  state.draftReport = createEmptyReport(allowedUnits[0] || activeUnits[0], user);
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
