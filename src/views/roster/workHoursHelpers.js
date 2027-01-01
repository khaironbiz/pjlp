import { computeShiftDurations, getShiftsForRole } from '../../services/adminService.js';
import { normalizeShiftSlots, normalizeRosterRoleId } from '../../services/rosterService.js';
import { getMonthNameID } from '../../utils/format.js';

export const WORK_HOURS_PERIODS = [
  { id: 'daily', label: 'Harian' },
  { id: 'weekly', label: 'Mingguan' },
  { id: 'monthly', label: 'Bulanan' },
  { id: 'semester', label: 'Semesteran' },
  { id: 'yearly', label: 'Tahunan' }
];

function parseIsoUTC(isoDate) {
  const [y, m, d] = String(isoDate || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

function formatIsoUTC(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Menghitung rentang Senin–Minggu (7 hari) yang memuat `anchorDateISO`.
 */
export function getWeekRangeISO(anchorDateISO) {
  const dt = parseIsoUTC(anchorDateISO);
  if (!dt) return { startISO: '', endISO: '', dates: [] };
  const utcDay = dt.getUTCDay(); // 0=Min, 1=Sen, ..., 6=Sab
  const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
  const monday = new Date(dt.getTime());
  monday.setUTCDate(dt.getUTCDate() + diffToMonday);

  const dates = [];
  for (let i = 0; i < 7; i += 1) {
    const cur = new Date(monday.getTime());
    cur.setUTCDate(monday.getUTCDate() + i);
    dates.push(formatIsoUTC(cur));
  }
  return {
    startISO: dates[0],
    endISO: dates[6],
    dates
  };
}

export function getSemesterMonths(semester) {
  return Number(semester) === 2 ? [7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5, 6];
}

function makeEmptyMonthly() {
  return Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    totalShifts: 0,
    grossHours: 0,
    breakHours: 0,
    effectiveHours: 0
  }));
}

/**
 * Agregasi jam kerja lintas seluruh role pegawai.
 * 1 pegawai (uid) yang bertugas di >1 role tetap tergabung dalam 1 baris dengan rincian `roles[]` & `byRole`.
 */
