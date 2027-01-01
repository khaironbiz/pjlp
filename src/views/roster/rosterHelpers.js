import { userHasAnyRole } from '../../services/authService.js';
import { ROSTER_ROLES, getDynamicPjlpServiceRoles } from '../../services/roleService.js';
import { normalizeShiftSlots } from '../../services/rosterService.js';
import { getMonthNameID } from '../../utils/format.js';

export const DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
export const MULTI_SHIFT_PREFIX = '__MULTI__:';
export const MATRIX_ORDER_STORAGE_KEY = 'pjlp_roster_matrix_order_v1';

export function readSavedOrderForRole(roleId) {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(MATRIX_ORDER_STORAGE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw);
    return Array.isArray(map?.[roleId]) ? map[roleId] : [];
  } catch {
    return [];
  }
}

export function writeSavedOrderForRole(roleId, uids) {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(MATRIX_ORDER_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    if (!uids || uids.length === 0) {
      delete map[roleId];
    } else {
      map[roleId] = uids;
    }
    localStorage.setItem(MATRIX_ORDER_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Abaikan bila storage tidak tersedia
  }
}

export function getDaysInMonth(year, month) {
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

export function getMonthPeriods(year, month) {
  const allDays = getDaysInMonth(year, month);
  const lastDay = allDays.length;
  return [
    {
      index: 0,
      id: 'p1',
      label: 'Tgl 1–10',
      shortLabel: '1–10',
      startDay: 1,
      endDay: Math.min(10, lastDay),
      days: allDays.filter((d) => d.day >= 1 && d.day <= 10)
    },
    {
      index: 1,
      id: 'p2',
      label: 'Tgl 11–20',
      shortLabel: '11–20',
      startDay: 11,
      endDay: Math.min(20, lastDay),
      days: allDays.filter((d) => d.day >= 11 && d.day <= 20)
    },
    {
      index: 2,
      id: 'p3',
      label: `Tgl 21–${lastDay}`,
      shortLabel: `21–${lastDay}`,
      startDay: 21,
      endDay: lastDay,
      days: allDays.filter((d) => d.day >= 21)
    }
  ];
}

export function getPeriodIndexForDay(day) {
  const d = Number(day) || 1;
  if (d <= 10) return 0;
  if (d <= 20) return 1;
  return 2;
}

export function getUserShiftCodesForDate(rosterDoc, uid, shiftCodes = []) {
  if (!rosterDoc?.shifts || !uid) return [];
  const ordered =
    Array.isArray(shiftCodes) && shiftCodes.length > 0
      ? shiftCodes
      : Object.keys(rosterDoc.shifts);
  const result = [];
  for (const code of ordered) {
    const slots = normalizeShiftSlots(rosterDoc.shifts[code]);
    if (slots.some((s) => s.uid === uid)) {
      result.push(code);
    }
  }
  return result;
}

export function encodeMatrixCellValue(codes = []) {
  if (!Array.isArray(codes) || codes.length === 0) return '';
  if (codes.length === 1) return codes[0];
  return `${MULTI_SHIFT_PREFIX}${codes.join('+')}`;
}

export function decodeMatrixCellValue(val) {
  if (!val) return [];
  const str = String(val);
  if (str.startsWith(MULTI_SHIFT_PREFIX)) {
    return str
      .slice(MULTI_SHIFT_PREFIX.length)
      .split('+')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [str];
}

export function formatMatrixCellLabel(val) {
  if (!val) return '-';
  const str = String(val);
  if (str.startsWith(MULTI_SHIFT_PREFIX)) {
    return str.slice(MULTI_SHIFT_PREFIX.length);
  }
  return str;
}

export function getNextCycledShiftValue(currentVal, shiftCodes = []) {
  if (!Array.isArray(shiftCodes) || shiftCodes.length === 0) return '';
  if (!currentVal || String(currentVal).startsWith(MULTI_SHIFT_PREFIX)) {
    return shiftCodes[0];
  }
  const idx = shiftCodes.indexOf(currentVal);
  if (idx === -1 || idx === shiftCodes.length - 1) return '';
  return shiftCodes[idx + 1];
}

export function applyMatrixChangesToRosterDoc({
  existingDoc = null,
  date,
  roleId,
  shiftCodes = [],
  roleUsers = [],
  userNameByUid = {},
  cellValueByUid = {}
}) {
  const managedUids = new Set(roleUsers.map((u) => u.uid));
  const existingByCode = {};
  for (const code of shiftCodes) {
    existingByCode[code] = normalizeShiftSlots(existingDoc?.shifts?.[code]);
  }

  const nextShifts = {};
  for (const code of shiftCodes) {
    // Pertahankan slot user yang tidak termasuk dalam daftar roleUsers aktif
    const preservedOutside = existingByCode[code].filter((slot) => !managedUids.has(slot.uid));
    nextShifts[code] = [...preservedOutside];
  }

  for (const staff of roleUsers) {
    const uid = staff.uid;
    const assignedCodes = decodeMatrixCellValue(cellValueByUid[uid]);
    for (const code of assignedCodes) {
      if (!(code in nextShifts)) continue;
      const existingSlot = existingByCode[code].find((s) => s.uid === uid);
      if (existingSlot) {
        nextShifts[code].push(existingSlot);
      } else {
        nextShifts[code].push({
          uid,
          name: userNameByUid[uid] || staff.name || uid
        });
      }
    }
  }

  // Pertahankan kode shift lama di luar shiftCodes jika ada di dokumen eksisting
  if (existingDoc?.shifts) {
    for (const [oldCode, rawSlots] of Object.entries(existingDoc.shifts)) {
      if (!(oldCode in nextShifts)) {
        nextShifts[oldCode] = normalizeShiftSlots(rawSlots);
      }
    }
  }

  const entry = {
    date,
    roleId,
    shifts: nextShifts
  };
  if (existingDoc?.note !== undefined) {
    entry.note = existingDoc.note;
  }
  return entry;
}

export function detectNightToMorningWarnings(allMonthDays = [], getCellValueForIso) {
  const warningIsos = new Set();
  for (let i = 1; i < allMonthDays.length; i += 1) {
    const prevCodes = decodeMatrixCellValue(getCellValueForIso(allMonthDays[i - 1].iso));
    const currCodes = decodeMatrixCellValue(getCellValueForIso(allMonthDays[i].iso));
    if (prevCodes.includes('M') && currCodes.includes('P')) {
      warningIsos.add(allMonthDays[i].iso);
    }
  }
  return warningIsos;
}

export function buildCopiedPeriodOverrides({
  prevPeriodDays = [],
  targetPeriodDays = [],
  roleUsers = [],
  getSourceCellValue
}) {
  const overrides = {};
  const copyLen = Math.min(prevPeriodDays.length, targetPeriodDays.length);
  for (const staff of roleUsers) {
    for (let i = 0; i < copyLen; i += 1) {
      const srcIso = prevPeriodDays[i].iso;
      const dstIso = targetPeriodDays[i].iso;
      overrides[`${staff.uid}__${dstIso}`] = getSourceCellValue(staff.uid, srcIso);
    }
  }
  return overrides;
}

export function getMatrixCellColorClass(val, shiftIndexByCode = {}) {
  if (!val) return 'bg-white border-slate-200 text-slate-400';
  const str = String(val);
  if (str.startsWith(MULTI_SHIFT_PREFIX)) {
    return 'bg-indigo-50 border-indigo-300 text-indigo-800 font-bold';
  }
  if (str === 'P') return 'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold';
  if (str === 'S') return 'bg-amber-50 border-amber-300 text-amber-800 font-bold';
  if (str === 'M') return 'bg-slate-200 border-slate-400 text-slate-800 font-bold';
  const idx = shiftIndexByCode[str] ?? 0;
  const palette = [
    'bg-emerald-50 border-emerald-300 text-emerald-800 font-bold',
    'bg-amber-50 border-amber-300 text-amber-800 font-bold',
    'bg-slate-200 border-slate-400 text-slate-800 font-bold'
  ];
  return palette[idx % palette.length];
}

export function applyCustomUserOrder(users = [], customOrderUids = []) {
  if (!Array.isArray(users) || users.length === 0) return [];
  if (!Array.isArray(customOrderUids) || customOrderUids.length === 0) {
    return [...users];
  }
  const rankMap = new Map();
  customOrderUids.forEach((uid, idx) => {
    if (uid && !rankMap.has(uid)) {
      rankMap.set(uid, idx);
    }
  });
  return [...users].sort((a, b) => {
    const ra = rankMap.has(a.uid) ? rankMap.get(a.uid) : Number.MAX_SAFE_INTEGER;
    const rb = rankMap.has(b.uid) ? rankMap.get(b.uid) : Number.MAX_SAFE_INTEGER;
    if (ra !== rb) return ra - rb;
    return String(a.name || '').localeCompare(String(b.name || ''), 'id');
  });
}

export function shiftUidInOrder(orderedUids = [], uid, delta = 0) {
  const list = [...orderedUids];
  const idx = list.indexOf(uid);
  if (idx === -1 || !delta) return list;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= list.length) return list;
  const [moved] = list.splice(idx, 1);
  list.splice(targetIdx, 0, moved);
  return list;
}

export function moveUidBeforeTarget(orderedUids = [], draggedUid, targetUid) {
  if (!draggedUid || !targetUid || draggedUid === targetUid) return [...orderedUids];
  const list = [...orderedUids];
  const fromIdx = list.indexOf(draggedUid);
  const toIdx = list.indexOf(targetUid);
  if (fromIdx === -1 || toIdx === -1) return list;
  const [moved] = list.splice(fromIdx, 1);
  list.splice(toIdx, 0, moved);
  return list;
}

export function getShiftBadgeClass(code, idx = 0) {
  if (code === 'P') return 'badge-green';
  if (code === 'S') return 'badge-yellow';
  if (code === 'M') return 'badge-slate';
  const palette = ['badge-green', 'badge-yellow', 'badge-slate'];
  return palette[idx % palette.length];
}

export function formatConfirmationTime(confirmedAt) {
  if (!confirmedAt) return '';
  try {
    const dt = new Date(confirmedAt);
    if (Number.isNaN(dt.getTime())) return '';
    return dt.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function getDynamicRosterRoles() {
  const supervisor = { roleId: 'supervisor', label: 'Supervisor', shortLabel: 'Supervisor' };
  const dynamicServices = getDynamicPjlpServiceRoles();
  const list = [supervisor];
  const seen = new Set(['supervisor']);
  for (const r of dynamicServices) {
    if (!r?.roleId || seen.has(r.roleId)) continue;
    seen.add(r.roleId);
    list.push({
      roleId: r.roleId,
      label: r.label || r.roleId,
      shortLabel: r.shortLabel || r.label || r.roleId
    });
  }
  if (list.length === 1) {
    return ROSTER_ROLES;
  }
  return list;
}

export function getRosterRoleMeta(roleId, rosterRoles = getDynamicRosterRoles()) {
  return (
    rosterRoles.find((r) => r.roleId === roleId) ||
    ROSTER_ROLES.find((r) => r.roleId === roleId) || {
      roleId,
      label: roleId,
      shortLabel: roleId
    }
  );
}

export function getUserRosterRoles(currentUser, rosterRoles = getDynamicRosterRoles()) {
  if (!currentUser) return [];
  const matched = rosterRoles.filter((r) => userHasAnyRole(currentUser, [r.roleId]));
  if (matched.length > 0) return matched;
  if (currentUser.role) {
    return [getRosterRoleMeta(currentUser.role, rosterRoles)];
  }
  return [];
}

function csvEscape(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function triggerCsvDownload(rows, filename) {
  const csv = '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadRosterCsv(days, rosterMap, year, month, resolveSlotNames, roleMeta, activeShifts) {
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
  triggerCsvDownload(
    rows,
    `roster-jaga-${roleMeta.roleId}_${year}-${String(month).padStart(2, '0')}.csv`
  );
}

export function downloadWorkHoursCsv({
  roleMeta,
  periodTitle,
  isYearly,
  year,
  month,
  activeShifts,
  visiblePeople,
  monthlyAggregate
}) {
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
  triggerCsvDownload(
    csvRows,
    `laporan-jam-kerja-${roleMeta.roleId}_${isYearly ? year : `${year}-${String(month).padStart(2, '0')}`}.csv`
  );
}
