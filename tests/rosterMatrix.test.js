import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase.js', () => ({
  db: null,
  isFirebaseConfigured: false
}));

import {
  getMonthlyRosters,
  saveRosterDate,
  saveRosterDatesBatch
} from '../src/services/rosterService.js';
import { generateVerificationCode } from '../src/utils/dialog.js';
import {
  MULTI_SHIFT_PREFIX,
  applyCustomUserOrder,
  applyMatrixChangesToRosterDoc,
  buildCopiedPeriodOverrides,
  decodeMatrixCellValue,
  detectNightToMorningWarnings,
  encodeMatrixCellValue,
  formatMatrixCellLabel,
  getDaysInMonth,
  getMonthPeriods,
  getNextCycledShiftValue,
  getPeriodIndexForDay,
  moveUidBeforeTarget,
  shiftUidInOrder
} from '../src/views/roster/rosterHelpers.js';

const mockStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStore.has(k) ? mockStore.get(k) : null),
  setItem: (k, v) => mockStore.set(k, String(v)),
  removeItem: (k) => mockStore.delete(k),
  clear: () => mockStore.clear()
};

const ADMIN = { uid: 'admin-1', displayName: 'Admin Sistem', role: 'admin', active: true };

beforeEach(() => {
  mockStore.clear();
});

describe('getMonthPeriods (pembagian 3 periode ~10 hari)', () => {
  it('membagi bulan 31 hari menjadi 1-10, 11-20, 21-31', () => {
    const periods = getMonthPeriods(2027, 1);
    expect(periods).toHaveLength(3);
    expect(periods[0].label).toBe('Tgl 1–10');
    expect(periods[0].days).toHaveLength(10);
    expect(periods[1].label).toBe('Tgl 11–20');
    expect(periods[1].days).toHaveLength(10);
    expect(periods[2].label).toBe('Tgl 21–31');
    expect(periods[2].days).toHaveLength(11);
  });

  it('membagi bulan Februari 28 hari menjadi 1-10, 11-20, 21-28', () => {
    const periods = getMonthPeriods(2027, 2);
    expect(periods[2].label).toBe('Tgl 21–28');
    expect(periods[2].days).toHaveLength(8);
  });

  it('membagi bulan Februari kabisat 29 hari menjadi 1-10, 11-20, 21-29', () => {
    const periods = getMonthPeriods(2028, 2);
    expect(periods[2].label).toBe('Tgl 21–29');
    expect(periods[2].days).toHaveLength(9);
  });

  it('menentukan indeks periode berdasarkan tanggal', () => {
    expect(getPeriodIndexForDay(1)).toBe(0);
    expect(getPeriodIndexForDay(10)).toBe(0);
    expect(getPeriodIndexForDay(11)).toBe(1);
    expect(getPeriodIndexForDay(20)).toBe(1);
    expect(getPeriodIndexForDay(21)).toBe(2);
    expect(getPeriodIndexForDay(31)).toBe(2);
  });
});

describe('encode/decode/cycle nilai sel matriks', () => {
  it('mendukung kosong, 1 shift, dan multi-shift', () => {
    expect(encodeMatrixCellValue([])).toBe('');
    expect(encodeMatrixCellValue(['P'])).toBe('P');
    expect(encodeMatrixCellValue(['P', 'S'])).toBe(`${MULTI_SHIFT_PREFIX}P+S`);

    expect(decodeMatrixCellValue('')).toEqual([]);
    expect(decodeMatrixCellValue('S')).toEqual(['S']);
    expect(decodeMatrixCellValue(`${MULTI_SHIFT_PREFIX}P+S`)).toEqual(['P', 'S']);

    expect(formatMatrixCellLabel('')).toBe('-');
    expect(formatMatrixCellLabel('M')).toBe('M');
    expect(formatMatrixCellLabel(`${MULTI_SHIFT_PREFIX}P+S`)).toBe('P+S');
  });

  it('memutar shift dengan benar pada mode klik cepat', () => {
    const codes = ['P', 'S', 'M'];
    expect(getNextCycledShiftValue('', codes)).toBe('P');
    expect(getNextCycledShiftValue('P', codes)).toBe('S');
    expect(getNextCycledShiftValue('S', codes)).toBe('M');
    expect(getNextCycledShiftValue('M', codes)).toBe('');
    expect(getNextCycledShiftValue(`${MULTI_SHIFT_PREFIX}P+S`, codes)).toBe('P');
  });
});

describe('applyMatrixChangesToRosterDoc', () => {
  const roleUsers = [
    { uid: 'u1', name: 'Ahmad' },
    { uid: 'u2', name: 'Budi' }
  ];
  const userNameByUid = { u1: 'Ahmad', u2: 'Budi' };

  it('mempertahankan note, swappedFrom, user luar roleUsers, dan multi-shift yang tidak diubah', () => {
    const existingDoc = {
      date: '2027-01-05',
      roleId: 'cleaner',
      note: 'Libur bersama',
      shifts: {
        P: [
          {
            uid: 'u1',
            name: 'Ahmad',
            swappedFrom: { uid: 'u3', name: 'Citra', swapId: 'sw-1' }
          },
          { uid: 'u-inactive', name: 'User Lama' }
        ],
        S: [{ uid: 'u1', name: 'Ahmad' }],
        M: []
      }
    };

    const result = applyMatrixChangesToRosterDoc({
      existingDoc,
      date: '2027-01-05',
      roleId: 'cleaner',
      shiftCodes: ['P', 'S', 'M'],
      roleUsers,
      userNameByUid,
      cellValueByUid: {
        u1: `${MULTI_SHIFT_PREFIX}P+S`, // tetap multi-shift
        u2: 'M' // diubah ke Malam
      }
    });

    expect(result.note).toBe('Libur bersama');
    expect(result.shifts.P).toEqual([
      { uid: 'u-inactive', name: 'User Lama' },
      {
        uid: 'u1',
        name: 'Ahmad',
        swappedFrom: { uid: 'u3', name: 'Citra', swapId: 'sw-1' }
      }
    ]);
    expect(result.shifts.S).toEqual([{ uid: 'u1', name: 'Ahmad' }]);
    expect(result.shifts.M).toEqual([{ uid: 'u2', name: 'Budi' }]);
  });
});