export function aggregateAllRolesWorkHours({
  rosterDocs = [],
  roleShiftSchedulesMap = {},
  rosterRoles = [],
  users = [],
  periodType = 'monthly',
  date = '',
  month = 1,
  semester = 1,
  year = new Date().getFullYear(),
  roleFilter = 'ALL'
}) {
  const roleLabelMap = Object.fromEntries(
    (rosterRoles || []).map((r) => [normalizeRosterRoleId(r.roleId), r.label || r.roleId])
  );
  const userByUid = Object.fromEntries(
    (users || []).filter((u) => u?.uid).map((u) => [u.uid, u])
  );

  // Precompute durasi per role
  const roleShiftsCache = {};
  const getRoleShiftDurMap = (rId) => {
    const key = normalizeRosterRoleId(rId);
    if (!roleShiftsCache[key]) {
      const list = getShiftsForRole(key, roleShiftSchedulesMap);
      roleShiftsCache[key] = {
        list,
        durByCode: Object.fromEntries(list.map((sh) => [sh.code, computeShiftDurations(sh)]))
      };
    }
    return roleShiftsCache[key];
  };

  // Tentukan filter tanggal/bulan sesuai periode
  const weekRange = periodType === 'weekly' ? getWeekRangeISO(date) : null;
  const weekDateSet = weekRange ? new Set(weekRange.dates) : null;
  const semMonths = periodType === 'semester' ? new Set(getSemesterMonths(semester)) : null;
  const targetYear = Number(year);
  const targetMonth = Number(month);

  const byPerson = {};
  const byRoleTotals = {};

  const ensurePerson = (uid, fallbackName = '') => {
    if (!byPerson[uid]) {
      const u = userByUid[uid];
      byPerson[uid] = {
        uid,
        name: u?.displayName || u?.username || fallbackName || uid,
        roles: [],
        byRole: {},
        totalShifts: 0,
        grossHours: 0,
        breakHours: 0,
        effectiveHours: 0,
        monthly: makeEmptyMonthly()
      };
    }
    return byPerson[uid];
  };

  for (const docData of rosterDocs || []) {
    if (!docData || !docData.shifts) continue;
    const docDate = String(docData.date || '');
    const parts = docDate.split('-');
    const docYear = Number(docData.year || parts[0]);
    const docMonth = Number(docData.month || parts[1]);
    const roleId = normalizeRosterRoleId(docData.roleId || 'supervisor');

    if (roleFilter !== 'ALL' && roleId !== normalizeRosterRoleId(roleFilter)) continue;

    if (periodType === 'daily' && docDate !== date) continue;
    if (periodType === 'weekly' && (!weekDateSet || !weekDateSet.has(docDate))) continue;
    if (periodType === 'monthly' && (docYear !== targetYear || docMonth !== targetMonth)) continue;
    if (periodType === 'semester' && (docYear !== targetYear || !semMonths?.has(docMonth))) continue;
    if (periodType === 'yearly' && docYear !== targetYear) continue;

    const { list: shiftList, durByCode } = getRoleShiftDurMap(roleId);
    const shiftCodes = new Set([
      ...shiftList.map((s) => s.code),
      ...Object.keys(docData.shifts || {})
    ]);

    for (const code of shiftCodes) {
      const slots = normalizeShiftSlots(docData.shifts[code]);
      if (slots.length === 0) continue;
      const dur = durByCode[code] || computeShiftDurations({ code, start: '07:00', end: '14:00', breakMinutes: 60 });

      for (const slot of slots) {
        const rec = ensurePerson(slot.uid, slot.name);
        if (!rec.roles.includes(roleId)) {
          rec.roles.push(roleId);
        }
        if (!rec.byRole[roleId]) {
          rec.byRole[roleId] = {
            roleId,
            label: roleLabelMap[roleId] || roleId,
            totalShifts: 0,
            grossHours: 0,
            breakHours: 0,
            effectiveHours: 0
          };
        }
        rec.byRole[roleId].totalShifts += 1;
        rec.byRole[roleId].grossHours += dur.grossHours;
        rec.byRole[roleId].breakHours += dur.breakHours;
        rec.byRole[roleId].effectiveHours += dur.effectiveHours;

        rec.totalShifts += 1;
        rec.grossHours += dur.grossHours;
        rec.breakHours += dur.breakHours;
        rec.effectiveHours += dur.effectiveHours;

        if (docMonth >= 1 && docMonth <= 12) {
          const mb = rec.monthly[docMonth - 1];
          mb.totalShifts += 1;
          mb.grossHours += dur.grossHours;
          mb.breakHours += dur.breakHours;
          mb.effectiveHours += dur.effectiveHours;
        }

        if (!byRoleTotals[roleId]) {
          byRoleTotals[roleId] = {
            roleId,
            label: roleLabelMap[roleId] || roleId,
            totalShifts: 0,
            grossHours: 0,
            breakHours: 0,
            effectiveHours: 0,
            uids: new Set()
          };
        }
        byRoleTotals[roleId].totalShifts += 1;
        byRoleTotals[roleId].grossHours += dur.grossHours;
        byRoleTotals[roleId].breakHours += dur.breakHours;
        byRoleTotals[roleId].effectiveHours += dur.effectiveHours;
        byRoleTotals[roleId].uids.add(slot.uid);
      }
    }
  }

  const people = Object.values(byPerson).map((p) => ({
    ...p,
    rolesLabel: p.roles.map((r) => roleLabelMap[r] || r).join(', ')
  }));

  const roleSummary = Object.values(byRoleTotals)
    .map((r) => ({
      roleId: r.roleId,
      label: r.label,
      employeeCount: r.uids.size,
      totalShifts: r.totalShifts,
      grossHours: r.grossHours,
      breakHours: r.breakHours,
      effectiveHours: r.effectiveHours
    }))
    .sort((a, b) => b.effectiveHours - a.effectiveHours);

  const totals = people.reduce(
    (acc, p) => {
      acc.employeeCount += 1;
      acc.totalShifts += p.totalShifts;
      acc.grossHours += p.grossHours;
      acc.breakHours += p.breakHours;
      acc.effectiveHours += p.effectiveHours;
      return acc;
    },
    { employeeCount: 0, totalShifts: 0, grossHours: 0, breakHours: 0, effectiveHours: 0 }
  );

  const monthlyAggregate = makeEmptyMonthly();
  for (const p of people) {
    for (let i = 0; i < 12; i += 1) {
      monthlyAggregate[i].totalShifts += p.monthly[i].totalShifts;
      monthlyAggregate[i].grossHours += p.monthly[i].grossHours;
      monthlyAggregate[i].breakHours += p.monthly[i].breakHours;
      monthlyAggregate[i].effectiveHours += p.monthly[i].effectiveHours;
    }
  }

  return { people, roleSummary, totals, monthlyAggregate };
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function downloadAllRolesWorkHoursCsv({
  periodTitle,
  periodType,
  semester,
  year,
  people = [],
  monthlyAggregate = []
}) {
  const header = [
    'Nama Pegawai',
    'Role',
    'Total Shift',
    'Jam Kerja',
    'Jam Istirahat',
    'Jam Kerja Efektif'
  ];
  const rows = [header.join(',')];

  for (const p of people) {
    rows.push(
      [
        escapeCsvCell(p.name),
        escapeCsvCell(p.rolesLabel || p.roles.join('; ')),
        p.totalShifts,
        Number(p.grossHours).toFixed(2),
        Number(p.breakHours).toFixed(2),
        Number(p.effectiveHours).toFixed(2)
      ].join(',')
    );
  }

  if (periodType === 'semester' || periodType === 'yearly') {
    const months = periodType === 'semester' ? getSemesterMonths(semester) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    rows.push('');
    rows.push(`Rincian Bulanan (${periodTitle})`);
    rows.push(['Bulan', 'Total Shift', 'Jam Kerja', 'Jam Istirahat', 'Jam Kerja Efektif'].join(','));
    for (const mNum of months) {
      const mb = monthlyAggregate[mNum - 1];
      if (!mb) continue;
      rows.push(
        [
          escapeCsvCell(`${getMonthNameID(mNum)} ${year}`),
          mb.totalShifts,
          Number(mb.grossHours).toFixed(2),
          Number(mb.breakHours).toFixed(2),
          Number(mb.effectiveHours).toFixed(2)
        ].join(',')
      );
    }
  }

  const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeSlug = String(periodTitle || 'rekap').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  a.href = url;
  a.download = `laporan-jam-kerja-semua-role-${safeSlug}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
