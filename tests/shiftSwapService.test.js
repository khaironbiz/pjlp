import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/firebase.js', () => ({
  db: null,
  isFirebaseConfigured: false
}));

import {
  getRosterByDate,
  saveRosterDate
} from '../src/services/rosterService.js';
import {
  canApproveSwapRequest,
  cancelSwapRequest,
  createSwapRequest,
  decideSwapRequest,
  getEffectiveSwapStatus,
  isSwapExpired,
  listSwapRequests,
  respondSwapAsPeer,
  validateSwap
} from '../src/services/shiftSwapService.js';

const mockStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStore.has(k) ? mockStore.get(k) : null),
  setItem: (k, v) => mockStore.set(k, String(v)),
  removeItem: (k) => mockStore.delete(k),
  clear: () => mockStore.clear()
};

const ADMIN = { uid: 'admin-1', displayName: 'Admin Sistem', role: 'admin', active: true };
const SPV_1 = { uid: 'spv-1', displayName: 'Ns. Budi', role: 'supervisor', active: true };
const SPV_2 = { uid: 'spv-2', displayName: 'Ns. Siti', role: 'supervisor', active: true };
const MGMT = { uid: 'mgmt-1', displayName: 'Manajemen', role: 'manajemen', active: true };
const CLEANER_A = { uid: 'cln-1', displayName: 'Ahmad', role: 'cleaner', active: true };
const CLEANER_B = { uid: 'cln-2', displayName: 'Budi', role: 'cleaner', active: true };
const CLEANER_C = { uid: 'cln-3', displayName: 'Citra', role: 'cleaner', active: true };
const ASPER_A = { uid: 'asp-1', displayName: 'Dina', role: 'asper', active: true };

beforeEach(() => {
  mockStore.clear();
});

describe('validateSwap (pure rules)', () => {
  const roster20 = {
    date: '2027-01-20',
    roleId: 'cleaner',
    shifts: {
      P: [{ uid: 'cln-1', name: 'Ahmad' }],
      S: [{ uid: 'cln-3', name: 'Citra' }]
    }
  };
  const roster22 = {
    date: '2027-01-22',
    roleId: 'cleaner',
    shifts: {
      S: [{ uid: 'cln-2', name: 'Budi' }]
    }
  };

  it('accepts valid swap up to H-1 (e.g. today 2027-01-19 for 2027-01-20)', () => {
    const res = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      todayISO: '2027-01-19'
    });
    expect(res.valid).toBe(true);
  });

  it('rejects swap on H-0 or past earliest swapped date', () => {
    const res = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      todayISO: '2027-01-20'
    });
    expect(res.valid).toBe(false);
    expect(res.code).toBe('PAST_DEADLINE');
  });

  it('rejects swap with different role or inactive peer or same user', () => {
    const diffRole = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: ASPER_A,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      todayISO: '2027-01-10'
    });
    expect(diffRole.valid).toBe(false);
    expect(diffRole.code).toBe('ROLE_MISMATCH');

    const sameUser = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_A,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      todayISO: '2027-01-10'
    });
    expect(sameUser.valid).toBe(false);
    expect(sameUser.code).toBe('SAME_USER');

    const inactive = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: { ...CLEANER_B, active: false },
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      todayISO: '2027-01-10'
    });
    expect(inactive.valid).toBe(false);
    expect(inactive.code).toBe('INACTIVE_USER');
  });

  it('rejects bareng: same date & shift or peer/requester already in target slot', () => {
    const bothOn20P = {
      date: '2027-01-20',
      roleId: 'cleaner',
      shifts: {
        P: [
          { uid: 'cln-1', name: 'Ahmad' },
          { uid: 'cln-2', name: 'Budi' }
        ]
      }
    };

    const sameSlot = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-20', shiftCode: 'P' },
      rosterDocA: bothOn20P,
      rosterDocB: bothOn20P,
      todayISO: '2027-01-10'
    });
    expect(sameSlot.valid).toBe(false);
    expect(sameSlot.code).toBe('SAME_DATE_SHIFT');

    const peerAlreadyInA = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: bothOn20P,
      rosterDocB: roster22,
      todayISO: '2027-01-10'
    });
    expect(peerAlreadyInA.valid).toBe(false);
    expect(peerAlreadyInA.code).toBe('PEER_ALREADY_IN_SLOT');
  });

  it('rejects already confirmed schedule and active conflicting swap', () => {
    const confirmedRoster20 = {
      ...roster20,
      confirmations: {
        P: {
          'cln-1': { uid: 'cln-1', status: 'confirmed' }
        }
      }
    };
    const confRes = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: confirmedRoster20,
      rosterDocB: roster22,
      todayISO: '2027-01-10'
    });
    expect(confRes.valid).toBe(false);
    expect(confRes.code).toBe('ALREADY_CONFIRMED');

    const conflictRes = validateSwap({
      roleId: 'cleaner',
      requester: CLEANER_A,
      peer: CLEANER_B,
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' },
      rosterDocA: roster20,
      rosterDocB: roster22,
      existingSwaps: [
        {
          swapId: 'swap-existing',
          roleId: 'cleaner',
          status: 'pending_peer',
          requester: { uid: 'cln-1', name: 'Ahmad' },
          requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
          peer: { uid: 'cln-3', name: 'Citra' },
          peerSlot: { date: '2027-01-20', shiftCode: 'S' }
        }
      ],
      todayISO: '2027-01-10'
    });
    expect(conflictRes.valid).toBe(false);
    expect(conflictRes.code).toBe('ACTIVE_SWAP_EXISTS');
  });
});

