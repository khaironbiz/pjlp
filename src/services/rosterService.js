import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  writeBatch
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';

export const LOCAL_ROSTERS_KEY = 'pjlp_local_rosters_v1';

export function readLocalRosters() {
  try {
    const raw = localStorage.getItem(LOCAL_ROSTERS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function writeLocalRosters(map) {
  localStorage.setItem(LOCAL_ROSTERS_KEY, JSON.stringify(map));
}

export function normalizeShiftSlots(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    if (!item || !item.uid) continue;
    const uid = String(item.uid);
    if (seen.has(uid)) continue;
    seen.add(uid);
    const slot = {
      uid,
      name: String(item.name || '').trim()
    };
    if (item.swappedFrom && typeof item.swappedFrom === 'object') {
      slot.swappedFrom = {
        uid: String(item.swappedFrom.uid || ''),
        name: String(item.swappedFrom.name || '').trim(),
        ...(item.swappedFrom.swapId ? { swapId: String(item.swappedFrom.swapId) } : {}),
        ...(item.swappedFrom.swappedAt ? { swappedAt: String(item.swappedFrom.swappedAt) } : {})
      };
    }
    out.push(slot);
  }
  return out;
}

export function addDaysISO(isoDate, days) {
  const [y, m, d] = String(isoDate).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function normalizeRosterRoleId(roleId) {
  const clean = String(roleId || 'supervisor').trim().toLowerCase();
  return clean || 'supervisor';
}

export function getRosterDocId(isoDate, roleId = 'supervisor') {
  const rId = normalizeRosterRoleId(roleId);
  return rId === 'supervisor' ? String(isoDate) : `${rId}__${isoDate}`;
}

function parseRosterDocMeta(docId, data = {}) {
  const rawId = String(docId || '');
  let inferredRole = 'supervisor';
  let inferredDate = rawId;
  if (rawId.includes('__')) {
    const idx = rawId.indexOf('__');
    inferredRole = rawId.slice(0, idx) || 'supervisor';
    inferredDate = rawId.slice(idx + 2);
  }
  const roleId = normalizeRosterRoleId(data?.roleId || inferredRole);
  const date = String(data?.date || inferredDate);
  return { roleId, date };
}

export async function getMonthlyRosters(year, month, roleId = 'supervisor') {
  const y = Number(year);
  const m = Number(month);
  const targetRole = normalizeRosterRoleId(roleId);

  if (isFirebaseConfigured && db) {
    let snap;
    try {
      const q = query(
        collection(db, 'shift_rosters'),
        where('roleId', '==', targetRole),
        where('year', '==', y),
        where('month', '==', m)
      );
      snap = await getDocs(q);
    } catch {
      // Fallback aman bila composite index masih dalam proses build
      const fallbackQ = query(
        collection(db, 'shift_rosters'),
        where('year', '==', y),
        where('month', '==', m)
      );
      snap = await getDocs(fallbackQ);
    }
    const map = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      if (meta.roleId !== targetRole) return;
      map[meta.date] = { ...data, date: meta.date, roleId: meta.roleId };
    });
    return map;
  }

  const all = readLocalRosters();
  const map = {};
  for (const [docKey, docData] of Object.entries(all)) {
    const meta = parseRosterDocMeta(docKey, docData);
    if (meta.roleId !== targetRole) continue;
    if (Number(docData.year) === y && Number(docData.month) === m) {
      map[meta.date] = { ...docData, date: meta.date, roleId: meta.roleId };
    }
  }
  return map;
}

export async function getYearlyRosters(year, roleId = 'supervisor') {
  const y = Number(year);
  const targetRole = normalizeRosterRoleId(roleId);
  if (isFirebaseConfigured && db) {
    let snap;
    try {
      const q = query(
        collection(db, 'shift_rosters'),
        where('roleId', '==', targetRole),
        where('year', '==', y)
      );
      snap = await getDocs(q);
    } catch {
      // Fallback aman bila composite index masih dalam proses build
      const fallbackQ = query(collection(db, 'shift_rosters'), where('year', '==', y));
      snap = await getDocs(fallbackQ);
    }
    const map = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      if (meta.roleId !== targetRole) return;
      map[meta.date] = { ...data, date: meta.date, roleId: meta.roleId };
    });
    return map;
  }

  const all = readLocalRosters();
  const map = {};
  for (const [docKey, docData] of Object.entries(all)) {
    const meta = parseRosterDocMeta(docKey, docData);
    if (meta.roleId !== targetRole) continue;
    if (Number(docData.year) === y) {
      map[meta.date] = { ...docData, date: meta.date, roleId: meta.roleId };
    }
  }
  return map;
}

