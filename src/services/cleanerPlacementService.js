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
import { formatDateID } from '../utils/format.js';

export const LOCAL_CLEANER_PLACEMENTS_KEY = 'pjlp_local_cleaner_placements_v1';

export const PLACEMENT_STATUSES = [
  {
    id: 'assigned',
    label: 'Ditugaskan Manajemen',
    shortLabel: 'Ditugaskan',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-200'
  },
  {
    id: 'proposed',
    label: 'Menunggu Persetujuan',
    shortLabel: 'Menunggu',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  {
    id: 'approved',
    label: 'Disetujui',
    shortLabel: 'Disetujui',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  {
    id: 'rejected',
    label: 'Ditolak',
    shortLabel: 'Ditolak',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200'
  }
];

export function getPlacementStatusMeta(status) {
  return (
    PLACEMENT_STATUSES.find((s) => s.id === status) || {
      id: String(status || 'proposed'),
      label: String(status || 'Menunggu Persetujuan'),
      shortLabel: String(status || 'Menunggu'),
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-200'
    }
  );
}

function readLocalMap() {
  try {
    const raw = localStorage.getItem(LOCAL_CLEANER_PLACEMENTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map) {
  localStorage.setItem(LOCAL_CLEANER_PLACEMENTS_KEY, JSON.stringify(map));
}

export function getCleanerPlacementDocId(date, shiftCode, cleanerUid) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const cleanUid = String(cleanerUid || '').trim();
  return `${cleanDate}__${cleanShift}__${cleanUid}`;
}

export function normalizePlacementUnits(
  unitIds = [],
  allUnits = [],
  { defaultAddedBy = 'management', baseAssignedUnitIds = [] } = {}
) {
  const unitMap = new Map(
    (Array.isArray(allUnits) ? allUnits : []).map((u) => [String(u.unitId || '').trim(), u])
  );
  const baseSet = new Set(
    (Array.isArray(baseAssignedUnitIds) ? baseAssignedUnitIds : []).map((id) =>
      String(id || '').trim()
    )
  );
  const seen = new Set();
  const normalizedIds = [];
  const normalizedUnits = [];

  for (const rawId of Array.isArray(unitIds) ? unitIds : []) {
    const id = String(rawId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const meta = unitMap.get(id);
    normalizedIds.push(id);
    normalizedUnits.push({
      unitId: id,
      unitName: meta?.name || id,
      building: meta?.building || '',
      floor: meta?.floor || '',
      addedBy: baseSet.has(id) ? 'management' : defaultAddedBy
    });
  }

  return { unitIds: normalizedIds, units: normalizedUnits };
}

export function getPreviousDateISO(dateISO) {
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return '';
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

export function getTomorrowDateISO(dateISO) {
  if (!dateISO || !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return '';
  const [y, m, d] = dateISO.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + 1);
  return dt.toISOString().slice(0, 10);
}

export async function getCleanerPlacementById(placementId) {
  if (!placementId) return null;
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'cleaner_placements', placementId));
      return snap.exists() ? { placementId: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap();
  return all[placementId] ? { placementId, ...all[placementId] } : null;
}

export async function getCleanerPlacement({ date, shiftCode, cleanerUid }) {
  if (!date || !shiftCode || !cleanerUid) return null;
  return getCleanerPlacementById(getCleanerPlacementDocId(date, shiftCode, cleanerUid));
}

export async function getCleanerPlacementsByDate(date, shiftCode = null) {
  const cleanDate = String(date || '').trim();
  if (!cleanDate) return [];
  const cleanShift = shiftCode ? String(shiftCode).trim().toUpperCase() : null;

  let list = [];
  if (isFirebaseConfigured && db) {
    const colRef = collection(db, 'cleaner_placements');
    const q = cleanShift
      ? query(colRef, where('date', '==', cleanDate), where('shiftCode', '==', cleanShift))
      : query(colRef, where('date', '==', cleanDate));
    const snap = await getDocs(q);
    list = snap.docs.map((d) => ({ placementId: d.id, ...d.data() }));
  } else {
    const all = Object.values(readLocalMap());
    list = all.filter(
      (item) => item.date === cleanDate && (!cleanShift || item.shiftCode === cleanShift)
    );
  }

  return list.sort((a, b) =>
    String(a.cleaner?.name || '').localeCompare(String(b.cleaner?.name || ''), 'id')
  );
}

export async function getCleanerPlacementsForUserDate(date, cleanerUid) {
  const cleanDate = String(date || '').trim();
  if (!cleanDate || !cleanerUid) return [];

  if (isFirebaseConfigured && db) {
    const q = query(
      collection(db, 'cleaner_placements'),
      where('cleaner.uid', '==', cleanerUid),
      where('date', '==', cleanDate)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ placementId: d.id, ...d.data() }));
  }

  const all = Object.values(readLocalMap());
  return all.filter((item) => item.date === cleanDate && item.cleaner?.uid === cleanerUid);
}

export async function getLatestCleanerPlacement(cleanerUid, beforeDate = null) {
  if (!cleanerUid) return null;
  let list = [];
  if (isFirebaseConfigured && db) {
    const q = query(
      collection(db, 'cleaner_placements'),
      where('cleaner.uid', '==', cleanerUid)
    );
    const snap = await getDocs(q);
    list = snap.docs.map((d) => ({ placementId: d.id, ...d.data() }));
  } else {
    list = Object.values(readLocalMap()).filter((item) => item.cleaner?.uid === cleanerUid);
  }

  const filtered = list.filter((item) => {
    if (!Array.isArray(item.unitIds) || item.unitIds.length === 0) return false;
    if (item.status === 'rejected') return false;
    if (beforeDate && item.date >= beforeDate) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const cmpDate = String(b.date || '').localeCompare(String(a.date || ''));
    if (cmpDate !== 0) return cmpDate;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });

  return filtered[0] || null;
}

export async function assignCleanerPlacement(
  { date, shiftCode, shiftLabel = '', cleaner, unitIds = [], allUnits = [], note = '' },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menugaskan penempatan.');
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  if (!cleanDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal penempatan tidak valid.');
  }
  if (!cleaner?.uid) throw new Error('Petugas Cleaner wajib dipilih.');

  const { unitIds: normIds, units: normUnits } = normalizePlacementUnits(unitIds, allUnits, {
    defaultAddedBy: 'management',
    baseAssignedUnitIds: unitIds
  });
  if (normIds.length === 0) throw new Error('Pilih minimal 1 ruangan untuk penempatan.');

  const placementId = getCleanerPlacementDocId(cleanDate, cleanShift, cleaner.uid);
  const existing = await getCleanerPlacementById(placementId);
  const [yearStr, monthStr] = cleanDate.split('-');
  const nowIso = new Date().toISOString();

  const payload = {
    placementId,
    date: cleanDate,
    year: Number(yearStr),
    month: Number(monthStr),
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || `Shift ${cleanShift}`).trim(),
    cleaner: {
      uid: cleaner.uid,
      name: cleaner.name || cleaner.displayName || cleaner.username || cleaner.uid,
      nip: cleaner.nip || ''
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

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'cleaner_placements', placementId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: false }
    );
  } else {
    const all = readLocalMap();
    all[placementId] = payload;
    writeLocalMap(all);
  }

  return payload;
}