describe('shiftSwapService workflow & RBAC', () => {
  it('completes cleaner swap approved by supervisor and marks swappedFrom on roster', async () => {
    await saveRosterDate(
      {
        date: '2027-01-20',
        roleId: 'cleaner',
        shifts: { P: [{ uid: 'cln-1', name: 'Ahmad' }], S: [] }
      },
      ADMIN
    );
    await saveRosterDate(
      {
        date: '2027-01-22',
        roleId: 'cleaner',
        shifts: { P: [], S: [{ uid: 'cln-2', name: 'Budi' }] }
      },
      ADMIN
    );

    const created = await createSwapRequest(
      {
        roleId: 'cleaner',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: CLEANER_B,
        peerSlot: { date: '2027-01-22', shiftCode: 'S' },
        reason: 'Acara keluarga',
        todayISO: '2027-01-15'
      },
      CLEANER_A
    );
    expect(created.status).toBe('pending_peer');

    // Peer accepts
    const afterPeer = await respondSwapAsPeer(
      { swapId: created.swapId, accept: true, note: 'Siap tukar', todayISO: '2027-01-16' },
      CLEANER_B
    );
    expect(afterPeer.status).toBe('pending_approval');

    // Manajemen cannot approve
    expect(canApproveSwapRequest(MGMT, afterPeer)).toBe(false);
    await expect(
      decideSwapRequest({ swapId: created.swapId, approve: true, todayISO: '2027-01-17' }, MGMT)
    ).rejects.toThrow();

    // Supervisor can approve cleaner swap
    expect(canApproveSwapRequest(SPV_1, afterPeer)).toBe(true);
    const { swap } = await decideSwapRequest(
      { swapId: created.swapId, approve: true, note: 'Disetujui SPV', todayISO: '2027-01-17' },
      SPV_1
    );
    expect(swap.status).toBe('approved');
    expect(swap.decision.by.role).toBe('supervisor');

    const doc20 = await getRosterByDate('2027-01-20', 'cleaner');
    const doc22 = await getRosterByDate('2027-01-22', 'cleaner');
    expect(doc20.shifts.P).toHaveLength(1);
    expect(doc20.shifts.P[0].uid).toBe('cln-2');
    expect(doc20.shifts.P[0].swappedFrom?.uid).toBe('cln-1');
    expect(doc22.shifts.S).toHaveLength(1);
    expect(doc22.shifts.S[0].uid).toBe('cln-1');
    expect(doc22.shifts.S[0].swappedFrom?.uid).toBe('cln-2');
  });

  it('enforces Admin-only approval for supervisor swaps and clears room assignments', async () => {
    await saveRosterDate(
      {
        date: '2027-01-20',
        roleId: 'supervisor',
        shifts: {
          P: [{ uid: 'spv-1', name: 'Ns. Budi' }],
          S: [{ uid: 'spv-2', name: 'Ns. Siti' }],
          M: []
        }
      },
      ADMIN
    );
    // Inject room assignment on 2027-01-20 P for spv-1
    const raw = JSON.parse(localStorage.getItem('pjlp_local_rosters_v1'));
    raw['2027-01-20'].assignments = {
      P: { igd: { uid: 'spv-1', name: 'Ns. Budi' } }
    };
    localStorage.setItem('pjlp_local_rosters_v1', JSON.stringify(raw));

    const created = await createSwapRequest(
      {
        roleId: 'supervisor',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: SPV_2,
        peerSlot: { date: '2027-01-20', shiftCode: 'S' },
        reason: 'Tukar shift sama hari',
        todayISO: '2027-01-10'
      },
      SPV_1
    );
    await respondSwapAsPeer({ swapId: created.swapId, accept: true, todayISO: '2027-01-11' }, SPV_2);

    // Another supervisor cannot approve supervisor swap
    const spv3 = { uid: 'spv-3', displayName: 'Ns. Lain', role: 'supervisor', active: true };
    expect(canApproveSwapRequest(spv3, created)).toBe(false);
    await expect(
      decideSwapRequest({ swapId: created.swapId, approve: true, todayISO: '2027-01-12' }, spv3)
    ).rejects.toThrow(/Admin/);

    // Admin approves
    const { swap } = await decideSwapRequest(
      { swapId: created.swapId, approve: true, todayISO: '2027-01-12' },
      ADMIN
    );
    expect(swap.status).toBe('approved');

    const updatedDoc = await getRosterByDate('2027-01-20', 'supervisor');
    expect(updatedDoc.shifts.P[0].uid).toBe('spv-2');
    expect(updatedDoc.shifts.S[0].uid).toBe('spv-1');
    expect(updatedDoc.assignments.P.igd).toBeUndefined();
  });

  it('auto-rejects on final approval if roster changed in the meantime', async () => {
    await saveRosterDate(
      {
        date: '2027-01-20',
        roleId: 'cleaner',
        shifts: { P: [{ uid: 'cln-1', name: 'Ahmad' }] }
      },
      ADMIN
    );
    await saveRosterDate(
      {
        date: '2027-01-22',
        roleId: 'cleaner',
        shifts: { S: [{ uid: 'cln-2', name: 'Budi' }] }
      },
      ADMIN
    );

    const created = await createSwapRequest(
      {
        roleId: 'cleaner',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: CLEANER_B,
        peerSlot: { date: '2027-01-22', shiftCode: 'S' },
        todayISO: '2027-01-10'
      },
      CLEANER_A
    );
    await respondSwapAsPeer({ swapId: created.swapId, accept: true, todayISO: '2027-01-11' }, CLEANER_B);

    // Admin manually changes roster on 2027-01-22 removing Budi
    await saveRosterDate(
      {
        date: '2027-01-22',
        roleId: 'cleaner',
        shifts: { S: [{ uid: 'cln-3', name: 'Citra' }] }
      },
      ADMIN
    );

    await expect(
      decideSwapRequest({ swapId: created.swapId, approve: true, todayISO: '2027-01-12' }, ADMIN)
    ).rejects.toThrow(/otomatis ditolak/);

    const list = await listSwapRequests({ roleId: 'cleaner', todayISO: '2027-01-12' });
    expect(list[0].status).toBe('rejected');
  });

  it('supports cancel, peer reject, approver reject (requires note), and expiry detection', async () => {
    await saveRosterDate(
      {
        date: '2027-01-20',
        roleId: 'cleaner',
        shifts: { P: [{ uid: 'cln-1', name: 'Ahmad' }] }
      },
      ADMIN
    );
    await saveRosterDate(
      {
        date: '2027-01-22',
        roleId: 'cleaner',
        shifts: { S: [{ uid: 'cln-2', name: 'Budi' }], P: [{ uid: 'cln-3', name: 'Citra' }] }
      },
      ADMIN
    );

    // Cancel flow
    const s1 = await createSwapRequest(
      {
        roleId: 'cleaner',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: CLEANER_B,
        peerSlot: { date: '2027-01-22', shiftCode: 'S' },
        todayISO: '2027-01-10'
      },
      CLEANER_A
    );
    const cancelled = await cancelSwapRequest({ swapId: s1.swapId }, CLEANER_A);
    expect(cancelled.status).toBe('cancelled');

    // Peer reject flow
    const s2 = await createSwapRequest(
      {
        roleId: 'cleaner',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: CLEANER_B,
        peerSlot: { date: '2027-01-22', shiftCode: 'S' },
        todayISO: '2027-01-10'
      },
      CLEANER_A
    );
    const peerRej = await respondSwapAsPeer(
      { swapId: s2.swapId, accept: false, note: 'Tidak bisa', todayISO: '2027-01-11' },
      CLEANER_B
    );
    expect(peerRej.status).toBe('rejected_peer');

    // Approver reject requires note
    const s3 = await createSwapRequest(
      {
        roleId: 'cleaner',
        requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
        peer: CLEANER_C,
        peerSlot: { date: '2027-01-22', shiftCode: 'P' },
        todayISO: '2027-01-10'
      },
      CLEANER_A
    );
    await respondSwapAsPeer({ swapId: s3.swapId, accept: true, todayISO: '2027-01-11' }, CLEANER_C);
    await expect(
      decideSwapRequest({ swapId: s3.swapId, approve: false, note: '', todayISO: '2027-01-12' }, SPV_1)
    ).rejects.toThrow(/Catatan/);
    const rejRes = await decideSwapRequest(
      { swapId: s3.swapId, approve: false, note: 'Kurang personel pagi', todayISO: '2027-01-12' },
      SPV_1
    );
    expect(rejRes.swap.status).toBe('rejected');

    // Expiry check
    const pendingReq = {
      status: 'pending_peer',
      requesterSlot: { date: '2027-01-20', shiftCode: 'P' },
      peerSlot: { date: '2027-01-22', shiftCode: 'S' }
    };
    expect(isSwapExpired(pendingReq, '2027-01-19')).toBe(false);
    expect(isSwapExpired(pendingReq, '2027-01-20')).toBe(true);
    expect(getEffectiveSwapStatus(pendingReq, '2027-01-20')).toBe('expired');
  });
});