export async function getRostersByDateAllRoles(isoDate) {
  if (!isoDate) return [];
  const targetDate = String(isoDate);
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, 'shift_rosters'), where('date', '==', targetDate));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      return { ...data, date: meta.date, roleId: meta.roleId };
    });
  }
  const all = readLocalRosters();
  const out = [];
  for (const [docKey, docData] of Object.entries(all)) {
    const meta = parseRosterDocMeta(docKey, docData);
    if (meta.date === targetDate) {
      out.push({ ...docData, date: meta.date, roleId: meta.roleId });
    }
  }
  return out;
}

export async function getMonthlyRostersAllRoles(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (isFirebaseConfigured && db) {
    const q = query(
      collection(db, 'shift_rosters'),
      where('year', '==', y),
      where('month', '==', m)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      return { ...data, date: meta.date, roleId: meta.roleId };
    });
  }
  const all = readLocalRosters();
  const out = [];
  for (const [docKey, docData] of Object.entries(all)) {
    const meta = parseRosterDocMeta(docKey, docData);
    if (Number(docData.year) === y && Number(docData.month) === m) {
      out.push({ ...docData, date: meta.date, roleId: meta.roleId });
    }
  }
  return out;
}

export async function getYearlyRostersAllRoles(year) {
  const y = Number(year);
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, 'shift_rosters'), where('year', '==', y));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      return { ...data, date: meta.date, roleId: meta.roleId };
    });
  }
  const all = readLocalRosters();
  const out = [];
  for (const [docKey, docData] of Object.entries(all)) {
    const meta = parseRosterDocMeta(docKey, docData);
    if (Number(docData.year) === y) {
      out.push({ ...docData, date: meta.date, roleId: meta.roleId });
    }
  }
  return out;
}

export async function getAllRosters() {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(collection(db, 'shift_rosters'));
    const map = {};
    snap.docs.forEach((d) => {
      const data = d.data();
      const meta = parseRosterDocMeta(d.id, data);
      map[d.id] = { ...data, date: meta.date, roleId: meta.roleId };
    });
    return map;
  }
  return readLocalRosters();
}

export async function restoreRostersMap(rostersInput) {
  const entries = Array.isArray(rostersInput)
    ? rostersInput
        .filter((r) => r?.date)
        .map((r) => [getRosterDocId(r.date, r.roleId || 'supervisor'), r])
    : Object.entries(rostersInput || {}).filter(([k, v]) => k && v);

  if (entries.length === 0) return 0;

  if (isFirebaseConfigured && db) {
    let count = 0;
    for (const [rawKey, docData] of entries) {
      const meta = parseRosterDocMeta(rawKey, docData);
      const docId = getRosterDocId(meta.date, meta.roleId);
      const { serverUpdatedAt: _ignored, ...clean } = docData || {};
      await setDoc(
        doc(db, 'shift_rosters', docId),
        { ...clean, date: meta.date, roleId: meta.roleId, serverUpdatedAt: serverTimestamp() },
        { merge: true }
      );
      count += 1;
    }
    return count;
  }

  const all = readLocalRosters();
  let count = 0;
  for (const [rawKey, docData] of entries) {
    const meta = parseRosterDocMeta(rawKey, docData);
    const docId = getRosterDocId(meta.date, meta.roleId);
    all[docId] = { ...docData, date: meta.date, roleId: meta.roleId };
    count += 1;
  }
  writeLocalRosters(all);
  return count;
}

export async function getRosterByDate(isoDate, roleId = 'supervisor') {
  if (!isoDate) return null;
  const targetRole = normalizeRosterRoleId(roleId);
  const docId = getRosterDocId(isoDate, targetRole);
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'shift_rosters', docId));
      return snap.exists() ? { ...snap.data(), date: isoDate, roleId: targetRole } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalRosters();
  const found = all[docId];
  return found ? { ...found, date: isoDate, roleId: targetRole } : null;
}

