import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase.js', () => ({
  db: null,
  isFirebaseConfigured: false
}));

import {
  LOCAL_CLEANER_PLACEMENTS_KEY,
  assignCleanerPlacement,
  computePlacementCoverage,
  copyPlacementsFromDate,
  deleteCleanerPlacement,
  formatPlacementsWhatsApp,
  getCleanerPlacement,
  getCleanerPlacementDocId,
  getCleanerPlacementsByDate,
  getLatestCleanerPlacement,
  proposeCleanerPlacement,
  reviewCleanerPlacement
} from '../src/services/cleanerPlacementService.js';

const mockStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStore.has(k) ? mockStore.get(k) : null),
  setItem: (k, v) => mockStore.set(k, String(v)),
  removeItem: (k) => mockStore.delete(k),
  clear: () => mockStore.clear()
};

const ALL_UNITS = [
  { unitId: 'igd', name: 'IGD', building: 'Gedung A', floor: 'Lt. 1', active: true },
  { unitId: 'icu', name: 'ICU', building: 'Gedung A', floor: 'Lt. 2', active: true },
  { unitId: 'farmasi', name: 'Farmasi', building: 'Gedung B', floor: 'Lt. 1', active: true },
  { unitId: 'poli', name: 'Poliklinik', building: 'Gedung B', floor: 'Lt. 2', active: true }
];

const MGMT_USER = { uid: 'mgmt-1', displayName: 'Manajemen PJLP', role: 'manajemen' };
const SPV_USER = { uid: 'spv-1', displayName: 'Supervisor Pagi', role: 'supervisor' };
const CLEANER_A = { uid: 'cln-1', displayName: 'Ahmad Cleaner', nip: '1001', role: 'cleaner' };
const CLEANER_B = { uid: 'cln-2', displayName: 'Budi Cleaner', nip: '1002', role: 'cleaner' };

beforeEach(() => {
  mockStore.clear();
});