export async function proposeCleanerPlacement(
  { date, shiftCode, shiftLabel = '', unitIds = [], allUnits = [], note = '' },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk mengajukan penempatan.');
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  if (!cleanDate || !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Tanggal penempatan tidak valid.');
  }

  const placementId = getCleanerPlacementDocId(cleanDate, cleanShift, currentUser.uid);
  const existing = await getCleanerPlacementById(placementId);

  if (existing?.status === 'approved') {
    throw new Error('Penempatan ini sudah disetujui dan tidak dapat diubah lagi oleh Cleaner.');
  }

  const baseAssignedUnitIds = Array.isArray(existing?.baseAssignedUnitIds)
    ? existing.baseAssignedUnitIds
    : existing?.source === 'management_assigned' && Array.isArray(existing?.unitIds)
      ? existing.unitIds
      : [];

  // Gabungkan baseAssignedUnitIds jika sudah ditugaskan manajemen agar tidak hilang
  const mergedInputIds =
    baseAssignedUnitIds.length > 0 ? [...baseAssignedUnitIds, ...(unitIds || [])] : unitIds || [];

  const { unitIds: normIds, units: normUnits } = normalizePlacementUnits(mergedInputIds, allUnits, {
    defaultAddedBy: 'cleaner',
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
    cleaner: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || currentUser.uid,
      nip: currentUser.nip || ''
    },
    unitIds: normIds,
    units: normUnits,
    baseAssignedUnitIds,
    source: existing?.source === 'management_assigned' ? 'management_assigned' : 'cleaner_proposed',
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

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'cleaner_placements', placementId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: false }
    );
  } else {
    const all = readLocalMap();
    all[placementId] = payload;
    writeLocalMap(all);
  }

  return payload;
}