describe('detectNightToMorningWarnings & buildCopiedPeriodOverrides', () => {
  it('mendeteksi pola Malam -> Pagi termasuk lintas batas periode 10 ke 11', () => {
    const days = getDaysInMonth(2027, 1);
    const schedule = {
      '2027-01-10': 'M',
      '2027-01-11': 'P',
      '2027-01-15': 'M',
      '2027-01-16': 'S'
    };
    const warnings = detectNightToMorningWarnings(days, (iso) => schedule[iso] || '');
    expect(warnings.has('2027-01-11')).toBe(true);
    expect(warnings.has('2027-01-16')).toBe(false);
    expect(warnings.size).toBe(1);
  });

  it('menyalin pola dari periode 1 (1-10) ke periode 2 (11-20)', () => {
    const periods = getMonthPeriods(2027, 1);
    const roleUsers = [{ uid: 'u1', name: 'Ahmad' }];
    const source = {
      '2027-01-01': 'P',
      '2027-01-02': 'S',
      '2027-01-10': 'M'
    };
    const copied = buildCopiedPeriodOverrides({
      prevPeriodDays: periods[0].days,
      targetPeriodDays: periods[1].days,
      roleUsers,
      getSourceCellValue: (_uid, iso) => source[iso] || ''
    });

    expect(copied['u1__2027-01-11']).toBe('P');
    expect(copied['u1__2027-01-12']).toBe('S');
    expect(copied['u1__2027-01-20']).toBe('M');
  });
});

describe('saveRosterDatesBatch (local fallback)', () => {
  it('menyimpan banyak tanggal sekaligus dan mempertahankan field existing seperti confirmations & note', async () => {
    await saveRosterDate(
      {
        date: '2027-01-01',
        roleId: 'cleaner',
        note: 'Catatan awal',
        shifts: { P: [{ uid: 'u1', name: 'Ahmad' }], S: [], M: [] }
      },
      ADMIN
    );

    const saved = await saveRosterDatesBatch(
      [
        {
          date: '2027-01-01',
          roleId: 'cleaner',
          shifts: { P: [], S: [{ uid: 'u1', name: 'Ahmad' }], M: [] }
        },
        {
          date: '2027-01-02',
          roleId: 'cleaner',
          shifts: { P: [{ uid: 'u2', name: 'Budi' }], S: [], M: [] }
        }
      ],
      ADMIN
    );

    expect(Object.keys(saved).sort()).toEqual(['2027-01-01', '2027-01-02']);

    const monthly = await getMonthlyRosters(2027, 1, 'cleaner');
    expect(monthly['2027-01-01'].note).toBe('Catatan awal');
    expect(monthly['2027-01-01'].shifts.S).toEqual([{ uid: 'u1', name: 'Ahmad' }]);
    expect(monthly['2027-01-02'].shifts.P).toEqual([{ uid: 'u2', name: 'Budi' }]);
  });
});

describe('generateVerificationCode', () => {
  it('menghasilkan kode numerik 4 digit yang valid', () => {
    for (let i = 0; i < 20; i += 1) {
      const code = generateVerificationCode(4);
      expect(code).toMatch(/^\d{4}$/);
      expect(Number(code)).toBeGreaterThanOrEqual(1000);
      expect(Number(code)).toBeLessThanOrEqual(9999);
    }
  });
});

describe('custom user order helpers', () => {
  const users = [
    { uid: 'u1', name: 'Ahmad' },
    { uid: 'u2', name: 'Budi' },
    { uid: 'u3', name: 'Citra' },
    { uid: 'u4', name: 'Dina' }
  ];

  it('mengurutkan user sesuai customOrderUids dan menaruh user baru di bawah A-Z', () => {
    const ordered = applyCustomUserOrder(users, ['u3', 'u1']);
    expect(ordered.map((u) => u.uid)).toEqual(['u3', 'u1', 'u2', 'u4']);
  });

  it('menggeser posisi naik (-1) dan turun (+1) dengan aman di batas ujung', () => {
    const uids = ['u1', 'u2', 'u3'];
    expect(shiftUidInOrder(uids, 'u2', -1)).toEqual(['u2', 'u1', 'u3']);
    expect(shiftUidInOrder(uids, 'u2', 1)).toEqual(['u1', 'u3', 'u2']);
    expect(shiftUidInOrder(uids, 'u1', -1)).toEqual(['u1', 'u2', 'u3']);
    expect(shiftUidInOrder(uids, 'u3', 1)).toEqual(['u1', 'u2', 'u3']);
  });

  it('memindahkan user ke posisi target via drag-and-drop', () => {
    const uids = ['u1', 'u2', 'u3', 'u4'];
    expect(moveUidBeforeTarget(uids, 'u4', 'u2')).toEqual(['u1', 'u4', 'u2', 'u3']);
    expect(moveUidBeforeTarget(uids, 'u1', 'u3')).toEqual(['u2', 'u3', 'u1', 'u4']);
  });
});
