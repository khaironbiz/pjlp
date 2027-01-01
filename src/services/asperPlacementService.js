import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { normalizePlacementUnits } from './cleanerPlacementService.js';

export {
  getPlacementStatusMeta,
  getPreviousDateISO,
  getTomorrowDateISO
} from './cleanerPlacementService.js';

export const LOCAL_ASPER_PLACEMENTS_KEY = 'pjlp_local_asper_placements_v1';
const COLLECTION = 'asper_placements';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function readLocalMap() {
  try {
    const raw = localStorage.getItem(LOCAL_ASPER_PLACEMENTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map) {
  localStorage.setItem(LOCAL_ASPER_PLACEMENTS_KEY, JSON.stringify(map));
}

export function getAsperPlacementDocId(date, shiftCode, asperUid) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const cleanUid = String(asperUid || '').trim();
  return `${cleanDate}__${cleanShift}__${cleanUid}`;
}

async function persist(placementId, payload) {
  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, COLLECTION, placementId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: false }
    );
  } else {
    const all = readLocalMap();
    all[placementId] = payload;
    writeLocalMap(all);
  }
}

async function fetchList(constraints, localFilter) {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(query(collection(db, COLLECTION), ...constraints));
    return snap.docs.map((d) => ({ placementId: d.id, ...d.data() }));
  }
  return Object.values(readLocalMap()).filter(localFilter);
}

export async function getAsperPlacementById(placementId) {
  if (!placementId) return null;
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, COLLECTION, placementId));
      return snap.exists() ? { placementId: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap();
  return all[placementId] ? { placementId, ...all[placementId] } : null;
}

export async function getAsperPlacement({ date, shiftCode, asperUid }) {
  if (!date || !shiftCode || !asperUid) return null;
  return getAsperPlacementById(getAsperPlacementDocId(date, shiftCode, asperUid));
}

export async function getAsperPlacementsByDate(date, shiftCode = null) {
  const cleanDate = String(date || '').trim();
  if (!cleanDate) return [];
  const cleanShift = shiftCode ? String(shiftCode).trim().toUpperCase() : null;
  const constraints = [where('date', '==', cleanDate)];
  if (cleanShift) constraints.push(where('shiftCode', '==', cleanShift));
  const list = await fetchList(
    constraints,
    (item) => item.date === cleanDate && (!cleanShift || item.shiftCode === cleanShift)
  );
  return list.sort((a, b) =>
    String(a.asper?.name || '').localeCompare(String(b.asper?.name || ''), 'id')
  );
}

export async function getAsperPlacementsForUserDate(date, asperUid) {
  const cleanDate = String(date || '').trim();
  if (!cleanDate || !asperUid) return [];
  return fetchList(
    [where('asper.uid', '==', asperUid), where('date', '==', cleanDate)],
    (item) => item.date === cleanDate && item.asper?.uid === asperUid
  );
}

export async function getLatestAsperPlacement(asperUid, beforeDate = null) {
  if (!asperUid) return null;
  const list = await fetchList(
    [where('asper.uid', '==', asperUid)],
    (item) => item.asper?.uid === asperUid
  );
  const filtered = list.filter((item) => {
    if (!Array.isArray(item.unitIds) || item.unitIds.length === 0) return false;
    if (item.status === 'rejected') return false;
    if (beforeDate && item.date >= beforeDate) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const cmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (cmp !== 0) return cmp;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
  return filtered[0] || null;
}

function assertDate(date) {
  if (!date || !DATE_RE.test(date)) throw new Error('Tanggal penempatan tidak valid.');
}

export async function assignAsperPlacement(
  { date, shiftCode, shiftLabel = '', asper, unitIds = [], allUnits = [], note = '' },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menugaskan penempatan.');
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  assertDate(cleanDate);
  if (!asper?.uid) throw new Error('Petugas Asper wajib dipilih.');

  const { unitIds: normIds, units: normUnits } = normalizePlacementUnits(unitIds, allUnits, {
    defaultAddedBy: 'management',
    baseAssignedUnitIds: unitIds
  });
  if (normIds.length === 0) throw new Error('Pilih minimal 1 ruangan untuk penempatan.');

  const placementId = getAsperPlacementDocId(cleanDate, cleanShift, asper.uid);
  const existing = await getAsperPlacementById(placementId);
  const [yearStr, monthStr] = cleanDate.split('-');
  const nowIso = new Date().toISOString();

  const payload = {
    placementId,
    date: cleanDate,
    year: Number(yearStr),
    month: Number(monthStr),
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || `Shift ${cleanShift}`).trim(),
    asper: {
      uid: asper.uid,
      name: asper.name || asper.displayName || asper.username || asper.uid,
      nip: asper.nip || ''
    },
    unitIds: normIds,
    units: normUnits,
    baseAssignedUnitIds: normIds,
    source: 'management_assigned',
    status: 'assigned',
    note: String(note || '').trim().slice(0, 400),
    assignedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Manajemen',
      role: currentUser.role || 'manajemen'
    },
    assignedAt: nowIso,
    proposedAt: existing?.proposedAt || null,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: '',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };
  await persist(placementId, payload);
  return payload;
}