export async function reviewCleanerPlacement(
  { placementId, decision, reviewNote = '', unitIds = null, allUnits = [] },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memverifikasi penempatan.');
  if (!['approved', 'rejected'].includes(decision)) {
    throw new Error('Keputusan review tidak valid.');
  }
  const cleanNote = String(reviewNote || '').trim().slice(0, 400);
  if (decision === 'rejected' && !cleanNote) {
    throw new Error('Alasan penolakan wajib diisi.');
  }

  const existing = await getCleanerPlacementById(placementId);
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
    extraFields = {
      unitIds: normIds,
      units: normUnits,
      baseAssignedUnitIds: normIds
    };
  }

  const updated = { ...existing, ...extraFields, ...reviewFields };

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, 'cleaner_placements', placementId), {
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

export async function copyPlacementsFromDate(
  { sourceDate, targetDate, shiftCode, shiftLabel = '', allUnits = [] },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyalin penempatan.');
  if (!sourceDate || !targetDate || sourceDate === targetDate) {
    throw new Error('Tanggal sumber dan tujuan tidak valid.');
  }

  const [sourceList, targetList] = await Promise.all([
    getCleanerPlacementsByDate(sourceDate, shiftCode),
    getCleanerPlacementsByDate(targetDate, shiftCode)
  ]);

  const existingTargetUids = new Set(targetList.map((p) => p.cleaner?.uid).filter(Boolean));
  const eligible = sourceList.filter(
    (p) =>
      ['assigned', 'approved'].includes(p.status) &&
      Array.isArray(p.unitIds) &&
      p.unitIds.length > 0 &&
      p.cleaner?.uid &&
      !existingTargetUids.has(p.cleaner.uid)
  );

  const created = [];
  for (const src of eligible) {
    const saved = await assignCleanerPlacement(
      {
        date: targetDate,
        shiftCode,
        shiftLabel: shiftLabel || src.shiftLabel || `Shift ${shiftCode}`,
        cleaner: src.cleaner,
        unitIds: src.unitIds,
        allUnits,
        note: src.note || ''
      },
      currentUser
    );
    created.push(saved);
  }

  return {
    copiedCount: created.length,
    skippedCount: sourceList.length - eligible.length,
    created
  };
}

export async function deleteCleanerPlacement(placementId) {
  if (!placementId) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'cleaner_placements', placementId));
  } else {
    const all = readLocalMap();
    delete all[placementId];
    writeLocalMap(all);
  }
}

