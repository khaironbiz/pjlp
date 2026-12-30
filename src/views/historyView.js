import {
  canDeleteReport,
  canEditReport,
  canLockReport,
  isFullAccessRole
} from '../services/authService.js';
import {
  deleteShiftReport,
  queryShiftReports,
  setReportLockStatus
} from '../services/reportService.js';
import { downloadReportsListCsv } from '../utils/exporters.js';
import { SHIFT_OPTIONS, escapeHtml, formatDateID, formatPct } from '../utils/format.js';
import { computeReportMetrics } from '../utils/kpi.js';

export function renderHistoryView(container, state, callbacks) {
  const { currentUser, units } = state;
  const fullAccess = isFullAccessRole(currentUser.role);
  const allowedUnits = fullAccess
    ? units
    : units.filter((u) => (currentUser.units || []).includes(u.unitId));

  let allLoadedReports = [];
  let filteredReports = [];

  const filter = {
    unitId: 'ALL',
    shiftCode: 'ALL',
    findingStatus: 'ALL',
    dateFrom: '',
    dateTo: ''
  };

  function applyClientFilters() {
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
    renderTable();
  }

  function renderTable() {
    const tbody = container.querySelector('#history-tbody');
    const countEl = container.querySelector('#history-count');
    if (countEl) countEl.textContent = `${filteredReports.length} laporan`;
    if (!tbody) return;

    if (filteredReports.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" class="py-8 text-center text-sm text-slate-500">
            Tidak ada data riwayat yang sesuai filter.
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
              <button type="button" class="btn-secondary text-xs px-2.5 py-1 act-load" data-id="${escapeHtml(r.id)}">
                ${editable ? 'Muat / Edit' : 'Lihat'}
              </button>
              <button type="button" class="btn-secondary text-xs px-2.5 py-1 act-preview" data-id="${escapeHtml(r.id)}">
                Cetak
              </button>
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
          callbacks.onToast(
            nextLocked ? 'Laporan disetujui dan dikunci.' : 'Kunci laporan dibuka kembali.',
            'success'
          );
          await reload();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal mengubah status kunci.', 'error');
        }
      });
    });

    tbody.querySelectorAll('.act-delete').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Hapus laporan ini secara permanen?')) return;
        try {
          await deleteShiftReport(btn.dataset.id);
          callbacks.onToast('Laporan berhasil dihapus.', 'success');
          await reload();
        } catch (err) {
          callbacks.onToast(err?.message || 'Gagal menghapus laporan.', 'error');
        }
      });
    });
  }

  async function reload() {
    const tbody = container.querySelector('#history-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-sm text-slate-500">Memuat riwayat...</td></tr>`;
    }
    try {
      allLoadedReports = await queryShiftReports({ unitId: 'ALL' }, currentUser);
      applyClientFilters();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="8" class="py-6 text-center text-sm text-rose-600">${escapeHtml(err?.message || 'Gagal memuat riwayat.')}</td></tr>`;
      }
    }
  }

  container.innerHTML = `
    <div class="space-y-4">
      <div class="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
        <div>
          <label class="label-field">Ruangan</label>
          <select id="hist-unit" class="input-field">
            <option value="ALL">Semua Ruangan Akses</option>
            ${allowedUnits.map((u) => `<option value="${escapeHtml(u.unitId)}">${escapeHtml(u.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="label-field">Shift</label>
          <select id="hist-shift" class="input-field">
            <option value="ALL">Semua Shift</option>
            ${SHIFT_OPTIONS.map((s) => `<option value="${s.code}">${s.label}</option>`).join('')}
          </select>
        </div>
        <div>
          <label class="label-field">Dari Tanggal</label>
          <input id="hist-from" type="date" class="input-field" />
        </div>
        <div>
          <label class="label-field">Sampai Tanggal</label>
          <input id="hist-to" type="date" class="input-field" />
        </div>
        <div>
          <label class="label-field">Status Temuan</label>
          <select id="hist-finding" class="input-field">
            <option value="ALL">Semua</option>
            <option value="OPEN">Ada Temuan Terbuka</option>
            <option value="CLOSED">Selesai / Nihil</option>
          </select>
        </div>
      </div>

      <div class="card p-4 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <h2 class="text-base font-bold text-slate-800">Daftar Riwayat Laporan</h2>
            <span id="history-count" class="badge-slate">0 laporan</span>
          </div>
          <button type="button" id="hist-export-csv" class="btn-secondary text-xs">Ekspor Semua ke CSV</button>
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

  container.querySelector('#hist-unit').addEventListener('change', (e) => {
    filter.unitId = e.target.value;
    applyClientFilters();
  });
  container.querySelector('#hist-shift').addEventListener('change', (e) => {
    filter.shiftCode = e.target.value;
    applyClientFilters();
  });
  container.querySelector('#hist-from').addEventListener('input', (e) => {
    filter.dateFrom = e.target.value;
    applyClientFilters();
  });
  container.querySelector('#hist-to').addEventListener('input', (e) => {
    filter.dateTo = e.target.value;
    applyClientFilters();
  });
  container.querySelector('#hist-finding').addEventListener('change', (e) => {
    filter.findingStatus = e.target.value;
    applyClientFilters();
  });
  container.querySelector('#hist-export-csv').addEventListener('click', () => {
    downloadReportsListCsv(filteredReports, 'riwayat-laporan-shift.csv');
    callbacks.onToast('Riwayat berhasil diekspor ke CSV.', 'success');
  });

  reload();
}