export async function proposeAsperPlacement(
  { date, shiftCode, shiftLabel = '', unitIds = [], allUnits = [], note = '' },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk mengajukan penempatan.');
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  assertDate(cleanDate);

  const placementId = getAsperPlacementDocId(cleanDate, cleanShift, currentUser.uid);
  const existing = await getAsperPlacementById(placementId);
  if (existing?.status === 'approved') {
    throw new Error('Penempatan ini sudah disetujui dan tidak dapat diubah lagi oleh Asper.');
  }

  const baseAssignedUnitIds = Array.isArray(existing?.baseAssignedUnitIds)
    ? existing.baseAssignedUnitIds
    : existing?.source === 'management_assigned' && Array.isArray(existing?.unitIds)
      ? existing.unitIds
      : [];
  const mergedInputIds =
    baseAssignedUnitIds.length > 0 ? [...baseAssignedUnitIds, ...(unitIds || [])] : unitIds || [];

  const { unitIds: normIds, units: normUnits } = normalizePlacementUnits(mergedInputIds, allUnits, {
    defaultAddedBy: 'asper',
    baseAssignedUnitIds
  });
  if (normIds.length === 0) throw new Error('Pilih minimal 1 ruangan yang akan dikerjakan.');

  const [yearStr, monthStr] = cleanDate.split('-');
  const nowIso = new Date().toISOString();
  const payload = {
    placementId,
    date: cleanDate,
    year: Number(yearStr),
    month: Number(monthStr),
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || existing?.shiftLabel || `Shift ${cleanShift}`).trim(),
    asper: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || currentUser.uid,
      nip: currentUser.nip || ''
    },
    unitIds: normIds,
    units: normUnits,
    baseAssignedUnitIds,
    source: existing?.source === 'management_assigned' ? 'management_assigned' : 'asper_proposed',
    status: 'proposed',
    note: String(note || '').trim().slice(0, 400),
    assignedBy: existing?.assignedBy || null,
    assignedAt: existing?.assignedAt || null,
    proposedAt: nowIso,
    reviewedBy: null,
    reviewedAt: null,
    reviewNote: '',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };
  await persist(placementId, payload);
  return payload;
}

export async function reviewAsperPlacement(
  { placementId, decision, reviewNote = '', unitIds = null, allUnits = [] },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memverifikasi penempatan.');
  if (!['approved', 'rejected'].includes(decision)) {
    throw new Error('Keputusan review tidak valid.');
  }
  const cleanNote = String(reviewNote || '').trim().slice(0, 400);
  if (decision === 'rejected' && !cleanNote) throw new Error('Alasan penolakan wajib diisi.');

  const existing = await getAsperPlacementById(placementId);
  if (!existing) throw new Error('Data penempatan tidak ditemukan.');

  const nowIso = new Date().toISOString();
  const reviewFields = {
    status: decision,
    reviewedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Reviewer',
      role: currentUser.role || 'supervisor'
    },
    reviewedAt: nowIso,
    reviewNote: cleanNote,
    updatedAt: nowIso
  };

  let extraFields = {};
  if (Array.isArray(unitIds) && unitIds.length > 0 && decision === 'approved') {
    const { unitIds: normIds, units: normUnits } = normalizePlacementUnits(unitIds, allUnits, {
      defaultAddedBy: 'management',
      baseAssignedUnitIds: unitIds
    });
    extraFields = { unitIds: normIds, units: normUnits, baseAssignedUnitIds: normIds };
  }

  const updated = { ...existing, ...extraFields, ...reviewFields };
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, COLLECTION, placementId), {
      ...extraFields,
      ...reviewFields,
      serverUpdatedAt: serverTimestamp()
    });
  } else {
    const all = readLocalMap();
    all[placementId] = updated;
    writeLocalMap(all);
  }
  return updated;
}

export async function deleteAsperPlacement(placementId) {
  if (!placementId) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, COLLECTION, placementId));
  } else {
    const all = readLocalMap();
    delete all[placementId];
    writeLocalMap(all);
  }
}

/**
 * Hitung jumlah status & progres laporan per penempatan.
 * @param {{placements?: any[], reports?: any[]}} params
 */
export function computeAsperPlacementSummary({ placements = [], reports = [] } = {}) {
  const reportByUid = new Map();
  for (const r of Array.isArray(reports) ? reports : []) {
    if (r?.asper?.uid) reportByUid.set(`${r.asper.uid}__${r.shiftCode}`, r);
  }
  const counts = { assigned: 0, proposed: 0, approved: 0, rejected: 0 };
  let reported = 0;
  let verified = 0;
  const perPlacement = new Map();
  for (const p of Array.isArray(placements) ? placements : []) {
    if (p.status in counts) counts[p.status] += 1;
    const rep = reportByUid.get(`${p.asper?.uid}__${p.shiftCode}`) || null;
    if (rep && ['submitted', 'approved', 'revision'].includes(rep.status)) reported += 1;
    if (rep?.status === 'approved') verified += 1;
    perPlacement.set(p.placementId, rep);
  }
  return { ...counts, total: placements.length, reported, verified, perPlacement };
}

export function formatAsperPlacementsWhatsApp({ date, shiftLabel = '', placements = [] }) {
  const lines = [`*Penempatan Asper* — ${date}${shiftLabel ? ` (${shiftLabel})` : ''}`, ''];
  if (!placements.length) {
    lines.push('Belum ada penempatan.');
  } else {
    placements.forEach((p, i) => {
      const rooms = (p.units || []).map((u) => u.unitName).join(', ') || '-';
      lines.push(`${i + 1}. ${p.asper?.name || '-'}: ${rooms}`);
    });
  }
  return lines.join('\n');
}
