import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase.js', () => ({
  db: null,
  isFirebaseConfigured: false
}));

import {
  assignAsperPlacement,
  computeAsperPlacementSummary,
  deleteAsperPlacement,
  getAsperPlacement,
  getAsperPlacementDocId,
  getAsperPlacementsByDate,
  getLatestAsperPlacement,
  proposeAsperPlacement,
  reviewAsperPlacement
} from '../src/services/asperPlacementService.js';
import {
  buildAsperReportItems,
  computeAsperReportSummary,
  queryAsperReports,
  saveAsperReport,
  verifyAsperReport
} from '../src/services/asperReportService.js';

const mockStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStore.has(k) ? mockStore.get(k) : null),
  setItem: (k, v) => mockStore.set(k, String(v)),
  removeItem: (k) => mockStore.delete(k),
  clear: () => mockStore.clear()
};

const UNITS = [
  { unitId: 'icu', name: 'ICU', building: 'Gedung A', floor: 'Lt. 2', active: true },
  { unitId: 'ri4', name: 'Rawat Inap Lt.4', building: 'Gedung A', floor: 'Lt. 4', active: true }
];
const ASPER = { uid: 'a1', displayName: 'Siti', role: 'asper', nip: '123' };
const MGMT = { uid: 'm1', displayName: 'Koordinator', role: 'manajemen' };
const SPV = { uid: 's1', displayName: 'Budi', role: 'supervisor' };

const TASKS = [
  { taskId: 't1', title: 'Bed making', unitLabel: 'bed', category: 'Rutin', defaultQty: 6, active: true },
  { taskId: 't2', title: 'Antar pasien', unitLabel: 'kali', category: 'Tambahan', defaultQty: 2, active: true },
  { taskId: 't3', title: 'Nonaktif', unitLabel: 'kali', category: 'Rutin', defaultQty: 1, active: false }
];

beforeEach(() => mockStore.clear());

describe('asperPlacementService', () => {
  it('membuat ID dokumen deterministik', () => {
    expect(getAsperPlacementDocId('2027-01-01', 'p', 'a1')).toBe('2027-01-01__P__a1');
  });

  it('Asper mengajukan penempatan multi-ruangan (proposed)', async () => {
    const saved = await proposeAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', unitIds: ['icu', 'ri4'], allUnits: UNITS },
      ASPER
    );
    expect(saved.status).toBe('proposed');
    expect(saved.source).toBe('asper_proposed');
    expect(saved.unitIds).toEqual(['icu', 'ri4']);
    const found = await getAsperPlacement({ date: '2027-01-01', shiftCode: 'P', asperUid: 'a1' });
    expect(found.asper.name).toBe('Siti');
  });

  it('menolak pengajuan tanpa ruangan', async () => {
    await expect(
      proposeAsperPlacement({ date: '2027-01-01', shiftCode: 'P', unitIds: [], allUnits: UNITS }, ASPER)
    ).rejects.toThrow();
  });

  it('penugasan Manajemen lalu backup Asper mempertahankan ruangan dasar', async () => {
    await assignAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', asper: ASPER, unitIds: ['icu'], allUnits: UNITS },
      MGMT
    );
    const next = await proposeAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', unitIds: ['ri4'], allUnits: UNITS },
      ASPER
    );
    expect(next.status).toBe('proposed');
    expect(next.source).toBe('management_assigned');
    expect(next.baseAssignedUnitIds).toEqual(['icu']);
    expect(next.unitIds).toEqual(['icu', 'ri4']);
  });

  it('review: setuju, tolak wajib catatan, dan Asper tidak bisa ubah setelah approved', async () => {
    const p = await proposeAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', unitIds: ['icu'], allUnits: UNITS },
      ASPER
    );
    await expect(
      reviewAsperPlacement({ placementId: p.placementId, decision: 'rejected' }, SPV)
    ).rejects.toThrow();
    const approved = await reviewAsperPlacement(
      { placementId: p.placementId, decision: 'approved' },
      SPV
    );
    expect(approved.status).toBe('approved');
    await expect(
      proposeAsperPlacement(
        { date: '2027-01-01', shiftCode: 'P', unitIds: ['ri4'], allUnits: UNITS },
        ASPER
      )
    ).rejects.toThrow();
  });

  it('daftar per tanggal/shift, terbaru, dan hapus', async () => {
    await proposeAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', unitIds: ['icu'], allUnits: UNITS },
      ASPER
    );
    expect(await getAsperPlacementsByDate('2027-01-01', 'P')).toHaveLength(1);
    expect(await getAsperPlacementsByDate('2027-01-01', 'S')).toHaveLength(0);
    const latest = await getLatestAsperPlacement('a1', '2027-01-02');
    expect(latest.unitIds).toEqual(['icu']);
    await deleteAsperPlacement('2027-01-01__P__a1');
    expect(await getAsperPlacementsByDate('2027-01-01')).toHaveLength(0);
  });
});

