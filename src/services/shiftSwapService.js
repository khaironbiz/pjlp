import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { getTodayISO } from '../utils/format.js';
import { userHasAnyRole } from './authService.js';
import {
  getRosterByDate,
  getRosterDocId,
  getUserShiftConfirmation,
  normalizeRosterRoleId,
  normalizeShiftSlots,
  readLocalRosters,
  writeLocalRosters
} from './rosterService.js';

export const LOCAL_SHIFT_SWAPS_KEY = 'pjlp_local_shift_swaps_v1';

export const ACTIVE_SWAP_STATUSES = ['pending_peer', 'pending_approval'];

export const SWAP_STATUS_META = {
  pending_peer: {
    label: 'Menunggu Rekan',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  pending_approval: {
    label: 'Menunggu Persetujuan',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200'
  },
  approved: {
    label: 'Disetujui',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200'
  },
  rejected_peer: {
    label: 'Ditolak Rekan',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
  },
  rejected: {
    label: 'Ditolak',
    badgeClass: 'bg-rose-50 text-rose-700 border-rose-200'
  },
  cancelled: {
    label: 'Dibatalkan',
    badgeClass: 'bg-slate-100 text-slate-600 border-slate-200'
  },
  expired: {
    label: 'Kedaluwarsa',
    badgeClass: 'bg-slate-100 text-slate-500 border-slate-200'
  }
};

export function getSwapStatusMeta(status) {
  return (
    SWAP_STATUS_META[status] || {
      label: String(status || '-'),
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200'
    }
  );
}

function readLocalSwaps() {
  try {
    const raw = localStorage.getItem(LOCAL_SHIFT_SWAPS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalSwaps(map) {
  localStorage.setItem(LOCAL_SHIFT_SWAPS_KEY, JSON.stringify(map));
}

function generateSwapId() {
  return `swap_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getEarliestSwapDate(requesterSlot, peerSlot) {
  const dA = String(requesterSlot?.date || '');
  const dB = String(peerSlot?.date || '');
  if (!dA) return dB;
  if (!dB) return dA;
  return dA <= dB ? dA : dB;
}

export function isSwapExpired(swapRequest, todayISO = getTodayISO()) {
  if (!swapRequest) return false;
  if (!ACTIVE_SWAP_STATUSES.includes(swapRequest.status)) return false;
  const earliest = getEarliestSwapDate(swapRequest.requesterSlot, swapRequest.peerSlot);
  if (!earliest) return false;
  return String(todayISO) >= earliest;
}

export function getEffectiveSwapStatus(swapRequest, todayISO = getTodayISO()) {
  if (isSwapExpired(swapRequest, todayISO)) return 'expired';
  return swapRequest?.status || 'pending_peer';
}

export function canApproveSwapRequest(actorUser, swapRequest) {
  if (!actorUser?.uid || !swapRequest) return false;
  if (actorUser.active === false) return false;
  const roleId = normalizeRosterRoleId(swapRequest.roleId);
  if (userHasAnyRole(actorUser, ['admin'])) {
    return true;
  }
  if (userHasAnyRole(actorUser, ['supervisor'])) {
    if (roleId === 'supervisor') return false;
    if (actorUser.uid === swapRequest.requester?.uid || actorUser.uid === swapRequest.peer?.uid) {
      return false;
    }
    return true;
  }
  return false;
}

function slotsOverlap(a, b) {
  if (!a || !b) return false;
  return (
    String(a.date || '') === String(b.date || '') &&
    String(a.shiftCode || '').toUpperCase() === String(b.shiftCode || '').toUpperCase()
  );
}

/**
 * Fungsi murni untuk memvalidasi kelayakan tukar jadwal (saling tukar A <-> B).
 *
 * @param {object} params
 * @param {string} params.roleId
 * @param {object} params.requester - { uid, name, active?, role?, roles? }
 * @param {object} params.peer - { uid, name, active?, role?, roles? }
 * @param {{ date: string, shiftCode: string }} params.requesterSlot
 * @param {{ date: string, shiftCode: string }} params.peerSlot
 * @param {object|null} params.rosterDocA - Dokumen roster pada requesterSlot.date
 * @param {object|null} params.rosterDocB - Dokumen roster pada peerSlot.date
 * @param {Array<object>} [params.existingSwaps] - Daftar pengajuan swap lain untuk cek duplikasi aktif
 * @param {string} [params.ignoreSwapId] - ID pengajuan saat ini (diabaikan saat re-validasi)
 * @param {string} [params.todayISO] - Tanggal hari ini YYYY-MM-DD
 * @returns {{ valid: boolean, code: string, reason: string }}
 */
export function validateSwap({
  roleId,
  requester,
  peer,
  requesterSlot,
  peerSlot,
  rosterDocA,
  rosterDocB,
  existingSwaps = [],
  ignoreSwapId = '',
  todayISO = getTodayISO()
}) {
  const normRole = normalizeRosterRoleId(roleId);
  const reqUid = String(requester?.uid || '').trim();
  const peerUid = String(peer?.uid || '').trim();
  const dateA = String(requesterSlot?.date || '').trim();
  const shiftA = String(requesterSlot?.shiftCode || '').trim().toUpperCase();
  const dateB = String(peerSlot?.date || '').trim();
  const shiftB = String(peerSlot?.shiftCode || '').trim().toUpperCase();

  if (!reqUid || !peerUid) {
    return { valid: false, code: 'INVALID_USERS', reason: 'Pemohon dan rekan pengganti wajib ditentukan.' };
  }
  if (reqUid === peerUid) {
    return { valid: false, code: 'SAME_USER', reason: 'Tidak dapat mengajukan tukar jadwal dengan diri sendiri.' };
  }
  if (requester?.active === false) {
    return { valid: false, code: 'INACTIVE_USER', reason: 'Akun pemohon tidak aktif.' };
  }
  if (peer?.active === false) {
    return { valid: false, code: 'INACTIVE_USER', reason: 'Akun rekan pengganti tidak aktif.' };
  }

  // Rule 1: role sama (jika data role tersedia pada objek user)
  if ((requester?.role || Array.isArray(requester?.roles)) && !userHasAnyRole(requester, [normRole])) {
    return { valid: false, code: 'ROLE_MISMATCH', reason: 'Pemohon tidak memiliki role yang sesuai dengan jadwal.' };
  }
  if ((peer?.role || Array.isArray(peer?.roles)) && !userHasAnyRole(peer, [normRole])) {
    return { valid: false, code: 'ROLE_MISMATCH', reason: 'Rekan pengganti harus memiliki role yang sama.' };
  }

  if (!dateA || !shiftA || !dateB || !shiftB) {
    return { valid: false, code: 'INVALID_SLOT', reason: 'Tanggal dan shift pemohon maupun rekan wajib diisi.' };
  }

  // Rule 2: batas pengajuan sampai H-1 dari tanggal paling awal
  const earliestDate = getEarliestSwapDate({ date: dateA }, { date: dateB });
  if (String(todayISO) >= earliestDate) {
    return {
      valid: false,
      code: 'PAST_DEADLINE',
      reason: `Pengajuan atau persetujuan tukar jadwal hanya diperbolehkan sampai H-1 sebelum tanggal ${earliestDate}.`
    };
  }

  // Rule 2b: kedua jadwal harus ada di roster
  const slotsA = normalizeShiftSlots(rosterDocA?.shifts?.[shiftA]);
  const slotsB = normalizeShiftSlots(rosterDocB?.shifts?.[shiftB]);

  if (!rosterDocA || !slotsA.some((s) => s.uid === reqUid)) {
    return {
      valid: false,
      code: 'REQUESTER_NOT_SCHEDULED',
      reason: `Pemohon tidak terjadwal pada tanggal ${dateA} shift ${shiftA}.`
    };
  }
  if (!rosterDocB || !slotsB.some((s) => s.uid === peerUid)) {
    return {
      valid: false,
      code: 'PEER_NOT_SCHEDULED',
      reason: `Rekan pengganti tidak terjadwal pada tanggal ${dateB} shift ${shiftB}.`
    };
  }

  // Rule 3: Larangan "bareng" — setelah tukar tidak boleh berada di tanggal & shift yang sama
  if (dateA === dateB && shiftA === shiftB) {
    return {
      valid: false,
      code: 'SAME_DATE_SHIFT',
      reason: 'Pemohon dan rekan pengganti sudah berada pada tanggal dan shift yang sama.'
    };
  }
  if (slotsA.some((s) => s.uid === peerUid)) {
    return {
      valid: false,
      code: 'PEER_ALREADY_IN_SLOT',
      reason: `Rekan pengganti sudah terjadwal pada ${dateA} shift ${shiftA}, sehingga tidak dapat menukar slot tersebut.`
    };
  }
  if (slotsB.some((s) => s.uid === reqUid)) {
    return {
      valid: false,
      code: 'REQUESTER_ALREADY_IN_SLOT',
      reason: `Pemohon sudah terjadwal pada ${dateB} shift ${shiftB}, sehingga tidak dapat menukar slot tersebut.`
    };
  }

  // Simulasi hasil tukar: pastikan A dan B tidak berakhir bersama di tanggal & shift yang sama
  const afterSlotsA = [
    ...slotsA.filter((s) => s.uid !== reqUid),
    { uid: peerUid, name: peer.name || '' }
  ];
  const afterSlotsB = [
    ...slotsB.filter((s) => s.uid !== peerUid),
    { uid: reqUid, name: requester.name || '' }
  ];
  const bothInA = afterSlotsA.some((s) => s.uid === reqUid) && afterSlotsA.some((s) => s.uid === peerUid);
  const bothInB = afterSlotsB.some((s) => s.uid === reqUid) && afterSlotsB.some((s) => s.uid === peerUid);
  if (bothInA || bothInB) {
    return {
      valid: false,
      code: 'WOULD_BE_TOGETHER',
      reason: 'Setelah tukar jadwal, Anda dan rekan tidak boleh berada di tanggal dan shift yang sama.'
    };
  }

  // Rule 5: Jadwal yang sudah dikonfirmasi Hadir tidak bisa ditukar
  const confA = getUserShiftConfirmation(rosterDocA, shiftA, reqUid);
  if (confA?.status === 'confirmed') {
    return {
      valid: false,
      code: 'ALREADY_CONFIRMED',
      reason: `Jadwal pemohon pada ${dateA} shift ${shiftA} sudah dikonfirmasi Hadir sehingga tidak dapat ditukar.`
    };
  }
  const confB = getUserShiftConfirmation(rosterDocB, shiftB, peerUid);
  if (confB?.status === 'confirmed') {
    return {
      valid: false,
      code: 'ALREADY_CONFIRMED',
      reason: `Jadwal rekan pada ${dateB} shift ${shiftB} sudah dikonfirmasi Hadir sehingga tidak dapat ditukar.`
    };
  }

  // Rule 6: Tidak boleh ada pengajuan aktif lain untuk slot yang sama
  const activeConflicts = (existingSwaps || []).filter((sw) => {
    if (!sw) return false;
    if (ignoreSwapId && sw.swapId === ignoreSwapId) return false;
    if (normalizeRosterRoleId(sw.roleId) !== normRole) return false;
    const effStatus = getEffectiveSwapStatus(sw, todayISO);
    if (!ACTIVE_SWAP_STATUSES.includes(effStatus)) return false;

    const matchReqA = sw.requester?.uid === reqUid && slotsOverlap(sw.requesterSlot, { date: dateA, shiftCode: shiftA });
    const matchPeerA = sw.peer?.uid === reqUid && slotsOverlap(sw.peerSlot, { date: dateA, shiftCode: shiftA });
    const matchReqB = sw.requester?.uid === peerUid && slotsOverlap(sw.requesterSlot, { date: dateB, shiftCode: shiftB });
    const matchPeerB = sw.peer?.uid === peerUid && slotsOverlap(sw.peerSlot, { date: dateB, shiftCode: shiftB });
    return matchReqA || matchPeerA || matchReqB || matchPeerB;
  });

  if (activeConflicts.length > 0) {
    return {
      valid: false,
      code: 'ACTIVE_SWAP_EXISTS',
      reason: 'Masih ada pengajuan tukar jadwal aktif untuk salah satu slot yang dipilih.'
    };
  }

  return { valid: true, code: 'OK', reason: '' };
}

/**
 * Menerapkan hasil pertukaran pada objek dokumen roster (pure helper).
 * Mendukung kasus dateA === dateB (satu dokumen) maupun dateA !== dateB (dua dokumen).
 */
export function applySwapToRosterDocs({
  swapRequest,
  rosterDocA,
  rosterDocB,
  actorName = 'Admin',
  nowIso = new Date().toISOString()
}) {
  const roleId = normalizeRosterRoleId(swapRequest.roleId);
  const { date: dateA, shiftCode: rawShiftA } = swapRequest.requesterSlot;
  const { date: dateB, shiftCode: rawShiftB } = swapRequest.peerSlot;
  const shiftA = String(rawShiftA).toUpperCase();
  const shiftB = String(rawShiftB).toUpperCase();
  const req = swapRequest.requester;
  const peer = swapRequest.peer;
  const sameDoc = dateA === dateB;

  const cloneDoc = (docData, isoDate) => ({
    ...docData,
    date: isoDate,
    roleId,
    shifts: { ...(docData?.shifts || {}) },
    ...(docData?.confirmations ? { confirmations: { ...docData.confirmations } } : {}),
    ...(docData?.assignments ? { assignments: { ...docData.assignments } } : {})
  });

  const nextA = cloneDoc(rosterDocA, dateA);
  const nextB = sameDoc ? nextA : cloneDoc(rosterDocB, dateB);

  const slotsA = normalizeShiftSlots(nextA.shifts[shiftA]).filter((s) => s.uid !== req.uid);
  slotsA.push({
    uid: peer.uid,
    name: peer.name,
    swappedFrom: {
      uid: req.uid,
      name: req.name,
      swapId: swapRequest.swapId,
      swappedAt: nowIso
    }
  });
  nextA.shifts[shiftA] = slotsA;

  const slotsB = normalizeShiftSlots(nextB.shifts[shiftB]).filter((s) => s.uid !== peer.uid);
  slotsB.push({
    uid: req.uid,
    name: req.name,
    swappedFrom: {
      uid: peer.uid,
      name: peer.name,
      swapId: swapRequest.swapId,
      swappedAt: nowIso
    }
  });
  nextB.shifts[shiftB] = slotsB;

  // Rule 5: Bersihkan confirmations untuk uid yang ditukar pada slot terkait
  if (nextA.confirmations?.[shiftA]) {
    const confMapA = { ...nextA.confirmations[shiftA] };
    delete confMapA[req.uid];
    nextA.confirmations = { ...nextA.confirmations, [shiftA]: confMapA };
  }
  if (nextB.confirmations?.[shiftB]) {
    const confMapB = { ...nextB.confirmations[shiftB] };
    delete confMapB[peer.uid];
    nextB.confirmations = { ...nextB.confirmations, [shiftB]: confMapB };
  }

  // Rule 8: Jika role supervisor, lepaskan klaim ruangan (assignments) milik pemilik lama pada slot terkait
  if (roleId === 'supervisor') {
    if (nextA.assignments?.[shiftA]) {
      const assignA = { ...nextA.assignments[shiftA] };
      for (const [unitId, owner] of Object.entries(assignA)) {
        if (owner?.uid === req.uid) delete assignA[unitId];
      }
      nextA.assignments = { ...nextA.assignments, [shiftA]: assignA };
    }
    if (nextB.assignments?.[shiftB]) {
      const assignB = { ...nextB.assignments[shiftB] };
      for (const [unitId, owner] of Object.entries(assignB)) {
        if (owner?.uid === peer.uid) delete assignB[unitId];
      }
      nextB.assignments = { ...nextB.assignments, [shiftB]: assignB };
    }
  }

  nextA.lastSwapId = swapRequest.swapId;
  nextA.updatedBy = actorName;
  nextA.updatedAt = nowIso;

  if (!sameDoc) {
    nextB.lastSwapId = swapRequest.swapId;
    nextB.updatedBy = actorName;
    nextB.updatedAt = nowIso;
  }

  return { nextDocA: nextA, nextDocB: nextB, sameDoc };
}

export async function listSwapRequests({
  roleId = '',
  status = '',
  uid = '',
  todayISO = getTodayISO()
} = {}) {
  let list = [];

  if (isFirebaseConfigured && db) {
    const colRef = collection(db, 'shift_swap_requests');
    if (uid) {
      const [reqSnap, peerSnap] = await Promise.all([
        getDocs(query(colRef, where('requester.uid', '==', uid))),
        getDocs(query(colRef, where('peer.uid', '==', uid)))
      ]);
      const byId = new Map();
      for (const d of [...reqSnap.docs, ...peerSnap.docs]) {
        byId.set(d.id, { swapId: d.id, ...d.data() });
      }
      list = [...byId.values()];
    } else if (roleId && status) {
      const snap = await getDocs(
        query(colRef, where('roleId', '==', normalizeRosterRoleId(roleId)), where('status', '==', status))
      );
      list = snap.docs.map((d) => ({ swapId: d.id, ...d.data() }));
    } else if (roleId) {
      const snap = await getDocs(
        query(colRef, where('roleId', '==', normalizeRosterRoleId(roleId)))
      );
      list = snap.docs.map((d) => ({ swapId: d.id, ...d.data() }));
    } else {
      const snap = await getDocs(colRef);
      list = snap.docs.map((d) => ({ swapId: d.id, ...d.data() }));
    }
  } else {
    const all = readLocalSwaps();
    list = Object.values(all);
  }

  return list
    .map((item) => ({
      ...item,
      effectiveStatus: getEffectiveSwapStatus(item, todayISO)
    }))
    .filter((item) => {
      if (roleId && normalizeRosterRoleId(item.roleId) !== normalizeRosterRoleId(roleId)) return false;
      if (uid && item.requester?.uid !== uid && item.peer?.uid !== uid) return false;
      if (status && item.effectiveStatus !== status) return false;
      return true;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function getSwapRequestById(swapId) {
  if (!swapId) return null;
  if (isFirebaseConfigured && db) {
    const snap = await getDoc(doc(db, 'shift_swap_requests', swapId));
    return snap.exists() ? { swapId: snap.id, ...snap.data() } : null;
  }
  const all = readLocalSwaps();
  return all[swapId] || null;
}

export async function createSwapRequest(
  {
    roleId,
    requesterSlot,
    peer,
    peerSlot,
    reason = '',
    todayISO = getTodayISO()
  },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');
  const normRole = normalizeRosterRoleId(roleId);
  const reqSlot = {
    date: String(requesterSlot?.date || '').trim(),
    shiftCode: String(requesterSlot?.shiftCode || '').trim().toUpperCase()
  };
  const pSlot = {
    date: String(peerSlot?.date || '').trim(),
    shiftCode: String(peerSlot?.shiftCode || '').trim().toUpperCase()
  };
  const requesterInfo = {
    uid: currentUser.uid,
    name: currentUser.displayName || currentUser.username || currentUser.uid,
    active: currentUser.active,
    role: currentUser.role,
    roles: currentUser.roles
  };
  const peerInfo = {
    uid: String(peer?.uid || '').trim(),
    name: String(peer?.displayName || peer?.name || peer?.username || peer?.uid || '').trim(),
    active: peer?.active,
    role: peer?.role,
    roles: peer?.roles
  };

  const [rosterDocA, rosterDocB, existingSwaps] = await Promise.all([
    getRosterByDate(reqSlot.date, normRole),
    reqSlot.date === pSlot.date ? getRosterByDate(reqSlot.date, normRole) : getRosterByDate(pSlot.date, normRole),
    listSwapRequests({ roleId: normRole, todayISO }).catch(() => [])
  ]);

  const check = validateSwap({
    roleId: normRole,
    requester: requesterInfo,
    peer: peerInfo,
    requesterSlot: reqSlot,
    peerSlot: pSlot,
    rosterDocA,
    rosterDocB,
    existingSwaps,
    todayISO
  });
  if (!check.valid) {
    throw new Error(check.reason);
  }

  const nowIso = new Date().toISOString();
  const swapId = generateSwapId();
  const payload = {
    swapId,
    roleId: normRole,
    status: 'pending_peer',
    requester: { uid: requesterInfo.uid, name: requesterInfo.name },
    requesterSlot: reqSlot,
    peer: { uid: peerInfo.uid, name: peerInfo.name },
    peerSlot: pSlot,
    reason: String(reason || '').trim().slice(0, 300),
    peerResponse: null,
    decision: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(doc(db, 'shift_swap_requests', swapId), {
      ...payload,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp()
    });
    return { ...payload, effectiveStatus: payload.status };
  }

  const all = readLocalSwaps();
  all[swapId] = payload;
  writeLocalSwaps(all);
  return { ...payload, effectiveStatus: payload.status };
}

export async function respondSwapAsPeer(
  { swapId, accept, note = '', todayISO = getTodayISO() },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');
  const reqDoc = await getSwapRequestById(swapId);
  if (!reqDoc) throw new Error('Pengajuan tukar jadwal tidak ditemukan.');
  if (reqDoc.peer?.uid !== currentUser.uid) {
    throw new Error('Hanya rekan pengganti yang dituju yang dapat menanggapi pengajuan ini.');
  }
  if (reqDoc.status !== 'pending_peer') {
    throw new Error('Pengajuan ini sudah ditanggapi atau tidak lagi berstatus menunggu rekan.');
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(note || '').trim().slice(0, 300);

  // Cek kedaluwarsa terlebih dahulu
  if (isSwapExpired(reqDoc, todayISO)) {
    const expiredUpdate = {
      status: 'expired',
      decision: {
        by: { uid: 'system', name: 'Sistem', role: 'system' },
        note: 'Pengajuan kedaluwarsa karena tanggal jadwal sudah tiba.',
        decidedAt: nowIso
      },
      updatedAt: nowIso
    };
    await persistSwapUpdate(swapId, expiredUpdate);
    throw new Error('Pengajuan tukar jadwal sudah kedaluwarsa karena melewati batas H-1.');
  }

  if (!accept) {
    const rejectedUpdate = {
      status: 'rejected_peer',
      peerResponse: {
        status: 'rejected',
        note: cleanNote,
        respondedAt: nowIso
      },
      updatedAt: nowIso
    };
    const updated = await persistSwapUpdate(swapId, rejectedUpdate);
    return { ...updated, effectiveStatus: updated.status };
  }

  // Validasi ulang #2 saat rekan menyetujui
  const [rosterDocA, rosterDocB, existingSwaps] = await Promise.all([
    getRosterByDate(reqDoc.requesterSlot.date, reqDoc.roleId),
    reqDoc.requesterSlot.date === reqDoc.peerSlot.date
      ? getRosterByDate(reqDoc.requesterSlot.date, reqDoc.roleId)
      : getRosterByDate(reqDoc.peerSlot.date, reqDoc.roleId),
    listSwapRequests({ roleId: reqDoc.roleId, todayISO }).catch(() => [])
  ]);

  const check = validateSwap({
    roleId: reqDoc.roleId,
    requester: reqDoc.requester,
    peer: reqDoc.peer,
    requesterSlot: reqDoc.requesterSlot,
    peerSlot: reqDoc.peerSlot,
    rosterDocA,
    rosterDocB,
    existingSwaps,
    ignoreSwapId: swapId,
    todayISO
  });

  if (!check.valid) {
    const autoRejectUpdate = {
      status: 'rejected',
      peerResponse: {
        status: 'accepted',
        note: cleanNote,
        respondedAt: nowIso
      },
      decision: {
        by: { uid: 'system', name: 'Sistem (Validasi Ulang)', role: 'system' },
        note: check.reason,
        decidedAt: nowIso
      },
      updatedAt: nowIso
    };
    await persistSwapUpdate(swapId, autoRejectUpdate);
    throw new Error(`Validasi gagal saat persetujuan rekan: ${check.reason}`);
  }

  const acceptUpdate = {
    status: 'pending_approval',
    peerResponse: {
      status: 'accepted',
      note: cleanNote,
      respondedAt: nowIso
    },
    updatedAt: nowIso
  };
  const updated = await persistSwapUpdate(swapId, acceptUpdate);
  return { ...updated, effectiveStatus: updated.status };
}

export async function cancelSwapRequest({ swapId }, currentUser) {
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');
  const reqDoc = await getSwapRequestById(swapId);
  if (!reqDoc) throw new Error('Pengajuan tukar jadwal tidak ditemukan.');
  if (reqDoc.requester?.uid !== currentUser.uid) {
    throw new Error('Hanya pemohon yang dapat membatalkan pengajuan ini.');
  }
  if (!ACTIVE_SWAP_STATUSES.includes(reqDoc.status)) {
    throw new Error('Pengajuan yang sudah selesai tidak dapat dibatalkan.');
  }
  const nowIso = new Date().toISOString();
  const updated = await persistSwapUpdate(swapId, {
    status: 'cancelled',
    updatedAt: nowIso
  });
  return { ...updated, effectiveStatus: updated.status };
}

export async function decideSwapRequest(
  { swapId, approve, note = '', todayISO = getTodayISO() },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');
  const reqDoc = await getSwapRequestById(swapId);
  if (!reqDoc) throw new Error('Pengajuan tukar jadwal tidak ditemukan.');
  if (!canApproveSwapRequest(currentUser, reqDoc)) {
    if (normalizeRosterRoleId(reqDoc.roleId) === 'supervisor') {
      throw new Error('Pengajuan tukar jadwal sesama Supervisor hanya dapat disetujui oleh Admin.');
    }
    throw new Error('Anda tidak memiliki kewenangan untuk menyetujui atau menolak pengajuan ini.');
  }
  if (reqDoc.status !== 'pending_approval') {
    throw new Error('Pengajuan belum disetujui rekan atau sudah diproses sebelumnya.');
  }

  const actorName = currentUser.displayName || currentUser.username || 'Approver';
  const actorRole = userHasAnyRole(currentUser, ['admin']) ? 'admin' : 'supervisor';
  const nowIso = new Date().toISOString();
  const cleanNote = String(note || '').trim().slice(0, 300);

  if (isSwapExpired(reqDoc, todayISO)) {
    await persistSwapUpdate(swapId, {
      status: 'expired',
      decision: {
        by: { uid: 'system', name: 'Sistem', role: 'system' },
        note: 'Pengajuan kedaluwarsa karena tanggal jadwal sudah tiba.',
        decidedAt: nowIso
      },
      updatedAt: nowIso
    });
    throw new Error('Pengajuan sudah kedaluwarsa karena melewati batas H-1.');
  }

  if (!approve) {
    if (!cleanNote) {
      throw new Error('Catatan alasan penolakan wajib diisi.');
    }
    const updated = await persistSwapUpdate(swapId, {
      status: 'rejected',
      decision: {
        by: { uid: currentUser.uid, name: actorName, role: actorRole },
        note: cleanNote,
        decidedAt: nowIso
      },
      updatedAt: nowIso
    });
    return { swap: { ...updated, effectiveStatus: updated.status }, updatedRosters: {} };
  }

  // Approve: validasi ulang #3 + penerapan transaksi ke shift_rosters
  const normRole = normalizeRosterRoleId(reqDoc.roleId);
  const docIdA = getRosterDocId(reqDoc.requesterSlot.date, normRole);
  const docIdB = getRosterDocId(reqDoc.peerSlot.date, normRole);
  const sameDoc = docIdA === docIdB;
  const existingSwaps = await listSwapRequests({ roleId: normRole, todayISO }).catch(() => []);

  if (isFirebaseConfigured && db) {
    const swapRef = doc(db, 'shift_swap_requests', swapId);
    const refA = doc(db, 'shift_rosters', docIdA);
    const refB = sameDoc ? refA : doc(db, 'shift_rosters', docIdB);

    let resultSwap = null;
    let updatedRosters = {};
    let autoRejectError = '';

    await runTransaction(db, async (tx) => {
      const swapSnap = await tx.get(swapRef);
      if (!swapSnap.exists()) throw new Error('Pengajuan tukar jadwal tidak ditemukan.');
      const liveSwap = { swapId: swapSnap.id, ...swapSnap.data() };
      if (liveSwap.status !== 'pending_approval') {
        throw new Error('Status pengajuan sudah berubah sebelum diproses.');
      }

      const snapA = await tx.get(refA);
      const snapB = sameDoc ? snapA : await tx.get(refB);
      const rosterDocA = snapA.exists() ? { ...snapA.data(), date: liveSwap.requesterSlot.date, roleId: normRole } : null;
      const rosterDocB = snapB.exists() ? { ...snapB.data(), date: liveSwap.peerSlot.date, roleId: normRole } : null;

      const check = validateSwap({
        roleId: normRole,
        requester: liveSwap.requester,
        peer: liveSwap.peer,
        requesterSlot: liveSwap.requesterSlot,
        peerSlot: liveSwap.peerSlot,
        rosterDocA,
        rosterDocB,
        existingSwaps,
        ignoreSwapId: swapId,
        todayISO
      });

      if (!check.valid) {
        tx.update(swapRef, {
          status: 'rejected',
          decision: {
            by: { uid: 'system', name: 'Sistem (Validasi Final)', role: 'system' },
            note: check.reason,
            decidedAt: nowIso
          },
          updatedAt: nowIso,
          serverUpdatedAt: serverTimestamp()
        });
        autoRejectError = check.reason;
        return;
      }

      const { nextDocA, nextDocB } = applySwapToRosterDocs({
        swapRequest: liveSwap,
        rosterDocA,
        rosterDocB,
        actorName,
        nowIso
      });

      const buildRosterTxUpdate = (d) => {
        const u = {
          shifts: d.shifts,
          lastSwapId: swapId,
          updatedBy: actorName,
          updatedAt: nowIso,
          serverUpdatedAt: serverTimestamp()
        };
        if (d.confirmations !== undefined) u.confirmations = d.confirmations;
        if (d.assignments !== undefined) u.assignments = d.assignments;
        return u;
      };

      tx.update(refA, buildRosterTxUpdate(nextDocA));
      if (!sameDoc) {
        tx.update(refB, buildRosterTxUpdate(nextDocB));
      }

      const decisionObj = {
        by: { uid: currentUser.uid, name: actorName, role: actorRole },
        note: cleanNote,
        decidedAt: nowIso
      };
      tx.update(swapRef, {
        status: 'approved',
        decision: decisionObj,
        updatedAt: nowIso,
        serverUpdatedAt: serverTimestamp()
      });

      resultSwap = {
        ...liveSwap,
        status: 'approved',
        effectiveStatus: 'approved',
        decision: decisionObj,
        updatedAt: nowIso
      };
      updatedRosters = {
        [liveSwap.requesterSlot.date]: nextDocA,
        ...(sameDoc ? {} : { [liveSwap.peerSlot.date]: nextDocB })
      };
    });

    if (autoRejectError) {
      throw new Error(`Validasi final gagal, pengajuan otomatis ditolak: ${autoRejectError}`);
    }
    return { swap: resultSwap, updatedRosters };
  }

  // Local mode
  const allSwaps = readLocalSwaps();
  const liveSwap = allSwaps[swapId];
  if (!liveSwap || liveSwap.status !== 'pending_approval') {
    throw new Error('Status pengajuan sudah berubah sebelum diproses.');
  }

  const allRosters = readLocalRosters();
  const rosterDocA = allRosters[docIdA] ? { ...allRosters[docIdA], date: liveSwap.requesterSlot.date, roleId: normRole } : null;
  const rosterDocB = allRosters[docIdB] ? { ...allRosters[docIdB], date: liveSwap.peerSlot.date, roleId: normRole } : null;

  const check = validateSwap({
    roleId: normRole,
    requester: liveSwap.requester,
    peer: liveSwap.peer,
    requesterSlot: liveSwap.requesterSlot,
    peerSlot: liveSwap.peerSlot,
    rosterDocA,
    rosterDocB,
    existingSwaps,
    ignoreSwapId: swapId,
    todayISO
  });

  if (!check.valid) {
    allSwaps[swapId] = {
      ...liveSwap,
      status: 'rejected',
      decision: {
        by: { uid: 'system', name: 'Sistem (Validasi Final)', role: 'system' },
        note: check.reason,
        decidedAt: nowIso
      },
      updatedAt: nowIso
    };
    writeLocalSwaps(allSwaps);
    throw new Error(`Validasi final gagal, pengajuan otomatis ditolak: ${check.reason}`);
  }

  const { nextDocA, nextDocB } = applySwapToRosterDocs({
    swapRequest: liveSwap,
    rosterDocA,
    rosterDocB,
    actorName,
    nowIso
  });

  allRosters[docIdA] = nextDocA;
  if (!sameDoc) {
    allRosters[docIdB] = nextDocB;
  }
  writeLocalRosters(allRosters);

  const decisionObj = {
    by: { uid: currentUser.uid, name: actorName, role: actorRole },
    note: cleanNote,
    decidedAt: nowIso
  };
  const updatedSwap = {
    ...liveSwap,
    status: 'approved',
    decision: decisionObj,
    updatedAt: nowIso
  };
  allSwaps[swapId] = updatedSwap;
  writeLocalSwaps(allSwaps);

  return {
    swap: { ...updatedSwap, effectiveStatus: 'approved' },
    updatedRosters: {
      [liveSwap.requesterSlot.date]: nextDocA,
      ...(sameDoc ? {} : { [liveSwap.peerSlot.date]: nextDocB })
    }
  };
}

async function persistSwapUpdate(swapId, partial) {
  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_swap_requests', swapId);
    await updateDoc(ref, {
      ...partial,
      serverUpdatedAt: serverTimestamp()
    });
    const snap = await getDoc(ref);
    return snap.exists() ? { swapId: snap.id, ...snap.data() } : { swapId, ...partial };
  }
  const all = readLocalSwaps();
  const prev = all[swapId] || { swapId };
  const next = { ...prev, ...partial };
  all[swapId] = next;
  writeLocalSwaps(all);
  return next;
}
