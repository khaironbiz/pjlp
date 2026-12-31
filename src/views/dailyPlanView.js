import { recordAuditLog } from '../services/adminService.js';
import {
  compressEvidencePhoto,
  computePlanMetrics,
  getRoleExtraFields,
  getUserRecentActivityPlans,
  saveDailyActivityPlan
} from '../services/activityService.js';
import { escapeHtml, formatDateID } from '../utils/format.js';

function getPlanStatusBadgeHtml(status) {
  switch (status) {
    case 'approved':
      return `<span class="badge-green text-[11px]">✓ Disetujui</span>`;
    case 'revision':
      return `<span class="badge-red text-[11px]">⚠ Perlu Revisi</span>`;
    case 'submitted':
      return `<span class="inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold">Terkirim • Menunggu Verifikasi</span>`;
    case 'draft_realization':
      return `<span class="badge-yellow text-[11px]">Draft Realisasi</span>`;
    case 'planned':
      return `<span class="badge-yellow text-[11px]">Perencanaan Tersimpan • Belum Realisasi</span>`;
    default:
      return `<span class="badge-slate text-[11px]">Belum Disimpan</span>`;
  }
}

export function renderDailyActivityPlanCard({
  host,
  currentUser,
  roleId,
  roleLabel,
  dateISO,
  confirmedShifts = [],
  roleTasks = [],
  existingPlansByShift = {},
  onPlanSaved = () => {},
  onToast = () => {}
}) {
  if (!host) return;
  if (!Array.isArray(confirmedShifts) || confirmedShifts.length === 0) {
    host.innerHTML = '';
    return;
  }

  const activeTasks = (Array.isArray(roleTasks) ? roleTasks : []).filter((t) => t.active !== false);
  const roleExtraDefs = getRoleExtraFields(roleId);
  let selectedShiftCode = confirmedShifts[0].code;
  let activeMode = 'plan'; // 'plan' | 'realization'
  let recentHistory = null;
  let showHistory = false;

  // Draft photo state per shift
  const draftPhotoByShift = {};

  function getInitialModeForShift(plan) {
    if (!plan) return 'plan';
    if (['draft_realization', 'submitted', 'approved', 'revision'].includes(plan.status)) {
      return 'realization';
    }
    return 'plan';
  }

  activeMode = getInitialModeForShift(existingPlansByShift[selectedShiftCode]);

  async function loadRecentHistory() {
    if (!currentUser?.uid) return;
    recentHistory = await getUserRecentActivityPlans(currentUser.uid, 10).catch(() => []);
    renderHistoryBox();
  }

  function renderHistoryBox() {
    const histHost = host.querySelector('#daily-plan-my-history');
    if (!histHost) return;
    if (!showHistory) {
      histHost.innerHTML = '';
      return;
    }
    if (!recentHistory) {
      histHost.innerHTML = `<div class="text-xs text-slate-500 py-3 text-center">Memuat riwayat laporan saya...</div>`;
      loadRecentHistory();
      return;
    }
    if (recentHistory.length === 0) {
      histHost.innerHTML = `<div class="text-xs text-slate-500 py-3 text-center">Belum ada riwayat laporan kegiatan.</div>`;
      return;
    }
    histHost.innerHTML = `
      <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
        ${recentHistory
          .map((p) => {
            const m = computePlanMetrics(p);
            return `
              <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                <div class="min-w-0">
                  <div class="font-semibold text-slate-800 flex flex-wrap items-center gap-1.5">
                    <span>${escapeHtml(formatDateID(p.date))}</span>
                    <span class="badge-slate">${escapeHtml(p.shiftLabel || p.shiftCode)}</span>
                    ${getPlanStatusBadgeHtml(p.status)}
                  </div>
                  <div class="text-[11px] text-slate-500 mt-0.5">
                    ${m.totalTasks} kegiatan • Target: <strong>${m.totalPlannedQty}</strong>
                    ${m.hasRealization ? ` • Realisasi: <strong>${m.totalActualQty}</strong> (<strong class="text-teal-700">${m.achievementPct}%</strong>)` : ''}
                    ${p.verifiedByName ? ` • Verifikator: ${escapeHtml(p.verifiedByName)}` : ''}
                  </div>
                  ${
                    p.status === 'revision' && p.verificationNote
                      ? `<div class="text-[11px] text-rose-700 mt-0.5">Catatan Revisi: ${escapeHtml(p.verificationNote)}</div>`
                      : ''
                  }
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function render() {
    const activeShift =
      confirmedShifts.find((s) => s.code === selectedShiftCode) || confirmedShifts[0];
    selectedShiftCode = activeShift.code;

    const existingPlan = existingPlansByShift[selectedShiftCode] || null;
    const isApproved = existingPlan?.status === 'approved';
    const isRevision = existingPlan?.status === 'revision';
    const savedItemsById = Object.fromEntries(
      (existingPlan?.items || []).map((it) => [it.taskId, it])
    );

    const displayTasks = activeTasks.map((t) => {
      const saved = savedItemsById[t.taskId];
      return {
        ...t,
        checked: Boolean(saved?.checked),
        plannedQty: saved?.plannedQty || t.defaultQty || 1,
        actualQty: saved?.actualQty !== undefined ? Number(saved.actualQty) : 0
      };
    });

    const plannedTasks = displayTasks.filter((t) => t.checked);
    const selectedCount = plannedTasks.length;
    const totalPlannedQty = plannedTasks.reduce((sum, t) => sum + (Number(t.plannedQty) || 0), 0);
    const totalActualQty = plannedTasks.reduce((sum, t) => sum + (Number(t.actualQty) || 0), 0);
    const achievementPct =
      totalPlannedQty > 0 ? Math.min(200, Math.round((totalActualQty / totalPlannedQty) * 100)) : 0;

    if (!draftPhotoByShift[selectedShiftCode]) {
      draftPhotoByShift[selectedShiftCode] = {
        base64: existingPlan?.photoBase64 || '',
        name: existingPlan?.photoName || ''
      };
    }
    const currentPhoto = draftPhotoByShift[selectedShiftCode];

    const savedTimeStr = existingPlan?.updatedAt
      ? new Date(existingPlan.updatedAt).toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';

    const roleExtras = existingPlan?.roleExtras || {};

    host.innerHTML = `
      <div class="card p-3.5 sm:p-4 border-2 ${isApproved ? 'border-teal-500 bg-teal-50/20' : isRevision ? 'border-rose-400 bg-rose-50/20' : 'border-emerald-500 bg-emerald-50/30'} space-y-3 no-print">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-emerald-200 pb-2.5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="badge-green">✓ Hadir Terkonfirmasi</span>
              ${getPlanStatusBadgeHtml(existingPlan?.status)}
              ${savedTimeStr ? `<span class="text-[11px] text-slate-500">Update ${escapeHtml(savedTimeStr)}</span>` : ''}
            </div>
            <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
              Laporan Kegiatan Harian (${escapeHtml(roleLabel)}) — ${formatDateID(dateISO)}
            </h3>
            <p class="text-xs text-slate-600 mt-0.5 leading-relaxed">
              Shift <strong>${escapeHtml(activeShift.label)} (${escapeHtml(activeShift.start)}–${escapeHtml(activeShift.end)})</strong>.
              Isi <strong>Perencanaan</strong> di awal shift, lalu lengkapi <strong>Realisasi &amp; Kirim Laporan</strong> di akhir shift.
            </p>
          </div>
          ${
            confirmedShifts.length > 1
              ? `
                <select id="plan-shift-selector" class="input-field w-full sm:w-52 py-2 text-base sm:text-xs font-semibold shrink-0">
                  ${confirmedShifts
                    .map(
                      (s) =>
                        `<option value="${escapeHtml(s.code)}" ${s.code === selectedShiftCode ? 'selected' : ''}>${escapeHtml(s.label)} (${escapeHtml(s.start)}–${escapeHtml(s.end)})</option>`
                    )
                    .join('')}
                </select>
              `
              : ''
          }
        </div>

        ${
          isRevision
            ? `
          <div class="rounded-xl bg-rose-50 border border-rose-300 p-3 text-xs text-rose-800">
            <strong>Perlu Revisi dari ${escapeHtml(existingPlan.verifiedByName || 'Verifikator')}:</strong>
            ${escapeHtml(existingPlan.verificationNote || 'Mohon periksa kembali realisasi kegiatan dan kirim ulang.')}
          </div>
        `
            : ''
        }

        ${
          isApproved
            ? `
          <div class="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs text-teal-900">
            <strong>Laporan telah disetujui</strong> oleh <strong>${escapeHtml(existingPlan.verifiedByName || 'Atasan')}</strong>
            ${existingPlan.verifiedAt ? ` pada ${escapeHtml(new Date(existingPlan.verifiedAt).toLocaleString('id-ID'))}` : ''}.
            ${existingPlan.verificationNote ? `<div class="mt-0.5 text-teal-800">Catatan: ${escapeHtml(existingPlan.verificationNote)}</div>` : ''}
          </div>
        `
            : ''
        }

        ${
          existingPlan?.status === 'planned' && activeMode === 'plan'
            ? `
          <div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-900">
            <span>Perencanaan sudah tersimpan. Jangan lupa isi <strong>Realisasi Akhir Shift</strong> sebelum pulang.</span>
            <button type="button" id="btn-jump-realization" class="btn-primary touch-manipulation w-full sm:w-auto py-2 sm:py-1.5 text-xs shrink-0">Isi Realisasi Sekarang →</button>
          </div>
        `
            : ''
        }

        <!-- Mode Switcher: 1. Perencanaan vs 2. Realisasi -->
        <div class="flex flex-nowrap overflow-x-auto gap-1.5 pb-0.5">
          <button
            type="button"
            data-plan-mode="plan"
            class="plan-mode-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold ${
              activeMode === 'plan' ? 'btn-primary' : 'btn-secondary'
            }"
          >
            1. Perencanaan (${selectedCount})
          </button>
          <button
            type="button"
            data-plan-mode="realization"
            class="plan-mode-btn whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold ${
              activeMode === 'realization' ? 'btn-primary' : 'btn-secondary'
            }"
          >
            2. Realisasi &amp; Laporan Akhir Shift ${existingPlan ? `(${achievementPct}%)` : ''}
          </button>
          <button
            type="button"
            id="btn-toggle-my-history"
            class="whitespace-nowrap shrink-0 touch-manipulation py-2.5 sm:py-1.5 px-3 text-xs rounded-lg font-semibold btn-secondary ml-auto"
          >
            ${showHistory ? 'Tutup Riwayat Saya' : 'Riwayat Laporan Saya'}
          </button>
        </div>

        <div id="daily-plan-my-history"></div>

        ${
          activeTasks.length === 0
            ? `<div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
                Belum ada master <strong>Uraian Tugas</strong> untuk role <strong>${escapeHtml(roleLabel)}</strong>.
                Silakan minta Admin untuk menambahkan Uraian Tugas pada menu <em>Master Users → Uraian Tugas</em>.
              </div>`
            : activeMode === 'plan'
              ? renderPlanFormHtml(displayTasks, selectedCount, totalPlannedQty, existingPlan, isApproved)
              : renderRealizationFormHtml(
                  plannedTasks,
                  totalPlannedQty,
                  totalActualQty,
                  achievementPct,
                  existingPlan,
                  roleExtraDefs,
                  roleExtras,
                  currentPhoto,
                  isApproved
                )
        }
      </div>
    `;

    renderHistoryBox();
    bindEvents(activeShift, existingPlan, isApproved, plannedTasks, currentPhoto);
  }

  function renderPlanFormHtml(displayTasks, selectedCount, totalPlannedQty, existingPlan, isApproved) {
    return `
      <form id="daily-plan-form" class="space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="text-slate-700 bg-white/80 rounded-lg px-3 py-2 border border-emerald-200/70">
            Dipilih: <strong id="plan-selected-count" class="text-emerald-800">${selectedCount}</strong> kegiatan •
            Total target Qty: <strong id="plan-total-qty" class="text-emerald-800">${totalPlannedQty}</strong>
          </div>
          ${
            !isApproved
              ? `
            <div class="grid grid-cols-2 sm:flex items-center gap-2">
              <button type="button" id="btn-plan-select-routine" class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5 px-3">
                Pilih Semua Rutin
              </button>
              <button type="button" id="btn-plan-clear-all" class="btn-secondary touch-manipulation text-xs py-2 sm:py-1.5 px-3">
                Bersihkan
              </button>
            </div>
          `
              : ''
          }
        </div>

        <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          ${displayTasks
            .map((t, idx) => `
              <div class="plan-row flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 transition-colors ${
                t.checked ? 'bg-emerald-50/50' : 'bg-white hover:bg-slate-50'
              }" data-task-id="${escapeHtml(t.taskId)}">
                <label class="flex items-start gap-3 flex-1 min-w-0 cursor-pointer touch-manipulation">
                  <input
                    type="checkbox"
                    class="plan-task-cb mt-0.5 rounded text-emerald-600 w-5 h-5 shrink-0 touch-manipulation"
                    data-task-id="${escapeHtml(t.taskId)}"
                    data-category="${escapeHtml(t.category)}"
                    data-default-qty="${t.defaultQty}"
                    ${t.checked ? 'checked' : ''}
                    ${isApproved ? 'disabled' : ''}
                  />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium text-slate-800 leading-snug">
                      <span class="text-slate-400 font-mono text-xs mr-1">${idx + 1}.</span>
                      ${escapeHtml(t.title)}
                    </div>
                    <div class="mt-1 flex flex-wrap items-center gap-1.5">
                      <span class="${t.category === 'Rutin' ? 'badge-green' : 'badge-yellow'} text-[10px]">
                        ${escapeHtml(t.category)}
                      </span>
                      <span class="text-[11px] text-slate-400">Satuan: ${escapeHtml(t.unitLabel)}</span>
                    </div>
                  </div>
                </label>

                <div class="flex items-center justify-between sm:justify-end gap-2 pl-8 sm:pl-0 shrink-0">
                  <span class="text-xs font-semibold text-slate-500">Target:</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="stepper-btn plan-qty-dec"
                      data-task-id="${escapeHtml(t.taskId)}"
                      aria-label="Kurangi Target Qty"
                      ${t.checked && !isApproved ? '' : 'disabled'}
                    >−</button>
                    <input
                      type="number"
                      inputmode="numeric"
                      min="1"
                      max="999"
                      class="plan-task-qty input-field w-16 py-2 sm:py-1.5 px-2 text-center font-mono text-base sm:text-sm ${
                        t.checked && !isApproved ? '' : 'bg-slate-100 text-slate-400'
                      }"
                      data-task-id="${escapeHtml(t.taskId)}"
                      value="${t.plannedQty}"
                      ${t.checked && !isApproved ? '' : 'disabled'}
                    />
                    <button
                      type="button"
                      class="stepper-btn plan-qty-inc"
                      data-task-id="${escapeHtml(t.taskId)}"
                      aria-label="Tambah Target Qty"
                      ${t.checked && !isApproved ? '' : 'disabled'}
                    >+</button>
                    <span class="text-xs text-slate-500 min-w-[3.25rem] truncate" title="${escapeHtml(t.unitLabel)}">
                      ${escapeHtml(t.unitLabel)}
                    </span>
                  </div>
                </div>
              </div>
            `)
            .join('')}
        </div>

        <div>
          <label class="label-field">Catatan Perencanaan (Opsional)</label>
          <input
            id="plan-note-input"
            type="text"
            class="input-field"
            placeholder="Contoh: Fokus pasien bed 1–6 / koordinasi perawat jaga..."
            value="${escapeHtml(existingPlan?.note || '')}"
            ${isApproved ? 'disabled' : ''}
          />
        </div>

        ${
          !isApproved
            ? `
          <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
            <button type="submit" id="btn-save-daily-plan" class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold">
              ${existingPlan ? 'Perbarui Perencanaan' : 'Simpan Perencanaan'}
            </button>
          </div>
        `
            : ''
        }
      </form>
    `;
  }

  function renderRealizationFormHtml(
    plannedTasks,
    totalPlannedQty,
    totalActualQty,
    achievementPct,
    existingPlan,
    roleExtraDefs,
    roleExtras,
    currentPhoto,
    isApproved
  ) {
    if (!existingPlan || plannedTasks.length === 0) {
      return `
        <div class="rounded-xl bg-white border border-slate-200 p-4 text-center space-y-2.5">
          <p class="text-xs sm:text-sm text-slate-600">
            Anda belum menyimpan <strong>Perencanaan Kegiatan</strong> untuk shift ini. Simpan perencanaan terlebih dahulu sebelum mengisi realisasi.
          </p>
          <button type="button" id="btn-back-to-plan" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 text-xs">
            ← Isi Perencanaan Dulu
          </button>
        </div>
      `;
    }

    return `
      <form id="daily-realization-form" class="space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div class="text-slate-700 bg-white/90 rounded-lg px-3 py-2 border border-teal-200 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Target: <strong class="text-slate-800">${totalPlannedQty}</strong></span>
            <span>Realisasi: <strong id="real-total-qty" class="text-teal-800">${totalActualQty}</strong></span>
            <span>Capaian: <strong id="real-pct" class="text-teal-700">${achievementPct}%</strong></span>
          </div>
          ${
            !isApproved
              ? `
            <button type="button" id="btn-real-match-target" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-1.5 px-3 text-xs font-semibold">
              ✓ Samakan Realisasi = Target
            </button>
          `
              : ''
          }
        </div>

        <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
          ${plannedTasks
            .map((t, idx) => `
              <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div class="min-w-0 flex-1">
                  <div class="text-sm font-medium text-slate-800 leading-snug">
                    <span class="text-slate-400 font-mono text-xs mr-1">${idx + 1}.</span>
                    ${escapeHtml(t.title)}
                  </div>
                  <div class="mt-0.5 text-[11px] text-slate-500">
                    Target: <strong>${t.plannedQty} ${escapeHtml(t.unitLabel)}</strong>
                  </div>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                  <span class="text-xs font-semibold text-teal-700">Realisasi:</span>
                  <div class="flex items-center gap-1.5">
                    <button
                      type="button"
                      class="stepper-btn real-qty-dec"
                      data-task-id="${escapeHtml(t.taskId)}"
                      aria-label="Kurangi Realisasi"
                      ${isApproved ? 'disabled' : ''}
                    >−</button>
                    <input
                      type="number"
                      inputmode="numeric"
                      min="0"
                      max="999"
                      class="real-task-qty input-field w-16 py-2 sm:py-1.5 px-2 text-center font-mono text-base sm:text-sm"
                      data-task-id="${escapeHtml(t.taskId)}"
                      data-planned="${t.plannedQty}"
                      value="${t.actualQty}"
                      ${isApproved ? 'disabled' : ''}
                    />
                    <button
                      type="button"
                      class="stepper-btn real-qty-inc"
                      data-task-id="${escapeHtml(t.taskId)}"
                      aria-label="Tambah Realisasi"
                      ${isApproved ? 'disabled' : ''}
                    >+</button>
                    <span class="text-xs text-slate-500 min-w-[3.25rem] truncate">${escapeHtml(t.unitLabel)}</span>
                  </div>
                </div>
              </div>
            `)
            .join('')}
        </div>

        ${
          roleExtraDefs.length > 0
            ? `
          <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
            <div class="text-xs font-bold uppercase tracking-wide text-teal-800">Detail Khusus ${escapeHtml(roleLabel)}</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              ${roleExtraDefs
                .map((f) => {
                  const val = roleExtras[f.key] || '';
                  if (f.type === 'select') {
                    return `
                      <div>
                        <label class="label-field">${escapeHtml(f.label)}</label>
                        <select class="input-field role-extra-input" data-extra-key="${escapeHtml(f.key)}" ${isApproved ? 'disabled' : ''}>
                          <option value="">-- Pilih --</option>
                          ${f.options
                            .map(
                              (opt) =>
                                `<option value="${escapeHtml(opt)}" ${val === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`
                            )
                            .join('')}
                        </select>
                      </div>
                    `;
                  }
                  return `
                    <div>
                      <label class="label-field">${escapeHtml(f.label)}</label>
                      <input
                        type="text"
                        class="input-field role-extra-input"
                        data-extra-key="${escapeHtml(f.key)}"
                        placeholder="${escapeHtml(f.placeholder || '')}"
                        value="${escapeHtml(val)}"
                        ${isApproved ? 'disabled' : ''}
                      />
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
            : ''
        }

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="label-field">Catatan Realisasi / Kendala (Opsional)</label>
            <textarea
              id="real-note-input"
              rows="2"
              class="input-field"
              placeholder="Contoh: Semua target tercapai / kendala di lapangan..."
              ${isApproved ? 'disabled' : ''}
            >${escapeHtml(existingPlan?.realizationNote || '')}</textarea>
          </div>
          <div class="space-y-2">
            <label class="label-field">Foto Bukti Kegiatan (Opsional)</label>
            ${
              !isApproved
                ? `<input id="real-photo-input" type="file" accept="image/*" capture="environment" class="block w-full text-xs text-slate-600 file:mr-2 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100" />`
                : ''
            }
            <div id="real-photo-preview">
              ${
                currentPhoto?.base64
                  ? `
                <div class="flex items-center gap-2 rounded-lg border border-slate-200 bg-white p-2">
                  <img src="${escapeHtml(currentPhoto.base64)}" alt="Bukti kegiatan" class="w-16 h-16 object-cover rounded border border-slate-200 shrink-0" />
                  <div class="min-w-0 flex-1 text-xs">
                    <div class="font-medium text-slate-700 truncate">${escapeHtml(currentPhoto.name || 'bukti.jpg')}</div>
                    ${
                      !isApproved
                        ? `<button type="button" id="btn-remove-real-photo" class="text-rose-600 font-semibold hover:underline mt-1">Hapus Foto</button>`
                        : ''
                    }
                  </div>
                </div>
              `
                  : `<div class="text-[11px] text-slate-400">Belum ada foto bukti diunggah.</div>`
              }
            </div>
          </div>
        </div>

        ${
          !isApproved
            ? `
          <div class="flex flex-col sm:flex-row sm:items-center justify-end gap-2 pt-1">
            <button type="button" id="btn-save-real-draft" class="btn-secondary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-4 text-sm font-semibold">
              Simpan Draft
            </button>
            <button type="submit" id="btn-submit-realization" class="btn-primary touch-manipulation w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold">
              Kirim Laporan Akhir Shift
            </button>
          </div>
        `
            : ''
        }
      </form>
    `;
  }

  function bindEvents(activeShift, existingPlan, isApproved, plannedTasks, currentPhoto) {
    host.querySelector('#plan-shift-selector')?.addEventListener('change', (e) => {
      selectedShiftCode = e.target.value;
      activeMode = getInitialModeForShift(existingPlansByShift[selectedShiftCode]);
      render();
    });

    host.querySelectorAll('.plan-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeMode = btn.dataset.planMode;
        render();
      });
    });

    host.querySelector('#btn-jump-realization')?.addEventListener('click', () => {
      activeMode = 'realization';
      render();
    });

    host.querySelector('#btn-back-to-plan')?.addEventListener('click', () => {
      activeMode = 'plan';
      render();
    });

    host.querySelector('#btn-toggle-my-history')?.addEventListener('click', () => {
      showHistory = !showHistory;
      render();
    });

    // ---- PLAN MODE EVENTS ----
    if (activeMode === 'plan') {
      function updatePlanSummary() {
        let cnt = 0;
        let sumQty = 0;
        host.querySelectorAll('.plan-task-cb').forEach((cb) => {
          const taskId = cb.dataset.taskId;
          const escapedId = CSS.escape(taskId);
          const qtyInput = host.querySelector(`.plan-task-qty[data-task-id="${escapedId}"]`);
          const decBtn = host.querySelector(`.plan-qty-dec[data-task-id="${escapedId}"]`);
          const incBtn = host.querySelector(`.plan-qty-inc[data-task-id="${escapedId}"]`);
          const row = cb.closest('.plan-row');
          if (cb.checked) {
            cnt += 1;
            if (qtyInput && !isApproved) {
              qtyInput.disabled = false;
              qtyInput.classList.remove('bg-slate-100', 'text-slate-400');
              if (!qtyInput.value || Number(qtyInput.value) < 1) {
                qtyInput.value = cb.dataset.defaultQty || '1';
              }
              sumQty += Math.max(1, parseInt(qtyInput.value, 10) || 1);
            }
            if (decBtn && !isApproved) decBtn.disabled = false;
            if (incBtn && !isApproved) incBtn.disabled = false;
            row?.classList.add('bg-emerald-50/50');
            row?.classList.remove('bg-white');
          } else {
            if (qtyInput) {
              qtyInput.disabled = true;
              qtyInput.classList.add('bg-slate-100', 'text-slate-400');
            }
            if (decBtn) decBtn.disabled = true;
            if (incBtn) incBtn.disabled = true;
            row?.classList.remove('bg-emerald-50/50');
            row?.classList.add('bg-white');
          }
        });
        const cntEl = host.querySelector('#plan-selected-count');
        const qtyEl = host.querySelector('#plan-total-qty');
        if (cntEl) cntEl.textContent = String(cnt);
        if (qtyEl) qtyEl.textContent = String(sumQty);
      }

      host.querySelectorAll('.plan-task-cb').forEach((cb) => cb.addEventListener('change', updatePlanSummary));
      host.querySelectorAll('.plan-task-qty').forEach((inp) => inp.addEventListener('input', updatePlanSummary));

      host.querySelectorAll('.plan-qty-dec').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = host.querySelector(`.plan-task-qty[data-task-id="${CSS.escape(btn.dataset.taskId)}"]`);
          if (!inp || inp.disabled) return;
          inp.value = String(Math.max(1, (parseInt(inp.value, 10) || 1) - 1));
          updatePlanSummary();
        });
      });

      host.querySelectorAll('.plan-qty-inc').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = host.querySelector(`.plan-task-qty[data-task-id="${CSS.escape(btn.dataset.taskId)}"]`);
          if (!inp || inp.disabled) return;
          inp.value = String(Math.min(999, (parseInt(inp.value, 10) || 0) + 1));
          updatePlanSummary();
        });
      });

      host.querySelector('#btn-plan-select-routine')?.addEventListener('click', () => {
        host.querySelectorAll('.plan-task-cb').forEach((cb) => {
          if (cb.dataset.category === 'Rutin') cb.checked = true;
        });
        updatePlanSummary();
      });

      host.querySelector('#btn-plan-clear-all')?.addEventListener('click', () => {
        host.querySelectorAll('.plan-task-cb').forEach((cb) => {
          cb.checked = false;
        });
        updatePlanSummary();
      });

      host.querySelector('#daily-plan-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const saveBtn = host.querySelector('#btn-save-daily-plan');
        const note = host.querySelector('#plan-note-input')?.value || '';
        const prevItemsById = Object.fromEntries((existingPlan?.items || []).map((it) => [it.taskId, it]));
        const items = [];
        activeTasks.forEach((t) => {
          const escapedId = CSS.escape(t.taskId);
          const cb = host.querySelector(`.plan-task-cb[data-task-id="${escapedId}"]`);
          const qtyInput = host.querySelector(`.plan-task-qty[data-task-id="${escapedId}"]`);
          if (cb?.checked) {
            items.push({
              taskId: t.taskId,
              title: t.title,
              unitLabel: t.unitLabel,
              category: t.category,
              plannedQty: Math.max(1, parseInt(qtyInput?.value, 10) || t.defaultQty || 1),
              actualQty: prevItemsById[t.taskId]?.actualQty || 0,
              checked: true
            });
          }
        });

        if (items.length === 0) {
          onToast('Centang minimal 1 kegiatan untuk disimpan.', 'warning');
          return;
        }

        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = 'Menyimpan...';
        }
        try {
          const saved = await saveDailyActivityPlan(
            {
              date: dateISO,
              roleId,
              shiftCode: activeShift.code,
              shiftLabel: activeShift.label,
              shiftStart: activeShift.start,
              shiftEnd: activeShift.end,
              items,
              note,
              realizationNote: existingPlan?.realizationNote || '',
              roleExtras: existingPlan?.roleExtras || {},
              photoBase64: existingPlan?.photoBase64 || '',
              photoName: existingPlan?.photoName || '',
              status: existingPlan?.status === 'draft_realization' ? 'draft_realization' : 'planned'
            },
            currentUser
          );
          existingPlansByShift[activeShift.code] = saved;
          recentHistory = null;
          await recordAuditLog(
            {
              action: 'SAVE_DAILY_ACTIVITY_PLAN',
              target: `${roleId}:${dateISO}:${activeShift.code}`,
              detail: `${saved.totalTasks} kegiatan (target Qty: ${saved.totalPlannedQty})`
            },
            currentUser
          );
          onToast(`Perencanaan kegiatan shift ${activeShift.label} berhasil disimpan.`, 'success');
          onPlanSaved(saved);
          render();
        } catch (err) {
          onToast(err?.message || 'Gagal menyimpan perencanaan kegiatan.', 'error');
          if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Simpan Perencanaan';
          }
        }
      });
    }

    // ---- REALIZATION MODE EVENTS ----
    if (activeMode === 'realization' && existingPlan && plannedTasks.length > 0) {
      function updateRealSummary() {
        let sumTarget = 0;
        let sumActual = 0;
        host.querySelectorAll('.real-task-qty').forEach((inp) => {
          sumTarget += Math.max(0, parseInt(inp.dataset.planned, 10) || 0);
          sumActual += Math.max(0, parseInt(inp.value, 10) || 0);
        });
        const pct = sumTarget > 0 ? Math.min(200, Math.round((sumActual / sumTarget) * 100)) : 0;
        const qtyEl = host.querySelector('#real-total-qty');
        const pctEl = host.querySelector('#real-pct');
        if (qtyEl) qtyEl.textContent = String(sumActual);
        if (pctEl) pctEl.textContent = `${pct}%`;
      }

      host.querySelectorAll('.real-task-qty').forEach((inp) => inp.addEventListener('input', updateRealSummary));

      host.querySelectorAll('.real-qty-dec').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = host.querySelector(`.real-task-qty[data-task-id="${CSS.escape(btn.dataset.taskId)}"]`);
          if (!inp || inp.disabled) return;
          inp.value = String(Math.max(0, (parseInt(inp.value, 10) || 0) - 1));
          updateRealSummary();
        });
      });

      host.querySelectorAll('.real-qty-inc').forEach((btn) => {
        btn.addEventListener('click', () => {
          const inp = host.querySelector(`.real-task-qty[data-task-id="${CSS.escape(btn.dataset.taskId)}"]`);
          if (!inp || inp.disabled) return;
          inp.value = String(Math.min(999, (parseInt(inp.value, 10) || 0) + 1));
          updateRealSummary();
        });
      });

      host.querySelector('#btn-real-match-target')?.addEventListener('click', () => {
        host.querySelectorAll('.real-task-qty').forEach((inp) => {
          inp.value = inp.dataset.planned || '1';
        });
        updateRealSummary();
        onToast('Realisasi disamakan dengan target.', 'success');
      });

      host.querySelector('#real-photo-input')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const compressed = await compressEvidencePhoto(file);
          draftPhotoByShift[selectedShiftCode] = compressed;
          render();
          onToast('Foto bukti berhasil disiapkan.', 'success');
        } catch (err) {
          onToast(err?.message || 'Gagal memproses foto bukti.', 'error');
        }
      });

      host.querySelector('#btn-remove-real-photo')?.addEventListener('click', () => {
        draftPhotoByShift[selectedShiftCode] = { base64: '', name: '' };
        render();
      });

      async function persistRealization(targetStatus) {
        const submitBtn = host.querySelector('#btn-submit-realization');
        const draftBtn = host.querySelector('#btn-save-real-draft');
        if (submitBtn) submitBtn.disabled = true;
        if (draftBtn) draftBtn.disabled = true;

        const items = plannedTasks.map((t) => {
          const inp = host.querySelector(`.real-task-qty[data-task-id="${CSS.escape(t.taskId)}"]`);
          return {
            taskId: t.taskId,
            title: t.title,
            unitLabel: t.unitLabel,
            category: t.category,
            plannedQty: t.plannedQty,
            actualQty: Math.max(0, parseInt(inp?.value, 10) || 0),
            checked: true
          };
        });

        const roleExtras = {};
        host.querySelectorAll('.role-extra-input').forEach((el) => {
          roleExtras[el.dataset.extraKey] = el.value || '';
        });

        const realizationNote = host.querySelector('#real-note-input')?.value || '';
        const photo = draftPhotoByShift[selectedShiftCode] || currentPhoto || { base64: '', name: '' };

        try {
          const saved = await saveDailyActivityPlan(
            {
              date: dateISO,
              roleId,
              shiftCode: activeShift.code,
              shiftLabel: activeShift.label,
              shiftStart: activeShift.start,
              shiftEnd: activeShift.end,
              items,
              note: existingPlan?.note || '',
              realizationNote,
              roleExtras,
              photoBase64: photo.base64 || '',
              photoName: photo.name || '',
              status: targetStatus
            },
            currentUser
          );
          existingPlansByShift[activeShift.code] = saved;
          recentHistory = null;
          await recordAuditLog(
            {
              action: targetStatus === 'submitted' ? 'SUBMIT_DAILY_ACTIVITY_REPORT' : 'SAVE_DAILY_ACTIVITY_DRAFT',
              target: `${roleId}:${dateISO}:${activeShift.code}`,
              detail: `Realisasi ${saved.totalActualQty}/${saved.totalPlannedQty} (${saved.achievementPct}%)`
            },
            currentUser
          );
          onToast(
            targetStatus === 'submitted'
              ? `Laporan akhir shift ${activeShift.label} berhasil dikirim (Capaian ${saved.achievementPct}%).`
              : `Draft realisasi shift ${activeShift.label} berhasil disimpan.`,
            'success'
          );
          onPlanSaved(saved);
          render();
        } catch (err) {
          onToast(err?.message || 'Gagal menyimpan realisasi kegiatan.', 'error');
          if (submitBtn) submitBtn.disabled = false;
          if (draftBtn) draftBtn.disabled = false;
        }
      }

      host.querySelector('#btn-save-real-draft')?.addEventListener('click', () => {
        persistRealization('draft_realization');
      });

      host.querySelector('#daily-realization-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        persistRealization('submitted');
      });
    }
  }

  render();
}