export async function saveRosterDate({ date, shifts, note = '', roleId = 'supervisor' }, currentUser) {
  if (!date) throw new Error('Tanggal jaga wajib diisi.');
  const targetRole = normalizeRosterRoleId(roleId);
  const docId = getRosterDocId(date, targetRole);
  const [yStr, mStr] = date.split('-');
  const year = Number(yStr);
  const month = Number(mStr);

  const normalizedShifts = {};
  if (shifts && typeof shifts === 'object') {
    for (const [code, rawSlots] of Object.entries(shifts)) {
      const cleanCode = String(code || '').trim().toUpperCase();
      if (!cleanCode) continue;
      normalizedShifts[cleanCode] = normalizeShiftSlots(rawSlots);
    }
  }
  if (targetRole === 'supervisor') {
    for (const code of ['P', 'S', 'M']) {
      if (!(code in normalizedShifts)) {
        normalizedShifts[code] = [];
      }
    }
  }

  const payload = {
    date,
    roleId: targetRole,
    year,
    month,
    shifts: normalizedShifts,
    note: String(note || '').trim(),
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'shift_rosters', docId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const all = readLocalRosters();
  const prev = all[docId] || {};
  all[docId] = { ...prev, ...payload };
  writeLocalRosters(all);
  return all[docId];
}

export async function saveRosterDatesBatch(entries = [], currentUser) {
  if (!Array.isArray(entries) || entries.length === 0) return {};

  const nowIso = new Date().toISOString();
  const updatedBy = currentUser?.displayName || currentUser?.username || 'Admin';
  const prepared = [];

  for (const entry of entries) {
    const date = entry?.date;
    if (!date) continue;
    const targetRole = normalizeRosterRoleId(entry.roleId || 'supervisor');
    const docId = getRosterDocId(date, targetRole);
    const [yStr, mStr] = String(date).split('-');
    const year = Number(yStr);
    const month = Number(mStr);

    const normalizedShifts = {};
    if (entry.shifts && typeof entry.shifts === 'object') {
      for (const [code, rawSlots] of Object.entries(entry.shifts)) {
        const cleanCode = String(code || '').trim().toUpperCase();
        if (!cleanCode) continue;
        normalizedShifts[cleanCode] = normalizeShiftSlots(rawSlots);
      }
    }
    if (targetRole === 'supervisor') {
      for (const code of ['P', 'S', 'M']) {
        if (!(code in normalizedShifts)) {
          normalizedShifts[code] = [];
        }
      }
    }

    const payload = {
      date,
      roleId: targetRole,
      year,
      month,
      shifts: normalizedShifts,
      updatedBy,
      updatedAt: nowIso
    };
    if (entry.note !== undefined) {
      payload.note = String(entry.note || '').trim();
    }
    prepared.push({ docId, date, payload });
  }

  if (prepared.length === 0) return {};

  const savedByDate = {};
  if (isFirebaseConfigured && db) {
    const CHUNK_SIZE = 400;
    for (let i = 0; i < prepared.length; i += CHUNK_SIZE) {
      const chunk = prepared.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.set(
          doc(db, 'shift_rosters', item.docId),
          { ...item.payload, serverUpdatedAt: serverTimestamp() },
          { merge: true }
        );
        savedByDate[item.date] = item.payload;
      }
      await batch.commit();
    }
    return savedByDate;
  }

  const all = readLocalRosters();
  for (const item of prepared) {
    const prev = all[item.docId] || {};
    const merged = { ...prev, ...item.payload };
    all[item.docId] = merged;
    savedByDate[item.date] = merged;
  }
  writeLocalRosters(all);
  return savedByDate;
}

export async function deleteRosterDate(date, roleId = 'supervisor') {
  if (!date) return;
  const docId = getRosterDocId(date, roleId);
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'shift_rosters', docId));
    return;
  }
  const all = readLocalRosters();
  delete all[docId];
  writeLocalRosters(all);
}

