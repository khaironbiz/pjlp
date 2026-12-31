import { renderGroupedUnitOptions } from '../data/defaultUnits.js';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from 'chart.js';
import { isFullAccessRole } from '../services/authService.js';
import { queryShiftReports } from '../services/reportService.js';
import { downloadReportsListCsv, downloadYearlyRecapCsv } from '../utils/exporters.js';
import {
  MONTH_NAMES_ID,
  MONTH_SHORT_ID,
  escapeHtml,
  formatDateID,
  formatPct,
  getMonthNameID
} from '../utils/format.js';
import { aggregateByMonth, aggregateByUnit, aggregateReports, computeReportMetrics } from '../utils/kpi.js';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend
);

let activeMainChart = null;
let activeUnitChart = null;

function destroyCharts() {
  if (activeMainChart) {
    activeMainChart.destroy();
    activeMainChart = null;
  }
  if (activeUnitChart) {
    activeUnitChart.destroy();
    activeUnitChart = null;
  }
}

export function renderReportView(container, state, callbacks) {
  const { currentUser, units, installations = [] } = state;
  const fullAccess = isFullAccessRole(currentUser.role);
  const installationsMap = Object.fromEntries(installations.map((i) => [i.installationId, i]));
  const allowedUnits = fullAccess
    ? units
    : units.filter((u) => (currentUser.units || []).includes(u.unitId));

  const now = new Date();
  const filter = {
    mode: 'monthly', // 'monthly' | 'yearly'
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    installationId: 'ALL',
    unitId: fullAccess ? 'ALL' : allowedUnits[0]?.unitId || ''
  };

  let currentReports = [];

  function getScopedUnits() {
    if (!fullAccess || filter.installationId === 'ALL') return allowedUnits;
    if (filter.installationId === 'NONE') return allowedUnits.filter((u) => !u.installationId);
    return allowedUnits.filter((u) => u.installationId === filter.installationId);
  }

  async function loadAndRenderData() {
    const bodyEl = container.querySelector('#report-content');
    if (!bodyEl) return;
    bodyEl.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat data rekap...</div>`;

    try {
      let fetched = await queryShiftReports(
        {
          unitId: filter.unitId,
          year: filter.year,
          month: filter.mode === 'monthly' ? filter.month : null
        },
        currentUser
      );
      if (fullAccess && filter.installationId !== 'ALL' && filter.unitId === 'ALL') {
        const allowedUnitIds = new Set(getScopedUnits().map((u) => u.unitId));
        fetched = fetched.filter((r) => allowedUnitIds.has(r.unitId));
      }
      currentReports = fetched;
    } catch (err) {
      bodyEl.innerHTML = `<div class="card p-6 text-sm text-rose-700 bg-rose-50">${escapeHtml(err?.message || 'Gagal memuat rekap.')}</div>`;
      return;
    }

    destroyCharts();

    const agg = aggregateReports(currentReports);
    const unitsMap = Object.fromEntries(units.map((u) => [u.unitId, u]));
    const scopedUnits = getScopedUnits();
    const scopedUnitsMap = Object.fromEntries(scopedUnits.map((u) => [u.unitId, u]));
    const unitComparison = filter.unitId === 'ALL' && fullAccess ? aggregateByUnit(currentReports, scopedUnitsMap) : [];
    const monthlyRows = filter.mode === 'yearly' ? aggregateByMonth(currentReports) : [];
    const instLabel =
      filter.installationId === 'ALL'
        ? ''
        : filter.installationId === 'NONE'
          ? 'Tanpa Instalasi'
          : installationsMap[filter.installationId]?.name || filter.installationId;
    const unitLabel =
      filter.unitId === 'ALL'
        ? instLabel
          ? `${instLabel} (${scopedUnits.filter((u) => u.active !== false).length} Ruangan)`
          : `Semua Ruangan (${units.filter((u) => u.active !== false).length} Unit)`
        : unitsMap[filter.unitId]?.name || filter.unitId;
    const periodLabel =
      filter.mode === 'monthly'
        ? `${getMonthNameID(filter.month)} ${filter.year}`
        : `Tahun ${filter.year}`;

    const maxFindingCount = Math.max(1, ...agg.findingDistribution.map((d) => d.count));

    bodyEl.innerHTML = `
      <div class="space-y-4 print-container">
        <div class="hidden print-only border-b-2 border-slate-800 pb-2 mb-2">
          <h2 class="text-base font-bold uppercase">Rekap ${filter.mode === 'monthly' ? 'Bulanan' : 'Tahunan'} Laporan Supervisor Shift</h2>
          <p class="text-xs">Periode: ${escapeHtml(periodLabel)} | Ruangan: ${escapeHtml(unitLabel)}</p>
        </div>

        <!-- 4 Kartu KPI Agregat -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card p-4">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Shift Dilaporkan</div>
            <div class="text-2xl font-bold text-slate-800 mt-1">${agg.totalShifts}</div>
            <div class="text-xs text-slate-500 mt-1">Total SDM: ${agg.sumTotalSDM} orang-shift</div>
          </div>
          <div class="card p-4">
            <div class="text-xs font-semibold uppercase text-slate-500">Rata-rata Grooming Rapi</div>
            <div class="text-2xl font-bold text-teal-700 mt-1">${formatPct(agg.pctRapi)}</div>
            <div class="text-xs text-slate-500 mt-1">Tertimbang (${agg.sumRapi}/${agg.sumTotalSDM})</div>
          </div>
          <div class="card p-4">
            <div class="text-xs font-semibold uppercase text-slate-500">Rata-rata Atribut Lengkap</div>
            <div class="text-2xl font-bold text-indigo-700 mt-1">${formatPct(agg.pctLengkap)}</div>
            <div class="text-xs text-slate-500 mt-1">Tertimbang (${agg.sumLengkap}/${agg.sumTotalSDM})</div>
          </div>
          <div class="card p-4">
            <div class="text-xs font-semibold uppercase text-slate-500">Briefing Tepat Waktu</div>
            <div class="text-2xl font-bold text-emerald-700 mt-1">${formatPct(agg.pctBriefing)}</div>
            <div class="text-xs text-slate-500 mt-1">
              Temuan Closed: ${agg.closedFindings}/${agg.totalFindings} (${formatPct(agg.pctClosed)})
            </div>
          </div>
        </div>

        <!-- Grafik Utama & Distribusi Temuan -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="card p-4 lg:col-span-8">
            <h3 class="text-sm font-bold text-slate-800 mb-3">
              ${
                filter.mode === 'monthly'
                  ? `Kepatuhan Grooming & Atribut per Kategori SDM (${escapeHtml(periodLabel)})`
                  : `Tren Kepatuhan 12 Bulan (${filter.year})`
              }
            </h3>
            <div class="relative h-72 w-full">
              <canvas id="main-recap-chart"></canvas>
            </div>
          </div>

          <div class="card p-4 lg:col-span-4 space-y-3">
            <h3 class="text-sm font-bold text-slate-800">Distribusi Kategori Temuan</h3>
            ${
              agg.findingDistribution.length === 0
                ? `<p class="text-xs text-slate-500 py-8 text-center">Tidak ada temuan/komplain pada periode ini.</p>`
                : `<div class="space-y-2.5">
                    ${agg.findingDistribution
                      .map((item) => {
                        const pctWidth = Math.round((item.count / maxFindingCount) * 100);
                        return `
                          <div>
                            <div class="flex justify-between text-xs mb-1">
                              <span class="font-medium text-slate-700">${escapeHtml(item.category)}</span>
                              <span class="font-bold text-slate-800">${item.count}</span>
                            </div>
                            <div class="w-full bg-slate-100 rounded-full h-2">
                              <div class="bg-teal-600 h-2 rounded-full" style="width: ${pctWidth}%"></div>
                            </div>
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
            }
          </div>
        </div>

        ${
          unitComparison.length > 0
            ? `
          <div class="card p-4 space-y-4">
            <h3 class="text-sm font-bold text-slate-800">Perbandingan Kinerja Antar Ruangan</h3>
            <div class="relative h-72 w-full">
              <canvas id="unit-compare-chart"></canvas>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Peringkat & Ruangan</th>
                    <th class="py-2 px-2 text-center">Shift</th>
                    <th class="py-2 px-2 text-center">% Grooming Rapi</th>
                    <th class="py-2 px-2 text-center">% Atribut Lengkap</th>
                    <th class="py-2 px-2 text-center">% Briefing</th>
                    <th class="py-2 px-2 text-center">Temuan Terbuka</th>
                  </tr>
                </thead>
                <tbody>
                  ${unitComparison
                    .map(
                      (u, idx) => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2 px-2 font-medium text-slate-800">${idx + 1}. ${escapeHtml(u.unitName)}</td>
                      <td class="py-2 px-2 text-center">${u.totalShifts}</td>
                      <td class="py-2 px-2 text-center font-semibold text-teal-700">${formatPct(u.pctRapi)}</td>
                      <td class="py-2 px-2 text-center font-semibold text-indigo-700">${formatPct(u.pctLengkap)}</td>
                      <td class="py-2 px-2 text-center font-semibold text-emerald-700">${formatPct(u.pctBriefing)}</td>
                      <td class="py-2 px-2 text-center">
                        <span class="${u.openFindings > 0 ? 'badge-red' : 'badge-green'}">${u.openFindings}</span>
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>
        `
            : ''
        }

        <!-- Tabel Rincian -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-800">
              ${filter.mode === 'monthly' ? 'Rincian Laporan Shift Bulanan' : `Ringkasan Bulanan (Jan–Des ${filter.year})`}
            </h3>
            <div class="flex flex-wrap gap-2 no-print">
              <button type="button" id="btn-export-recap-csv" class="btn-secondary text-xs">Unduh CSV Rekap</button>
              <button type="button" id="btn-print-recap" class="btn-primary text-xs">Cetak Rekap PDF</button>
            </div>
          </div>
          <div class="overflow-x-auto">
            ${
              filter.mode === 'monthly'
                ? `
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Tanggal</th>
                    <th class="py-2 px-2 text-left">Shift</th>
                    <th class="py-2 px-2 text-left">Ruangan</th>
                    <th class="py-2 px-2 text-left">Supervisor</th>
                    <th class="py-2 px-2 text-center">SDM</th>
                    <th class="py-2 px-2 text-center">Rapi</th>
                    <th class="py-2 px-2 text-center">Lengkap</th>
                    <th class="py-2 px-2 text-center">Briefing</th>
                    <th class="py-2 px-2 text-center">Temuan</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    currentReports.length === 0
                      ? `<tr><td colspan="9" class="py-6 text-center text-slate-500">Belum ada laporan pada periode ini.</td></tr>`
                      : currentReports
                          .map((r) => {
                            const m = computeReportMetrics(r);
                            return `
                              <tr class="border-b border-slate-100">
                                <td class="py-2 px-2 whitespace-nowrap">${formatDateID(r.date)}</td>
                                <td class="py-2 px-2 whitespace-nowrap">${escapeHtml(r.shift)}</td>
                                <td class="py-2 px-2 font-medium">${escapeHtml(r.unit || r.unitId)}</td>
                                <td class="py-2 px-2">${escapeHtml(r.supervisor?.name || '-')}</td>
                                <td class="py-2 px-2 text-center">${m.totalSDM}</td>
                                <td class="py-2 px-2 text-center">${formatPct(m.pctRapi)}</td>
                                <td class="py-2 px-2 text-center">${formatPct(m.pctLengkap)}</td>
                                <td class="py-2 px-2 text-center">${formatPct(m.pctBriefing)}</td>
                                <td class="py-2 px-2 text-center">${m.openFindings}/${m.totalFindings}</td>
                              </tr>
                            `;
                          })
                          .join('')
                  }
                </tbody>
              </table>
            `
                : `
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Bulan</th>
                    <th class="py-2 px-2 text-center">Shift</th>
                    <th class="py-2 px-2 text-center">Total SDM</th>
                    <th class="py-2 px-2 text-center">% Rapi</th>
                    <th class="py-2 px-2 text-center">% Lengkap</th>
                    <th class="py-2 px-2 text-center">% Briefing</th>
                    <th class="py-2 px-2 text-center">Temuan (Closed/Total)</th>
                  </tr>
                </thead>
                <tbody>
                  ${monthlyRows
                    .map(
                      (row) => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2 px-2 font-medium">${getMonthNameID(row.month)}</td>
                      <td class="py-2 px-2 text-center">${row.totalShifts}</td>
                      <td class="py-2 px-2 text-center">${row.sumTotalSDM}</td>
                      <td class="py-2 px-2 text-center">${formatPct(row.pctRapi)}</td>
                      <td class="py-2 px-2 text-center">${formatPct(row.pctLengkap)}</td>
                      <td class="py-2 px-2 text-center">${formatPct(row.pctBriefing)}</td>
                      <td class="py-2 px-2 text-center">${row.closedFindings}/${row.totalFindings}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            `
            }
          </div>
        </div>
      </div>
    `;

    // Render Main Chart
    const mainCanvas = bodyEl.querySelector('#main-recap-chart');
    if (mainCanvas) {
      if (filter.mode === 'monthly') {
        const labels = agg.sdmCategoryStats.map((c) => c.label.replace(/^SDM\s+/i, ''));
        activeMainChart = new Chart(mainCanvas, {
          type: 'bar',
          data: {
            labels: labels.length ? labels : ['Asper', 'Cleaner', 'Keamanan', 'Non-Asper'],
            datasets: [
              {
                label: '% Grooming Rapi',
                data: labels.length ? agg.sdmCategoryStats.map((c) => c.pctRapi) : [0, 0, 0, 0],
                backgroundColor: '#0d9488',
                borderRadius: 6
              },
              {
                label: '% Atribut Lengkap',
                data: labels.length ? agg.sdmCategoryStats.map((c) => c.pctLengkap) : [0, 0, 0, 0],
                backgroundColor: '#4f46e5',
                borderRadius: 6
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              y: { beginAtZero: true, max: 100, ticks: { callback: (v) => `${v}%` } }
            }
          }
        });
      } else {
        activeMainChart = new Chart(mainCanvas, {
          type: 'line',
          data: {
            labels: MONTH_SHORT_ID,
            datasets: [
              {
                label: '% Grooming Rapi',
                data: monthlyRows.map((m) => m.pctRapi),
                borderColor: '#0d9488',
                backgroundColor: 'rgba(13, 148, 136, 0.12)',
                tension: 0.3,
                fill: true
              },
              {
                label: '% Atribut Lengkap',
                data: monthlyRows.map((m) => m.pctLengkap),
                borderColor: '#4f46e5',
                backgroundColor: 'transparent',
                tension: 0.3
              },
              {
                label: '% Briefing Tepat Waktu',
                data: monthlyRows.map((m) => m.pctBriefing),
                borderColor: '#059669',
                backgroundColor: 'transparent',
                tension: 0.3
              }
            ]
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
              y: { beginAtZero: true, max: 100, ticks: { callback: (v) => `${v}%` } }
            }
          }
        });
      }
    }

    // Render Unit Comparison Chart
    const unitCanvas = bodyEl.querySelector('#unit-compare-chart');
    if (unitCanvas && unitComparison.length > 0) {
      activeUnitChart = new Chart(unitCanvas, {
        type: 'bar',
        data: {
          labels: unitComparison.map((u) => u.unitName),
          datasets: [
            {
              label: '% Grooming Rapi',
              data: unitComparison.map((u) => u.pctRapi),
              backgroundColor: '#0d9488',
              borderRadius: 5
            },
            {
              label: '% Atribut Lengkap',
              data: unitComparison.map((u) => u.pctLengkap),
              backgroundColor: '#6366f1',
              borderRadius: 5
            },
            {
              label: '% Briefing',
              data: unitComparison.map((u) => u.pctBriefing),
              backgroundColor: '#10b981',
              borderRadius: 5
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            y: { beginAtZero: true, max: 100, ticks: { callback: (v) => `${v}%` } }
          }
        }
      });
    }

    bodyEl.querySelector('#btn-export-recap-csv')?.addEventListener('click', () => {
      if (filter.mode === 'monthly') {
        downloadReportsListCsv(
          currentReports,
          `rekap-bulanan_${filter.year}-${String(filter.month).padStart(2, '0')}_${filter.unitId}.csv`
        );
      } else {
        downloadYearlyRecapCsv(monthlyRows, filter.year, unitLabel);
      }
      callbacks.onToast('File CSV rekap berhasil diunduh.', 'success');
    });

    bodyEl.querySelector('#btn-print-recap')?.addEventListener('click', () => window.print());
  }

  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];

  container.innerHTML = `
    <div class="space-y-4">
      <div class="card p-4 flex flex-wrap items-end gap-3 no-print">
        <div>
          <label class="label-field">Mode Rekap</label>
          <div class="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-slate-50">
            <button type="button" id="mode-monthly" class="px-3.5 py-2 text-xs font-semibold bg-teal-600 text-white">Bulanan</button>
            <button type="button" id="mode-yearly" class="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">Tahunan</button>
          </div>
        </div>

        <div>
          <label class="label-field">Tahun</label>
          <select id="recap-year" class="input-field w-28">
            ${years.map((y) => `<option value="${y}" ${y === filter.year ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
        </div>

        <div id="recap-month-wrap">
          <label class="label-field">Bulan</label>
          <select id="recap-month" class="input-field w-40">
            ${MONTH_NAMES_ID.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === filter.month ? 'selected' : ''}>${name}</option>`).join('')}
          </select>
        </div>

        ${
          fullAccess && installations.length > 0
            ? `<div class="min-w-[200px]">
                <label class="label-field">Instalasi</label>
                <select id="recap-installation" class="input-field">
                  <option value="ALL">Semua Instalasi</option>
                  ${installations
                    .filter((i) => i.active !== false)
                    .map(
                      (i) =>
                        `<option value="${escapeHtml(i.installationId)}" ${i.installationId === filter.installationId ? 'selected' : ''}>${escapeHtml(i.name)}</option>`
                    )
                    .join('')}
                  <option value="NONE">Belum Ada Instalasi</option>
                </select>
              </div>`
            : ''
        }

        <div class="flex-1 min-w-[200px]">
          <label class="label-field">Ruangan</label>
          <select id="recap-unit" class="input-field">
            ${fullAccess ? `<option value="ALL">Semua Ruangan (${units.filter((u) => u.active !== false).length} Unit)</option>` : ''}
            ${renderGroupedUnitOptions(allowedUnits, (u) => `<option value="${escapeHtml(u.unitId)}" ${u.unitId === filter.unitId ? 'selected' : ''}>${escapeHtml(u.name)}</option>`)}
          </select>
        </div>
      </div>

      <div id="report-content"></div>
    </div>
  `;

  const btnMonthly = container.querySelector('#mode-monthly');
  const btnYearly = container.querySelector('#mode-yearly');
  const monthWrap = container.querySelector('#recap-month-wrap');

  const updateModeUi = () => {
    const isMonthly = filter.mode === 'monthly';
    btnMonthly.className = isMonthly
      ? 'px-3.5 py-2 text-xs font-semibold bg-teal-600 text-white'
      : 'px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100';
    btnYearly.className = !isMonthly
      ? 'px-3.5 py-2 text-xs font-semibold bg-teal-600 text-white'
      : 'px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100';
    monthWrap.classList.toggle('hidden', !isMonthly);
  };

  btnMonthly.addEventListener('click', () => {
    filter.mode = 'monthly';
    updateModeUi();
    loadAndRenderData();
  });
  btnYearly.addEventListener('click', () => {
    filter.mode = 'yearly';
    updateModeUi();
    loadAndRenderData();
  });
  container.querySelector('#recap-year').addEventListener('change', (e) => {
    filter.year = Number(e.target.value);
    loadAndRenderData();
  });
  container.querySelector('#recap-month').addEventListener('change', (e) => {
    filter.month = Number(e.target.value);
    loadAndRenderData();
  });
  container.querySelector('#recap-installation')?.addEventListener('change', (e) => {
    filter.installationId = e.target.value || 'ALL';
    filter.unitId = 'ALL';
    const unitSel = container.querySelector('#recap-unit');
    if (unitSel) {
      const scoped = getScopedUnits();
      unitSel.innerHTML =
        `<option value="ALL">Semua Ruangan (${scoped.filter((u) => u.active !== false).length} Unit)</option>` +
        scoped
          .map((u) => `<option value="${escapeHtml(u.unitId)}">${escapeHtml(u.name)}</option>`)
          .join('');
      unitSel.value = 'ALL';
    }
    loadAndRenderData();
  });
  container.querySelector('#recap-unit').addEventListener('change', (e) => {
    filter.unitId = e.target.value;
    loadAndRenderData();
  });

  loadAndRenderData();
}
