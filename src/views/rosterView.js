import {
  DEFAULT_ROLE_SHIFT_LIST,
  DEFAULT_SHIFT_SCHEDULES,
  computeShiftDurations,
  formatHoursID,
  getCurrentShiftForTime,
  getRoleShiftSchedules,
  getShiftsForRole,
  recordAuditLog
} from '../services/adminService.js';
import {
  canAccessAdminPanel,
  canManageRoster,
  canViewAllSupervisors,
  userHasAnyRole
} from '../services/authService.js';
import { attendanceConfirmationDialog, confirmDialog } from '../utils/dialog.js';
import {
  getDailyActivityPlansForUserDate,
  getRoleTasks
} from '../services/activityService.js';
import { renderDailyActivityPlanCard } from './dailyPlanView.js';
import { ROSTER_ROLES } from '../services/roleService.js';
import {
  deleteRosterDate,
  getMonthlyRosters,
  getRosterByDate,
  getUserScheduledShifts,
  getUserShiftConfirmation,
  getYearlyRosters,
  normalizeShiftSlots,
  saveRosterAttendanceConfirmation,
  saveRosterDate,
  saveShiftRoomAssignments
} from '../services/rosterService.js';
import { copyToClipboard } from '../utils/exporters.js';
import {
  MONTH_NAMES_ID,
  escapeHtml,
  formatDateID,
  getMonthNameID,
  getTodayISO
} from '../utils/format.js';

const DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function getDaysInMonth(year, month) {
  const count = new Date(year, month, 0).getDate();
  const days = [];
  for (let d = 1; d <= count; d += 1) {
    const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dt = new Date(year, month - 1, d);
    const dow = dt.getDay();
    days.push({
      iso,
      day: d,
      dayName: DAY_NAMES_ID[dow],
      isWeekend: dow === 0 || dow === 6
    });
  }
  return days;
}