export function getUserScheduledShifts(rosterDoc, uid, shiftCodes = null) {
  if (!rosterDoc?.shifts || !uid) return [];
  const codes = Array.isArray(shiftCodes) && shiftCodes.length > 0
    ? shiftCodes
    : [
        ...['P', 'S', 'M'].filter((c) => c in rosterDoc.shifts),
        ...Object.keys(rosterDoc.shifts).filter((c) => !['P', 'S', 'M'].includes(c))
      ];
  const result = [];
  for (const code of codes) {
    const slots = normalizeShiftSlots(rosterDoc.shifts[code]);
    if (slots.some((s) => s.uid === uid)) {
      result.push(code);
    }
  }
  return result;
}

export async function saveShiftRoomAssignments(
  { date, shiftCode, selectedUnitIds, unitNamesMap = {} },
  currentUser
) {
  if (!date || !shiftCode) throw new Error('Tanggal dan shift wajib ditentukan.');
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');

  const actorUid = currentUser.uid;
  const actorName = currentUser.displayName || currentUser.username || 'Supervisor';
  const selectedSet = new Set(selectedUnitIds || []);

  const applyToDoc = (docData) => {
    if (!docData) {
      throw new Error('Jadwal roster untuk tanggal ini belum dibuat oleh Admin/Ka.Ru.');
    }
    const scheduled = normalizeShiftSlots(docData.shifts?.[shiftCode]);
    const isScheduled = scheduled.some((s) => s.uid === actorUid);
    if (!isScheduled) {
      throw new Error('Anda tidak terjadwal jaga pada tanggal dan shift ini.');
    }

    const prevAssignments = docData.assignments || {};
    const prevShiftMap = { ...(prevAssignments[shiftCode] || {}) };

    // Cek konflik: satu ruangan hanya boleh disupervisi 1 supervisor
    for (const unitId of selectedSet) {
      const existing = prevShiftMap[unitId];
      if (existing && existing.uid && existing.uid !== actorUid) {
        const uName = unitNamesMap[unitId] || unitId;
        throw new Error(
          `Ruangan "${uName}" sudah dipilih oleh ${existing.name || 'supervisor lain'}. Silakan muat ulang dan pilih ruangan lain.`
        );
      }
    }

    // Hapus ruangan lama milik user ini yang tidak lagi dicentang
    for (const [unitId, owner] of Object.entries(prevShiftMap)) {
      if (owner?.uid === actorUid && !selectedSet.has(unitId)) {
        delete prevShiftMap[unitId];
      }
    }

    // Simpan ruangan baru milik user ini
    for (const unitId of selectedSet) {
      prevShiftMap[unitId] = { uid: actorUid, name: actorName };
    }

    return {
      ...prevAssignments,
      [shiftCode]: prevShiftMap
    };
  };

  if (isFirebaseConfigured && db) {
    const ref = doc(db, 'shift_rosters', date);
    let updatedDoc = null;
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const data = snap.exists() ? snap.data() : null;
      const nextAssignments = applyToDoc(data);
      const nowIso = new Date().toISOString();
      tx.update(ref, {
        assignments: nextAssignments,
        updatedAt: nowIso,
        serverUpdatedAt: serverTimestamp()
      });
      updatedDoc = { date, ...data, assignments: nextAssignments, updatedAt: nowIso };
    });
    return updatedDoc;
  }

  // Local mode
  const all = readLocalRosters();
  const data = all[date];
  const nextAssignments = applyToDoc(data);
  const updated = {
    ...data,
    assignments: nextAssignments,
    updatedAt: new Date().toISOString()
  };
  all[date] = updated;
  writeLocalRosters(all);
  return updated;
}

export function getConfirmationDocId(shiftCode, uid) {
  return `${String(shiftCode || '').trim()}__${String(uid || '').trim()}`;
}

export function getUserShiftConfirmation(rosterDoc, shiftCode, uid) {
  if (!rosterDoc?.confirmations || !shiftCode || !uid) return null;
  const shiftMap = rosterDoc.confirmations[shiftCode];
  if (!shiftMap || typeof shiftMap !== 'object') return null;
  return shiftMap[uid] || null;
}

