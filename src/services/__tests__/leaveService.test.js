import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LEAVE_CONFIG,
  addMonthsISO,
  calculateLeaveDuration,
  canApproveLeaveRequest,
  validateLeaveRequest
} from '../leaveService.js';

describe('leaveService', () => {
  it('addMonthsISO menghitung bulan kalender inklusif (10 Jan + 3 bln = 10 Apr)', () => {
    expect(addMonthsISO('2027-01-10', 3)).toBe('2027-04-10');
    expect(addMonthsISO('2027-01-10', 2)).toBe('2027-03-10');
    // Penyesuaian akhir bulan (31 Jan + 1 bln -> 28 Feb 2027 non-kabisat)
    expect(addMonthsISO('2027-01-31', 1)).toBe('2027-02-28');
  });

  it('calculateLeaveDuration membedakan pegawai shift vs non-shift + tanggal merah', () => {
    // 2027-01-01 adalah Jumat (libur tahun baru), 02 Sabtu, 03 Minggu, 04 Senin, 05 Selasa
    const holidays = [{ date: '2027-01-01', name: 'Tahun Baru' }];

    const shiftRes = calculateLeaveDuration({
      startDate: '2027-01-01',
      endDate: '2027-01-05',
      isShiftWorker: true,
      holidays
    });
    expect(shiftRes.countedDays).toBe(5);
    expect(shiftRes.excludedWeekendDays).toBe(0);
    expect(shiftRes.excludedHolidayDays).toBe(0);

    const nonShiftRes = calculateLeaveDuration({
      startDate: '2027-01-01',
      endDate: '2027-01-05',
      isShiftWorker: false,
      holidays
    });
    expect(nonShiftRes.countedDays).toBe(2); // Senin 4 & Selasa 5 saja
    expect(nonShiftRes.excludedWeekendDays).toBe(2);
    expect(nonShiftRes.excludedHolidayDays).toBe(1);
  });

  it('validasi cuti tahunan menghormati kuota 12 hari per tahun', () => {
    const existing = [
      {
        id: 'l1',
        uid: 'u1',
        leaveType: 'annual',
        year: 2027,
        startDate: '2027-02-01',
        endDate: '2027-02-10',
        durationDays: 10,
        status: 'approved'
      }
    ];
    const fail = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'annual',
      startDate: '2027-03-01',
      endDate: '2027-03-03', // 3 hari -> total 13 > 12
      reason: 'Liburan',
      units: ['igd'],
      isShiftWorker: true,
      existingRequests: existing
    });
    expect(fail.ok).toBe(false);

    const ok = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'annual',
      startDate: '2027-03-01',
      endDate: '2027-03-02', // 2 hari -> total 12
      reason: 'Liburan',
      units: ['igd'],
      isShiftWorker: true,
      existingRequests: existing
    });
    expect(ok.ok).toBe(true);
  });

  it('cuti sakit non-rawat maks 2 hari, rawat inap wajib bukti & maks 2 bulan', () => {
    const tooLong = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'sick',
      startDate: '2027-03-01',
      endDate: '2027-03-03',
      isHospitalized: false,
      reason: 'Demam',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(tooLong.ok).toBe(false);

    const noProof = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'sick',
      startDate: '2027-01-10',
      endDate: '2027-02-10',
      isHospitalized: true,
      proofFile: null,
      reason: 'Rawat inap',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(noProof.ok).toBe(false);

    const validHosp = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'sick',
      startDate: '2027-01-10',
      endDate: '2027-03-10',
      isHospitalized: true,
      proofFile: { name: 'surat_rawat.pdf', url: 'https://example.com/a.pdf' },
      reason: 'Rawat inap RS',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(validHosp.ok).toBe(true);

    const overTwoMonths = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'sick',
      startDate: '2027-01-10',
      endDate: '2027-03-11',
      isHospitalized: true,
      proofFile: { name: 'surat_rawat.pdf', url: 'https://example.com/a.pdf' },
      reason: 'Rawat inap RS',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(overTwoMonths.ok).toBe(false);
  });

  it('cuti melahirkan maks 3 bulan inklusif (10 Jan s.d. 10 Apr)', () => {
    const ok = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'maternity',
      startDate: '2027-01-10',
      endDate: '2027-04-10',
      reason: 'Melahirkan',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(ok.ok).toBe(true);

    const over = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'maternity',
      startDate: '2027-01-10',
      endDate: '2027-04-11',
      reason: 'Melahirkan',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(over.ok).toBe(false);
  });

  it('cuti alasan penting maks 5 hari dan mengikuti perubahan Master Cuti', () => {
    const over = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'important',
      startDate: '2027-05-01',
      endDate: '2027-05-06',
      reason: 'Urusan keluarga',
      units: ['igd'],
      isShiftWorker: true
    });
    expect(over.ok).toBe(false);

    const customCfg = {
      ...DEFAULT_LEAVE_CONFIG,
      important: { ...DEFAULT_LEAVE_CONFIG.important, maxValue: 7 }
    };
    const okWithCustom = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'important',
      startDate: '2027-05-01',
      endDate: '2027-05-06',
      reason: 'Urusan keluarga',
      units: ['igd'],
      isShiftWorker: true,
      leaveConfig: customCfg
    });
    expect(okWithCustom.ok).toBe(true);
  });

  it('menolak pengajuan jika pegawai belum punya penempatan ruangan', () => {
    const res = validateLeaveRequest({
      uid: 'u1',
      leaveType: 'annual',
      startDate: '2027-06-01',
      endDate: '2027-06-02',
      reason: 'Cuti',
      units: [],
      requirePlacement: true
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/penempatan/i);
  });

  it('canApproveLeaveRequest mendukung Admin, Manajemen Role, dan Ka.Ru sesuai penempatan', () => {
    const req = {
      uid: 'emp1',
      roleId: 'cleaner',
      units: ['igd'],
      status: 'pending'
    };

    expect(canApproveLeaveRequest({ uid: 'adm', role: 'admin', roles: ['admin'], active: true }, req)).toBe(true);
    expect(
      canApproveLeaveRequest(
        { uid: 'mgr1', role: 'manajemen', roles: ['manajemen'], managedRoles: ['cleaner'], active: true },
        req
      )
    ).toBe(true);
    expect(
      canApproveLeaveRequest(
        { uid: 'mgr2', role: 'manajemen', roles: ['manajemen'], managedRoles: ['porter'], active: true },
        req
      )
    ).toBe(false);
    expect(
      canApproveLeaveRequest({ uid: 'kr1', role: 'karu', roles: ['karu'], units: ['igd'], active: true }, req)
    ).toBe(true);
    expect(
      canApproveLeaveRequest({ uid: 'kr2', role: 'karu', roles: ['karu'], units: ['icu'], active: true }, req)
    ).toBe(false);
    expect(
      canApproveLeaveRequest(
        { uid: 'kr1', role: 'karu', roles: ['karu'], units: ['igd'], active: true },
        { ...req, units: [] }
      )
    ).toBe(false);
  });
});