function renderConfirmationBadge(conf, { showPending = false } = {}) {
  if (conf?.status === 'confirmed') {
    const timeStr = conf.confirmedAt
      ? new Date(conf.confirmedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : '';
    return `<span class="inline-flex items-center rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-semibold" title="Terkonfirmasi hadir${timeStr ? ` pukul ${timeStr}` : ''}">✓ Hadir${timeStr ? ` (${escapeHtml(timeStr)})` : ''}</span>`;
  }
  if (conf?.status === 'declined') {
    const reasonText = conf.reason ? ` — ${conf.reason}` : '';
    return `<span class="inline-flex items-center rounded-full bg-rose-100 text-rose-800 px-2 py-0.5 text-[10px] font-semibold" title="Tidak hadir${escapeHtml(reasonText)}">✗ Tidak Hadir</span>`;
  }
  if (showPending) {
    return `<span class="inline-flex items-center rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-semibold">Belum Konfirmasi</span>`;
  }
  return '';
}

function getShiftBadgeClass(code, idx = 0) {
  if (code === 'P') return 'badge-green';
  if (code === 'S') return 'badge-yellow';
  if (code === 'M') return 'badge-slate';
  const palette = ['badge-green', 'badge-yellow', 'badge-slate'];
  return palette[idx % palette.length];
}

function downloadRosterCsv(days, rosterMap, year, month, resolveSlotNames, roleMeta, activeShifts) {
  const rows = [
    [`ROSTER JAGA ${roleMeta.label.toUpperCase()} — ${getMonthNameID(month).toUpperCase()} ${year}`],
    [],
    ['Tanggal', 'Hari', ...activeShifts.map((s) => s.label), 'Catatan']
  ];
  for (const d of days) {
    const r = rosterMap[d.iso];
    rows.push([
      d.iso,
      d.dayName,
      ...activeShifts.map((s) => resolveSlotNames(r?.shifts?.[s.code]).join(', ') || '-'),
      r?.note || ''
    ]);
  }
  const csvEscape = (v) => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `roster-jaga-${roleMeta.roleId}_${year}-${String(month).padStart(2, '0')}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function renderRosterView(container, state, callbacks) {
  const { currentUser, users = [], units = [] } = state;
  const canEdit = canManageRoster(currentUser);
  const isPersonalRosterOnly =
    !canEdit && !canViewAllSupervisors(currentUser) && currentUser.role !== 'supervisor';
  const activeUnits = units.filter((u) => u.active !== false);
  const unitNamesMap = Object.fromEntries(activeUnits.map((u) => [u.unitId, u.name]));

  const userNameByUid = Object.fromEntries(
    users.map((u) => [u.uid, u.displayName || u.username || ''])
  );
  const resolveSlotNames = (rawSlot) =>
    normalizeShiftSlots(rawSlot)
      .map((s) => userNameByUid[s.uid] || s.name || '')
      .filter(Boolean);

  function getRoleMeta(roleId) {
    return (
      ROSTER_ROLES.find((r) => r.roleId === roleId) || {
        roleId,
        label: roleId,
        shortLabel: roleId
      }
    );
  }

  function getUsersForRole(roleId) {
    return users
      .filter((u) => userHasAnyRole(u, [roleId]))
      .map((u) => ({
        uid: u.uid,
        name: u.displayName || u.username || u.uid
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }

  const defaultRoleId = (() => {
    if (isPersonalRosterOnly) return currentUser.role;
    if (canEdit || canViewAllSupervisors(currentUser)) return 'supervisor';
    const matched = ROSTER_ROLES.find((r) => userHasAnyRole(currentUser, [r.roleId]));
    return matched ? matched.roleId : 'supervisor';
  })();

  const todayISO = getTodayISO();
  const [initY, initM] = todayISO.split('-').map(Number);

  // ==================== MODE KHUSUS MY ROSTER (ASPER, CLEANER, PORTER, DLL.) ====================
  if (isPersonalRosterOnly) {
    const myRoleMeta = getRoleMeta(currentUser.role);
    const myState = {
      year: initY,
      month: initM,
      onlyScheduled: false
    };
    const years = [initY - 1, initY, initY + 1, initY + 2];
    let myRosterMap = {};
    let myShiftsCfg = DEFAULT_ROLE_SHIFT_LIST;
    let myRoleTasks = [];
    let myTodayPlansByShift = {};

    async function loadMyRoster() {
      const bodyHost = container.querySelector('#my-roster-body');
      if (!bodyHost) return;
      bodyHost.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat jadwal My Roster Anda...</div>`;
      try {
        const [allScheds, monthMap, roleTasks, todayPlans] = await Promise.all([
          getRoleShiftSchedules(),
          getMonthlyRosters(myState.year, myState.month, currentUser.role),
          getRoleTasks(currentUser.role).catch(() => []),
          getDailyActivityPlansForUserDate({
            date: todayISO,
            roleId: currentUser.role,
            uid: currentUser.uid
          }).catch(() => ({}))
        ]);
        myShiftsCfg = getShiftsForRole(currentUser.role, allScheds);
        myRosterMap = monthMap || {};
        myRoleTasks = roleTasks || [];
        myTodayPlansByShift = todayPlans || {};
        renderMyRosterBody(bodyHost);
      } catch (err) {
        bodyHost.innerHTML = `<div class="card p-6 text-sm text-rose-700">${escapeHtml(err?.message || 'Gagal memuat My Roster.')}</div>`;
      }
    }

    function renderMyRosterBody(bodyHost) {
      const days = getDaysInMonth(myState.year, myState.month);
      let totalScheduledDays = 0;
      let totalShifts = 0;
      let totalGrossHours = 0;
      let totalEffectiveHours = 0;

      const dayRows = days.map((d) => {
        const docData = myRosterMap[d.iso];
        const matchedShifts = [];

        // Cek seluruh shift pada tanggal ini; jika ada 2+ shift di hari yang sama, semuanya ditampilkan
        for (let i = 0; i < myShiftsCfg.length; i += 1) {
          const sh = myShiftsCfg[i];
          const slots = normalizeShiftSlots(docData?.shifts?.[sh.code]);
          if (slots.some((s) => s.uid === currentUser.uid)) {
            const dur = computeShiftDurations(sh);
            const confirmation = getUserShiftConfirmation(docData, sh.code, currentUser.uid);
            matchedShifts.push({ ...sh, idx: i, dur, confirmation });
          }
        }

        // Tangkap juga shift kustom jika ada di docData.shifts tapi tidak ada di myShiftsCfg
        if (docData?.shifts && typeof docData.shifts === 'object') {
          const knownCodes = new Set(myShiftsCfg.map((s) => s.code));
          for (const [code, rawSlot] of Object.entries(docData.shifts)) {
            if (knownCodes.has(code)) continue;
            const slots = normalizeShiftSlots(rawSlot);
            if (slots.some((s) => s.uid === currentUser.uid)) {
              const fallbackShift = { code, label: `Shift ${code}`, start: '-', end: '-', breakMinutes: 0 };
              const confirmation = getUserShiftConfirmation(docData, code, currentUser.uid);
              matchedShifts.push({
                ...fallbackShift,
                idx: matchedShifts.length,
                dur: { grossHours: 0, effectiveHours: 0 },
                confirmation
              });
            }
          }
        }

        if (matchedShifts.length > 0) {
          totalScheduledDays += 1;
          totalShifts += matchedShifts.length;
          for (const ms of matchedShifts) {
            totalGrossHours += ms.dur.grossHours || 0;
            totalEffectiveHours += ms.dur.effectiveHours || 0;
          }
        }

        return {
          ...d,
          shifts: matchedShifts,
          note: docData?.note || ''
        };
      });

      const todayRow = dayRows.find((r) => r.iso === todayISO);
      const visibleRows = myState.onlyScheduled
        ? dayRows.filter((r) => r.shifts.length > 0)
        : dayRows;

      bodyHost.innerHTML = `
        <div class="space-y-4">
          <!-- Info Jam Jaga Role -->
          <div class="card p-3 bg-slate-50 border-slate-200 text-xs flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700 no-print">
            <span class="font-bold text-slate-800">Jam Jaga ${escapeHtml(myRoleMeta.label)}:</span>
            ${myShiftsCfg
              .map((s) => {
                const dur = computeShiftDurations(s);
                return `<span><strong>${escapeHtml(s.label)}</strong> (${escapeHtml(s.start)}–${escapeHtml(s.end)}, efektif ${formatHoursID(dur.effectiveHours)})</span>`;
              })
              .join('')}
          </div>

          <!-- Ringkasan My Roster -->
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Hari Jaga</div>
              <div class="text-2xl font-bold text-teal-700 mt-1">${totalScheduledDays} hari</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Total Shift</div>
              <div class="text-2xl font-bold text-slate-800 mt-1">${totalShifts} shift</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
              <div class="text-2xl font-bold text-slate-800 mt-1">${formatHoursID(totalGrossHours)}</div>
            </div>
            <div class="card p-3.5">
              <div class="text-xs font-semibold uppercase text-slate-500">Jam Kerja Efektif</div>
              <div class="text-2xl font-bold text-emerald-700 mt-1">${formatHoursID(totalEffectiveHours)}</div>
            </div>
          </div>

          ${
            todayRow
              ? `
                <div class="card p-3.5 sm:p-4 border-2 ${todayRow.shifts.length > 0 ? 'border-teal-500 bg-teal-50/50' : 'border-slate-200 bg-slate-50/70'}">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div class="w-full">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="text-xs font-bold uppercase tracking-wide ${todayRow.shifts.length > 0 ? 'text-teal-800' : 'text-slate-500'}">
                          Jadwal Hari Ini — ${formatDateID(todayISO)} (${todayRow.dayName})
                        </div>
                        ${
                          todayRow.shifts.length >= 2
                            ? `<span class="badge-yellow font-bold">${todayRow.shifts.length} Shift Hari Ini</span>`
                            : ''
                        }
                      </div>
                      <div class="mt-2 flex flex-col sm:flex-row sm:flex-wrap gap-2">
                        ${
                          todayRow.shifts.length > 0
                            ? todayRow.shifts
                                .map(
                                  (sh) => `
                                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-white/95 border border-teal-200 p-3 sm:px-3 sm:py-2 w-full sm:w-auto">
                                      <div class="flex flex-wrap items-center gap-2">
                                        <span class="${getShiftBadgeClass(sh.code, sh.idx)} text-xs px-2.5 py-0.5">
                                          ${escapeHtml(sh.label)} (${escapeHtml(sh.start)}–${escapeHtml(sh.end)})
                                        </span>
                                        ${renderConfirmationBadge(sh.confirmation, { showPending: true })}
                                        ${
                                          sh.confirmation?.status === 'declined' && sh.confirmation?.reason
                                            ? `<span class="text-xs text-rose-700 italic">"${escapeHtml(sh.confirmation.reason)}"</span>`
                                            : ''
                                        }
                                      </div>
                                      <button
                                        type="button"
                                        class="btn-my-confirm-shift w-full sm:w-auto text-xs font-semibold px-3 py-2.5 sm:py-1.5 rounded-lg transition-colors touch-manipulation no-print ${
                                          sh.confirmation?.status === 'confirmed'
                                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                            : 'bg-teal-600 hover:bg-teal-700 text-white'
                                        }"
                                        data-shift-code="${escapeHtml(sh.code)}"
                                        data-shift-label="${escapeHtml(sh.label)}"
                                        data-shift-start="${escapeHtml(sh.start)}"
                                        data-shift-end="${escapeHtml(sh.end)}"
                                      >
                                        ${sh.confirmation?.status ? 'Ubah Konfirmasi' : 'Konfirmasi Kehadiran'}
                                      </button>
                                    </div>
                                  `
                                )
                                .join('')
                            : `<span class="text-sm font-medium text-slate-500">Tidak ada jadwal jaga hari ini (Libur).</span>`
                        }
                      </div>
                    </div>
                  </div>
                  ${
                    todayRow.shifts.length > 0 &&
                    !todayRow.shifts.some((s) => s.confirmation?.status === 'confirmed')
                      ? `<div class="mt-2.5 text-xs text-slate-600 bg-white/80 border border-slate-200 rounded-lg px-3 py-2">
                          Konfirmasi <strong>Hadir</strong> terlebih dahulu untuk membuka form <strong>Perencanaan Kegiatan Hari Ini</strong>.
                        </div>`
                      : ''
                  }
                </div>
                <div id="my-daily-plan-host"></div>
              `
              : ''
          }

          <!-- Tabel My Roster: Tanggal -> Shift -->
          <div class="card p-4 space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <div>
                <h2 class="text-base font-bold text-slate-800">
                  My Roster — ${getMonthNameID(myState.month)} ${myState.year}
                </h2>
                <p class="text-xs text-slate-500">
                  ${escapeHtml(currentUser.displayName || currentUser.username)} • Role: <span class="uppercase font-semibold">${escapeHtml(myRoleMeta.label)}</span>
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2 no-print">
                <label class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                  <input id="my-roster-only-scheduled" type="checkbox" class="rounded text-teal-600" ${myState.onlyScheduled ? 'checked' : ''} />
                  <span>Tampilkan hanya hari jaga</span>
                </label>
                <button type="button" id="btn-print-my-roster" class="btn-secondary text-xs px-3 py-1.5">
                  Cetak
                </button>
              </div>
            </div>

            ${
              visibleRows.length === 0
                ? `<div class="py-10 text-center text-sm text-slate-500">
                    Belum ada jadwal jaga untuk Anda pada ${getMonthNameID(myState.month)} ${myState.year}.
                  </div>`
                : `
                  <!-- Tampilan Card Mobile (tanpa horizontal scroll) -->
                  <div class="sm:hidden divide-y divide-slate-100 -mx-1">
                    ${visibleRows
                      .map((row) => {
                        const isToday = row.iso === todayISO;
                        const cardBg = isToday
                          ? 'bg-teal-50/80 border-l-4 border-teal-500'
                          : row.isWeekend
                            ? 'bg-slate-50/70'
                            : 'bg-white';
                        return `
                          <div class="px-2.5 py-3 ${cardBg} space-y-1.5">
                            <div class="flex items-center justify-between gap-2">
                              <div class="font-semibold text-sm text-slate-800 flex items-center gap-1.5">
                                <span>${formatDateID(row.iso)}</span>
                                ${isToday ? `<span class="badge-green text-[10px]">Hari Ini</span>` : ''}
                              </div>
                              <span class="text-xs ${row.isWeekend ? 'text-rose-600 font-semibold' : 'text-slate-400'}">${row.dayName}</span>
                            </div>
                            <div>
                              ${
                                row.shifts.length === 0
                                  ? `<span class="text-xs text-slate-400 italic">Libur / Tidak Terjadwal</span>`
                                  : `<div class="flex flex-col gap-1.5">
                                      ${row.shifts
                                        .map(
                                          (sh) => `
                                            <div class="flex flex-wrap items-center gap-1.5">
                                              <span class="${getShiftBadgeClass(sh.code, sh.idx)} font-semibold text-xs">
                                                ${escapeHtml(sh.label)}
                                              </span>
                                              <span class="text-xs text-slate-600 font-mono">
                                                ${escapeHtml(sh.start)}–${escapeHtml(sh.end)}
                                              </span>
                                              ${renderConfirmationBadge(sh.confirmation, { showPending: isToday })}
                                              ${
                                                sh.confirmation?.status === 'declined' && sh.confirmation?.reason
                                                  ? `<span class="text-[11px] text-rose-700 italic w-full">Alasan: ${escapeHtml(sh.confirmation.reason)}</span>`
                                                  : ''
                                              }
                                            </div>
                                          `
                                        )
                                        .join('')}
                                    </div>`
                              }
                            </div>
                            ${row.note ? `<div class="text-xs text-slate-500">Catatan: ${escapeHtml(row.note)}</div>` : ''}
                          </div>
                        `;
                      })
                      .join('')}
                  </div>

                  <!-- Tampilan Tabel Desktop -->
                  <div class="hidden sm:block overflow-x-auto">
                    <table class="w-full text-xs sm:text-sm">
                      <thead>
                        <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                          <th class="py-2.5 px-3 text-left w-48">Tanggal</th>
                          <th class="py-2.5 px-3 text-left">Shift Jaga</th>
                          <th class="py-2.5 px-3 text-left">Catatan</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-slate-100">
                        ${visibleRows
                          .map((row) => {
                            const isToday = row.iso === todayISO;
                            const rowBg = isToday
                              ? 'bg-teal-50/80'
                              : row.isWeekend
                                ? 'bg-slate-50/70'
                                : 'bg-white';
                            return `
                              <tr class="${rowBg} hover:bg-slate-50">
                                <td class="py-2.5 px-3 align-top whitespace-nowrap">
                                  <div class="font-semibold text-slate-800 flex items-center gap-1.5">
                                    <span>${formatDateID(row.iso)}</span>
                                    ${isToday ? `<span class="badge-green text-[10px]">Hari Ini</span>` : ''}
                                  </div>
                                  <div class="text-[11px] ${row.isWeekend ? 'text-rose-600 font-medium' : 'text-slate-400'}">
                                    ${row.dayName}
                                  </div>
                                </td>
                                <td class="py-2.5 px-3 align-top">
                                  ${
                                    row.shifts.length === 0
                                      ? `<span class="text-xs text-slate-400 italic">Libur / Tidak Terjadwal</span>`
                                      : `<div class="flex flex-col gap-1.5">
                                          ${row.shifts
                                            .map(
                                              (sh) => `
                                                <div class="inline-flex flex-wrap items-center gap-2">
                                                  <span class="${getShiftBadgeClass(sh.code, sh.idx)} font-semibold">
                                                    ${escapeHtml(sh.label)}
                                                  </span>
                                                  <span class="text-xs text-slate-600 font-mono">
                                                    ${escapeHtml(sh.start)} – ${escapeHtml(sh.end)}
                                                  </span>
                                                  ${renderConfirmationBadge(sh.confirmation, { showPending: isToday })}
                                                  ${
                                                    sh.confirmation?.status === 'declined' && sh.confirmation?.reason
                                                      ? `<span class="text-[11px] text-rose-700 italic">Alasan: ${escapeHtml(sh.confirmation.reason)}</span>`
                                                      : ''
                                                  }
                                                </div>
                                              `
                                            )
                                            .join('')}
                                          ${
                                            row.shifts.length >= 2
                                              ? `<span class="text-[10px] font-bold text-amber-700 uppercase tracking-wide">${row.shifts.length} Shift pada hari ini</span>`
                                              : ''
                                          }
                                        </div>`
                                  }
                                </td>
                                <td class="py-2.5 px-3 align-top text-xs text-slate-600">
                                  ${row.note ? escapeHtml(row.note) : '<span class="text-slate-300">-</span>'}
                                </td>
                              </tr>
                            `;
                          })
                          .join('')}
                      </tbody>
                    </table>
                  </div>`
            }
          </div>
        </div>
      `;

      const planHost = bodyHost.querySelector('#my-daily-plan-host');
      if (planHost && todayRow) {
        const confirmedTodayShifts = todayRow.shifts.filter(
          (s) => s.confirmation?.status === 'confirmed'
        );
        if (currentUser.role === 'cleaner') {
          const defaultShiftCode = confirmedTodayShifts[0]?.code || todayRow.shifts[0]?.code || 'P';
          const shortcutWrap = document.createElement('div');
          shortcutWrap.className = 'card p-3.5 sm:p-4 border-2 border-teal-500 bg-teal-50/30 space-y-2.5 mb-3 no-print';
          shortcutWrap.innerHTML = `
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="badge-green text-[11px]">Input Laporan Cleaner</span>
                  <span class="text-xs text-slate-600">${escapeHtml(formatDateID(todayISO))}</span>
                </div>
                <h3 class="text-sm sm:text-base font-bold text-slate-800 mt-1">
                  Checklist Kebersihan per Zona &amp; Lapor Kerusakan Fasilitas
                </h3>
                <p class="text-xs text-slate-600 mt-0.5">
                  Cek kondisi lantai, dinding, langit-langit, dan aroma per sub-ruangan tugas Anda atau laporkan kerusakan fasilitas.
                </p>
              </div>
              <div class="flex flex-col sm:flex-row gap-2 shrink-0">
                <button type="button" id="btn-roster-open-cleaner-check" class="btn-primary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold">
                  ✓ Isi Checklist Kebersihan
                </button>
                <button type="button" id="btn-roster-open-cleaner-issue" class="btn-secondary touch-manipulation w-full sm:w-auto py-2.5 sm:py-2 px-4 text-xs font-semibold text-rose-700 border-rose-300">
                  🔧 Lapor Kerusakan
                </button>
              </div>
            </div>
          `;
          planHost.parentNode?.insertBefore(shortcutWrap, planHost);
          shortcutWrap.querySelector('#btn-roster-open-cleaner-check')?.addEventListener('click', () => {
            state.cleanerDraftContext = { mode: 'checklist', date: todayISO, shiftCode: defaultShiftCode };
            callbacks.onNavigate('cleaner_form');
          });
          shortcutWrap.querySelector('#btn-roster-open-cleaner-issue')?.addEventListener('click', () => {
            state.cleanerDraftContext = { mode: 'issue', date: todayISO, shiftCode: defaultShiftCode };
            callbacks.onNavigate('cleaner_form');
          });
        }
        renderDailyActivityPlanCard({
          host: planHost,
          currentUser,
          roleId: currentUser.role,
          roleLabel: myRoleMeta.label,
          dateISO: todayISO,
          confirmedShifts: confirmedTodayShifts,
          roleTasks: myRoleTasks,
          existingPlansByShift: myTodayPlansByShift,
          onPlanSaved: (shiftCode, savedPlan) => {
            myTodayPlansByShift[shiftCode] = savedPlan;
          },
          onToast: callbacks.onToast
        });
      }

      bodyHost.querySelector('#my-roster-only-scheduled')?.addEventListener('change', (e) => {
        myState.onlyScheduled = e.target.checked;
        renderMyRosterBody(bodyHost);
      });
      bodyHost.querySelector('#btn-print-my-roster')?.addEventListener('click', () => window.print());
      bodyHost.querySelectorAll('.btn-my-confirm-shift').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const shiftCode = btn.dataset.shiftCode;
          const shiftLabel = btn.dataset.shiftLabel || shiftCode;
          const startTime = btn.dataset.shiftStart || '-';
          const endTime = btn.dataset.shiftEnd || '-';
          const result = await attendanceConfirmationDialog({
            dateLabel: formatDateID(todayISO),
            roleLabel: myRoleMeta.label,
            shiftLabel,
            startTime,
            endTime
          });
          if (result.action !== 'confirmed' && result.action !== 'declined') return;
          try {
            const updated = await saveRosterAttendanceConfirmation(
              {
                date: todayISO,
                roleId: currentUser.role,
                shiftCode,
                status: result.action,
                reason: result.reason || ''
              },
              currentUser
            );
            myRosterMap[todayISO] = updated;
            await recordAuditLog(
              {
                action: result.action === 'confirmed' ? 'roster_confirm_attend' : 'roster_confirm_decline',
                targetType: 'shift_roster',
                targetId: `${currentUser.role}__${todayISO}__${shiftCode}`,
                detail:
                  result.action === 'confirmed'
                    ? `Konfirmasi hadir ${myRoleMeta.label} shift ${shiftLabel} (${startTime}–${endTime})`
                    : `Konfirmasi tidak hadir ${myRoleMeta.label} shift ${shiftLabel}${result.reason ? ` — Alasan: ${result.reason}` : ''}`
              },
              currentUser
            );
            callbacks.onToast(
              result.action === 'confirmed'
                ? `Kehadiran shift ${shiftLabel} berhasil dikonfirmasi.`
                : `Status tidak hadir shift ${shiftLabel} telah dicatat.`,
              result.action === 'confirmed' ? 'success' : 'warning'
            );
            renderMyRosterBody(bodyHost);
          } catch (err) {
            callbacks.onToast(err?.message || 'Gagal menyimpan konfirmasi kehadiran.', 'error');
          }
        });
      });
    }

    container.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 flex flex-wrap items-end justify-between gap-3 no-print">
          <div>
            <h1 class="text-base sm:text-lg font-bold text-slate-800">My Roster (${escapeHtml(myRoleMeta.label)})</h1>
            <p class="text-xs text-slate-500">Jadwal jaga pribadi Anda berdasarkan tanggal dan shift.</p>
          </div>
          <div class="flex flex-wrap items-end gap-2">
            <div>
              <label class="label-field">Bulan</label>
              <select id="my-roster-month" class="input-field w-36">
                ${MONTH_NAMES_ID.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === myState.month ? 'selected' : ''}>${name}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="label-field">Tahun</label>
              <select id="my-roster-year" class="input-field w-28">
                ${years.map((y) => `<option value="${y}" ${y === myState.year ? 'selected' : ''}>${y}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>
        <div id="my-roster-body"></div>
      </div>
    `;

    container.querySelector('#my-roster-month')?.addEventListener('change', (e) => {
      myState.month = Number(e.target.value);
      loadMyRoster();
    });
    container.querySelector('#my-roster-year')?.addEventListener('change', (e) => {
      myState.year = Number(e.target.value);
      loadMyRoster();
    });

    loadMyRoster();
    return;
  }

  const initialRoleUsers = getUsersForRole(defaultRoleId);
  const viewState = {
    rosterRole: defaultRoleId,
    mode: 'by-date', // 'by-date' | 'by-sdm' | 'work-hours'
    hoursPeriod: 'monthly', // 'monthly' | 'yearly'
    year: initY,
    month: initM,
    editDate: todayISO,
    dutyDate: todayISO,
    dutyShift: '',
    selectedUid: initialRoleUsers.some((s) => s.uid === currentUser.uid)
      ? currentUser.uid
      : initialRoleUsers[0]?.uid || '',
    hoursFilterUid: canViewAllSupervisors(currentUser) ? 'ALL' : currentUser.uid
  };

  let rosterMap = {};
  let yearlyRosterMap = {};
  let dutyRosterDoc = null;
  let roleShiftSchedules = {};
  let activeShifts = DEFAULT_ROLE_SHIFT_LIST;

  function getLegacySupervisorScheduleMap() {
    const supShifts = getShiftsForRole('supervisor', roleShiftSchedules);
    const map = { ...DEFAULT_SHIFT_SCHEDULES };
    for (const s of supShifts) {
      map[s.code] = s;
    }
    return map;
  }

  function renderRoleTabs() {
    const tabsHost = container.querySelector('#roster-role-tabs');
    if (!tabsHost) return;
    tabsHost.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Kategori Role Roster">
          ${ROSTER_ROLES.map((r) => {
            const isActive = r.roleId === viewState.rosterRole;
            const staffCount = getUsersForRole(r.roleId).length;
            return `
              <button
                type="button"
                role="tab"
                aria-selected="${isActive ? 'true' : 'false'}"
                data-roster-role="${escapeHtml(r.roleId)}"
                class="roster-role-tab rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-teal-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }"
              >
                Roster ${escapeHtml(r.label)}
                <span class="ml-1 text-[10px] ${isActive ? 'text-teal-100' : 'text-slate-400'}">(${staffCount})</span>
              </button>
            `;
          }).join('')}
        </div>
      </div>
    `;

    tabsHost.querySelectorAll('.roster-role-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextRole = btn.dataset.rosterRole;
        if (!nextRole || nextRole === viewState.rosterRole) return;
        viewState.rosterRole = nextRole;
        const nextUsers = getUsersForRole(nextRole);
        viewState.selectedUid = nextUsers.some((s) => s.uid === currentUser.uid)
          ? currentUser.uid
          : nextUsers[0]?.uid || '';
        viewState.hoursFilterUid = canViewAllSupervisors(currentUser) ? 'ALL' : currentUser.uid;
        renderRoleTabs();
        loadMonthAndRender();
      });
    });
  }

  function renderShiftScheduleStrip() {
    const strip = container.querySelector('#shift-schedule-strip');
    if (!strip) return;
    const roleMeta = getRoleMeta(viewState.rosterRole);
    strip.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
          <span class="font-bold text-slate-800">Jam Jaga ${escapeHtml(roleMeta.label)}:</span>
          ${activeShifts
            .map((s) => {
              const d = computeShiftDurations(s);
              return `<span><strong>${escapeHtml(s.label)}</strong> ${escapeHtml(s.start)}–${escapeHtml(s.end)} <span class="text-teal-700">(Kerja ${formatHoursID(d.grossHours)} | Efektif ${formatHoursID(d.effectiveHours)})</span></span>`;
            })
            .join('')}
        </div>
        ${
          canAccessAdminPanel(currentUser)
            ? `<button type="button" id="btn-edit-shift-hours" class="text-teal-700 font-semibold hover:underline shrink-0">Atur Shift ${escapeHtml(roleMeta.label)} →</button>`
            : ''
        }
      </div>
    `;
    strip.querySelector('#btn-edit-shift-hours')?.addEventListener('click', () => {
      callbacks.onNavigate('admin_data', { subTab: 'shifts', roleId: viewState.rosterRole });
    });
  }

  async function renderMyDutyCard() {
    const dutyHost = container.querySelector('#my-duty-assignment-host');
    if (!dutyHost) return;

    // Checklist Penugasan Ruangan khusus untuk Roster Supervisor
    if (viewState.rosterRole !== 'supervisor') {
      dutyHost.innerHTML = '';
      return;
    }

    try {
      dutyRosterDoc =
        rosterMap[viewState.dutyDate] || (await getRosterByDate(viewState.dutyDate, 'supervisor'));
    } catch {
      dutyRosterDoc = null;
    }

    const supShiftCodes = activeShifts.map((s) => s.code);
    const myShifts = getUserScheduledShifts(dutyRosterDoc, currentUser.uid, supShiftCodes);
    if (myShifts.length === 0) {
      dutyHost.innerHTML = `
        <div class="card p-3.5 bg-slate-50 border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div>
            <strong>Penugasan Supervisi Ruangan (${formatDateID(viewState.dutyDate)}):</strong>
            Anda tidak terjadwal jaga supervisor pada tanggal ini.
          </div>
          <input id="duty-date-picker" type="date" class="input-field w-40 py-1.5 text-xs" value="${escapeHtml(viewState.dutyDate)}" />
        </div>
      `;
      dutyHost.querySelector('#duty-date-picker')?.addEventListener('change', (e) => {
        if (!e.target.value) return;
        viewState.dutyDate = e.target.value;
        viewState.dutyShift = '';
        renderMyDutyCard();
      });
      return;
    }

    if (!myShifts.includes(viewState.dutyShift)) {
      const cur = getCurrentShiftForTime(getLegacySupervisorScheduleMap());
      viewState.dutyShift = myShifts.includes(cur.shiftCode) ? cur.shiftCode : myShifts[0];
    }

    const shiftLabelMap = Object.fromEntries(activeShifts.map((s) => [s.code, s.label]));
    const shiftDefMap = Object.fromEntries(activeShifts.map((s) => [s.code, s]));
    const activeShiftDef = shiftDefMap[viewState.dutyShift] || {
      code: viewState.dutyShift,
      label: shiftLabelMap[viewState.dutyShift] || viewState.dutyShift,
      start: '-',
      end: '-'
    };
    const myConfirmation = getUserShiftConfirmation(dutyRosterDoc, viewState.dutyShift, currentUser.uid);
    const shiftAssignments = dutyRosterDoc?.assignments?.[viewState.dutyShift] || {};
    const myClaimedCount = Object.values(shiftAssignments).filter(
      (o) => o?.uid === currentUser.uid
    ).length;
    const totalClaimedCount = Object.keys(shiftAssignments).length;

    dutyHost.innerHTML = `
      <div class="card p-4 border-2 border-teal-500 bg-teal-50/40 space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 border-b border-teal-200 pb-2.5">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="badge-green">Anda Terjadwal Jaga</span>
              ${renderConfirmationBadge(myConfirmation, { showPending: viewState.dutyDate === todayISO })}
              <h3 class="text-sm font-bold text-teal-900">Checklist Penugasan Ruangan Supervisi</h3>
            </div>
            <p class="text-xs text-slate-600 mt-1">
              Centang ruangan yang akan Anda supervisi pada shift ini. <strong>1 ruangan hanya dapat dipilih oleh 1 supervisor.</strong>
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input id="duty-date-picker" type="date" class="input-field w-36 py-1.5 text-xs" value="${escapeHtml(viewState.dutyDate)}" />
            <select id="duty-shift-picker" class="input-field w-36 py-1.5 text-xs font-semibold">
              ${myShifts
                .map(
                  (code) =>
                    `<option value="${escapeHtml(code)}" ${code === viewState.dutyShift ? 'selected' : ''}>${escapeHtml(shiftLabelMap[code] || code)}</option>`
                )
                .join('')}
            </select>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="text-slate-700">
            Dipilih oleh Anda: <strong id="my-claim-count" class="text-teal-800">${myClaimedCount}</strong> ruangan • Total terbagi: <strong>${totalClaimedCount}/${activeUnits.length}</strong> ruangan
          </span>
          <span class="text-slate-500">Shift ${escapeHtml(shiftLabelMap[viewState.dutyShift] || viewState.dutyShift)} — ${formatDateID(viewState.dutyDate)}</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          ${activeUnits
            .map((u) => {
              const owner = shiftAssignments[u.unitId];
              const isMine = owner?.uid === currentUser.uid;
              const isTakenByOther = Boolean(owner?.uid && owner.uid !== currentUser.uid);
              const cardStyle = isMine
                ? 'border-teal-500 bg-teal-50'
                : isTakenByOther
                  ? 'border-slate-200 bg-slate-100 opacity-75 cursor-not-allowed'
                  : 'border-slate-200 bg-white hover:border-teal-400 cursor-pointer';
              return `
                <label class="flex items-start gap-2.5 rounded-xl border p-2.5 transition-colors touch-manipulation ${cardStyle}">
                  <input
                    type="checkbox"
                    class="duty-unit-cb mt-0.5 rounded text-teal-600 w-4 h-4 shrink-0"
                    value="${escapeHtml(u.unitId)}"
                    ${isMine ? 'checked' : ''}
                    ${isTakenByOther ? 'disabled' : ''}
                  />
                  <div class="min-w-0 flex-1">
                    <div class="text-xs sm:text-sm font-semibold text-slate-800 truncate">${escapeHtml(u.name)}</div>
                    <div class="text-[11px] ${isMine ? 'text-teal-700 font-medium' : isTakenByOther ? 'text-rose-700 font-medium' : 'text-slate-400'}">
                      ${
                        isMine
                          ? 'Dipilih oleh Anda'
                          : isTakenByOther
                            ? `Diambil oleh: ${escapeHtml(owner.name || 'Supervisor lain')}`
                            : 'Tersedia'
                      }
                    </div>
                  </div>
                </label>
              `;
            })
            .join('')}
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button type="button" id="btn-duty-confirm-attendance" class="btn-secondary text-xs">
            ${myConfirmation?.status ? 'Ubah Konfirmasi Kehadiran' : 'Konfirmasi Kehadiran'}
          </button>
          <button type="button" id="btn-refresh-duty" class="btn-secondary text-xs">Muat Ulang Status</button>
          <button type="button" id="btn-save-duty" class="btn-primary text-xs sm:text-sm px-5">Simpan Penugasan Ruangan</button>
        </div>
      </div>
      <div id="sup-daily-plan-host" class="mt-3"></div>
    `;

    if (myConfirmation?.status === 'confirmed') {
      const supPlanHost = dutyHost.querySelector('#sup-daily-plan-host');
      Promise.all([
        getRoleTasks('supervisor').catch(() => []),
        getDailyActivityPlansForUserDate({
          date: viewState.dutyDate,
          roleId: 'supervisor',
          uid: currentUser.uid
        }).catch(() => ({}))
      ]).then(([supTasks, supPlans]) => {
        if (!supPlanHost) return;
        renderDailyActivityPlanCard({
          host: supPlanHost,
          currentUser,
          roleId: 'supervisor',
          roleLabel: 'Supervisor',
          dateISO: viewState.dutyDate,
          confirmedShifts: [activeShiftDef],
          roleTasks: supTasks,
          existingPlansByShift: supPlans,
          onToast: callbacks.onToast
        });
      });
    }

    dutyHost.querySelector('#duty-date-picker')?.addEventListener('change', (e) => {
      if (!e.target.value) return;
      viewState.dutyDate = e.target.value;
      viewState.dutyShift = '';
      renderMyDutyCard();
    });

    dutyHost.querySelector('#duty-shift-picker')?.addEventListener('change', (e) => {
      viewState.dutyShift = e.target.value;
      renderMyDutyCard();
    });

    dutyHost.querySelectorAll('.duty-unit-cb').forEach((cb) => {
      cb.addEventListener('change', () => {
        const cnt = dutyHost.querySelectorAll('.duty-unit-cb:checked').length;
        const cntEl = dutyHost.querySelector('#my-claim-count');
        if (cntEl) cntEl.textContent = String(cnt);
      });
    });

    dutyHost.querySelector('#btn-duty-confirm-attendance')?.addEventListener('click', async () => {
      const result = await attendanceConfirmationDialog({
        dateLabel: formatDateID(viewState.dutyDate),
        roleLabel: 'Supervisor',
        shiftLabel: activeShiftDef.label,
        startTime: activeShiftDef.start,
        endTime: activeShiftDef.end
      });
      if (result.action !== 'confirmed' && result.action !== 'declined') return;
      try {
        const updated = await saveRosterAttendanceConfirmation(
          {
            date: viewState.dutyDate,
            roleId: 'supervisor',
            shiftCode: viewState.dutyShift,
            status: result.action,
            reason: result.reason || ''
          },
          currentUser
        );
        rosterMap[viewState.dutyDate] = updated;
        await recordAuditLog(
          {
            action: result.action === 'confirmed' ? 'roster_confirm_attend' : 'roster_confirm_decline',
            targetType: 'shift_roster',
            targetId: `supervisor__${viewState.dutyDate}__${viewState.dutyShift}`,
            detail:
              result.action === 'confirmed'
                ? `Konfirmasi hadir Supervisor shift ${activeShiftDef.label} (${activeShiftDef.start}–${activeShiftDef.end})`
                : `Konfirmasi tidak hadir Supervisor shift ${activeShiftDef.label}${result.reason ? ` — Alasan: ${result.reason}` : ''}`
          },
          currentUser
        );
        callbacks.onToast(
          result.action === 'confirmed'
            ? `Kehadiran shift ${activeShiftDef.label} berhasil dikonfirmasi.`
            : `Status tidak hadir shift ${activeShiftDef.label} telah dicatat.`,
          result.action === 'confirmed' ? 'success' : 'warning'
        );
        renderMyDutyCard();
        renderActiveMode();
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan konfirmasi kehadiran.', 'error');
      }
    });

    dutyHost.querySelector('#btn-refresh-duty')?.addEventListener('click', async () => {
      delete rosterMap[viewState.dutyDate];
      await renderMyDutyCard();
      callbacks.onToast('Status ruangan diperbarui.', 'success');
    });

    dutyHost.querySelector('#btn-save-duty')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const selectedUnitIds = Array.from(dutyHost.querySelectorAll('.duty-unit-cb:checked')).map(
        (el) => el.value
      );
      btn.disabled = true;
      btn.textContent = 'Menyimpan...';
      try {
        const updated = await saveShiftRoomAssignments(
          {
            date: viewState.dutyDate,
            shiftCode: viewState.dutyShift,
            selectedUnitIds,
            unitNamesMap
          },
          currentUser
        );
        rosterMap[viewState.dutyDate] = updated;
        await recordAuditLog(
          {
            action: 'CLAIM_SUPERVISION_ROOMS',
            target: `${viewState.dutyDate} (${viewState.dutyShift})`,
            detail: selectedUnitIds.map((id) => unitNamesMap[id] || id).join(', ') || 'Kosongkan'
          },
          currentUser
        );
        callbacks.onToast(
          `Penugasan ${selectedUnitIds.length} ruangan berhasil disimpan!`,
          'success'
        );
        await renderMyDutyCard();
        if (viewState.mode === 'by-date') {
          renderByDateMode(container.querySelector('#roster-body'));
        }
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan penugasan ruangan.', 'error');
        delete rosterMap[viewState.dutyDate];
        await renderMyDutyCard();
      }
    });
  }

  async function loadMonthAndRender() {
    const bodyEl = container.querySelector('#roster-body');
    if (!bodyEl) return;
    const roleMeta = getRoleMeta(viewState.rosterRole);
    bodyEl.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat jadwal Roster ${escapeHtml(roleMeta.label)}...</div>`;

    try {
      const [allRoleScheds, monthMap] = await Promise.all([
        getRoleShiftSchedules(),
        getMonthlyRosters(viewState.year, viewState.month, viewState.rosterRole)
      ]);
      roleShiftSchedules = allRoleScheds;
      activeShifts = getShiftsForRole(viewState.rosterRole, roleShiftSchedules);
      rosterMap = monthMap;
      if (viewState.mode === 'work-hours' && viewState.hoursPeriod === 'yearly') {
        yearlyRosterMap = await getYearlyRosters(viewState.year, viewState.rosterRole);
      }
    } catch (err) {
      bodyEl.innerHTML = `<div class="card p-6 text-sm text-rose-700 bg-rose-50">${escapeHtml(err?.message || 'Gagal memuat roster jaga.')}</div>`;
      return;
    }

    renderShiftScheduleStrip();
    await renderMyDutyCard();

    if (viewState.mode === 'by-date') {
      renderByDateMode(bodyEl);
    } else if (viewState.mode === 'by-sdm') {
      renderBySdmMode(bodyEl);
    } else {
      renderWorkHoursMode(bodyEl);
    }
  }

  function renderShiftMultiPicker(shiftDef, rawSlot, roleUsers, roleMeta) {
    const selectedUids = new Set(normalizeShiftSlots(rawSlot).map((s) => s.uid));
    return `
      <div class="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <span class="text-xs font-bold uppercase text-slate-700">${escapeHtml(shiftDef.label)}</span>
            <div class="text-[10px] text-slate-400">${escapeHtml(shiftDef.start)}–${escapeHtml(shiftDef.end)}</div>
          </div>
          <span class="badge-slate text-[10px] shrink-0" id="rst-count-${escapeHtml(shiftDef.code)}">${selectedUids.size} jaga</span>
        </div>
        <div class="max-h-40 overflow-y-auto space-y-1.5 pr-1">
          ${
            roleUsers.length === 0
              ? `<p class="text-xs text-slate-400">Belum ada user role ${escapeHtml(roleMeta.label)}.</p>`
              : roleUsers
                  .map(
                    (s) => `
                <label class="flex items-center gap-2 text-xs text-slate-700 cursor-pointer py-0.5 hover:text-teal-800">
                  <input
                    type="checkbox"
                    class="rst-shift-cb rounded text-teal-600"
                    data-shift="${escapeHtml(shiftDef.code)}"
                    value="${escapeHtml(s.uid)}"
                    ${selectedUids.has(s.uid) ? 'checked' : ''}
                  />
                  <span class="truncate">${escapeHtml(s.name)}</span>
                </label>
              `
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  function renderNamesBadges(rawSlot, shiftAssignments = null, shiftConfirmations = null, isToday = false) {
    const slots = normalizeShiftSlots(rawSlot);
    if (slots.length === 0) {
      return `<span class="text-slate-300">-</span>`;
    }
    const roomsByOwnerKey = {};
    if (shiftAssignments) {
      for (const [unitId, owner] of Object.entries(shiftAssignments)) {
        const keys = [owner?.uid, owner?.name].filter(Boolean);
        for (const k of keys) {
          if (!roomsByOwnerKey[k]) roomsByOwnerKey[k] = [];
          roomsByOwnerKey[k].push(unitNamesMap[unitId] || unitId);
        }
      }
    }
    return `
      <div class="flex flex-col gap-1.5">
        ${slots
          .map((slot) => {
            const displayName = userNameByUid[slot.uid] || slot.name || slot.uid;
            const rooms = roomsByOwnerKey[slot.uid] || roomsByOwnerKey[displayName] || [];
            const conf = shiftConfirmations?.[slot.uid] || null;
            const confBadge = renderConfirmationBadge(conf, { showPending: isToday });
            return `
              <div>
                <div class="flex flex-wrap items-center gap-1">
                  <span class="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-800">${escapeHtml(displayName)}</span>
                  ${confBadge}
                </div>
                ${
                  conf?.status === 'declined' && conf?.reason
                    ? `<div class="text-[10px] text-rose-700 italic mt-0.5 pl-0.5">Alasan: ${escapeHtml(conf.reason)}</div>`
                    : ''
                }
                ${
                  rooms.length > 0
                    ? `<div class="text-[10px] text-teal-700 mt-0.5 pl-0.5">${escapeHtml(rooms.join(', '))}</div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
    `;
  }

  function renderByDateMode(bodyEl) {
    const roleMeta = getRoleMeta(viewState.rosterRole);
    const roleUsers = getUsersForRole(viewState.rosterRole);
    const days = getDaysInMonth(viewState.year, viewState.month);
    const monthPrefix = `${viewState.year}-${String(viewState.month).padStart(2, '0')}`;
    if (!viewState.editDate.startsWith(monthPrefix)) {
      viewState.editDate = `${monthPrefix}-01`;
    }
    const editingDoc = rosterMap[viewState.editDate] || null;
    const isSupervisorRole = viewState.rosterRole === 'supervisor';
    const gridColsClass =
      activeShifts.length === 1
        ? 'grid-cols-1'
        : activeShifts.length === 2
          ? 'grid-cols-1 md:grid-cols-2'
          : 'grid-cols-1 md:grid-cols-3';

    bodyEl.innerHTML = `
      <div class="space-y-4">
        ${
          canEdit
            ? `
          <div class="card p-4 space-y-3 border-teal-200 bg-teal-50/30">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-teal-100 pb-2">
              <div>
                <h3 class="text-sm font-bold text-slate-800">Atur Roster Jaga ${escapeHtml(roleMeta.label)} Harian (Multi-Petugas per Shift)</h3>
                <p class="text-xs text-slate-500">Centang satu atau beberapa petugas <strong>${escapeHtml(roleMeta.label)}</strong> yang bertugas pada masing-masing shift.</p>
              </div>
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="badge-green">${formatDateID(viewState.editDate)}</span>
                ${(() => {
                  const hol = (state.holidays || []).find((h) => h.date === viewState.editDate);
                  return hol
                    ? `<span class="badge-red" title="Hari Libur">Libur: ${escapeHtml(hol.name)}</span>`
                    : '';
                })()}
              </div>
            </div>

            ${
              roleUsers.length === 0
                ? `<div class="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                    Belum ada pengguna dengan role <strong>${escapeHtml(roleMeta.label)}</strong> (<code>${escapeHtml(roleMeta.roleId)}</code>). Tambahkan atau tetapkan role tersebut ke akun user di menu <strong>Master Users → Users</strong> terlebih dahulu.
                  </div>`
                : ''
            }

            <form id="roster-date-form" class="space-y-3">
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label class="label-field">Tanggal Jaga</label>
                  <input id="rst-date" type="date" required class="input-field" value="${escapeHtml(viewState.editDate)}" />
                </div>
                <div>
                  <label class="label-field">Catatan (Opsional)</label>
                  <input id="rst-note" type="text" class="input-field" placeholder="Contoh: Tukar jaga / Libur nasional..." value="${escapeHtml(editingDoc?.note || '')}" />
                </div>
              </div>

              <div class="grid ${gridColsClass} gap-3">
                ${activeShifts
                  .map((sh) =>
                    renderShiftMultiPicker(sh, editingDoc?.shifts?.[sh.code], roleUsers, roleMeta)
                  )
                  .join('')}
              </div>

              <div class="flex flex-wrap gap-2 justify-end">
                ${
                  editingDoc
                    ? `<button type="button" id="rst-delete" class="btn-danger text-xs sm:text-sm px-4">Hapus Jadwal Tanggal Ini</button>`
                    : ''
                }
                <button type="submit" class="btn-primary text-xs sm:text-sm px-5">Simpan Jadwal ${escapeHtml(roleMeta.label)}</button>
              </div>
            </form>
          </div>
        `
            : ''
        }

        <!-- Tabel Bulanan Berdasarkan Tanggal Jaga -->
        <div class="card p-4 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-800">Jadwal Jaga ${escapeHtml(roleMeta.label)} — ${getMonthNameID(viewState.month)} ${viewState.year}</h3>
            <div class="flex flex-wrap gap-2">
              <button type="button" id="btn-roster-wa" class="btn-secondary text-xs">Salin Roster WA</button>
              <button type="button" id="btn-roster-csv" class="btn-secondary text-xs">Unduh CSV</button>
            </div>
          </div>

          <div class="overflow-x-auto">
            <table class="w-full text-xs sm:text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Tanggal</th>
                  ${activeShifts
                    .map((sh) => `<th class="py-2 px-2 text-left">${escapeHtml(sh.label)}</th>`)
                    .join('')}
                  <th class="py-2 px-2 text-left hidden md:table-cell">Catatan</th>
                  ${canEdit ? `<th class="py-2 px-2 text-right">Aksi</th>` : ''}
                </tr>
              </thead>
              <tbody>
                ${days
                  .map((d) => {
                    const r = rosterMap[d.iso];
                    const isToday = d.iso === todayISO;
                    const rowClass = isToday
                      ? 'bg-teal-50/70'
                      : d.isWeekend
                        ? 'bg-slate-50/80'
                        : '';
                    return `
                      <tr class="border-b border-slate-100 ${rowClass} hover:bg-teal-50/40">
                        <td class="py-2 px-2 whitespace-nowrap font-medium ${d.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                          <span class="font-mono text-xs">${d.iso}</span>
                          <span class="text-[11px] ml-1 ${d.isWeekend ? 'text-rose-500' : 'text-slate-400'}">(${d.dayName})</span>
                          ${isToday ? `<span class="badge-green ml-1 text-[10px]">Hari ini</span>` : ''}
                        </td>
                        ${activeShifts
                          .map((sh) => {
                            const assignments = isSupervisorRole ? r?.assignments?.[sh.code] : null;
                            const confirmations = r?.confirmations?.[sh.code] || null;
                            return `<td class="py-2 px-2">${renderNamesBadges(r?.shifts?.[sh.code], assignments, confirmations, isToday)}</td>`;
                          })
                          .join('')}
                        <td class="py-2 px-2 text-xs text-slate-500 hidden md:table-cell">${escapeHtml(r?.note || '')}</td>
                        ${
                          canEdit
                            ? `<td class="py-2 px-2 text-right whitespace-nowrap">
                                <button type="button" class="btn-secondary text-xs px-2.5 py-1 rst-edit-row" data-date="${d.iso}">Atur</button>
                              </td>`
                            : ''
                        }
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelectorAll('.rst-shift-cb').forEach((cb) => {
      cb.addEventListener('change', () => {
        const code = cb.dataset.shift;
        const cnt = bodyEl.querySelectorAll(`.rst-shift-cb[data-shift="${code}"]:checked`).length;
        const badge = bodyEl.querySelector(`#rst-count-${code}`);
        if (badge) badge.textContent = `${cnt} jaga`;
      });
    });

    bodyEl.querySelector('#rst-date')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      viewState.editDate = val;
      const [yy, mm] = val.split('-').map(Number);
      if (yy !== viewState.year || mm !== viewState.month) {
        viewState.year = yy;
        viewState.month = mm;
        const ySel = container.querySelector('#roster-year');
        const mSel = container.querySelector('#roster-month');
        if (ySel) ySel.value = String(yy);
        if (mSel) mSel.value = String(mm);
        loadMonthAndRender();
      } else {
        renderByDateMode(bodyEl);
      }
    });

    bodyEl.querySelector('#roster-date-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const date = bodyEl.querySelector('#rst-date').value;
      const shifts = {};
      for (const sh of activeShifts) {
        shifts[sh.code] = Array.from(
          bodyEl.querySelectorAll(`.rst-shift-cb[data-shift="${sh.code}"]:checked`)
        ).map((el) => ({
          uid: el.value,
          name: userNameByUid[el.value] || el.value
        }));
      }
      const note = bodyEl.querySelector('#rst-note').value;

      try {
        const saved = await saveRosterDate(
          { date, shifts, note, roleId: viewState.rosterRole },
          currentUser
        );
        rosterMap[date] = saved;
        await recordAuditLog(
          {
            action: 'SAVE_ROSTER',
            target: `${viewState.rosterRole}:${date}`,
            detail: activeShifts
              .map((sh) => `${sh.code}: ${(shifts[sh.code] || []).map((x) => x.name).join(', ') || '-'}`)
              .join(' | ')
          },
          currentUser
        );
        callbacks.onToast(
          `Roster ${roleMeta.label} tanggal ${formatDateID(date)} tersimpan.`,
          'success'
        );
        if (viewState.rosterRole === 'supervisor' && date === viewState.dutyDate) {
          await renderMyDutyCard();
        }
        renderByDateMode(bodyEl);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menyimpan roster.', 'error');
      }
    });

    bodyEl.querySelector('#rst-delete')?.addEventListener('click', async () => {
      const okDelete = await confirmDialog({
        title: 'Hapus Jadwal Roster?',
        text: `Hapus jadwal Roster ${roleMeta.label} tanggal ${formatDateID(viewState.editDate)}?`,
        confirmText: 'Ya, Hapus',
        icon: 'warning',
        danger: true
      });
      if (!okDelete) {
        return;
      }
      try {
        await deleteRosterDate(viewState.editDate, viewState.rosterRole);
        delete rosterMap[viewState.editDate];
        await recordAuditLog(
          { action: 'DELETE_ROSTER', target: `${viewState.rosterRole}:${viewState.editDate}` },
          currentUser
        );
        callbacks.onToast('Jadwal roster dihapus.', 'success');
        renderByDateMode(bodyEl);
      } catch (err) {
        callbacks.onToast(err?.message || 'Gagal menghapus roster.', 'error');
      }
    });

    bodyEl.querySelectorAll('.rst-edit-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        viewState.editDate = btn.dataset.date;
        renderByDateMode(bodyEl);
        bodyEl
          .querySelector('#roster-date-form')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });

    bodyEl.querySelector('#btn-roster-wa')?.addEventListener('click', async () => {
      const filledDays = days.filter((d) => {
        const r = rosterMap[d.iso];
        return (
          r &&
          activeShifts.some((sh) => normalizeShiftSlots(r.shifts?.[sh.code]).length > 0)
        );
      });
      const lines = [
        `*ROSTER JAGA ${roleMeta.label.toUpperCase()} — ${getMonthNameID(viewState.month).toUpperCase()} ${viewState.year}*`,
        ''
      ];
      if (filledDays.length === 0) {
        lines.push('Belum ada jadwal yang diisi untuk bulan ini.');
      } else {
        for (const d of filledDays) {
          const r = rosterMap[d.iso];
          lines.push(`*${d.iso}* (${d.dayName})`);
          for (const sh of activeShifts) {
            lines.push(`${sh.code}: ${resolveSlotNames(r.shifts?.[sh.code]).join(', ') || '-'}`);
          }
          lines.push('');
        }
      }
      const ok = await copyToClipboard(lines.join('\n').trim());
      callbacks.onToast(
        ok ? 'Roster WA berhasil disalin!' : 'Gagal menyalin roster.',
        ok ? 'success' : 'error'
      );
    });

    bodyEl.querySelector('#btn-roster-csv')?.addEventListener('click', () => {
      downloadRosterCsv(
        days,
        rosterMap,
        viewState.year,
        viewState.month,
        resolveSlotNames,
        roleMeta,
        activeShifts
      );
      callbacks.onToast('File CSV roster berhasil diunduh.', 'success');
    });
  }

  function renderBySdmMode(bodyEl) {
    const roleMeta = getRoleMeta(viewState.rosterRole);
    const roleUsers = getUsersForRole(viewState.rosterRole);
    const days = getDaysInMonth(viewState.year, viewState.month);

    const makeEmptyCounts = () => Object.fromEntries(activeShifts.map((sh) => [sh.code, 0]));
    const shiftDefByCode = Object.fromEntries(activeShifts.map((sh) => [sh.code, sh]));
    const shiftIndexByCode = Object.fromEntries(activeShifts.map((sh, idx) => [sh.code, idx]));

    const summaryByUid = {};
    for (const staff of roleUsers) {
      summaryByUid[staff.uid] = {
        uid: staff.uid,
        name: staff.name,
        counts: makeEmptyCounts(),
        total: 0,
        items: []
      };
    }

    for (const d of days) {
      const r = rosterMap[d.iso];
      if (!r?.shifts) continue;
      for (const sh of activeShifts) {
        const slots = normalizeShiftSlots(r.shifts[sh.code]);
        for (const slot of slots) {
          if (!summaryByUid[slot.uid]) {
            summaryByUid[slot.uid] = {
              uid: slot.uid,
              name: userNameByUid[slot.uid] || slot.name || slot.uid,
              counts: makeEmptyCounts(),
              total: 0,
              items: []
            };
          }
          const rekan = slots
            .filter((other) => other.uid !== slot.uid)
            .map((other) => userNameByUid[other.uid] || other.name)
            .filter(Boolean);

          summaryByUid[slot.uid].counts[sh.code] =
            (summaryByUid[slot.uid].counts[sh.code] || 0) + 1;
          summaryByUid[slot.uid].total += 1;
          summaryByUid[slot.uid].items.push({
            iso: d.iso,
            dayName: d.dayName,
            isWeekend: d.isWeekend,
            shiftCode: sh.code,
            rekan: rekan.join(', '),
            note: r.note || ''
          });
        }
      }
    }

    const allSummaries = Object.values(summaryByUid).sort(
      (a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id')
    );
    if (!summaryByUid[viewState.selectedUid] && allSummaries.length > 0) {
      viewState.selectedUid = allSummaries[0].uid;
    }
    const activeSummary = summaryByUid[viewState.selectedUid] || {
      name: '-',
      counts: makeEmptyCounts(),
      total: 0,
      items: []
    };

    let activeGrossHours = 0;
    let activeEffectiveHours = 0;
    for (const sh of activeShifts) {
      const cnt = activeSummary.counts[sh.code] || 0;
      const dur = computeShiftDurations(sh);
      activeGrossHours += cnt * dur.grossHours;
      activeEffectiveHours += cnt * dur.effectiveHours;
    }

    const shiftCodeHeader = activeShifts.map((s) => s.code).join(' / ');
    const shiftCountSummary = activeShifts.map((s) => activeSummary.counts[s.code] || 0).join(' / ');

    bodyEl.innerHTML = `
      <div class="space-y-4">
        <div class="card p-4 flex flex-wrap items-end gap-3">
          <div class="flex-1 min-w-[220px]">
            <label class="label-field">Pilih SDM ${escapeHtml(roleMeta.label)}</label>
            <select id="sdm-picker" class="input-field">
              ${
                allSummaries.length === 0
                  ? `<option value="">Belum ada data ${escapeHtml(roleMeta.label)}</option>`
                  : allSummaries
                      .map(
                        (s) =>
                          `<option value="${escapeHtml(s.uid)}" ${s.uid === viewState.selectedUid ? 'selected' : ''}>${escapeHtml(s.name)} (${s.total} shift)</option>`
                      )
                      .join('')
              }
            </select>
          </div>
        </div>

        <div class="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Jaga</div>
            <div class="text-xl font-bold text-slate-800 mt-1">${activeSummary.total} Shift</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500 truncate">${escapeHtml(shiftCodeHeader)}</div>
            <div class="text-xl font-bold text-slate-800 mt-1">${escapeHtml(shiftCountSummary)}</div>
          </div>
          <div class="card p-3.5 col-span-1 lg:col-span-2">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
            <div class="text-xl font-bold text-indigo-700 mt-1">${formatHoursID(activeGrossHours)}</div>
          </div>
          <div class="card p-3.5 col-span-1 lg:col-span-2">
            <div class="text-xs font-semibold uppercase text-slate-500">Jam Kerja Efektif</div>
            <div class="text-xl font-bold text-teal-700 mt-1">${formatHoursID(activeEffectiveHours)}</div>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div class="card p-4 lg:col-span-7 space-y-3">
            <h3 class="text-sm font-bold text-slate-800">
              Jadwal Jaga ${escapeHtml(roleMeta.label)}: ${escapeHtml(activeSummary.name)} (${getMonthNameID(viewState.month)} ${viewState.year})
            </h3>
            <div class="overflow-x-auto">
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Tanggal</th>
                    <th class="py-2 px-2 text-center">Shift</th>
                    <th class="py-2 px-2 text-left">Rekan Jaga</th>
                    <th class="py-2 px-2 text-left">Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    activeSummary.items.length === 0
                      ? `<tr><td colspan="4" class="py-6 text-center text-slate-500">Belum ada jadwal jaga pada bulan ini.</td></tr>`
                      : activeSummary.items
                          .map((it) => {
                            const shDef = shiftDefByCode[it.shiftCode];
                            const badgeCls = getShiftBadgeClass(
                              it.shiftCode,
                              shiftIndexByCode[it.shiftCode] || 0
                            );
                            return `
                              <tr class="border-b border-slate-100">
                                <td class="py-2 px-2 whitespace-nowrap font-medium ${it.isWeekend ? 'text-rose-700' : 'text-slate-800'}">
                                  ${formatDateID(it.iso)} <span class="text-xs text-slate-400">(${it.dayName})</span>
                                </td>
                                <td class="py-2 px-2 text-center">
                                  <span class="${badgeCls}">${escapeHtml(shDef?.label || it.shiftCode)}</span>
                                </td>
                                <td class="py-2 px-2 text-xs text-slate-700">${escapeHtml(it.rekan || '-')}</td>
                                <td class="py-2 px-2 text-xs text-slate-500">${escapeHtml(it.note || '-')}</td>
                              </tr>
                            `;
                          })
                          .join('')
                  }
                </tbody>
              </table>
            </div>
          </div>

          <div class="card p-4 lg:col-span-5 space-y-3 h-fit">
            <h3 class="text-sm font-bold text-slate-800">Rekap Jaga Semua ${escapeHtml(roleMeta.label)}</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Nama</th>
                    ${activeShifts
                      .map((sh) => `<th class="py-2 px-1.5 text-center">${escapeHtml(sh.code)}</th>`)
                      .join('')}
                    <th class="py-2 px-1.5 text-center">Total</th>
                  </tr>
                </thead>
                <tbody>
                  ${
                    allSummaries.length === 0
                      ? `<tr><td colspan="${activeShifts.length + 2}" class="py-6 text-center text-slate-500">Belum ada petugas role ${escapeHtml(roleMeta.label)}.</td></tr>`
                      : allSummaries
                          .map(
                            (s) => `
                          <tr class="border-b border-slate-100 cursor-pointer hover:bg-teal-50/50 sdm-summary-row ${s.uid === viewState.selectedUid ? 'bg-teal-50/80 font-semibold' : ''}" data-uid="${escapeHtml(s.uid)}">
                            <td class="py-2 px-2 text-slate-800">${escapeHtml(s.name)}</td>
                            ${activeShifts
                              .map(
                                (sh) =>
                                  `<td class="py-2 px-1.5 text-center">${s.counts[sh.code] || 0}</td>`
                              )
                              .join('')}
                            <td class="py-2 px-1.5 text-center font-bold text-teal-700">${s.total}</td>
                          </tr>
                        `
                          )
                          .join('')
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    bodyEl.querySelector('#sdm-picker')?.addEventListener('change', (e) => {
      viewState.selectedUid = e.target.value;
      renderBySdmMode(bodyEl);
    });

    bodyEl.querySelectorAll('.sdm-summary-row').forEach((row) => {
      row.addEventListener('click', () => {
        viewState.selectedUid = row.dataset.uid;
        renderBySdmMode(bodyEl);
      });
    });
  }

  function renderWorkHoursMode(bodyEl) {
    const roleMeta = getRoleMeta(viewState.rosterRole);
    const roleUsers = getUsersForRole(viewState.rosterRole);
    const canSeeAll = canViewAllSupervisors(currentUser);
    const isYearly = viewState.hoursPeriod === 'yearly';
    const sourceMap = isYearly ? yearlyRosterMap : rosterMap;

    const durMap = Object.fromEntries(
      activeShifts.map((sh) => [sh.code, computeShiftDurations(sh)])
    );
    const makeEmptyCounts = () => Object.fromEntries(activeShifts.map((sh) => [sh.code, 0]));
    const makeEmptyMonthly = () =>
      Array.from({ length: 12 }, (_, idx) => ({
        month: idx + 1,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      }));

    const byPerson = {};
    for (const staff of roleUsers) {
      byPerson[staff.uid] = {
        uid: staff.uid,
        name: staff.name,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0,
        monthly: makeEmptyMonthly()
      };
    }

    for (const [dateKey, docData] of Object.entries(sourceMap || {})) {
      const mNum = Number(docData.month || String(dateKey).split('-')[1]);
      for (const sh of activeShifts) {
        const slots = normalizeShiftSlots(docData?.shifts?.[sh.code]);
        const d = durMap[sh.code];
        for (const slot of slots) {
          if (!byPerson[slot.uid]) {
            byPerson[slot.uid] = {
              uid: slot.uid,
              name: userNameByUid[slot.uid] || slot.name || slot.uid,
              counts: makeEmptyCounts(),
              totalShifts: 0,
              grossHours: 0,
              breakHours: 0,
              effectiveHours: 0,
              monthly: makeEmptyMonthly()
            };
          }
          const rec = byPerson[slot.uid];
          rec.counts[sh.code] = (rec.counts[sh.code] || 0) + 1;
          rec.totalShifts += 1;
          rec.grossHours += d.grossHours;
          rec.breakHours += d.breakHours;
          rec.effectiveHours += d.effectiveHours;

          if (mNum >= 1 && mNum <= 12) {
            const mb = rec.monthly[mNum - 1];
            mb.counts[sh.code] = (mb.counts[sh.code] || 0) + 1;
            mb.totalShifts += 1;
            mb.grossHours += d.grossHours;
            mb.breakHours += d.breakHours;
            mb.effectiveHours += d.effectiveHours;
          }
        }
      }
    }

    const allPeople = Object.values(byPerson).sort(
      (a, b) => b.effectiveHours - a.effectiveHours || a.name.localeCompare(b.name, 'id')
    );

    const visiblePeople = !canSeeAll
      ? allPeople.filter((p) => p.uid === currentUser.uid)
      : viewState.hoursFilterUid === 'ALL'
        ? allPeople
        : allPeople.filter((p) => p.uid === viewState.hoursFilterUid);

    const totals = visiblePeople.reduce(
      (acc, p) => {
        for (const sh of activeShifts) {
          acc.counts[sh.code] = (acc.counts[sh.code] || 0) + (p.counts[sh.code] || 0);
        }
        acc.totalShifts += p.totalShifts;
        acc.grossHours += p.grossHours;
        acc.breakHours += p.breakHours;
        acc.effectiveHours += p.effectiveHours;
        return acc;
      },
      {
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      }
    );

    const monthlyAggregate = Array.from({ length: 12 }, (_, idx) => {
      const mRow = {
        month: idx + 1,
        counts: makeEmptyCounts(),
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0
      };
      for (const p of visiblePeople) {
        const pm = p.monthly[idx];
        for (const sh of activeShifts) {
          mRow.counts[sh.code] = (mRow.counts[sh.code] || 0) + (pm.counts[sh.code] || 0);
        }
        mRow.totalShifts += pm.totalShifts;
        mRow.grossHours += pm.grossHours;
        mRow.breakHours += pm.breakHours;
        mRow.effectiveHours += pm.effectiveHours;
      }
      return mRow;
    });

    const periodTitle = isYearly
      ? `Tahun ${viewState.year}`
      : `${getMonthNameID(viewState.month)} ${viewState.year}`;
    const totalBreakdownText = activeShifts
      .map((sh) => `${sh.code}: ${totals.counts[sh.code] || 0}`)
      .join(' • ');

    bodyEl.innerHTML = `
      <div class="space-y-4 print-container">
        <div class="card p-4 flex flex-wrap items-end justify-between gap-3 no-print">
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="label-field">Periode Laporan</label>
              <div class="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-slate-50">
                <button type="button" id="hrs-period-monthly" class="px-3.5 py-2 text-xs font-semibold ${!isYearly ? 'bg-teal-600 text-white' : 'text-slate-600 hover:bg-slate-100'}">Bulanan</button>
                <button type="button" id="hrs-period-yearly" class="px-3.5 py-2 text-xs font-semibold ${isYearly ? 'bg-teal-600 text-white' : 'text-slate-600 hover:bg-slate-100'}">Tahunan</button>
              </div>
            </div>
            ${
              canSeeAll
                ? `<div>
                    <label class="label-field">Filter ${escapeHtml(roleMeta.label)}</label>
                    <select id="hrs-filter-spv" class="input-field w-52">
                      <option value="ALL" ${viewState.hoursFilterUid === 'ALL' ? 'selected' : ''}>Semua ${escapeHtml(roleMeta.label)}</option>
                      ${allPeople
                        .map(
                          (p) =>
                            `<option value="${escapeHtml(p.uid)}" ${viewState.hoursFilterUid === p.uid ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
                        )
                        .join('')}
                    </select>
                  </div>`
                : ''
            }
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="btn-hrs-csv" class="btn-secondary text-xs">Unduh CSV Jam Kerja</button>
            <button type="button" id="btn-hrs-print" class="btn-primary text-xs">Cetak PDF</button>
          </div>
        </div>

        <!-- 4 Kartu Ringkasan Jam Kerja -->
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Shift (${escapeHtml(periodTitle)})</div>
            <div class="text-2xl font-bold text-slate-800 mt-1">${totals.totalShifts}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(totalBreakdownText)}</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja</div>
            <div class="text-2xl font-bold text-indigo-700 mt-1">${formatHoursID(totals.grossHours)}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">Sebelum dikurangi istirahat</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Istirahat</div>
            <div class="text-2xl font-bold text-amber-600 mt-1">${formatHoursID(totals.breakHours)}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">Pengurang jam kerja</div>
          </div>
          <div class="card p-3.5">
            <div class="text-xs font-semibold uppercase text-slate-500">Total Jam Kerja Efektif</div>
            <div class="text-2xl font-bold text-teal-700 mt-1">${formatHoursID(totals.effectiveHours)}</div>
            <div class="text-[11px] text-slate-500 mt-0.5">Jam Kerja − Istirahat</div>
          </div>
        </div>

        <!-- Tabel Jam Kerja per Orang -->
        <div class="card p-4 space-y-3">
          <h3 class="text-sm font-bold text-slate-800">
            Laporan Jam Kerja & Jam Kerja Efektif ${escapeHtml(roleMeta.label)} — ${escapeHtml(periodTitle)}
          </h3>
          <div class="overflow-x-auto">
            <table class="w-full text-xs sm:text-sm">
              <thead>
                <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th class="py-2 px-2 text-left">Nama ${escapeHtml(roleMeta.label)}</th>
                  ${activeShifts
                    .map((sh) => `<th class="py-2 px-1.5 text-center">${escapeHtml(sh.code)}</th>`)
                    .join('')}
                  <th class="py-2 px-1.5 text-center">Total Shift</th>
                  <th class="py-2 px-2 text-right">Jam Kerja</th>
                  <th class="py-2 px-2 text-right">Istirahat</th>
                  <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
                </tr>
              </thead>
              <tbody>
                ${
                  visiblePeople.length === 0
                    ? `<tr><td colspan="${activeShifts.length + 5}" class="py-6 text-center text-slate-500">Belum ada data jadwal jaga pada periode ini.</td></tr>`
                    : visiblePeople
                        .map(
                          (p) => `
                        <tr class="border-b border-slate-100 hover:bg-slate-50/70">
                          <td class="py-2 px-2 font-semibold text-slate-800">${escapeHtml(p.name)}</td>
                          ${activeShifts
                            .map(
                              (sh) =>
                                `<td class="py-2 px-1.5 text-center">${p.counts[sh.code] || 0}</td>`
                            )
                            .join('')}
                          <td class="py-2 px-1.5 text-center font-semibold">${p.totalShifts}</td>
                          <td class="py-2 px-2 text-right text-indigo-700 font-medium">${formatHoursID(p.grossHours)}</td>
                          <td class="py-2 px-2 text-right text-amber-700">${formatHoursID(p.breakHours)}</td>
                          <td class="py-2 px-2 text-right text-teal-800 font-bold">${formatHoursID(p.effectiveHours)}</td>
                        </tr>
                      `
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>

        ${
          isYearly
            ? `
          <!-- Rincian 12 Bulan (Jan - Des) -->
          <div class="card p-4 space-y-3">
            <h3 class="text-sm font-bold text-slate-800">
              Rincian Jam Kerja Bulanan ${escapeHtml(roleMeta.label)} (Jan–Des ${viewState.year})${visiblePeople.length === 1 ? ` — ${escapeHtml(visiblePeople[0].name)}` : ''}
            </h3>
            <div class="overflow-x-auto">
              <table class="w-full text-xs sm:text-sm">
                <thead>
                  <tr class="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th class="py-2 px-2 text-left">Bulan</th>
                    ${activeShifts
                      .map((sh) => `<th class="py-2 px-1.5 text-center">${escapeHtml(sh.code)}</th>`)
                      .join('')}
                    <th class="py-2 px-1.5 text-center">Total Shift</th>
                    <th class="py-2 px-2 text-right">Jam Kerja</th>
                    <th class="py-2 px-2 text-right">Istirahat</th>
                    <th class="py-2 px-2 text-right">Jam Kerja Efektif</th>
                  </tr>
                </thead>
                <tbody>
                  ${monthlyAggregate
                    .map(
                      (m) => `
                    <tr class="border-b border-slate-100">
                      <td class="py-2 px-2 font-medium text-slate-800">${getMonthNameID(m.month)}</td>
                      ${activeShifts
                        .map(
                          (sh) =>
                            `<td class="py-2 px-1.5 text-center">${m.counts[sh.code] || 0}</td>`
                        )
                        .join('')}
                      <td class="py-2 px-1.5 text-center font-semibold">${m.totalShifts}</td>
                      <td class="py-2 px-2 text-right text-indigo-700">${formatHoursID(m.grossHours)}</td>
                      <td class="py-2 px-2 text-right text-amber-700">${formatHoursID(m.breakHours)}</td>
                      <td class="py-2 px-2 text-right font-bold text-teal-800">${formatHoursID(m.effectiveHours)}</td>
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
      </div>
    `;

    bodyEl.querySelector('#hrs-period-monthly')?.addEventListener('click', () => {
      viewState.hoursPeriod = 'monthly';
      renderWorkHoursMode(bodyEl);
    });
    bodyEl.querySelector('#hrs-period-yearly')?.addEventListener('click', async () => {
      viewState.hoursPeriod = 'yearly';
      bodyEl.innerHTML = `<div class="card p-8 text-center text-sm text-slate-500">Memuat data tahunan ${viewState.year}...</div>`;
      yearlyRosterMap = await getYearlyRosters(viewState.year, viewState.rosterRole);
      renderWorkHoursMode(bodyEl);
    });
    bodyEl.querySelector('#hrs-filter-spv')?.addEventListener('change', (e) => {
      viewState.hoursFilterUid = e.target.value;
      renderWorkHoursMode(bodyEl);
    });
    bodyEl.querySelector('#btn-hrs-print')?.addEventListener('click', () => window.print());
    bodyEl.querySelector('#btn-hrs-csv')?.addEventListener('click', () => {
      const shiftHeaders = activeShifts.map((sh) => `Shift ${sh.code}`);
      const csvRows = [
        [
          `LAPORAN JAM KERJA & JAM KERJA EFEKTIF ${roleMeta.label.toUpperCase()} — ${periodTitle.toUpperCase()}`
        ],
        [],
        [
          `Nama ${roleMeta.label}`,
          ...shiftHeaders,
          'Total Shift',
          'Jam Kerja (jam)',
          'Istirahat (jam)',
          'Jam Kerja Efektif (jam)'
        ]
      ];
      for (const p of visiblePeople) {
        csvRows.push([
          p.name,
          ...activeShifts.map((sh) => p.counts[sh.code] || 0),
          p.totalShifts,
          p.grossHours.toFixed(1),
          p.breakHours.toFixed(1),
          p.effectiveHours.toFixed(1)
        ]);
      }
      if (isYearly) {
        csvRows.push(
          [],
          ['RINCIAN BULANAN (JAN-DES)'],
          [
            'Bulan',
            ...shiftHeaders,
            'Total Shift',
            'Jam Kerja (jam)',
            'Istirahat (jam)',
            'Jam Kerja Efektif (jam)'
          ]
        );
        for (const m of monthlyAggregate) {
          csvRows.push([
            getMonthNameID(m.month),
            ...activeShifts.map((sh) => m.counts[sh.code] || 0),
            m.totalShifts,
            m.grossHours.toFixed(1),
            m.breakHours.toFixed(1),
            m.effectiveHours.toFixed(1)
          ]);
        }
      }
      const csvEscape = (v) => {
        const s = String(v ?? '');
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = '\uFEFF' + csvRows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `laporan-jam-kerja-${roleMeta.roleId}_${isYearly ? viewState.year : `${viewState.year}-${String(viewState.month).padStart(2, '0')}`}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      callbacks.onToast('CSV Laporan Jam Kerja berhasil diunduh.', 'success');
    });
  }

  const years = [initY - 1, initY, initY + 1, initY + 2];

  container.innerHTML = `
    <div class="space-y-4">
      <div class="card p-3 bg-white border-slate-200 no-print" id="roster-role-tabs"></div>

      <div class="card p-3 bg-slate-50 border-slate-200 no-print" id="shift-schedule-strip"></div>

      <div class="card p-4 flex flex-wrap items-end justify-between gap-3 no-print">
        <div class="flex flex-wrap items-end gap-3">
          <div>
            <label class="label-field">Tampilan Roster</label>
            <div class="inline-flex flex-wrap rounded-lg border border-slate-300 overflow-hidden bg-slate-50">
              <button type="button" id="rst-mode-date" class="px-3 py-2 text-xs font-semibold bg-teal-600 text-white">Berdasarkan Tanggal</button>
              <button type="button" id="rst-mode-sdm" class="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">Berdasarkan SDM</button>
              <button type="button" id="rst-mode-hours" class="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100">Laporan Jam Kerja</button>
            </div>
          </div>
          <div>
            <label class="label-field">Bulan</label>
            <select id="roster-month" class="input-field w-36">
              ${MONTH_NAMES_ID.map((name, idx) => `<option value="${idx + 1}" ${idx + 1 === viewState.month ? 'selected' : ''}>${name}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label-field">Tahun</label>
            <select id="roster-year" class="input-field w-28">
              ${years.map((y) => `<option value="${y}" ${y === viewState.year ? 'selected' : ''}>${y}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>

      <div id="my-duty-assignment-host"></div>

      <div id="roster-body"></div>
    </div>
  `;

  const btnDate = container.querySelector('#rst-mode-date');
  const btnSdm = container.querySelector('#rst-mode-sdm');
  const btnHours = container.querySelector('#rst-mode-hours');

  const updateModeBtns = () => {
    const activeCls = 'px-3 py-2 text-xs font-semibold bg-teal-600 text-white';
    const idleCls = 'px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100';
    btnDate.className = viewState.mode === 'by-date' ? activeCls : idleCls;
    btnSdm.className = viewState.mode === 'by-sdm' ? activeCls : idleCls;
    btnHours.className = viewState.mode === 'work-hours' ? activeCls : idleCls;
  };

  btnDate.addEventListener('click', () => {
    viewState.mode = 'by-date';
    updateModeBtns();
    renderByDateMode(container.querySelector('#roster-body'));
  });
  btnSdm.addEventListener('click', () => {
    viewState.mode = 'by-sdm';
    updateModeBtns();
    renderBySdmMode(container.querySelector('#roster-body'));
  });
  btnHours.addEventListener('click', async () => {
    viewState.mode = 'work-hours';
    updateModeBtns();
    if (viewState.hoursPeriod === 'yearly') {
      yearlyRosterMap = await getYearlyRosters(viewState.year, viewState.rosterRole);
    }
    renderWorkHoursMode(container.querySelector('#roster-body'));
  });
  container.querySelector('#roster-month').addEventListener('change', (e) => {
    viewState.month = Number(e.target.value);
    loadMonthAndRender();
  });
  container.querySelector('#roster-year').addEventListener('change', (e) => {
    viewState.year = Number(e.target.value);
    loadMonthAndRender();
  });

  renderRoleTabs();
  loadMonthAndRender();
}