export async function getUserAttendanceConfirmationDoc(date, roleId = 'supervisor', shiftCode, uid) {
  if (!date || !shiftCode || !uid) return null;
  const targetRole = normalizeRosterRoleId(roleId);
  const docId = getRosterDocId(date, targetRole);
  const confirmId = getConfirmationDocId(shiftCode, uid);

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(
        doc(db, 'shift_rosters', docId, 'attendance_confirmations', confirmId)
      );
      return snap.exists() ? snap.data() : null;
    } catch {
      return null;
    }
  }

  const all = readLocalRosters();
  return getUserShiftConfirmation(all[docId], shiftCode, uid);
}

export async function saveRosterAttendanceConfirmation(
  { date, roleId = 'supervisor', shiftCode, status = 'confirmed', reason = '', rosterDoc = null },
  currentUser
) {
  if (!date || !shiftCode) throw new Error('Tanggal dan shift wajib ditentukan.');
  if (!currentUser?.uid) throw new Error('Pengguna tidak valid.');
  const normalizedStatus = status === 'declined' ? 'declined' : 'confirmed';
  const targetRole = normalizeRosterRoleId(roleId);
  const docId = getRosterDocId(date, targetRole);
  const confirmId = getConfirmationDocId(shiftCode, currentUser.uid);
  const actorUid = currentUser.uid;
  const actorName = currentUser.displayName || currentUser.username || 'Petugas';
  const cleanReason = String(reason || '').trim().slice(0, 300);

  const verifyScheduled = (docData) => {
    if (!docData) {
      throw new Error('Jadwal roster untuk tanggal ini tidak ditemukan.');
    }
    const scheduled = normalizeShiftSlots(docData.shifts?.[shiftCode]);
    if (!scheduled.some((s) => s.uid === actorUid)) {
      throw new Error('Anda tidak terjadwal jaga pada tanggal dan shift ini.');
    }
  };

  const nowIso = new Date().toISOString();
  const payload = {
    uid: actorUid,
    name: actorName,
    shiftCode: String(shiftCode),
    status: normalizedStatus,
    reason: normalizedStatus === 'declined' ? cleanReason : '',
    confirmedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    // Verifikasi jadwal tanpa runTransaction agar 100+ pegawai bisa konfirmasi bersamaan
    const sourceDoc = rosterDoc || (await getRosterByDate(date, targetRole));
    verifyScheduled(sourceDoc);

    const confirmRef = doc(db, 'shift_rosters', docId, 'attendance_confirmations', confirmId);
    await setDoc(confirmRef, {
      ...payload,
      serverUpdatedAt: serverTimestamp()
    });
    return {
      ...sourceDoc,
      date,
      roleId: targetRole,
      confirmations: {
        ...(sourceDoc.confirmations || {}),
        [shiftCode]: {
          ...((sourceDoc.confirmations && sourceDoc.confirmations[shiftCode]) || {}),
          [actorUid]: payload
        }
      },
      updatedAt: nowIso
    };
  }

  const all = readLocalRosters();
  const data = all[docId];
  verifyScheduled(data);
  const prevConfirmations = data.confirmations || {};
  const prevShiftMap = { ...(prevConfirmations[shiftCode] || {}) };
  prevShiftMap[actorUid] = payload;
  const updated = {
    ...data,
    date,
    roleId: targetRole,
    confirmations: {
      ...prevConfirmations,
      [shiftCode]: prevShiftMap
    },
    updatedAt: nowIso
  };
  all[docId] = updated;
  writeLocalRosters(all);
  return updated;
}

export async function getNextShiftReceiverFromRoster(date, shiftCode) {
  if (!date || !shiftCode) return null;
  let targetDate = date;
  let targetShift = 'S';

  if (shiftCode === 'P') {
    targetShift = 'S';
  } else if (shiftCode === 'S') {
    targetShift = 'M';
  } else if (shiftCode === 'M') {
    targetDate = addDaysISO(date, 1);
    targetShift = 'P';
  }

  const roster = await getRosterByDate(targetDate);
  const list = normalizeShiftSlots(roster?.shifts?.[targetShift]);
  if (list.length === 0) return null;
  const names = list.map((s) => s.name).filter(Boolean).join(', ');
  return {
    list,
    name: names,
    targetDate,
    targetShift
  };
}
