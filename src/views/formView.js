import { renderGroupedUnitOptions } from '../data/defaultUnits.js';
import { confirmDialog, successAlert } from '../utils/dialog.js';
import { computePlanMetrics, queryDailyActivityPlans } from '../services/activityService.js';
import {
  DEFAULT_SHIFT_SCHEDULES,
  SHIFT_INPUT_GRACE_HOURS,
  getCurrentShiftForTime,
  getShiftInputWindow,
  getShiftSchedules
} from '../services/adminService.js';
import {
  canCreateReport,
  canEditReport,
  isFullAccessRole,
  userHasAnyRole
} from '../services/authService.js';
import {
  deleteFileRecord,
  getCachedFileUrl,
  resolveFileUrls,
  uploadFile
} from '../services/fileService.js';
import {
  getLatestReportForUnit,
  getSubmittedUnitsForDateShift,
  saveShiftReport
} from '../services/reportService.js';
import {
  addDaysISO,
  getNextShiftReceiverFromRoster,
  getRosterByDate,
  getUserScheduledShifts
} from '../services/rosterService.js';
import { buildWhatsAppText, copyToClipboard } from '../utils/exporters.js';
import {
  SHIFT_OPTIONS,
  escapeHtml,
  formatDateID,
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

const CHECKLIST_STATUSES = [
  { value: 'Baik', short: 'Baik', activeClass: 'bg-emerald-600 text-white border-emerald-600' },
  { value: 'Perlu Perhatian', short: 'Perhatian', activeClass: 'bg-amber-500 text-white border-amber-500' },
  { value: 'Rusak / Gangguan', short: 'Rusak', activeClass: 'bg-rose-600 text-white border-rose-600' }
];

function getDraftStorageKey(uid) {
  return `pjlp_autosave_draft_${uid || 'anon'}`;
}

function readLocalDraft(uid) {
  try {
    const raw = localStorage.getItem(getDraftStorageKey(uid));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalDraft(uid, report) {
  try {
    localStorage.setItem(
      getDraftStorageKey(uid),
      JSON.stringify({ savedAt: new Date().toISOString(), report })
    );
  } catch {
    // Abaikan jika storage penuh
  }
}

function clearLocalDraft(uid) {
  try {
    localStorage.removeItem(getDraftStorageKey(uid));
  } catch {
    // Abaikan
  }
}

export function createEmptyReport(unitConfig, currentUser, shiftSchedules = DEFAULT_SHIFT_SCHEDULES) {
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

  const currentShift = getCurrentShiftForTime(shiftSchedules);

  return {
    id: null,
    date: currentShift.date,
    shiftCode: currentShift.shiftCode,
    shift: getShiftLabel(currentShift.shiftCode),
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
  const { currentUser, units, users = [], draftReport } = state;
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
    : createEmptyReport(allowedUnits[0] || activeUnits[0], currentUser, state.shiftSchedules);

  let latestUnitReport = null;
  let shiftSchedules = state.shiftSchedules || DEFAULT_SHIFT_SCHEDULES;
  let shiftSchedulesLoaded = false;

  const syncDraft = (persistLocal = true) => {
    report.metrics = computeReportMetrics(report);
    callbacks.onDraftChange(structuredClone(report));
    if (persistLocal && !readOnly && !report.id) {
      writeLocalDraft(currentUser?.uid, report);
      const savedBadge = container.querySelector('#autosave-indicator');
      if (savedBadge) {
        const t = getCurrentTimeHHMM();
        savedBadge.textContent = `Draft tersimpan otomatis ${t}`;
        savedBadge.classList.remove('hidden');
      }
    }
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
    setEl('kpi-open-findings', `${m.openFindings}/${m.totalFindings}`);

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

  function updateSdmRowUi(idx) {
    const row = report.sdm[idx];
    const tr = row.total - row.rapi;
    const tl = row.total - row.lengkap;
    const needsNote = (tr > 0 || tl > 0) && !String(row.note || '').trim();

    const totalInput = container.querySelector(`.sdm-num[data-idx="${idx}"][data-field="total"]`);
    const rapiInput = container.querySelector(`.sdm-num[data-idx="${idx}"][data-field="rapi"]`);
    const lengkapInput = container.querySelector(`.sdm-num[data-idx="${idx}"][data-field="lengkap"]`);
    if (totalInput) totalInput.value = row.total;
    if (rapiInput) {
      rapiInput.max = row.total;
      rapiInput.value = row.rapi;
    }
    if (lengkapInput) {
      lengkapInput.max = row.total;
      lengkapInput.value = row.lengkap;
    }

    const trEl = container.querySelector(`#sdm-tr-${idx}`);
    const tlEl = container.querySelector(`#sdm-tl-${idx}`);
    if (trEl) {
      trEl.textContent = `Tdk Rapi: ${tr}`;
      trEl.className = `text-[11px] font-semibold px-2 py-0.5 rounded-full ${
        tr > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
      }`;
    }
    if (tlEl) {
      tlEl.textContent = `Tdk Lkp: ${tl}`;
      tlEl.className = `text-[11px] font-semibold px-2 py-0.5 rounded-full ${
        tl > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
      }`;
    }

    const noteEl = container.querySelector(`.sdm-note[data-idx="${idx}"]`);
    if (noteEl) {
      noteEl.classList.toggle('border-amber-400', needsNote);
      noteEl.classList.toggle('bg-amber-50/40', needsNote);
    }

    updateLiveKpiDom();
  }

  function applySdmValue(idx, field, nextVal) {
    const val = clampNonNegativeInt(nextVal);
    if (field === 'total') {
      const prevTotal = report.sdm[idx].total;
      report.sdm[idx].total = val;
      // Jika sebelumnya rapi/lengkap sama dengan total, ikuti kenaikan atau clamp saat turun
      if (report.sdm[idx].rapi === prevTotal) report.sdm[idx].rapi = val;
      else if (report.sdm[idx].rapi > val) report.sdm[idx].rapi = val;
      if (report.sdm[idx].lengkap === prevTotal) report.sdm[idx].lengkap = val;
      else if (report.sdm[idx].lengkap > val) report.sdm[idx].lengkap = val;
    } else {
      report.sdm[idx][field] = Math.min(val, report.sdm[idx].total);
    }
    updateSdmRowUi(idx);
  }

  function renderSdmRows() {
    const host = container.querySelector('#sdm-cards');
    if (!host) return;
    host.innerHTML = (report.sdm || [])
      .map((raw, idx) => {
        const row = normalizeSdmRow(raw);
        report.sdm[idx] = row;
        const tidakRapi = row.total - row.rapi;
        const tidakLengkap = row.total - row.lengkap;
        const needsNote = (tidakRapi > 0 || tidakLengkap > 0) && !String(row.note || '').trim();

        return `
          <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:p-3.5 space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="text-sm font-bold text-slate-800">${escapeHtml(row.label)}</div>
              <div class="flex items-center gap-1.5">
                <span id="sdm-tr-${idx}" class="text-[11px] font-semibold px-2 py-0.5 rounded-full ${tidakRapi > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'}">
                  Tdk Rapi: ${tidakRapi}
                </span>
                <span id="sdm-tl-${idx}" class="text-[11px] font-semibold px-2 py-0.5 rounded-full ${tidakLengkap > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'}">
                  Tdk Lkp: ${tidakLengkap}
                </span>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-12 gap-2.5 items-end">
              ${[
                { field: 'total', title: 'Total SDM', val: row.total, max: '' },
                { field: 'rapi', title: 'Grooming Rapi', val: row.rapi, max: row.total },
                { field: 'lengkap', title: 'Atribut Lengkap', val: row.lengkap, max: row.total }
              ]
                .map(
                  (f) => `
                <div class="lg:col-span-2">
                  <label class="block text-[11px] font-semibold text-slate-600 mb-1">${f.title}</label>
                  <div class="flex items-center gap-1">
                    ${
                      readOnly
                        ? ''
                        : `<button type="button" class="stepper-btn sdm-step" data-idx="${idx}" data-field="${f.field}" data-delta="-1" aria-label="Kurangi ${f.title}">−</button>`
                    }
                    <input
                      type="number"
                      inputmode="numeric"
                      min="0"
                      ${f.max !== '' ? `max="${f.max}"` : ''}
                      class="input-field text-center font-semibold px-1.5 sdm-num"
                      data-idx="${idx}"
                      data-field="${f.field}"
                      value="${f.val}"
                      ${readOnly ? 'disabled' : ''}
                    />
                    ${
                      readOnly
                        ? ''
                        : `<button type="button" class="stepper-btn sdm-step" data-idx="${idx}" data-field="${f.field}" data-delta="1" aria-label="Tambah ${f.title}">+</button>`
                    }
                  </div>
                </div>
              `
                )
                .join('')}

              <div class="sm:col-span-3 lg:col-span-6">
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Keterangan Anomali</label>
                <input
                  type="text"
                  class="input-field sdm-note ${needsNote ? 'border-amber-400 bg-amber-50/40' : ''}"
                  data-idx="${idx}"
                  placeholder="Nama staf & jenis kekurangan (jika ada)..."
                  value="${escapeHtml(row.note || '')}"
                  ${readOnly ? 'disabled' : ''}
                />
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    host.querySelectorAll('.sdm-num').forEach((el) => {
      el.addEventListener('input', (e) => {
        applySdmValue(Number(e.target.dataset.idx), e.target.dataset.field, e.target.value);
      });
    });

    host.querySelectorAll('.sdm-step').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        const field = e.currentTarget.dataset.field;
        const delta = Number(e.currentTarget.dataset.delta);
        const current = report.sdm[idx][field] || 0;
        applySdmValue(idx, field, Math.max(0, current + delta));
      });
    });

    host.querySelectorAll('.sdm-note').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        report.sdm[idx].note = e.target.value;
        updateSdmRowUi(idx);
      });
    });
  }

  function renderChecklistRows() {
    const host = container.querySelector('#checklist-rows');
    if (!host) return;
    host.innerHTML = (report.checklist || [])
      .map(
        (item, idx) => `
        <div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5 md:space-y-0 md:grid md:grid-cols-12 md:gap-3 md:items-center">
          <div class="md:col-span-5 text-sm font-medium text-slate-800 leading-snug">${escapeHtml(item.label)}</div>
          <div class="md:col-span-4 grid grid-cols-3 gap-1.5" role="group" aria-label="Status ${escapeHtml(item.label)}">
            ${CHECKLIST_STATUSES.map((st) => {
              const isSelected = item.status === st.value;
              return `
                <button
                  type="button"
                  class="checklist-pill rounded-lg border px-2 py-2 text-xs font-semibold transition-colors touch-manipulation ${
                    isSelected
                      ? st.activeClass
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                  }"
                  data-idx="${idx}"
                  data-status="${st.value}"
                  ${readOnly ? 'disabled' : ''}
                >
                  ${st.short}
                </button>
              `;
            }).join('')}
          </div>
          <div class="md:col-span-3">
            <input
              type="text"
              class="input-field checklist-note"
              data-idx="${idx}"
              placeholder="Catatan (opsional)"
              value="${escapeHtml(item.note || '')}"
              ${readOnly ? 'disabled' : ''}
            />
          </div>
        </div>
      `
      )
      .join('');

    host.querySelectorAll('.checklist-pill').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.idx);
        report.checklist[idx].status = e.currentTarget.dataset.status;
        renderChecklistRows();
        syncDraft();
      });
    });

    host.querySelectorAll('.checklist-note').forEach((el) => {
      el.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        report.checklist[idx].note = e.target.value;
        syncDraft();
      });
    });
  }

  function renderFindingsRows() {
    const tbody = container.querySelector('#findings-list');
    if (!tbody) return;
    if (!report.findings || report.findings.length === 0) {
      tbody.innerHTML = `
        <div class="text-sm text-slate-500 text-center py-4 border border-dashed border-slate-300 rounded-xl">
          Belum ada temuan atau komplain pada shift ini.
        </div>
      `;
      return;
    }

    tbody.innerHTML = report.findings
      .map(
        (f, idx) => `
        <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3" data-finding-idx="${idx}">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-600 uppercase">Temuan #${idx + 1}</span>
            ${
              readOnly
                ? ''
                : `<button type="button" class="text-xs font-semibold text-rose-600 hover:text-rose-800 px-2 py-1 rounded hover:bg-rose-50 remove-finding-btn" data-idx="${idx}">Hapus</button>`
            }
          </div>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <div>
              <label class="label-field">Waktu</label>
              <input type="time" class="input-field finding-input" data-idx="${idx}" data-field="time" value="${escapeHtml(f.time || '')}" ${readOnly ? 'disabled' : ''} />
            </div>
            <div class="col-span-1">
              <label class="label-field">Status</label>
              <select class="input-field finding-input" data-idx="${idx}" data-field="status" ${readOnly ? 'disabled' : ''}>
                ${['Open / Eskalasi', 'In Progress', 'Closed']
                  .map((s) => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${s}</option>`)
                  .join('')}
              </select>
            </div>
            <div class="col-span-2 sm:col-span-1">
              <label class="label-field">Kategori</label>
              <select class="input-field finding-input" data-idx="${idx}" data-field="category" ${readOnly ? 'disabled' : ''}>
                ${FINDING_CATEGORIES.map(
                  (c) => `<option value="${escapeHtml(c)}" ${f.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
                ).join('')}
              </select>
            </div>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label class="label-field">Kronologi 5W1H (Tanpa PII Pasien)</label>
              <textarea rows="2" class="input-field finding-input" data-idx="${idx}" data-field="detail" placeholder="Kronologi singkat tanpa nama pasien, No. RM, atau NIK..." ${readOnly ? 'disabled' : ''}>${escapeHtml(f.detail || '')}</textarea>
            </div>
            <div>
              <label class="label-field">Tindak Lanjut</label>
              <textarea rows="2" class="input-field finding-input" data-idx="${idx}" data-field="action" placeholder="Tindakan yang sudah dilakukan / eskalasi..." ${readOnly ? 'disabled' : ''}>${escapeHtml(f.action || '')}</textarea>
            </div>
          </div>
          <div>
            <label class="label-field">PIC / Penanggung Jawab</label>
            <input type="text" class="input-field finding-input" data-idx="${idx}" data-field="pic" placeholder="Contoh: Ka.Ru IGD / IPSRS / Humas" value="${escapeHtml(f.pic || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div class="pt-1 space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="label-field mb-0">Foto Bukti Temuan (Opsional, Kamera HP)</label>
              ${
                readOnly
                  ? ''
                  : `
                <div class="flex items-center gap-2">
                  <label class="btn-secondary text-xs px-2.5 py-1 cursor-pointer">
                    <span class="finding-photo-label" data-idx="${idx}">${f.photoFileId || f.photoDataUrl ? 'Ganti Foto' : 'Ambil / Pilih Foto'}</span>
                    <input type="file" accept="image/*" capture="environment" class="hidden finding-photo-input" data-idx="${idx}" />
                  </label>
                  ${
                    f.photoFileId || f.photoDataUrl
                      ? `<button type="button" class="text-xs font-semibold text-rose-600 hover:underline remove-photo-btn" data-idx="${idx}">Hapus Foto</button>`
                      : ''
                  }
                </div>
              `
              }
            </div>
            ${(() => {
              const resolvedUrl = (f.photoFileId && getCachedFileUrl(f.photoFileId)) || f.photoDataUrl || '';
              if (resolvedUrl) {
                return `<img src="${escapeHtml(resolvedUrl)}" data-photo-file-id="${escapeHtml(f.photoFileId || '')}" alt="Bukti temuan #${idx + 1}" class="max-h-44 rounded-lg border border-slate-200 object-contain bg-white" />`;
              }
              if (f.photoFileId) {
                return `
                  <div class="finding-photo-loading text-xs text-slate-500 italic" data-photo-file-id="${escapeHtml(f.photoFileId)}">Memuat foto bukti...</div>
                  <img src="" data-photo-file-id="${escapeHtml(f.photoFileId)}" alt="Bukti temuan #${idx + 1}" class="hidden max-h-44 rounded-lg border border-slate-200 object-contain bg-white" />
                `;
              }
              return '';
            })()}
          </div>
        </div>
      `
      )
      .join('');

    // Resolve URL foto dari koleksi `files` untuk photoFileId yang belum ada di cache
    const uncachedFileIds = (report.findings || [])
      .map((f) => f.photoFileId)
      .filter((id) => id && !getCachedFileUrl(id));
    if (uncachedFileIds.length > 0) {
      resolveFileUrls(uncachedFileIds).then((urlMap) => {
        Object.entries(urlMap).forEach(([fileId, url]) => {
          tbody.querySelectorAll(`.finding-photo-loading[data-photo-file-id="${fileId}"]`).forEach((el) => {
            if (url) el.remove();
            else el.textContent = 'Foto tidak ditemukan atau telah diarsipkan.';
          });
          if (url) {
            tbody.querySelectorAll(`img[data-photo-file-id="${fileId}"]`).forEach((img) => {
              img.src = url;
              img.classList.remove('hidden');
            });
          }
        });
      });
    }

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

    tbody.querySelectorAll('.finding-photo-input').forEach((input) => {
      input.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const idx = Number(e.target.dataset.idx);
        const labelEl = tbody.querySelector(`.finding-photo-label[data-idx="${idx}"]`);
        const prevText = labelEl?.textContent || '';
        input.disabled = true;
        if (labelEl) labelEl.textContent = 'Mengunggah...';
        try {
          const oldFileId = report.findings[idx].photoFileId;
          const uploaded = await uploadFile(
            file,
            {
              module: 'shift_report_finding',
              entityId: report.id || null,
              unitId: report.unitId,
              date: report.date,
              originalName: file.name
            },
            currentUser
          );
          report.findings[idx].photoFileId = uploaded.fileId;
          delete report.findings[idx].photoDataUrl;
          if (oldFileId && oldFileId !== uploaded.fileId) {
            deleteFileRecord(oldFileId).catch(() => {});
          }
          renderFindingsRows();
          syncDraft();
          callbacks.onToast('Foto bukti berhasil diunggah & disimpan.', 'success');
        } catch (err) {
          input.disabled = false;
          if (labelEl) labelEl.textContent = prevText;
          callbacks.onToast(err?.message || 'Gagal mengunggah foto.', 'error');
        }
      });
    });

    tbody.querySelectorAll('.remove-photo-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        const idx = Number(e.target.dataset.idx);
        const oldFileId = report.findings[idx].photoFileId;
        report.findings[idx].photoFileId = '';
        delete report.findings[idx].photoDataUrl;
        renderFindingsRows();
        syncDraft();
        if (oldFileId) {
          deleteFileRecord(oldFileId).catch(() => {});
        }
      });
    });
  }

  const mInit = computeReportMetrics(report);

  container.innerHTML = `
    <div class="space-y-4 pb-24 sm:pb-6">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <button type="button" id="btn-back-to-laporan" class="btn-secondary text-xs sm:text-sm py-2.5 touch-manipulation">
          &larr; Kembali ke Laporan
        </button>
        <h2 class="text-sm sm:text-base font-bold text-slate-800">
          ${readOnly ? 'Detail Laporan Shift' : report.id ? 'Edit Laporan Shift' : 'Input Laporan Shift'}
        </h2>
      </div>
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

      <!-- Live KPI Header (Compact di HP) -->
      <div class="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3">
        <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
          <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Total SDM</div>
          <div id="kpi-total-sdm" class="text-lg sm:text-2xl font-bold text-slate-800 mt-0.5">${mInit.totalSDM}</div>
        </div>
        <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
          <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Grooming</div>
          <div id="kpi-pct-rapi" class="text-lg sm:text-2xl font-bold text-teal-700 mt-0.5">${formatPct(mInit.pctRapi)}</div>
        </div>
        <div class="card p-2.5 sm:p-3.5 text-center sm:text-left">
          <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Atribut</div>
          <div id="kpi-pct-lengkap" class="text-lg sm:text-2xl font-bold text-indigo-700 mt-0.5">${formatPct(mInit.pctLengkap)}</div>
        </div>
        <div class="card p-2.5 sm:p-3.5 text-center sm:text-left col-span-2 sm:col-span-1">
          <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Briefing Tepat</div>
          <div id="kpi-pct-briefing" class="text-lg sm:text-2xl font-bold text-emerald-700 mt-0.5">${formatPct(mInit.pctBriefing)}</div>
        </div>
        <div class="card p-2.5 sm:p-3.5 text-center sm:text-left col-span-1">
          <div class="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase truncate">Temuan</div>
          <div id="kpi-open-findings" class="text-lg sm:text-2xl font-bold text-rose-700 mt-0.5">${mInit.openFindings}/${mInit.totalFindings}</div>
        </div>
      </div>

      <div id="open-findings-banner" class="${mInit.openFindings > 0 ? '' : 'hidden'} rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
        Terdapat ${mInit.openFindings} temuan belum selesai (Open / In Progress) yang perlu menjadi perhatian handover shift berikutnya.
      </div>

      <div id="shift-schedule-info" class="card p-3 sm:p-3.5 bg-slate-50/80 border-slate-200 space-y-2 text-xs"></div>

      <div id="duty-rooms-banner" class="hidden rounded-xl bg-teal-50 border border-teal-200 px-3.5 py-2.5 text-xs text-teal-900 space-y-2"></div>

      <div id="roster-block-banner" class="hidden rounded-xl bg-rose-50 border border-rose-300 px-3.5 py-3 text-xs sm:text-sm text-rose-800 flex flex-wrap items-center justify-between gap-2"></div>

      <div id="shift-window-banner" class="hidden rounded-xl border px-3.5 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2"></div>

      <div id="draft-restore-banner" class="hidden rounded-xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2"></div>

      <div id="prev-handover-card" class="hidden card p-3.5 border-amber-200 bg-amber-50/50 space-y-2 text-xs"></div>

      <div id="pjlp-shift-summary-card" class="hidden card p-3.5 border-teal-200 bg-teal-50/40 space-y-2 text-xs"></div>

      <!-- Bagian A -->
      <section class="card p-3.5 sm:p-5 space-y-3.5">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 class="text-sm sm:text-base font-bold text-slate-800">A. Identitas Shift & Kondisi Umum</h2>
            <p class="text-xs text-slate-500 mt-0.5">
              Supervisor: <span class="font-semibold text-slate-700">${escapeHtml(report.supervisor?.name || currentUser.displayName || currentUser.username)}</span>
            </p>
          </div>
          <div class="flex items-center gap-1.5">
            <span id="autosave-indicator" class="hidden text-[10px] font-medium text-slate-400"></span>
            ${
              isEditingExisting
                ? `<span class="badge-slate text-[11px]">Edit: ${escapeHtml(report.id)}</span>`
                : `<span class="badge-green text-[11px]">Laporan Baru</span>`
            }
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label class="label-field">Ruangan / Unit</label>
            <select id="field-unit" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${renderGroupedUnitOptions(allowedUnits, (u) => {
                  const inst = (state.installations || []).find((i) => i.installationId === u.installationId);
                  const meta = inst ? inst.name : u.group;
                  return `<option value="${escapeHtml(u.unitId)}" ${u.unitId === report.unitId ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(meta || '-')})</option>`;
                })}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-2.5 sm:contents">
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
          </div>
          <div class="grid grid-cols-2 gap-2.5 sm:contents">
            <div>
              <label class="label-field">Waktu Lapor</label>
              <input id="field-time" type="time" class="input-field" value="${escapeHtml(report.reportTime || '')}" ${readOnly ? 'disabled' : ''} />
            </div>
            <div class="sm:hidden">
              <label class="label-field">Kebersihan</label>
              <select id="field-clean-m" class="input-field" ${readOnly ? 'disabled' : ''}>
                ${['Bersih', 'Cukup Bersih', 'Kurang Bersih']
                  .map((v) => `<option value="${v}" ${report.conditions?.cleanliness === v ? 'selected' : ''}>${v}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="hidden sm:block">
            <label class="label-field">Kebersihan Umum</label>
            <select id="field-clean" class="input-field" ${readOnly ? 'disabled' : ''}>
              ${['Bersih', 'Cukup Bersih', 'Kurang Bersih']
                .map((v) => `<option value="${v}" ${report.conditions?.cleanliness === v ? 'selected' : ''}>${v}</option>`)
                .join('')}
            </select>
          </div>
          <div class="grid grid-cols-2 gap-2.5 sm:contents">
            <div>
              <label class="label-field">Fasilitas</label>
              <select id="field-facility" class="input-field" ${readOnly ? 'disabled' : ''}>
                ${['Tidak Ada Kerusakan', 'Kerusakan Ringan', 'Kerusakan Berat']
                  .map((v) => `<option value="${v}" ${report.conditions?.facility === v ? 'selected' : ''}>${v}</option>`)
                  .join('')}
              </select>
            </div>
            <div>
              <label class="label-field">Keamanan</label>
              <select id="field-security" class="input-field" ${readOnly ? 'disabled' : ''}>
                ${['Aman', 'Perlu Perhatian', 'Terjadi Gangguan']
                  .map((v) => `<option value="${v}" ${report.conditions?.security === v ? 'selected' : ''}>${v}</option>`)
                  .join('')}
              </select>
            </div>
          </div>
        </div>
      </section>

      <!-- Bagian B (Responsive Cards + Stepper untuk HP) -->
      <section class="card p-3.5 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 class="text-sm sm:text-base font-bold text-slate-800">B. Kepatuhan SDM (Grooming & Atribut)</h2>
            <p class="text-xs text-slate-500 mt-1">
              <strong>Legenda:</strong> Asper = Asisten Perawat • Cleaner = Kebersihan • Keamanan = Satpam • Non-Asper = Porter, Pramusaji & staf penunjang lain.
            </p>
          </div>
          ${
            readOnly
              ? ''
              : `<button type="button" id="btn-copy-prev-sdm" class="hidden btn-secondary text-xs px-2.5 py-1.5 shrink-0">Salin SDM Shift Terakhir</button>`
          }
        </div>

        <div id="sdm-anomaly-warning" class="hidden rounded-lg bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800"></div>

        <div id="sdm-cards" class="space-y-2.5"></div>
      </section>

      <!-- Bagian C -->
      <section class="card p-3.5 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <h2 class="text-sm sm:text-base font-bold text-slate-800">C. Kehadiran Briefing Shift</h2>
          <div class="flex items-center gap-2">
            ${
              readOnly
                ? ''
                : `<button type="button" id="btn-briefing-all-hadir" class="text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg px-2.5 py-1 touch-manipulation">Semua Hadir</button>`
            }
            <span id="briefing-match-badge" class="${mInit.briefingMatch ? 'badge-green' : 'badge-red'}">
              ${mInit.briefingMatch ? `Cocok (${mInit.briefingTotal}/${mInit.totalSDM})` : `Cek ulang (${mInit.briefingTotal} ≠ ${mInit.totalSDM})`}
            </span>
          </div>
        </div>

        <div class="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
          <div>
            <label class="label-field">Hadir</label>
            <input id="brief-hadir" type="number" inputmode="numeric" min="0" class="input-field text-center font-semibold" value="${report.briefing?.hadir || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Terlambat</label>
            <input id="brief-terlambat" type="number" inputmode="numeric" min="0" class="input-field text-center font-semibold" value="${report.briefing?.terlambat || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div>
            <label class="label-field">Absen</label>
            <input id="brief-absen" type="number" inputmode="numeric" min="0" class="input-field text-center font-semibold" value="${report.briefing?.absen || 0}" ${readOnly ? 'disabled' : ''} />
          </div>
          <div class="col-span-3 sm:col-span-1">
            <label class="label-field">Catatan Briefing</label>
            <input id="brief-note" type="text" class="input-field" placeholder="Nama staf terlambat/absen & alasan" value="${escapeHtml(report.briefing?.note || '')}" ${readOnly ? 'disabled' : ''} />
          </div>
        </div>
      </section>

      <!-- Bagian D -->
      <section class="card p-3.5 sm:p-5 space-y-3">
        <div class="border-b border-slate-100 pb-2.5">
          <h2 id="checklist-unit-title" class="text-sm sm:text-base font-bold text-slate-800">D. Ceklis Kritis (${escapeHtml(report.unit)})</h2>
          <p class="text-xs text-slate-500 mt-0.5">Ketuk status kondisi pada setiap item ceklis ruangan.</p>
        </div>
        <div id="checklist-rows" class="space-y-2.5"></div>
      </section>

      <!-- Bagian E -->
      <section class="card p-3.5 sm:p-5 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 class="text-sm sm:text-base font-bold text-slate-800">E. Temuan & Komplain (5W1H)</h2>
            <p class="text-xs text-rose-600 font-medium mt-0.5">
              Zero Patient PII: Dilarang menulis nama pasien, No. RM, atau NIK.
            </p>
          </div>
          ${
            readOnly
              ? ''
              : `<button type="button" id="add-finding-btn" class="btn-secondary text-xs w-full sm:w-auto">+ Tambah Temuan</button>`
          }
        </div>
        <div id="findings-list" class="space-y-3"></div>
      </section>

      <!-- Bagian F -->
      <section class="card p-3.5 sm:p-5 space-y-3.5">
        <h2 class="text-sm sm:text-base font-bold text-slate-800 border-b border-slate-100 pb-2.5">F. Handover & Pengesahan</h2>
        <div>
          <label class="label-field">Catatan Handover Shift Berikutnya</label>
          <textarea id="field-handover" rows="3" class="input-field" placeholder="Tuliskan hal penting yang perlu dipantau shift berikutnya..." ${readOnly ? 'disabled' : ''}>${escapeHtml(report.handover || '')}</textarea>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <div class="flex items-center justify-between gap-2 mb-1">
              <label class="label-field mb-0">Nama Penerima Shift Berikutnya (Supervisor)</label>
              <span id="roster-receiver-hint" class="hidden text-[10px] font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded-full">Dari Roster</span>
            </div>
            <select id="field-receiver" class="input-field" ${readOnly ? 'disabled' : ''}>
              <option value="">-- Pilih Supervisor Penerima Shift --</option>
              ${(() => {
                const currentReceiver = String(report.validation?.receiverName || '').trim();
                const supervisorUsers = users
                  .filter((u) => userHasAnyRole(u, ['supervisor']))
                  .map((u) => ({
                    name: u.displayName || u.username || ''
                  }))
                  .filter((u) => u.name);
                const hasCurrent =
                  !currentReceiver || supervisorUsers.some((u) => u.name === currentReceiver);
                const extraOpt = !hasCurrent
                  ? `<option value="${escapeHtml(currentReceiver)}" selected>${escapeHtml(currentReceiver)}</option>`
                  : '';
                return (
                  extraOpt +
                  supervisorUsers
                    .map(
                      (u) =>
                        `<option value="${escapeHtml(u.name)}" ${currentReceiver === u.name ? 'selected' : ''}>${escapeHtml(u.name)}</option>`
                    )
                    .join('')
                );
              })()}
            </select>
          </div>
          <div>
            <label class="label-field">Nama Kepala Ruangan / Manajemen</label>
            <select id="field-manager" class="input-field" ${readOnly ? 'disabled' : ''}>
              <option value="">-- Pilih Kepala Ruangan / Manajemen --</option>
              ${(() => {
                const currentManager = String(report.validation?.managerName || '').trim();
                const managerUsers = users
                  .filter((u) => userHasAnyRole(u, ['karu', 'manajemen']))
                  .map((u) => {
                    const roles = Array.isArray(u.roles) ? u.roles : [u.role];
                    const labelRole = roles.includes('karu') && roles.includes('manajemen')
                      ? 'Ka.Ru / Manajemen'
                      : roles.includes('karu')
                        ? 'Ka.Ru'
                        : 'Manajemen';
                    return {
                      name: u.displayName || u.username || '',
                      roleLabel: labelRole
                    };
                  })
                  .filter((u) => u.name);
                const hasCurrent =
                  !currentManager || managerUsers.some((u) => u.name === currentManager);
                const extraOpt = !hasCurrent
                  ? `<option value="${escapeHtml(currentManager)}" selected>${escapeHtml(currentManager)}</option>`
                  : '';
                return (
                  extraOpt +
                  managerUsers
                    .map(
                      (u) =>
                        `<option value="${escapeHtml(u.name)}" ${currentManager === u.name ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.roleLabel)})</option>`
                    )
                    .join('')
                );
              })()}
            </select>
          </div>
        </div>
      </section>

      <!-- Responsive Sticky Bottom Action Bar -->
      <div class="fixed bottom-0 left-0 right-0 sm:static bg-white/95 backdrop-blur border-t sm:border border-slate-200 sm:rounded-xl p-3 sm:p-4 shadow-lg sm:shadow-sm z-20">
        <div class="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          ${
            readOnly
              ? ''
              : `<button type="button" id="btn-save-report" class="btn-primary w-full sm:w-auto sm:order-2 px-5 py-2.5">Simpan Laporan</button>`
          }
          <div class="grid ${readOnly ? 'grid-cols-2' : 'grid-cols-3'} sm:flex gap-2 sm:order-1">
            ${
              readOnly
                ? ''
                : `<button type="button" id="btn-reset-form" class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5">Reset</button>`
            }
            <button type="button" id="btn-copy-wa" class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5">Salin WA</button>
            <button type="button" id="btn-go-preview" class="btn-secondary text-xs sm:text-sm px-2 sm:px-3.5">Pratinjau</button>
          </div>
        </div>
      </div>
    </div>
  `;

  renderSdmRows();
  renderChecklistRows();
  renderFindingsRows();
  updateLiveKpiDom();

  // Cek apakah ada Auto-Save Draft di HP (khusus laporan baru yang masih kosong)
  if (!readOnly && !isEditingExisting) {
    const saved = readLocalDraft(currentUser?.uid);
    const curMetrics = computeReportMetrics(report);
    const isCurrentBlank = curMetrics.totalSDM === 0 && !report.handover && (report.findings || []).length === 0;
    if (saved?.report && isCurrentBlank) {
      const savedMetrics = computeReportMetrics(saved.report);
      const hasSavedData =
        savedMetrics.totalSDM > 0 ||
        Boolean(saved.report.handover) ||
        (saved.report.findings || []).length > 0;
      const restoreBanner = container.querySelector('#draft-restore-banner');
      if (hasSavedData && restoreBanner) {
        const savedTime = saved.savedAt
          ? new Date(saved.savedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
          : '';
        restoreBanner.classList.remove('hidden');
        restoreBanner.innerHTML = `
          <span>Ditemukan draft otomatis (${escapeHtml(saved.report.unit || saved.report.unitId)}, tersimpan pukul ${escapeHtml(savedTime)}).</span>
          <div class="flex gap-1.5">
            <button type="button" id="btn-restore-draft" class="btn-primary text-xs px-3 py-1">Pulihkan Draft</button>
            <button type="button" id="btn-discard-draft" class="btn-secondary text-xs px-2.5 py-1">Abaikan</button>
          </div>
        `;
        restoreBanner.querySelector('#btn-restore-draft')?.addEventListener('click', () => {
          callbacks.onDraftChange(saved.report);
          renderFormView(container, { ...state, draftReport: saved.report }, callbacks);
          callbacks.onToast('Draft berhasil dipulihkan.', 'success');
        });
        restoreBanner.querySelector('#btn-discard-draft')?.addEventListener('click', () => {
          clearLocalDraft(currentUser?.uid);
          restoreBanner.classList.add('hidden');
        });
      }
    }
  }

  // Muat Handover & Temuan Terbuka dari Shift Sebelumnya untuk ruangan ini
  async function loadPreviousUnitContext() {
    const prevCard = container.querySelector('#prev-handover-card');
    const copySdmBtn = container.querySelector('#btn-copy-prev-sdm');
    latestUnitReport = null;
    try {
      latestUnitReport = await getLatestReportForUnit(report.unitId, report.id, currentUser);
    } catch {
      latestUnitReport = null;
    }

    if (!latestUnitReport) {
      prevCard?.classList.add('hidden');
      copySdmBtn?.classList.add('hidden');
      return;
    }

    copySdmBtn?.classList.remove('hidden');

    const openPrevFindings = (latestUnitReport.findings || []).filter((f) => f.status !== 'Closed');
    const hasHandover = Boolean(String(latestUnitReport.handover || '').trim());
    if (!prevCard || (!hasHandover && openPrevFindings.length === 0)) {
      prevCard?.classList.add('hidden');
      return;
    }

    prevCard.classList.remove('hidden');
    prevCard.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-1 border-b border-amber-200 pb-1.5">
        <span class="font-bold text-amber-900">Handover Shift Sebelumnya — ${escapeHtml(latestUnitReport.unit || latestUnitReport.unitId)}</span>
        <span class="text-[11px] text-amber-700">${formatDateID(latestUnitReport.date)} • ${escapeHtml(latestUnitReport.shift)} (${escapeHtml(latestUnitReport.supervisor?.name || '-')})</span>
      </div>
      ${
        hasHandover
          ? `<div class="text-slate-800 whitespace-pre-line"><strong>Catatan:</strong> ${escapeHtml(latestUnitReport.handover)}</div>`
          : ''
      }
      ${
        openPrevFindings.length > 0
          ? `<div class="space-y-1">
              <div class="font-semibold text-rose-700">Temuan Belum Selesai (${openPrevFindings.length}):</div>
              <ul class="list-disc pl-4 space-y-0.5 text-slate-700">
                ${openPrevFindings
                  .map(
                    (f) =>
                      `<li><strong>[${escapeHtml(f.status)}]</strong> ${escapeHtml(f.category)}: ${escapeHtml(f.detail)} ${f.pic ? `<em>(PIC: ${escapeHtml(f.pic)})</em>` : ''}</li>`
                  )
                  .join('')}
              </ul>
            </div>`
          : ''
      }
    `;
  }

  container.querySelector('#btn-copy-prev-sdm')?.addEventListener('click', () => {
    if (!latestUnitReport?.sdm) return;
    const prevById = Object.fromEntries(latestUnitReport.sdm.map((r) => [r.id, r]));
    report.sdm = report.sdm.map((row) => {
      const prev = prevById[row.id];
      const total = prev ? clampNonNegativeInt(prev.total) : row.total;
      return {
        ...row,
        total,
        rapi: total,
        lengkap: total,
        note: ''
      };
    });
    renderSdmRows();
    updateLiveKpiDom();
    callbacks.onToast('Jumlah SDM disalin dari shift terakhir. Sesuaikan bila ada anomali.', 'success');
  });

  loadPreviousUnitContext();

  // Muat ringkasan laporan kegiatan petugas PJLP untuk tanggal & shift ini
  async function loadPjlpShiftSummary() {
    const card = container.querySelector('#pjlp-shift-summary-card');
    if (!card || !report.date) return;
    try {
      const allDayPlans = await queryDailyActivityPlans({ date: report.date });
      const shiftPlans = allDayPlans.filter(
        (p) => p.roleId !== 'supervisor' && (!report.shiftCode || p.shiftCode === report.shiftCode)
      );
      if (shiftPlans.length === 0) {
        card.classList.add('hidden');
        return;
      }
      const submittedCnt = shiftPlans.filter((p) => p.status === 'submitted' || p.status === 'approved').length;
      card.classList.remove('hidden');
      card.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span class="font-bold text-teal-900">Ringkasan Laporan Petugas PJLP — ${escapeHtml(formatDateID(report.date))} (Shift ${escapeHtml(report.shiftCode || '-')})</span>
            <span class="ml-1 text-teal-700">• ${shiftPlans.length} petugas tercatat (${submittedCnt} terkirim/disetujui)</span>
          </div>
          <button type="button" id="btn-form-open-pjlp-recap" class="text-teal-700 font-semibold hover:underline">Lihat &amp; Verifikasi →</button>
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${shiftPlans
            .slice(0, 12)
            .map((p) => {
              const m = computePlanMetrics(p);
              const badgeCls =
                p.status === 'approved'
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : p.status === 'submitted'
                    ? 'bg-sky-100 text-sky-800 border-sky-200'
                    : 'bg-white text-slate-700 border-slate-200';
              return `
                <span class="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${badgeCls}">
                  <strong class="uppercase">${escapeHtml(p.roleId)}</strong>: ${escapeHtml(p.userName || '-')}
                  <span class="font-mono">(${m.achievementPct}%)</span>
                </span>
              `;
            })
            .join('')}
        </div>
      `;
      card.querySelector('#btn-form-open-pjlp-recap')?.addEventListener('click', () => {
        callbacks.onNavigate('history', { subTab: 'pjlp_activities' });
      });
    } catch {
      card.classList.add('hidden');
    }
  }

  loadPjlpShiftSummary();

  // Wire Part A
  function switchReportUnit(newUnit) {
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
    const dHeading = container.querySelector('#checklist-unit-title');
    if (dHeading) dHeading.textContent = `D. Ceklis Kritis (${newUnit.name})`;
    renderSdmRows();
    renderChecklistRows();
    updateLiveKpiDom();
    loadPreviousUnitContext();
    loadPjlpShiftSummary();
  }

  container.querySelector('#field-unit')?.addEventListener('change', (e) => {
    const newUnit = activeUnits.find((u) => u.unitId === e.target.value);
    if (!newUnit) return;
    switchReportUnit(newUnit);
    refreshDutyRoomsBanner();
  });

  async function autoFillReceiverFromRoster(force = false) {
    if (readOnly) return;
    if (!force && report.validation?.receiverName) return;
    try {
      const nextSpv = await getNextShiftReceiverFromRoster(report.date, report.shiftCode);
      const sel = container.querySelector('#field-receiver');
      const hint = container.querySelector('#roster-receiver-hint');
      if (nextSpv?.name && sel) {
        const hasOpt = Array.from(sel.options).some((o) => o.value === nextSpv.name);
        if (!hasOpt) {
          const opt = document.createElement('option');
          opt.value = nextSpv.name;
          opt.textContent = nextSpv.name;
          sel.appendChild(opt);
        }
        sel.value = nextSpv.name;
        report.validation.receiverName = nextSpv.name;
        hint?.classList.remove('hidden');
        syncDraft();
      } else {
        hint?.classList.add('hidden');
      }
    } catch {
      // Abaikan jika roster belum ada
    }
  }

  function formatShiftOptionLabel(code) {
    const sched = shiftSchedules[code] || DEFAULT_SHIFT_SCHEDULES[code];
    return `${getShiftLabel(code)} (${sched.start}–${sched.end})`;
  }

  function renderShiftScheduleInfo(activeWindow, isScheduledOnDate) {
    const host = container.querySelector('#shift-schedule-info');
    if (!host) return;
    const isAdmin = currentUser.role === 'admin';

    let statusBadgeHtml = '';
    if (!isAdmin && !isScheduledOnDate) {
      statusBadgeHtml = `<span class="badge-slate">Tidak terjadwal pada tanggal ini</span>`;
    } else if (activeWindow?.valid) {
      const deadlineStr = activeWindow.deadlineCrossesDay
        ? `${activeWindow.deadlineTime} (+1 hr)`
        : activeWindow.deadlineTime;
      if (activeWindow.isOpen) {
        statusBadgeHtml = `<span class="badge-green">Input Dibuka: ${escapeHtml(activeWindow.startTime)}–${escapeHtml(deadlineStr)}</span>`;
      } else if (activeWindow.status === 'before') {
        statusBadgeHtml = `<span class="badge-yellow">Belum Dibuka (Mulai ${escapeHtml(activeWindow.startTime)})${isAdmin ? ' • Admin Bebas' : ''}</span>`;
      } else {
        statusBadgeHtml = `<span class="badge-red">Waktu Input Berakhir (Batas ${escapeHtml(deadlineStr)})${isAdmin ? ' • Admin Bebas' : ''}</span>`;
      }
    }

    host.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="font-bold text-slate-800">
          Jam Kerja Shift
          <span class="font-normal text-slate-500">• Input laporan mulai jam masuk s/d ${SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift</span>
        </div>
        <div>${statusBadgeHtml}</div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
        ${['P', 'S', 'M']
          .map((code) => {
            const sched = shiftSchedules[code] || DEFAULT_SHIFT_SCHEDULES[code];
            const w = getShiftInputWindow(report.date || getTodayISO(), code, shiftSchedules);
            const isSelected = code === report.shiftCode && (isAdmin || isScheduledOnDate);
            const deadlineLabel = w.valid
              ? `${w.deadlineTime}${w.deadlineCrossesDay ? ' (+1 hr)' : ''}`
              : '-';
            return `
              <div class="rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-2 ${
                isSelected
                  ? 'border-teal-500 bg-teal-50/70 text-teal-950'
                  : 'border-slate-200 bg-white text-slate-700'
              }">
                <div>
                  <span class="font-bold">${escapeHtml(sched.label)}</span>
                  <span class="ml-1 font-mono text-[11px]">${escapeHtml(sched.start)}–${escapeHtml(sched.end)}</span>
                </div>
                <span class="text-[11px] ${isSelected ? 'text-teal-800 font-semibold' : 'text-slate-500'}">
                  s/d ${escapeHtml(deadlineLabel)}
                </span>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  async function refreshDutyRoomsBanner() {
    const banner = container.querySelector('#duty-rooms-banner');
    const blockBanner = container.querySelector('#roster-block-banner');
    const windowBanner = container.querySelector('#shift-window-banner');
    const saveBtn = container.querySelector('#btn-save-report');
    const shiftSelect = container.querySelector('#field-shift');
    const unitSelect = container.querySelector('#field-unit');
    const isAdmin = currentUser.role === 'admin';

    try {
      if (!shiftSchedulesLoaded) {
        shiftSchedules = await getShiftSchedules();
        shiftSchedulesLoaded = true;
      }

      const rosterDoc = await getRosterByDate(report.date);
      const myShifts = getUserScheduledShifts(rosterDoc, currentUser.uid);

      // Pilihan shift sesuai jadwal roster untuk non-Admin
      if (!isAdmin && !readOnly && !isEditingExisting && shiftSelect) {
        if (myShifts.length === 0) {
          shiftSelect.innerHTML = `<option value="">-- Tidak terjadwal shift di Roster --</option>`;
          shiftSelect.disabled = true;
          if (unitSelect) {
            unitSelect.innerHTML = `<option value="">-- Tidak terjadwal di Roster --</option>`;
            unitSelect.disabled = true;
          }
          banner?.classList.add('hidden');
          windowBanner?.classList.add('hidden');
          renderShiftScheduleInfo(null, false);

          // Cek apakah user punya Shift Malam kemarin yang jendela inputnya masih dibuka pagi ini
          let overnightHintHtml = '';
          let yesterdayISO = '';
          if (report.date === getTodayISO()) {
            yesterdayISO = addDaysISO(report.date, -1);
            const yesterdayRoster = await getRosterByDate(yesterdayISO).catch(() => null);
            const yesterdayShifts = getUserScheduledShifts(yesterdayRoster, currentUser.uid);
            const yesterdayMWin = yesterdayShifts.includes('M')
              ? getShiftInputWindow(yesterdayISO, 'M', shiftSchedules)
              : null;
            if (yesterdayMWin?.valid && yesterdayMWin.isOpen) {
              overnightHintHtml = `
                <button type="button" id="btn-switch-yesterday-m" class="btn-primary text-xs px-3 py-1 shrink-0">
                  Isi Shift Malam ${formatDateID(yesterdayISO)} (s/d ${escapeHtml(yesterdayMWin.deadlineTime)})
                </button>
              `;
            }
          }

          if (blockBanner) {
            blockBanner.classList.remove('hidden');
            blockBanner.innerHTML = `
              <div>
                <strong>Akses Input Dibatasi:</strong> Anda tidak terjadwal jaga di Roster pada tanggal <strong>${formatDateID(report.date)}</strong>. Hanya petugas yang berjaga di roster (atau Admin) yang dapat menginput laporan.
              </div>
              <div class="flex flex-wrap items-center gap-2">
                ${overnightHintHtml}
                <button type="button" id="btn-go-check-roster" class="btn-secondary text-xs px-3 py-1 shrink-0">Lihat Roster Jaga</button>
              </div>
            `;
            blockBanner.querySelector('#btn-go-check-roster')?.addEventListener('click', () => {
              callbacks.onNavigate('roster');
            });
            blockBanner.querySelector('#btn-switch-yesterday-m')?.addEventListener('click', () => {
              report.date = yesterdayISO;
              report.shiftCode = 'M';
              report.shift = getShiftLabel('M');
              const dateEl = container.querySelector('#field-date');
              if (dateEl) dateEl.value = yesterdayISO;
              syncDraft();
              autoFillReceiverFromRoster(true);
              refreshDutyRoomsBanner();
            });
          }
          if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.textContent = 'Tidak Terjadwal Jaga';
          }
          return;
        }

        // Ada jadwal shift di roster pada tanggal ini -> pilih shift sesuai jam sekarang / jadwal roster
        const currentByTime = getCurrentShiftForTime(shiftSchedules);
        if (!myShifts.includes(report.shiftCode)) {
          const preferredShift =
            myShifts.includes(currentByTime.shiftCode)
              ? currentByTime.shiftCode
              : myShifts.find(
                  (code) => getShiftInputWindow(report.date, code, shiftSchedules).isOpen
                ) || myShifts[0];
          report.shiftCode = preferredShift;
          report.shift = getShiftLabel(preferredShift);
          syncDraft();
          autoFillReceiverFromRoster(true);
        }

        shiftSelect.disabled = false;
        shiftSelect.innerHTML = myShifts
          .map(
            (code) =>
              `<option value="${code}" ${code === report.shiftCode ? 'selected' : ''}>${escapeHtml(formatShiftOptionLabel(code))}</option>`
          )
          .join('');
        shiftSelect.value = report.shiftCode;
      } else if (shiftSelect) {
        const codesToShow =
          !isAdmin && isEditingExisting && myShifts.includes(report.shiftCode)
            ? myShifts
            : SHIFT_OPTIONS.map((s) => s.code);
        shiftSelect.innerHTML = codesToShow
          .map(
            (code) =>
              `<option value="${code}" ${code === report.shiftCode ? 'selected' : ''}>${escapeHtml(formatShiftOptionLabel(code))}</option>`
          )
          .join('');
        shiftSelect.value = report.shiftCode;
      }

      const isOnDuty = myShifts.includes(report.shiftCode);
      const win = getShiftInputWindow(report.date, report.shiftCode, shiftSchedules);
      renderShiftScheduleInfo(win, isAdmin || isOnDuty);

      if (!isAdmin && !readOnly && !isOnDuty) {
        banner?.classList.add('hidden');
        windowBanner?.classList.add('hidden');
        if (blockBanner) {
          blockBanner.classList.remove('hidden');
          blockBanner.innerHTML = `
            <div>
              <strong>Akses Input Dibatasi:</strong> Anda tidak terjadwal jaga di Roster pada tanggal <strong>${formatDateID(report.date)}</strong> shift <strong>${escapeHtml(report.shift)}</strong>. Hanya petugas yang berjaga di roster (atau Admin) yang dapat menginput laporan.
            </div>
            <button type="button" id="btn-go-check-roster" class="btn-secondary text-xs px-3 py-1 shrink-0">Lihat Roster Jaga</button>
          `;
          blockBanner.querySelector('#btn-go-check-roster')?.addEventListener('click', () => {
            callbacks.onNavigate('roster');
          });
        }
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Tidak Terjadwal Jaga';
        }
        return;
      }

      // Lolos validasi roster (Admin atau sedang terjadwal jaga)
      blockBanner?.classList.add('hidden');

      // Validasi jendela waktu input shift (mulai jam masuk shift s/d 2 jam setelah keluar shift)
      const isOutsideShiftWindow = !isAdmin && !readOnly && win.valid && !win.isOpen;
      if (windowBanner) {
        if (isOutsideShiftWindow) {
          const deadlineStr = win.deadlineCrossesDay
            ? `${win.deadlineTime} (${formatDateID(win.deadlineDateISO)})`
            : win.deadlineTime;
          const isBefore = win.status === 'before';
          windowBanner.className = `rounded-xl border px-3.5 py-3 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2 ${
            isBefore
              ? 'bg-amber-50 border-amber-300 text-amber-900'
              : 'bg-rose-50 border-rose-300 text-rose-800'
          }`;
          windowBanner.innerHTML = `
            <div>
              <strong>${isBefore ? 'Belum Masuk Waktu Input:' : 'Waktu Input Laporan Berakhir:'}</strong>
              ${
                isBefore
                  ? `Laporan Shift <strong>${escapeHtml(win.label)}</strong> (${escapeHtml(win.startTime)}–${escapeHtml(win.endTime)}) tanggal <strong>${formatDateID(report.date)}</strong> baru dapat diinput mulai pukul <strong>${escapeHtml(win.startTime)}</strong> sampai <strong>${escapeHtml(deadlineStr)}</strong> (${SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift).`
                  : `Batas input laporan Shift <strong>${escapeHtml(win.label)}</strong> (${escapeHtml(win.startTime)}–${escapeHtml(win.endTime)}) tanggal <strong>${formatDateID(report.date)}</strong> adalah pukul <strong>${escapeHtml(deadlineStr)}</strong> (${SHIFT_INPUT_GRACE_HOURS} jam setelah keluar shift).`
              }
            </div>
          `;
        } else {
          windowBanner.classList.add('hidden');
        }
      }

      if (!isOnDuty) {
        banner?.classList.add('hidden');
        if (saveBtn && !readOnly) {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Simpan Laporan';
        }
        return;
      }

      const shiftMap = rosterDoc?.assignments?.[report.shiftCode] || {};
      const myRoomIds = Object.entries(shiftMap)
        .filter(([, owner]) => owner?.uid === currentUser.uid)
        .map(([unitId]) => unitId);
      const unitNames = Object.fromEntries(activeUnits.map((u) => [u.unitId, u.name]));

      // Untuk non-Admin saat input laporan baru: dropdown Ruangan / Unit diambil dari penugasan supervisi hari itu
      if (!isAdmin && !readOnly && !isEditingExisting && unitSelect) {
        if (myRoomIds.length === 0) {
          unitSelect.innerHTML = `<option value="">-- Belum ada ruangan dipilih di Roster Jaga --</option>`;
          unitSelect.disabled = true;
        } else {
          const assignedUnits = myRoomIds
            .map((id) => activeUnits.find((u) => u.unitId === id))
            .filter(Boolean);
          unitSelect.disabled = false;
          unitSelect.innerHTML = assignedUnits
            .map((u) => {
              const inst = (state.installations || []).find((i) => i.installationId === u.installationId);
              const meta = inst ? inst.name : u.group;
              return `<option value="${escapeHtml(u.unitId)}" ${u.unitId === report.unitId ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(meta || '-')})</option>`;
            })
            .join('');
          if (!myRoomIds.includes(report.unitId) && assignedUnits.length > 0) {
            unitSelect.value = assignedUnits[0].unitId;
            switchReportUnit(assignedUnits[0]);
          }
        }
      }

      // Tentukan status tombol Simpan Laporan berdasarkan seluruh syarat validasi
      if (saveBtn && !readOnly) {
        if (!isAdmin && !isEditingExisting && myRoomIds.length === 0) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Pilih Ruangan di Roster Dulu';
        } else if (isOutsideShiftWindow) {
          saveBtn.disabled = true;
          saveBtn.textContent =
            win.status === 'before' ? `Mulai Pukul ${win.startTime}` : 'Waktu Input Berakhir';
        } else {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Simpan Laporan';
        }
      }

      if (!banner) return;
      banner.classList.remove('hidden');
      if (myRoomIds.length === 0) {
        banner.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>Anda terjadwal jaga <strong>Shift ${escapeHtml(report.shift)}</strong> (${formatDateID(report.date)}), namun belum memilih ruangan supervisi.</span>
            <button type="button" id="btn-go-claim-rooms" class="btn-primary text-xs px-3 py-1">Pilih Ruangan di Roster</button>
          </div>
        `;
      } else {
        const submittedSet = await getSubmittedUnitsForDateShift(
          report.date,
          report.shiftCode,
          currentUser
        ).catch(() => new Set());
        const doneCount = myRoomIds.filter((id) => submittedSet.has(id)).length;

        banner.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Ruangan Supervisi Anda (${escapeHtml(report.shift)}):</strong>
              <span class="badge-green ml-1">${doneCount}/${myRoomIds.length} selesai</span>
            </span>
            <button type="button" id="btn-go-claim-rooms" class="btn-secondary text-xs px-2.5 py-1">Ubah Pilihan</button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${myRoomIds
              .map((uid) => {
                const isDone = submittedSet.has(uid);
                const isCurrent = uid === report.unitId;
                const cls = isCurrent
                  ? 'bg-teal-700 text-white border-teal-700 shadow-sm'
                  : isDone
                    ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                    : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500';
                return `
                  <button
                    type="button"
                    class="duty-room-chip inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors touch-manipulation ${cls}"
                    data-unit-id="${escapeHtml(uid)}"
                  >
                    <span>${isDone ? '✓' : '○'}</span>
                    <span>${escapeHtml(unitNames[uid] || uid)}</span>
                  </button>
                `;
              })
              .join('')}
          </div>
        `;

        banner.querySelectorAll('.duty-room-chip').forEach((chip) => {
          chip.addEventListener('click', () => {
            const targetUnitId = chip.dataset.unitId;
            if (!targetUnitId || targetUnitId === report.unitId) return;
            const unitSelect = container.querySelector('#field-unit');
            if (unitSelect) {
              unitSelect.value = targetUnitId;
              unitSelect.dispatchEvent(new Event('change'));
            }
          });
        });
      }
      banner.querySelector('#btn-go-claim-rooms')?.addEventListener('click', () => {
        callbacks.onNavigate('roster');
      });
    } catch {
      banner?.classList.add('hidden');
    }
  }

  autoFillReceiverFromRoster(false);
  refreshDutyRoomsBanner();

  container.querySelector('#field-date')?.addEventListener('input', (e) => {
    report.date = e.target.value;
    syncDraft();
    autoFillReceiverFromRoster(true);
    refreshDutyRoomsBanner();
  });
  container.querySelector('#field-shift')?.addEventListener('change', (e) => {
    report.shiftCode = e.target.value;
    report.shift = getShiftLabel(e.target.value);
    syncDraft();
    autoFillReceiverFromRoster(true);
    refreshDutyRoomsBanner();
  });
  container.querySelector('#field-time')?.addEventListener('input', (e) => {
    report.reportTime = e.target.value;
    syncDraft();
  });

  const cleanDesktop = container.querySelector('#field-clean');
  const cleanMobile = container.querySelector('#field-clean-m');
  const syncCleanliness = (val) => {
    report.conditions.cleanliness = val;
    if (cleanDesktop && cleanDesktop.value !== val) cleanDesktop.value = val;
    if (cleanMobile && cleanMobile.value !== val) cleanMobile.value = val;
    syncDraft();
  };
  cleanDesktop?.addEventListener('change', (e) => syncCleanliness(e.target.value));
  cleanMobile?.addEventListener('change', (e) => syncCleanliness(e.target.value));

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
  container.querySelector('#btn-briefing-all-hadir')?.addEventListener('click', () => {
    const m = computeReportMetrics(report);
    report.briefing.hadir = m.totalSDM;
    report.briefing.terlambat = 0;
    report.briefing.absen = 0;
    container.querySelector('#brief-hadir').value = m.totalSDM;
    container.querySelector('#brief-terlambat').value = 0;
    container.querySelector('#brief-absen').value = 0;
    updateLiveKpiDom();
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
  container.querySelector('#field-receiver')?.addEventListener('change', (e) => {
    report.validation.receiverName = e.target.value;
    syncDraft();
  });
  container.querySelector('#field-manager')?.addEventListener('change', (e) => {
    report.validation.managerName = e.target.value;
    syncDraft();
  });

  // Wire Actions
  container.querySelector('#btn-back-to-laporan')?.addEventListener('click', () => {
    syncDraft();
    callbacks.onNavigate('history', { subTab: 'reports' });
  });

  container.querySelector('#btn-reset-form')?.addEventListener('click', async () => {
    const okReset = await confirmDialog({
      title: 'Reset Form?',
      text: 'Reset seluruh isian form ke kosong?',
      confirmText: 'Ya, Reset',
      icon: 'warning',
      danger: true
    });
    if (!okReset) return;
    clearLocalDraft(currentUser?.uid);
    const currentUnitCfg = allowedUnits.find((u) => u.unitId === report.unitId) || allowedUnits[0];
    const fresh = createEmptyReport(currentUnitCfg, currentUser, shiftSchedules);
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
      const proceed = await confirmDialog({
        title: 'Perhatian Anomali SDM',
        html: `
          <div class="text-left text-sm space-y-2">
            <ul class="list-disc pl-5 text-xs text-slate-700 space-y-0.5">
              ${warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
            </ul>
            <p class="text-xs text-slate-600">Tetap simpan laporan tanpa melengkapi keterangan anomali?</p>
          </div>
        `,
        confirmText: 'Tetap Simpan',
        icon: 'warning'
      });
      if (!proceed) return;
    }

    btn.disabled = true;
    btn.textContent = 'Menyimpan...';
    try {
      const saved = await saveShiftReport(report, currentUser);
      clearLocalDraft(currentUser?.uid);
      callbacks.onDraftChange(saved);
      callbacks.onReportSaved(saved);
      await successAlert({
        title: 'Laporan Berhasil Disimpan!',
        html: `
          <div class="text-sm text-slate-700 space-y-1">
            <p>Laporan shift untuk <strong>${escapeHtml(saved.unit || saved.unitId)}</strong> telah tersimpan.</p>
            <p class="text-xs text-slate-500">${escapeHtml(formatDateID(saved.date))} • Shift ${escapeHtml(saved.shift || saved.shiftCode)}</p>
          </div>
        `,
        confirmText: 'OK'
      });
    } catch (err) {
      callbacks.onToast(err?.message || 'Gagal menyimpan laporan.', 'error');
    } finally {
      await refreshDutyRoomsBanner();
    }
  });
}
