import { canCreateReport, canEditReport, isFullAccessRole } from '../services/authService.js';
import { saveShiftReport } from '../services/reportService.js';
import { buildWhatsAppText, copyToClipboard } from '../utils/exporters.js';
import {
  SHIFT_OPTIONS,
  escapeHtml,
  formatPct,
  getCurrentTimeHHMM,
  getShiftLabel,
  getTodayISO
} from '../utils/format.js';
import {
  checkSdmAnomalyWarnings,
  clampNonNegativeInt,
  computeReportMetrics,
  normalizeSdmRow
} from '../utils/kpi.js';

const FINDING_CATEGORIES = [
  'Komplain Pasien',
  'Fasilitas / Alat',
  'Kebersihan',
  'Keamanan',
  'SDM / Disiplin',
  'Lainnya'
];

export function createEmptyReport(unitConfig, currentUser) {
  const unit = unitConfig || {
    unitId: 'igd',
    name: 'IGD',
    sdmCategories: [
      { id: 'asper', label: 'SDM Asper' },
      { id: 'cleaner', label: 'SDM Cleaner' },
      { id: 'keamanan', label: 'SDM Keamanan' },
      { id: 'nonasper', label: 'SDM Non-Asper (Porter / Pramusaji)' }
    ],
    checklistItems: []
  };

  return {
    id: null,
    date: getTodayISO(),
    shiftCode: 'P',
    shift: getShiftLabel('P'),
    unitId: unit.unitId,
    unit: unit.name,
    reportTime: getCurrentTimeHHMM(),
    supervisor: {
      uid: currentUser?.uid || '',
      name: currentUser?.displayName || currentUser?.username || '',
      nip: currentUser?.nip || ''
    },
    conditions: {
      cleanliness: 'Bersih',
      facility: 'Tidak Ada Kerusakan',
      security: 'Aman'
    },
    sdm: (unit.sdmCategories || []).map((c) => ({
      id: c.id,
      label: c.label,
      total: 0,
      rapi: 0,
      lengkap: 0,
      note: ''
    })),
    briefing: {
      hadir: 0,
      terlambat: 0,
      absen: 0,
      note: ''
    },
    checklist: (unit.checklistItems || []).map((c) => ({
      id: c.id,
      label: c.label,
      status: 'Baik',
      note: ''
    })),
    findings: [],
    handover: '',
    validation: {
      receiverName: '',
      managerName: '',
      approvedByUid: null,
      approvedAt: null,
      locked: false
    }
  };
}