describe('asperReportService', () => {
  it('membangun item dari master tugas aktif & menghitung capaian', () => {
    const items = buildAsperReportItems(TASKS);
    expect(items).toHaveLength(2);
    expect(items[0].plannedQty).toBe(6);
    items[0].checked = true;
    items[0].actualQty = 3;
    const sum = computeAsperReportSummary(items);
    expect(sum).toMatchObject({ totalTasks: 1, totalPlannedQty: 6, totalActualQty: 3, achievementPct: 50 });
  });

  it('wajib punya penempatan sebelum lapor', async () => {
    await expect(
      saveAsperReport(
        { date: '2027-01-01', shiftCode: 'P', placement: null, items: [], status: 'draft' },
        ASPER
      )
    ).rejects.toThrow();
  });

  it('alur draft → kirim → revisi → kirim ulang → setujui & kunci', async () => {
    const placement = await proposeAsperPlacement(
      { date: '2027-01-01', shiftCode: 'P', unitIds: ['icu'], allUnits: UNITS },
      ASPER
    );
    const items = buildAsperReportItems(TASKS);
    items[0].checked = true;
    items[0].actualQty = 6;

    await expect(
      saveAsperReport(
        { date: '2027-01-01', shiftCode: 'P', placement, items: buildAsperReportItems(TASKS), status: 'submitted' },
        ASPER
      )
    ).rejects.toThrow();

    const draft = await saveAsperReport(
      { date: '2027-01-01', shiftCode: 'P', placement, items, status: 'draft' },
      ASPER
    );
    expect(draft.status).toBe('draft');
    expect(draft.placementStatus).toBe('proposed');

    const sent = await saveAsperReport(
      { date: '2027-01-01', shiftCode: 'P', placement, items, status: 'submitted' },
      ASPER
    );
    expect(sent.summary.achievementPct).toBe(100);

    await expect(verifyAsperReport(sent.reportId, { decision: 'revision' }, SPV)).rejects.toThrow();
    const rev = await verifyAsperReport(sent.reportId, { decision: 'revision', note: 'Lengkapi' }, SPV);
    expect(rev.status).toBe('revision');
    expect(rev.hadRevision).toBe(true);

    await saveAsperReport({ date: '2027-01-01', shiftCode: 'P', placement, items, status: 'submitted' }, ASPER);
    const ok = await verifyAsperReport(sent.reportId, { decision: 'approved' }, SPV);
    expect(ok.verification.locked).toBe(true);

    await expect(
      saveAsperReport({ date: '2027-01-01', shiftCode: 'P', placement, items, status: 'draft' }, ASPER)
    ).rejects.toThrow();

    const list = await queryAsperReports({ uid: 'a1', year: 2027, month: 1 });
    expect(list).toHaveLength(1);

    const summary = computeAsperPlacementSummary({ placements: [placement], reports: list });
    expect(summary.reported).toBe(1);
    expect(summary.verified).toBe(1);
  });
});