export function computePlacementCoverage({
  placements = [],
  activeUnits = [],
  cleanerReports = [],
  scheduledCleaners = []
} = {}) {
  const reportByKey = new Map();
  for (const rep of Array.isArray(cleanerReports) ? cleanerReports : []) {
    const uid = rep?.cleaner?.uid;
    const unitId = rep?.unitId;
    if (!uid || !unitId) continue;
    reportByKey.set(`${uid}__${unitId}`, rep);
  }

  const byRoomMap = new Map();
  for (const u of Array.isArray(activeUnits) ? activeUnits : []) {
    byRoomMap.set(u.unitId, {
      unit: u,
      cleaners: []
    });
  }

  let proposedCount = 0;
  let assignedCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;
  let totalAssignedRoomSlots = 0;
  let reportedRoomSlots = 0;

  const placedCleanerUids = new Set();
  const perPlacementProgress = new Map();

  for (const p of Array.isArray(placements) ? placements : []) {
    if (p.status === 'proposed') proposedCount += 1;
    else if (p.status === 'assigned') assignedCount += 1;
    else if (p.status === 'approved') approvedCount += 1;
    else if (p.status === 'rejected') rejectedCount += 1;

    const uid = p.cleaner?.uid;
    const isActivePlacement = p.status !== 'rejected';
    if (uid && isActivePlacement) placedCleanerUids.add(uid);

    const pUnits = Array.isArray(p.units) ? p.units : [];
    let reportedCount = 0;
    const unitStatuses = pUnits.map((u) => {
      const rep = uid ? reportByKey.get(`${uid}__${u.unitId}`) || null : null;
      const hasSubmitted = Boolean(
        rep && ['submitted', 'approved', 'revision'].includes(rep.status)
      );
      if (hasSubmitted) reportedCount += 1;

      if (isActivePlacement && byRoomMap.has(u.unitId)) {
        byRoomMap.get(u.unitId).cleaners.push({
          placementId: p.placementId,
          uid,
          name: p.cleaner?.name || uid,
          placementStatus: p.status,
          addedBy: u.addedBy || 'management',
          report: rep
        });
      }

      return {
        ...u,
        report: rep,
        hasSubmitted
      };
    });

    if (isActivePlacement) {
      totalAssignedRoomSlots += pUnits.length;
      reportedRoomSlots += reportedCount;
    }

    perPlacementProgress.set(p.placementId, {
      totalRooms: pUnits.length,
      reportedRooms: reportedCount,
      unitStatuses
    });
  }

  const roomRows = [...byRoomMap.values()];
  const uncoveredUnits = roomRows.filter((r) => r.cleaners.length === 0).map((r) => r.unit);
  const coveredUnitsCount = roomRows.length - uncoveredUnits.length;

  const scheduledUids = new Set(
    (Array.isArray(scheduledCleaners) ? scheduledCleaners : [])
      .map((c) => c?.uid)
      .filter(Boolean)
  );
  const scheduledPlacedCount = [...scheduledUids].filter((uid) =>
    placedCleanerUids.has(uid)
  ).length;

  return {
    totalPlacements: placements.length,
    proposedCount,
    assignedCount,
    approvedCount,
    rejectedCount,
    placedCleanersCount: placedCleanerUids.size,
    scheduledCleanersCount: scheduledUids.size,
    scheduledPlacedCount,
    totalUnitsCount: roomRows.length,
    coveredUnitsCount,
    uncoveredUnits,
    totalAssignedRoomSlots,
    reportedRoomSlots,
    roomRows,
    perPlacementProgress,
    reportByKey
  };
}

export function formatPlacementsWhatsApp({
  date,
  shiftLabel = '',
  placements = [],
  uncoveredUnits = []
} = {}) {
  const lines = [
    `*PENEMPATAN TUGAS HARIAN CLEANER*`,
    `Tanggal: ${formatDateID(date) || date}`,
    `Shift: ${shiftLabel || '-'}`,
    ''
  ];

  const activeList = (placements || []).filter((p) => p.status !== 'rejected');
  if (activeList.length === 0) {
    lines.push('_Belum ada penempatan Cleaner._');
  } else {
    activeList.forEach((p, idx) => {
      const statusMeta = getPlacementStatusMeta(p.status);
      const roomNames = (p.units || []).map((u) => u.unitName).join(', ') || '-';
      lines.push(
        `${idx + 1}. *${p.cleaner?.name || '-'}* (${(p.units || []).length} ruangan — ${statusMeta.shortLabel})`
      );
      lines.push(`   Area: ${roomNames}`);
      if (p.note) lines.push(`   Catatan: ${p.note}`);
    });
  }

  if (uncoveredUnits.length > 0) {
    lines.push('');
    lines.push(
      `*Ruangan Belum Ada Cleaner (${uncoveredUnits.length}):* ${uncoveredUnits
        .map((u) => u.name)
        .join(', ')}`
    );
  }

  return lines.join('\n');
}

export async function getAllCleanerPlacements() {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(collection(db, 'cleaner_placements'));
    return snap.docs.map((d) => ({ placementId: d.id, ...d.data() }));
  }
  return Object.values(readLocalMap());
}

export async function restoreCleanerPlacements(list = []) {
  const items = Array.isArray(list) ? list : [];
  if (isFirebaseConfigured && db) {
    let count = 0;
    for (const item of items) {
      const id =
        item.placementId ||
        getCleanerPlacementDocId(item.date, item.shiftCode, item.cleaner?.uid);
      if (!id) continue;
      await setDoc(doc(db, 'cleaner_placements', id), {
        ...item,
        placementId: id,
        serverUpdatedAt: serverTimestamp()
      });
      count += 1;
    }
    return count;
  }
  const map = readLocalMap();
  let count = 0;
  for (const item of items) {
    const id =
      item.placementId ||
      getCleanerPlacementDocId(item.date, item.shiftCode, item.cleaner?.uid);
    if (!id) continue;
    map[id] = { ...item, placementId: id };
    count += 1;
  }
  writeLocalMap(map);
  return count;
}