export function renderFormView(container, state, callbacks) {
  const { currentUser, units, draftReport } = state;
  const activeUnits = units.filter((u) => u.active !== false);
  const allowedUnits = isFullAccessRole(currentUser.role)
    ? activeUnits
    : activeUnits.filter((u) => (currentUser.units || []).includes(u.unitId));

  const isEditingExisting = Boolean(draftReport?.id);
  const readOnly = isEditingExisting
    ? !canEditReport(currentUser, draftReport)
    : !canCreateReport(currentUser);

  const report = draftReport
    ? structuredClone(draftReport)
    : createEmptyReport(allowedUnits[0] || activeUnits[0], currentUser);

  const syncDraft = () => {
    report.metrics = computeReportMetrics(report);
    callbacks.onDraftChange(structuredClone(report));
  };

  function updateLiveKpiDom() {
    const m = computeReportMetrics(report);
    const warnings = checkSdmAnomalyWarnings(report.sdm);

    const setEl = (id, text) => {
      const el = container.querySelector(`#${id}`);
      if (el) el.textContent = text;
    };

    setEl('kpi-total-sdm', `${m.totalSDM}`);
    setEl('kpi-pct-rapi', formatPct(m.pctRapi));
    setEl('kpi-pct-lengkap', formatPct(m.pctLengkap));
    setEl('kpi-pct-briefing', formatPct(m.pctBriefing));
    setEl('kpi-open-findings', `${m.openFindings} Terbuka / ${m.totalFindings} Total`);

    const badgeEl = container.querySelector('#briefing-match-badge');
    if (badgeEl) {
      badgeEl.className = m.briefingMatch ? 'badge-green' : 'badge-red';
      badgeEl.textContent = m.briefingMatch
        ? `Cocok (${m.briefingTotal}/${m.totalSDM})`
        : `Cek ulang (${m.briefingTotal} ≠ ${m.totalSDM})`;
    }

    const warnBox = container.querySelector('#sdm-anomaly-warning');
    if (warnBox) {
      if (warnings.length > 0) {
        warnBox.classList.remove('hidden');
        warnBox.innerHTML = `
          <div class="font-semibold mb-1">Perhatian — Keterangan Anomali SDM belum diisi:</div>
          <ul class="list-disc pl-4 space-y-0.5">${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
        `;
      } else {
        warnBox.classList.add('hidden');
        warnBox.innerHTML = '';
      }
    }

    const openBanner = container.querySelector('#open-findings-banner');
    if (openBanner) {
      if (m.openFindings > 0) {
        openBanner.classList.remove('hidden');
        openBanner.textContent = `Terdapat ${m.openFindings} temuan belum selesai (Open / In Progress) yang perlu menjadi perhatian handover shift berikutnya.`;
      } else {
        openBanner.classList.add('hidden');
      }
    }

    syncDraft();
  }

  function renderFindingsRows() {
    const tbody = container.querySelector('#findings-list');
    if (!tbody) return;
    if (!report.findings || report.findings.length === 0) {
      tbody.innerHTML = `
        <div class="text-sm text-slate-500 text-center py-4 border border-dashed border-slate-300 rounded-lg">
          Belum ada temuan atau komplain pada shift ini.
        </div>
      `;
      return;
    }

    tbody.innerHTML = report.findings
      .map(
        (f, idx) => `
        <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3" data-finding-idx="${idx}">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-600 uppercase">Temuan #${idx + 1}</span>
            ${
              readOnly
                ? ''
                : `<button type="button" class="text-xs font-medium text-rose-600 hover:text-rose-800 remove-finding-btn" data-idx="${idx}">Hapus</button>`
            }
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="label-field">Waktu (When)</label>
              <input type="time" class="input-field finding-input" data-idx="${idx}" data-field="time" value="${escapeHtml(f.time || '')}" ${readOnly ? 'disabled' : ''} />
            </div>
            <div>
              <label class="label-field">Kategori (What)</label>
              <select class="input-field finding-input" data-idx="${idx}" data-field="category" ${readOnly ? 'disabled' : ''}>
                ${FINDING_CATEGORIES.map(
                  (c) => `<option value="${escapeHtml(c)}" ${f.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
                ).join('')}
              </select>
            </div>
            <div>
              <label class="label-field">Status Penyelesaian</label>
              <select class="input-field finding-input" data-idx="${idx}" data-field="status" ${readOnly ? 'disabled' : ''}>
                ${['Open / Eskalasi', 'In Progress', 'Closed']
                  .map((s) => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${s}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="label-field">Kronologi Singkat 5W1H (Tanpa PII Pasien)</label>
              <textarea rows="2" class="input-field finding-input" data-idx="${idx}" data-field="detail" placeholder="Jelaskan kronologi tanpa nama pasien, nomor RM, atau NIK..." ${readOnly ? 'disabled' : ''}>${escapeHtml(f.detail || '')}</textarea>
            </div>
            <div>
              <label class="label-field">Tindak Lanjut & PIC (How / Who)</label>
              <textarea rows="2" class="input-field finding-input" data-idx="${idx}" data-field="action" placeholder="Tindakan yang sudah dilakukan / eskalasi..." ${readOnly ? 'disabled' : ''}>${escapeHtml(f.action || '')}</textarea>
            </div>
          </div>
          <div>
            <label class="label-field">PIC / Penanggung Jawab</label>
            <input type="text" class="input-field finding-input" data-idx="${idx}" data-field="pic" placeholder="Contoh: Ka.Ru IGD / IPSRS / Humas" value="${escapeHtml(f.pic || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>
      `
      )
      .join('');

    tbody.querySelectorAll('.finding-input').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const field = e.target.dataset.field;
        report.findings[idx][field] = e.target.value;
        updateLiveKpiDom();
      });
    });

    tbody.querySelectorAll('.remove-finding-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.target.dataset.idx);
        report.findings.splice(idx, 1);
        renderFindingsRows();
        updateLiveKpiDom();
      });
    });
  }

  function renderChecklistRows() {
    const host = container.querySelector('#checklist-rows');
    if (!host) return;
    host.innerHTML = (report.checklist || [])
      .map(
        (item, idx) => `
        <div class="grid grid-cols-1 md:grid-cols-12 gap-2 items-center p-2.5 rounded-lg border border-slate-200 bg-slate-50/50">
          <div class="md:col-span-5 text-sm font-medium text-slate-700">${escapeHtml(item.label)}</div>
          <div class="md:col-span-3">
            <select class="input-field checklist-input" data-idx="${idx}" data-field="status" ${readOnly ? 'disabled' : ''}>
              ${['Baik', 'Perlu Perhatian', 'Rusak / Gangguan']
                .map((s) => `<option value="${s}" ${item.status === s ? 'selected' : ''}>${s}</option>`)
                .join('')}
            </select>
          </div>
          <div class="md:col-span-4">
            <input type="text" class="input-field checklist-input" data-idx="${idx}" data-field="note" placeholder="Catatan kondisi (opsional)" value="${escapeHtml(item.note || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>
      `
      )
      .join('');

    host.querySelectorAll('.checklist-input').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const field = e.target.dataset.field;
        report.checklist[idx][field] = e.target.value;
        syncDraft();
      });
    });
  }

  function renderSdmRows() {
    const tbody = container.querySelector('#sdm-tbody');
    if (!tbody) return;
    tbody.innerHTML = (report.sdm || [])
      .map((raw, idx) => {
        const row = normalizeSdmRow(raw);
        report.sdm[idx] = row;
        const tidakRapi = row.total - row.rapi;
        const tidakLengkap = row.total - row.lengkap;
        return `
          <tr class="border-b border-slate-100">
            <td class="py-2 pr-2 font-medium text-slate-700 whitespace-nowrap">${escapeHtml(row.label)}</td>
            <td class="py-2 px-1 w-20">
              <input type="number" min="0" class="input-field text-center sdm-num" data-idx="${idx}" data-field="total" value="${row.total}" ${readOnly ? 'disabled' : ''} />
            </td>
            <td class="py-2 px-1 w-20">
              <input type="number" min="0" max="${row.total}" class="input-field text-center sdm-num" data-idx="${idx}" data-field="rapi" value="${row.rapi}" ${readOnly ? 'disabled' : ''} />
            </td>
            <td class="py-2 px-1 text-center text-xs font-semibold ${tidakRapi > 0 ? 'text-rose-600' : 'text-slate-400'}" id="sdm-tr-${idx}">${tidakRapi}</td>
            <td class="py-2 px-1 w-20">
              <input type="number" min="0" max="${row.total}" class="input-field text-center sdm-num" data-idx="${idx}" data-field="lengkap" value="${row.lengkap}" ${readOnly ? 'disabled' : ''} />
            </td>
            <td class="py-2 px-1 text-center text-xs font-semibold ${tidakLengkap > 0 ? 'text-rose-600' : 'text-slate-400'}" id="sdm-tl-${idx}">${tidakLengkap}</td>
            <td class="py-2 pl-2 min-w-[180px]">
              <input type="text" class="input-field sdm-note" data-idx="${idx}" placeholder="Nama staf & jenis kekurangan..." value="${escapeHtml(row.note || '')}" ${readOnly ? 'disabled' : ''} />
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.sdm-num').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const field = e.target.dataset.field;
        const val = clampNonNegativeInt(e.target.value);
        report.sdm[idx][field] = val;

        if (field === 'total') {
          if (report.sdm[idx].rapi > val) report.sdm[idx].rapi = val;
          if (report.sdm[idx].lengkap > val) report.sdm[idx].lengkap = val;
          const rapiInput = tbody.querySelector(`.sdm-num[data-idx="${idx}"][data-field="rapi"]`);
          const lengkapInput = tbody.querySelector(`.sdm-num[data-idx="${idx}"][data-field="lengkap"]`);
          if (rapiInput) {
            rapiInput.max = val;
            rapiInput.value = report.sdm[idx].rapi;
          }
          if (lengkapInput) {
            lengkapInput.max = val;
            lengkapInput.value = report.sdm[idx].lengkap;
          }
        } else if (val > report.sdm[idx].total) {
          report.sdm[idx][field] = report.sdm[idx].total;
          e.target.value = report.sdm[idx].total;
        }

        const trEl = container.querySelector(`#sdm-tr-${idx}`);
        const tlEl = container.querySelector(`#sdm-tl-${idx}`);
        const tr = report.sdm[idx].total - report.sdm[idx].rapi;
        const tl = report.sdm[idx].total - report.sdm[idx].lengkap;
        if (trEl) {
          trEl.textContent = tr;
          trEl.className = `py-2 px-1 text-center text-xs font-semibold ${tr > 0 ? 'text-rose-600' : 'text-slate-400'}`;
        }
        if (tlEl) {
          tlEl.textContent = tl;
          tlEl.className = `py-2 px-1 text-center text-xs font-semibold ${tl > 0 ? 'text-rose-600' : 'text-slate-400'}`;
        }

        updateLiveKpiDom();
      });
    });

    tbody.querySelectorAll('.sdm-note').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        report.sdm[idx].note = e.target.value;
        updateLiveKpiDom();
      });
    });
  }

  const mInit = computeReportMetrics(report);

  container.innerHTML = `
    <div class="space-y-4">
      ${
        readOnly
          ? `<div class="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
              <strong>Mode Baca Saja:</strong> ${
                report.validation?.locked
                  ? 'Laporan ini telah dikunci/disetujui oleh Ka.Ru atau Admin.'
                  : 'Role Anda (Manajemen) hanya memiliki akses baca.'
              }
            </div>`
          : ''
      }

      <!-- Live KPI Header -->
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div class="card p-3.5">
          <div class="text-xs font-semibold text-slate-500 uppercase">Total SDM</div>
          <div id="kpi-total-sdm" class="text-2xl font-bold text-slate-800 mt-1">${mInit.totalSDM}</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold text-slate-500 uppercase">% Grooming Rapi</div>
          <div id="kpi-pct-rapi" class="text-2xl font-bold text-teal-700 mt-1">${formatPct(mInit.pctRapi)}</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold text-slate-500 uppercase">% Atribut Lengkap</div>
          <div id="kpi-pct-lengkap" class="text-2xl font-bold text-indigo-700 mt-1">${formatPct(mInit.pctLengkap)}</div>
        </div>
        <div class="card p-3.5">
          <div class="text-xs font-semibold text-slate-500 uppercase">% Briefing Tepat Waktu</div>
          <div id="kpi-pct-briefing" class="text-2xl font-bold text-emerald-700 mt-1">${formatPct(mInit.pctBriefing)}</div>
        </div>
        <div class="card p-3.5 col-span-2 lg:col-span-1">
          <div class="text-xs font-semibold text-slate-500 uppercase">Status Temuan</div>
          <div id="kpi-open-findings" class="text-base font-bold text-rose-700 mt-2">${mInit.openFindings} Terbuka / ${mInit.totalFindings} Total</div>
        </div>
      </div>

      <div id="open-findings-banner" class="${mInit.openFindings > 0 ? '' : 'hidden'} rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-xs font-medium text-rose-800">
        Terdapat ${mInit.openFindings} temuan belum selesai (Open / In Progress) yang perlu menjadi perhatian handover shift berikutnya.
      </div>

      <!-- Bagian A -->
      <section class="card p-4 sm:p-5 space-y-4">
        <div class="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <h2 class="text-base font-bold text-slate-800">A. Identitas Shift & Kondisi Umum</h2>
          ${
            isEditingExisting
              ? `<span class="badge-slate">Mengedit: ${escapeHtml(report.id)}</span>`
              : `<span class="badge-green">Laporan Baru</span>`
          }
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div>
            <label class="label-field">Ruangan / Unit</label>
            <select id="field-unit" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${allowedUnits
                .map(
                  (u) => `<option value="${escapeHtml(u.unitId)}" ${u.unitId === report.unitId ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.group)})</option>`
                )
                .join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Tanggal Shift</label>
            <input id="field-date" type="date" class="input-field" value="${escapeHtml(report.date)}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Shift</label>
            <select id="field-shift" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${SHIFT_OPTIONS.map(
                (s) => `<option value="${s.code}" ${s.code === report.shiftCode ? 'selected' : ''}>${s.label}</option>`
              ).join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Waktu Lapor</label>
            <input id="field-time" type="time" class="input-field" value="${escapeHtml(report.reportTime || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div class="lg:col-span-2">
            <label class="label-field">Nama Supervisor</label>
            <input id="field-spv-name" type="text" class="input-field" value="${escapeHtml(report.supervisor?.name || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Kebersihan Umum</label>
            <select id="field-clean" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${['Bersih', 'Cukup Bersih', 'Kurang Bersih']
                .map((v) => `<option value="${v}" ${report.conditions?.cleanliness === v ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Kondisi Fasilitas</label>
            <select id="field-facility" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${['Tidak Ada Kerusakan', 'Kerusakan Ringan', 'Kerusakan Berat']
                .map((v) => `<option value="${v}" ${report.conditions?.facility === v ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Kondisi Keamanan</label>
            <select id="field-security" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${['Aman', 'Perlu Perhatian', 'Terjadi Gangguan']
                .map((v) => `<option value="${v}" ${report.conditions?.security === v ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </div>
        </div>
      </section>

      <!-- Bagian B -->
      <section class="card p-4 sm:p-5 space-y-3">
        <div class="border-b border-slate-100 pb-2.5">
          <h2 class="text-base font-bold text-slate-800">B. Kepatuhan SDM (Grooming & Atribut)</h2>
          <p class="text-xs text-slate-500 mt-1">
            <strong>Legenda SDM:</strong> Asper = Asisten Perawat (layanan pasien langsung) • Cleaner = Petugas kebersihan • Keamanan = Satpam • Non-Asper = Porter, Pramusaji & staf penunjang lain.
          </p>
        </div>

        <div id="sdm-anomaly-warning" class="hidden rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800"></div>

        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th class="py-2 pr-2 text-left">Kategori SDM</th>
                <th class="py-2 px-1 text-center">Total</th>
                <th class="py-2 px-1 text-center">Rapi</th>
                <th class="py-2 px-1 text-center">Tdk Rapi</th>
                <th class="py-2 px-1 text-center">Lengkap</th>
                <th class="py-2 px-1 text-center">Tdk Lkp</th>
                <th class="py-2 pl-2 text-left">Keterangan Anomali</th>
              </tr>
            </thead>
            <tbody id="sdm-tbody"></tbody>
          </table>
        </div>
      </section>

      <!-- Bagian C -->
      <section class="card p-4 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <h2 class="text-base font-bold text-slate-800">C. Kehadiran Briefing Shift</h2>
          <span id="briefing-match-badge" class="${mInit.briefingMatch ? 'badge-green' : 'badge-red'}">
            ${mInit.briefingMatch ? `Cocok (${mInit.briefingTotal}/${mInit.totalSDM})` : `Cek ulang (${mInit.briefingTotal} ≠ ${mInit.totalSDM})`}
          </span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
          <div>
            <label class="label-field">Hadir Tepat Waktu</label>
            <input id="brief-hadir" type="number" min="0" class="input-field" value="${report.briefing?.hadir || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Terlambat</label>
            <input id="brief-terlambat" type="number" min="0" class="input-field" value="${report.briefing?.terlambat || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Absen</label>
            <input id="brief-absen" type="number" min="0" class="input-field" value="${report.briefing?.absen || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Catatan Briefing</label>
            <input id="brief-note" type="text" class="input-field" placeholder="Nama staf terlambat/absen & alasan" value="${escapeHtml(report.briefing?.note || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>
      </section>

      <!-- Bagian D -->
      <section class="card p-4 sm:p-5 space-y-3">
        <div class="border-b border-slate-100 pb-2.5">
          <h2 class="text-base font-bold text-slate-800">D. Ceklis Kritis Ruangan (${escapeHtml(report.unit)})</h2>
          <p class="text-xs text-slate-500 mt-0.5">Daftar ceklis otomatis menyesuaikan konfigurasi ruangan yang dipilih.</p>
        </div>
        <div id="checklist-rows" class="space-y-2"></div>
      </section>

      <!-- Bagian E -->
      <section class="card p-4 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 class="text-base font-bold text-slate-800">E. Temuan, Insiden & Komplain (Format 5W1H)</h2>
            <p class="text-xs text-rose-600 font-medium mt-0.5">
              Zero Patient PII: Dilarang menuliskan nama lengkap pasien, nomor Rekam Medis (RM), atau NIK.
            </p>
          </div>
          ${
            readOnly
              ? ''
              : `<button type="button" id="add-finding-btn" class="btn-secondary text-xs">+ Tambah Temuan</button>`
          }
        </div>
        <div id="findings-list" class="space-y-3"></div>
      </section>

      <!-- Bagian F -->
      <section class="card p-4 sm:p-5 space-y-3.5">
        <h2 class="text-base font-bold text-slate-800 border-b border-slate-100 pb-2.5">F. Handover & Pengesahan</h2>
        <div>
          <label class="label-field">Catatan Handover untuk Shift Berikutnya</label>
          <textarea id="field-handover" rows="3" class="input-field" placeholder="Tuliskan hal penting yang perlu dipantau shift berikutnya..." ${readOnly ? 'disabled' : ''}>${escapeHtml(report.handover || '')}</textarea>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label class="label-field">Nama Penerima Shift Berikutnya</label>
            <input id="field-receiver" type="text" class="input-field" placeholder="Nama supervisor shift berikutnya" value="${escapeHtml(report.validation?.receiverName || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Nama Koordinator / Kepala Ruangan</label>
            <input id="field-manager" type="text" class="input-field" placeholder="Nama Ka.Ru / Koordinator" value="${escapeHtml(report.validation?.managerName || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>
      </section>

      <!-- Action Bar -->
      <div class="card p-4 flex flex-wrap items-center justify-between gap-2.5 sticky bottom-2 z-10 shadow-md">
        <div class="flex flex-wrap gap-2">
          ${
            readOnly
              ? ''
              : `<button type="button" id="btn-reset-form" class="btn-secondary">Reset Form</button>`
          }
          <button type="button" id="btn-copy-wa" class="btn-secondary">Salin Format WA</button>
          <button type="button" id="btn-go-preview" class="btn-secondary">Pratinjau Cetak</button>
        </div>
        ${
          readOnly
            ? ''
            : `<button type="button" id="btn-save-report" class="btn-primary px-5">Simpan Laporan</button>`
        }
      </div>
    </div>
  `;

  renderSdmRows();
  renderChecklistRows();
  renderFindingsRows();
  updateLiveKpiDom();

  // Wire Part A
  container.querySelector('#field-unit')?.addEventListener('change', (e) => {
    const newUnit = allowedUnits.find((u) => u.unitId === e.target.value);
    if (!newUnit) return;
    report.unitId = newUnit.unitId;
    report.unit = newUnit.name;
    report.checklist = (newUnit.checklistItems || []).map((c) => ({
      id: c.id,
      label: c.label,
      status: 'Baik',
      note: ''
    }));
    report.sdm = (newUnit.sdmCategories || []).map((c) => ({
      id: c.id,
      label: c.label,
      total: 0,
      rapi: 0,
      lengkap: 0,
      note: ''
    }));
    callbacks.onDraftChange(structuredClone(report));
    renderFormView(container, { ...state, draftReport: report }, callbacks);
  });

  container.querySelector('#field-date')?.addEventListener('input', (e) => {
    report.date = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-shift')?.addEventListener('change', (e) => {
    report.shiftCode = e.target.value;
    report.shift = getShiftLabel(e.target.value);
    syncDraft();
  });
  container.querySelector('#field-time')?.addEventListener('input', (e) => {
    report.reportTime = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-spv-name')?.addEventListener('input', (e) => {
    report.supervisor.name = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-clean')?.addEventListener('change', (e) => {
    report.conditions.cleanliness = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-facility')?.addEventListener('change', (e) => {
    report.conditions.facility = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-security')?.addEventListener('change', (e) => {
    report.conditions.security = e.target.value;
    syncDraft();
  });

  // Wire Part C
  ['hadir', 'terlambat', 'absen'].forEach((field) => {
    container.querySelector(`#brief-${field}`)?.addEventListener('input', (e) => {
      report.briefing[field] = clampNonNegativeInt(e.target.value);
      updateLiveKpiDom();
    });
  });
  container.querySelector('#brief-note')?.addEventListener('input', (e) => {
    report.briefing.note = e.target.value;
    syncDraft();
  });

  // Wire Part E
  container.querySelector('#add-finding-btn')?.addEventListener('click', () => {
    report.findings.push({
      id: `f_${Date.now()}`,
      time: getCurrentTimeHHMM(),
      category: 'Komplain Pasien',
      detail: '',
      action: '',
      status: 'Open / Eskalasi',
      pic: ''
    });
    renderFindingsRows();
    updateLiveKpiDom();
  });

  // Wire Part F
  container.querySelector('#field-handover')?.addEventListener('input', (e) => {
    report.handover = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-receiver')?.addEventListener('input', (e) => {
    report.validation.receiverName = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-manager')?.addEventListener('input', (e) => {
    report.validation.managerName = e.target.value;
    syncDraft();
  });

  // Wire Actions
  container.querySelector('#btn-reset-form')?.addEventListener('click', () => {
    if (!confirm('Reset seluruh isian form ke kosong?')) return;
    const currentUnitCfg = allowedUnits.find((u) => u.unitId === report.unitId) || allowedUnits[0];
    const fresh = createEmptyReport(currentUnitCfg, currentUser);
    callbacks.onDraftChange(fresh);
    renderFormView(container, { ...state, draftReport: fresh }, callbacks);
  });

  container.querySelector('#btn-copy-wa')?.addEventListener('click', async () => {
    const ok = await copyToClipboard(buildWhatsAppText(report));
    callbacks.onToast(ok ? 'Ringkasan WhatsApp berhasil disalin!' : 'Gagal menyalin teks.', ok ? 'success' : 'error');
  });

  container.querySelector('#btn-go-preview')?.addEventListener('click', () => {
    syncDraft();
    callbacks.onNavigate('preview');
  });

  container.querySelector('#btn-save-report')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const warnings = checkSdmAnomalyWarnings(report.sdm);
    if (warnings.length > 0) {
      const proceed = confirm(
        `Perhatian:\n- ${warnings.join('\n- ')}\n\nTetap simpan laporan tanpa melengkapi keterangan anomali?`
      );
      if (!proceed) return;
    }

    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const saved = await saveShiftReport(report, currentUser);
      callbacks.onDraftChange(saved);
      callbacks.onToast('Laporan shift berhasil disimpan!', 'success');
      callbacks.onReportSaved(saved);
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Simpan Laporan';
    }
  });
}
