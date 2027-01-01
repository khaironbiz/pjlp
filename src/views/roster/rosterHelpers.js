import { userHasAnyRole } from '../../services/authService.js';
import { ROSTER_ROLES, getDynamicPjlpServiceRoles } from '../../services/roleService.js';
import { getMonthNameID } from '../../utils/format.js';

export const DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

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
