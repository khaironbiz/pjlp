import { describe, expect, it } from 'vitest';
import {
  aggregateAllRolesWorkHours,
  getSemesterMonths,
  getWeekRangeISO
} from '../src/views/roster/workHoursHelpers.js';

const ROLES = [
  { roleId: 'cleaner', label: 'Cleaner' },
  { roleId: 'asper', label: 'Asper' }
];

const SCHEDULES = {
  cleaner: [{ code: 'P', label: 'Pagi', start: '07:00', end: '14:00', breakMinutes: 60 }], // 7h gross, 1h break, 6h eff
  asper: [{ code: 'P', label: 'Pagi', start: '07:00', end: '15:00', breakMinutes: 60 }] // 8h gross, 1h break, 7h eff
};

const USERS = [
  { uid: 'u1', displayName: 'Andi' },
  { uid: 'u2', displayName: 'Budi' }
];

const SAMPLE_DOCS = [
  {
    date: '2027-01-31',
    year: 2027,
    month: 1,
    roleId: 'cleaner',
    shifts: { P: [{ uid: 'u1', name: 'Andi' }] }
  },
  {
    date: '2027-02-01',
    year: 2027,
    month: 2,
    roleId: 'asper',
    shifts: {
      P: [
        { uid: 'u1', name: 'Andi' },
        { uid: 'u2', name: 'Budi' }
      ]
    }
  },
  {
    date: '2027-08-10',
    year: 2027,
    month: 8,
    roleId: 'cleaner',
    shifts: { P: [{ uid: 'u2', name: 'Budi' }] }
  }
];

describe('workHoursHelpers (all roles)', () => {
  it('getWeekRangeISO handles cross-month Monday-Sunday range', () => {
    const wk = getWeekRangeISO('2027-02-01'); // Senin 1 Feb 2027
    expect(wk.startISO).toBe('2027-02-01');
    expect(wk.endISO).toBe('2027-02-07');
    expect(wk.dates).toHaveLength(7);

    const wkCross = getWeekRangeISO('2027-01-31'); // Minggu 31 Jan 2027
    expect(wkCross.startISO).toBe('2027-01-25');
    expect(wkCross.endISO).toBe('2027-01-31');
  });

  it('getSemesterMonths returns correct month arrays', () => {
    expect(getSemesterMonths(1)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(getSemesterMonths(2)).toEqual([7, 8, 9, 10, 11, 12]);
  });

  it('combines multiple roles for the same user into a single row', () => {
    const res = aggregateAllRolesWorkHours({
      rosterDocs: SAMPLE_DOCS,
      roleShiftSchedulesMap: SCHEDULES,
      rosterRoles: ROLES,
      users: USERS,
      periodType: 'yearly',
      year: 2027
    });

    const andi = res.people.find((p) => p.uid === 'u1');
    expect(andi.roles).toEqual(['cleaner', 'asper']);
    expect(andi.totalShifts).toBe(2);
    expect(andi.grossHours).toBe(15);
    expect(andi.breakHours).toBe(2);
    expect(andi.effectiveHours).toBe(13);

    const budi = res.people.find((p) => p.uid === 'u2');
    expect(budi.totalShifts).toBe(2);
    expect(budi.effectiveHours).toBe(13);
    expect(res.totals.employeeCount).toBe(2);
    expect(res.totals.totalShifts).toBe(4);
  });

  it('filters accurately by daily, semester, and roleFilter', () => {
    const daily = aggregateAllRolesWorkHours({
      rosterDocs: SAMPLE_DOCS,
      roleShiftSchedulesMap: SCHEDULES,
      rosterRoles: ROLES,
      users: USERS,
      periodType: 'daily',
      date: '2027-01-31',
      year: 2027
    });
    expect(daily.totals.totalShifts).toBe(1);
    expect(daily.people[0].uid).toBe('u1');

    const sem2 = aggregateAllRolesWorkHours({
      rosterDocs: SAMPLE_DOCS,
      roleShiftSchedulesMap: SCHEDULES,
      rosterRoles: ROLES,
      users: USERS,
      periodType: 'semester',
      semester: 2,
      year: 2027
    });
    expect(sem2.totals.totalShifts).toBe(1);
    expect(sem2.people[0].uid).toBe('u2');

    const onlyCleaner = aggregateAllRolesWorkHours({
      rosterDocs: SAMPLE_DOCS,
      roleShiftSchedulesMap: SCHEDULES,
      rosterRoles: ROLES,
      users: USERS,
      periodType: 'yearly',
      year: 2027,
      roleFilter: 'cleaner'
    });
    expect(onlyCleaner.totals.totalShifts).toBe(2);
  });
});
