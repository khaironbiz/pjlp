import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHIFT_SCHEDULES,
  computeShiftDurations,
  getShiftInputWindow
} from '../src/services/adminService.js';
import { getTokenStatus } from '../src/services/registrationService.js';
import { normalizeShiftSlots } from '../src/services/rosterService.js';

describe('Shift Durations & Input Window (adminService.js)', () => {
  it('calculates day shift and midnight-crossing night shift durations', () => {
    const pagi = computeShiftDurations({ start: '07:00', end: '14:00', breakMinutes: 60 });
    expect(pagi.grossHours).toBe(7);
    expect(pagi.breakHours).toBe(1);
    expect(pagi.effectiveHours).toBe(6);

    const malam = computeShiftDurations({ start: '21:00', end: '07:00', breakMinutes: 60 });
    expect(malam.grossHours).toBe(10);
    expect(malam.effectiveHours).toBe(9);
  });

  it('evaluates shift input window across before, open, grace period, and after', () => {
    const before = getShiftInputWindow('2027-01-10', 'P', DEFAULT_SHIFT_SCHEDULES, new Date(2027, 0, 10, 6, 30));
    expect(before.status).toBe('before');
    expect(before.isOpen).toBe(false);

    const during = getShiftInputWindow('2027-01-10', 'P', DEFAULT_SHIFT_SCHEDULES, new Date(2027, 0, 10, 10, 0));
    expect(during.status).toBe('open');
    expect(during.isOpen).toBe(true);

    // Pagi ends 14:00 + 2h grace = 16:00
    const grace = getShiftInputWindow('2027-01-10', 'P', DEFAULT_SHIFT_SCHEDULES, new Date(2027, 0, 10, 15, 30));
    expect(grace.status).toBe('open');
    expect(grace.isOpen).toBe(true);

    const after = getShiftInputWindow('2027-01-10', 'P', DEFAULT_SHIFT_SCHEDULES, new Date(2027, 0, 10, 16, 1));
    expect(after.status).toBe('after');
    expect(after.isOpen).toBe(false);

    // Malam starts 2027-01-10 21:00, ends 2027-01-11 07:00, deadline 09:00
    const nightGrace = getShiftInputWindow('2027-01-10', 'M', DEFAULT_SHIFT_SCHEDULES, new Date(2027, 0, 11, 8, 30));
    expect(nightGrace.crossesMidnight).toBe(true);
    expect(nightGrace.isOpen).toBe(true);
  });
});

describe('Registration Token Validation (registrationService.js)', () => {
  const nowMs = Date.parse('2027-01-10T10:00:00.000Z');

  it('classifies active, inactive, expired, full, and invalid tokens', () => {
    expect(getTokenStatus(null, nowMs).code).toBe('invalid');
    expect(getTokenStatus({ active: false, quota: 5, usedCount: 0 }, nowMs).code).toBe('inactive');
    expect(
      getTokenStatus({ active: true, quota: 5, usedCount: 0, expiresAt: '2027-01-10T09:59:59.000Z' }, nowMs).code
    ).toBe('expired');
    expect(
      getTokenStatus({ active: true, quota: 5, usedCount: 5, expiresAt: '2027-01-11T10:00:00.000Z' }, nowMs).code
    ).toBe('full');

    const active = getTokenStatus(
      { active: true, quota: 5, usedCount: 2, expiresAt: '2027-01-11T10:00:00.000Z' },
      nowMs
    );
    expect(active.code).toBe('active');
    expect(active.valid).toBe(true);
  });
});

describe('Roster Slot Normalization (rosterService.js)', () => {
  it('deduplicates UIDs and handles single object or array', () => {
    expect(normalizeShiftSlots({ uid: 'u1', name: ' Budi ' })).toEqual([{ uid: 'u1', name: 'Budi' }]);
    expect(
      normalizeShiftSlots([
        { uid: 'u1', name: 'Budi' },
        { uid: 'u1', name: 'Budi Duplikat' },
        { uid: 'u2', name: 'Siti' },
        null
      ])
    ).toEqual([
      { uid: 'u1', name: 'Budi' },
      { uid: 'u2', name: 'Siti' }
    ]);
  });
});
