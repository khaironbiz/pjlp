import { recordAuditLog } from '../services/adminService.js';
import { saveDailyActivityPlan } from '../services/activityService.js';
import { escapeHtml, formatDateID } from '../utils/format.js';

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
  let selectedShiftCode = confirmedShifts[0].code;

  function render() {
    const activeShift =
      confirmedShifts.find((s) => s.code === selectedShiftCode) || confirmedShifts[0];
    selectedShiftCode = activeShift.code;

    const existingPlan = existingPlansByShift[selectedShiftCode] || null;
    const savedItemsById = Object.fromEntries(
      (existingPlan?.items || []).map((it) => [it.taskId, it])
    );

    const displayTasks = activeTasks.map((t) => {
      const saved = savedItemsById[t.taskId];
      return {
        ...t,
        checked: Boolean(saved?.checked),
        plannedQty: saved?.plannedQty || t.defaultQty || 1
      };
    });

    const selectedCount = displayTasks.filter((t) => t.checked).length;
    const totalQty = displayTasks
      .filter((t) => t.checked)
      .reduce((sum, t) => sum + (Number(t.plannedQty) || 0), 0);

    const savedTimeStr = existingPlan?.updatedAt
      ? new Date(existingPlan.updatedAt).toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit'
        })
      : '';

    host.innerHTML = `
      <div class="card p-3.5 sm:p-4 border-2 border-emerald-500 bg-emerald-50/30 space-y-3 no-print">
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-emerald-200 pb-2.5">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <span class="badge-green">✓ Hadir Terkonfirmasi</span>
              ${
                confirmedShifts.length === 1
                  ? existingPlan
                    ? `<span class="badge-green text-[11px]">Tersimpan (${escapeHtml(savedTimeStr)})</span>`
                    : `<span class="badge-yellow text-[11px]">Belum Disimpan</span>`
                  : ''
              }
            </div>
            <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
              Perencanaan Kegiatan Hari Ini — ${formatDateID(dateISO)}
            </h3>
            <p class="text-xs text-slate-600 mt-1 leading-relaxed">
              Centang kegiatan rutin dari uraian tugas <strong>${escapeHtml(roleLabel)}</strong> dan atur target <strong>Qty</strong> untuk shift
              <strong>${escapeHtml(activeShift.label)} (${escapeHtml(activeShift.start)}–${escapeHtml(activeShift.end)})</strong>.
            </p>
          </div>
          ${
            confirmedShifts.length > 1
              ? `
                <select id="plan-shift-selector" class="input-field w-full sm:w-52 py-2 text-sm sm:text-xs font-semibold shrink-0">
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
          activeTasks.length === 0
            ? `<div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800 leading-relaxed">
                Belum ada master <strong>Uraian Tugas</strong> untuk role <strong>${escapeHtml(roleLabel)}</strong>.
                Silakan minta Admin untuk menambahkan Uraian Tugas pada menu <em>Kelola Ruangan &amp; User → Uraian Tugas</em>.
              </div>`
            : `
              <form id="daily-plan-form" class="space-y-3">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div class="text-slate-700 bg-white/80 rounded-lg px-3 py-2 border border-emerald-200/70">
                    Dipilih: <strong id="plan-selected-count" class="text-emerald-800">${selectedCount}</strong> kegiatan •
                    Total target Qty: <strong id="plan-total-qty" class="text-emerald-800">${totalQty}</strong>
                  </div>
                  <div class="grid grid-cols-2 sm:flex items-center gap-2">
                    <button type="button" id="btn-plan-select-routine" class="btn-secondary text-xs py-2 sm:py-1.5 px-3">
                      Pilih Semua Rutin
                    </button>
                    <button type="button" id="btn-plan-clear-all" class="btn-secondary text-xs py-2 sm:py-1.5 px-3">
                      Bersihkan
                    </button>
                  </div>
                </div>

                <div class="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                  ${displayTasks
                    .map((t, idx) => {
                      return `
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
                            <span class="text-xs font-semibold text-slate-500">Qty:</span>
                            <div class="flex items-center gap-1.5">
                              <button
                                type="button"
                                class="stepper-btn plan-qty-dec"
                                data-task-id="${escapeHtml(t.taskId)}"
                                aria-label="Kurangi Qty"
                                ${t.checked ? '' : 'disabled'}
                              >−</button>
                              <input
                                type="number"
                                inputmode="numeric"
                                min="1"
                                max="999"
                                class="plan-task-qty input-field w-16 py-2 sm:py-1.5 px-2 text-center font-mono text-base sm:text-sm ${
                                  t.checked ? '' : 'bg-slate-100 text-slate-400'
                                }"
                                data-task-id="${escapeHtml(t.taskId)}"
                                value="${t.plannedQty}"
                                ${t.checked ? '' : 'disabled'}
                              />
                              <button
                                type="button"
                                class="stepper-btn plan-qty-inc"
                                data-task-id="${escapeHtml(t.taskId)}"
                                aria-label="Tambah Qty"
                                ${t.checked ? '' : 'disabled'}
                              >+</button>
                              <span class="text-xs text-slate-500 min-w-[3.25rem] truncate" title="${escapeHtml(t.unitLabel)}">
                                ${escapeHtml(t.unitLabel)}
                              </span>
                            </div>
                          </div>
                        </div>
                      `;
                    })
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
                  />
                </div>

                <div class="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-1">
                  <div class="text-xs text-slate-500">
                    ${
                      existingPlan
                        ? `Terakhir disimpan pukul ${escapeHtml(savedTimeStr)} (${existingPlan.totalTasks} kegiatan, total Qty ${existingPlan.totalQty}).`
                        : 'Perencanaan kegiatan ini akan tersimpan untuk jadwal shift Anda hari ini.'
                    }
                  </div>
                  <button type="submit" id="btn-save-daily-plan" class="btn-primary w-full sm:w-auto py-3 sm:py-2.5 px-5 text-sm font-semibold">
                    ${existingPlan ? 'Perbarui Perencanaan Kegiatan' : 'Simpan Perencanaan Kegiatan'}
                  </button>
                </div>
              </form>
            `
        }
      </div>
    `;

    function updateLiveSummary() {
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
          if (qtyInput) {
            qtyInput.disabled = false;
            qtyInput.classList.remove('bg-slate-100', 'text-slate-400');
            if (!qtyInput.value || Number(qtyInput.value) < 1) {
              qtyInput.value = cb.dataset.defaultQty || '1';
            }
            sumQty += Math.max(1, parseInt(qtyInput.value, 10) || 1);
          }
          if (decBtn) decBtn.disabled = false;
          if (incBtn) incBtn.disabled = false;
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

    host.querySelector('#plan-shift-selector')?.addEventListener('change', (e) => {
      selectedShiftCode = e.target.value;
      render();
    });

    host.querySelectorAll('.plan-task-cb').forEach((cb) => {
      cb.addEventListener('change', updateLiveSummary);
    });

    host.querySelectorAll('.plan-task-qty').forEach((inp) => {
      inp.addEventListener('input', updateLiveSummary);
    });

    host.querySelectorAll('.plan-qty-dec').forEach((btn) => {
      btn.addEventListener('click', () => {
        const taskId = btn.dataset.taskId;
        const inp = host.querySelector(`.plan-task-qty[data-task-id="${CSS.escape(taskId)}"]`);
        if (!inp || inp.disabled) return;
        inp.value = String(Math.max(1, (parseInt(inp.value, 10) || 1) - 1));
        updateLiveSummary();
      });
    });

    host.querySelectorAll('.plan-qty-inc').forEach((btn) => {
      btn.addEventListener('click', () => {
        const taskId = btn.dataset.taskId;
        const inp = host.querySelector(`.plan-task-qty[data-task-id="${CSS.escape(taskId)}"]`);
        if (!inp || inp.disabled) return;
        inp.value = String(Math.min(999, (parseInt(inp.value, 10) || 1) + 1));
        updateLiveSummary();
      });
    });

    host.querySelector('#btn-plan-select-routine')?.addEventListener('click', () => {
      host.querySelectorAll('.plan-task-cb').forEach((cb) => {
        if (cb.dataset.category === 'Rutin') {
          cb.checked = true;
        }
      });
      updateLiveSummary();
    });

    host.querySelector('#btn-plan-clear-all')?.addEventListener('click', () => {
      host.querySelectorAll('.plan-task-cb').forEach((cb) => {
        cb.checked = false;
      });
      updateLiveSummary();
    });

    host.querySelector('#daily-plan-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const items = activeTasks.map((t) => {
        const cb = host.querySelector(`.plan-task-cb[data-task-id="${CSS.escape(t.taskId)}"]`);
        const qtyInp = host.querySelector(`.plan-task-qty[data-task-id="${CSS.escape(t.taskId)}"]`);
        return {
          taskId: t.taskId,
          title: t.title,
          unitLabel: t.unitLabel,
          category: t.category,
          checked: Boolean(cb?.checked),
          plannedQty: Math.max(1, parseInt(qtyInp?.value, 10) || t.defaultQty || 1)
        };
      });

      const checkedCount = items.filter((it) => it.checked).length;
      if (checkedCount === 0) {
        onToast('Centang minimal 1 kegiatan rutin untuk disimpan.', 'warning');
        return;
      }

      const note = host.querySelector('#plan-note-input')?.value.trim() || '';
      const btn = host.querySelector('#btn-save-daily-plan');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Menyimpan...';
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
            note
          },
          currentUser
        );
        existingPlansByShift[activeShift.code] = saved;
        await recordAuditLog(
          {
            action: 'SAVE_DAILY_ACTIVITY_PLAN',
            targetType: 'daily_activity_plans',
            targetId: saved.planId,
            detail: `Perencanaan kegiatan ${roleLabel} shift ${activeShift.label}: ${saved.totalTasks} kegiatan (total Qty ${saved.totalQty})`
          },
          currentUser
        );
        onPlanSaved(activeShift.code, saved);
        onToast(
          `Perencanaan kegiatan shift ${activeShift.label} (${saved.totalTasks} kegiatan) berhasil disimpan.`,
          'success'
        );
        render();
      } catch (err) {
        onToast(err?.message || 'Gagal menyimpan perencanaan kegiatan.', 'error');
        if (btn) {
          btn.disabled = false;
          btn.textContent = existingPlan ? 'Perbarui Perencanaan Kegiatan' : 'Simpan Perencanaan Kegiatan';
        }
      }
    });
  }

  render();
}