describe('cleanerPlacementService', () => {
  it('builds deterministic doc id', () => {
    expect(getCleanerPlacementDocId('2027-01-01', 'p', 'cln-1')).toBe('2027-01-01__P__cln-1');
  });

  it('allows management to assign multiple rooms directly as assigned', async () => {
    const saved = await assignCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        shiftLabel: 'Pagi (P)',
        cleaner: CLEANER_A,
        unitIds: ['igd', 'icu'],
        allUnits: ALL_UNITS,
        note: 'Fokus area triase'
      },
      MGMT_USER
    );

    expect(saved.status).toBe('assigned');
    expect(saved.source).toBe('management_assigned');
    expect(saved.unitIds).toEqual(['igd', 'icu']);
    expect(saved.baseAssignedUnitIds).toEqual(['igd', 'icu']);
    expect(saved.units[0].addedBy).toBe('management');

    const fetched = await getCleanerPlacement({
      date: '2027-01-01',
      shiftCode: 'P',
      cleanerUid: 'cln-1'
    });
    expect(fetched?.unitIds).toEqual(['igd', 'icu']);
  });

  it('allows cleaner to propose rooms and supervisor to approve or reject', async () => {
    const proposed = await proposeCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        shiftLabel: 'Pagi (P)',
        unitIds: ['farmasi', 'poli'],
        allUnits: ALL_UNITS,
        note: 'Penempatan hari ini'
      },
      CLEANER_B
    );

    expect(proposed.status).toBe('proposed');
    expect(proposed.source).toBe('cleaner_proposed');
    expect(proposed.unitIds).toEqual(['farmasi', 'poli']);

    // Reject requires note
    await expect(
      reviewCleanerPlacement(
        { placementId: proposed.placementId, decision: 'rejected', reviewNote: '' },
        SPV_USER
      )
    ).rejects.toThrow();

    const approved = await reviewCleanerPlacement(
      {
        placementId: proposed.placementId,
        decision: 'approved',
        reviewNote: 'Laporan kebersihan lengkap'
      },
      SPV_USER
    );
    expect(approved.status).toBe('approved');
    expect(approved.reviewedBy.uid).toBe('spv-1');

    // Cleaner cannot modify after approved
    await expect(
      proposeCleanerPlacement(
        {
          date: '2027-01-01',
          shiftCode: 'P',
          unitIds: ['igd'],
          allUnits: ALL_UNITS
        },
        CLEANER_B
      )
    ).rejects.toThrow();
  });

  it('preserves management base rooms when cleaner adds backup room', async () => {
    await assignCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        cleaner: CLEANER_A,
        unitIds: ['igd'],
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );

    const backupProposal = await proposeCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        unitIds: ['farmasi'],
        allUnits: ALL_UNITS,
        note: 'Backup rekan izin'
      },
      CLEANER_A
    );

    expect(backupProposal.status).toBe('proposed');
    expect(backupProposal.unitIds).toEqual(['igd', 'farmasi']);
    expect(backupProposal.baseAssignedUnitIds).toEqual(['igd']);
    expect(backupProposal.units.find((u) => u.unitId === 'igd')?.addedBy).toBe('management');
    expect(backupProposal.units.find((u) => u.unitId === 'farmasi')?.addedBy).toBe('cleaner');
  });

  it('copies yesterday placements without overwriting existing target placements', async () => {
    await assignCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        cleaner: CLEANER_A,
        unitIds: ['igd', 'icu'],
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );
    await assignCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        cleaner: CLEANER_B,
        unitIds: ['farmasi'],
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );
    // Target already has CLEANER_B
    await assignCleanerPlacement(
      {
        date: '2027-01-02',
        shiftCode: 'P',
        cleaner: CLEANER_B,
        unitIds: ['poli'],
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );

    const res = await copyPlacementsFromDate(
      {
        sourceDate: '2027-01-01',
        targetDate: '2027-01-02',
        shiftCode: 'P',
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );

    expect(res.copiedCount).toBe(1);
    expect(res.skippedCount).toBe(1);

    const day2 = await getCleanerPlacementsByDate('2027-01-02', 'P');
    expect(day2).toHaveLength(2);
    expect(day2.find((p) => p.cleaner.uid === 'cln-1')?.unitIds).toEqual(['igd', 'icu']);
    expect(day2.find((p) => p.cleaner.uid === 'cln-2')?.unitIds).toEqual(['poli']);

    // Latest placement before 2027-01-03 for CLEANER_A
    const latest = await getLatestCleanerPlacement('cln-1', '2027-01-03');
    expect(latest?.date).toBe('2027-01-02');
  });

  it('computes uncovered rooms, multi-cleaner rooms, and report realization', async () => {
    const p1 = await assignCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        cleaner: CLEANER_A,
        unitIds: ['igd', 'icu'],
        allUnits: ALL_UNITS
      },
      MGMT_USER
    );
    const p2 = await proposeCleanerPlacement(
      {
        date: '2027-01-01',
        shiftCode: 'P',
        unitIds: ['igd', 'farmasi'],
        allUnits: ALL_UNITS
      },
      CLEANER_B
    );

    const reports = [
      { unitId: 'igd', cleaner: { uid: 'cln-1' }, status: 'submitted' },
      { unitId: 'farmasi', cleaner: { uid: 'cln-2' }, status: 'approved' }
    ];

    const cov = computePlacementCoverage({
      placements: [p1, p2],
      activeUnits: ALL_UNITS,
      cleanerReports: reports,
      scheduledCleaners: [CLEANER_A, CLEANER_B]
    });

    expect(cov.coveredUnitsCount).toBe(3); // igd, icu, farmasi
    expect(cov.uncoveredUnits.map((u) => u.unitId)).toEqual(['poli']);
    expect(cov.totalAssignedRoomSlots).toBe(4);
    expect(cov.reportedRoomSlots).toBe(2);
    expect(cov.roomRows.find((r) => r.unit.unitId === 'igd')?.cleaners).toHaveLength(2);
    expect(cov.proposedCount).toBe(1);

    const wa = formatPlacementsWhatsApp({
      date: '2027-01-01',
      shiftLabel: 'Pagi (P)',
      placements: [p1, p2],
      uncoveredUnits: cov.uncoveredUnits
    });
    expect(wa).toContain('Ahmad Cleaner');
    expect(wa).toContain('Poliklinik');

    await deleteCleanerPlacement(p2.placementId);
    expect(JSON.parse(localStorage.getItem(LOCAL_CLEANER_PLACEMENTS_KEY))[p2.placementId]).toBeUndefined();
  });
});
