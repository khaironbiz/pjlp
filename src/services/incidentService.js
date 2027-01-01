import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { getBriefingDocId } from './briefingService.js';
import { attachFilesToEntity } from './fileService.js';
import { getCurrentTimeHHMM } from '../utils/format.js';

const LOCAL_INCIDENTS_KEY = 'pjlp_local_shift_incidents_v1';

export const INCIDENT_CATEGORIES = [
  'Komplain Pasien / Keluarga',
  'Komplain Unit / Ruangan',
  'Kebersihan',
  'Keamanan',
  'Pelayanan Asper / Porter / Pramu Saji',
  'Fasilitas / Sarpras',
  'Lainnya'
];

export const INCIDENT_STATUSES = [
  { id: 'Open / Eskalasi', label: 'Open / Eskalasi', badgeClass: 'badge-red' },
  { id: 'In Progress', label: 'In Progress', badgeClass: 'badge-yellow' },
  { id: 'Closed', label: 'Closed', badgeClass: 'badge-green' }
];

export function getIncidentStatusMeta(status) {
  return (
    INCIDENT_STATUSES.find((s) => s.id === status) || {
      id: status || 'Open / Eskalasi',
      label: status || 'Open / Eskalasi',
      badgeClass: 'badge-red'
    }
  );
}

function readLocalIncidents() {
  try {
    const raw = localStorage.getItem(LOCAL_INCIDENTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalIncidents(map) {
  try {
    localStorage.setItem(LOCAL_INCIDENTS_KEY, JSON.stringify(map));
  } catch {
    // Abaikan
  }
}

export async function createShiftIncident(input, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk mencatat komplain/insiden.');
  const date = String(input?.date || '').trim();
  const shiftCode = String(input?.shiftCode || 'P').trim().toUpperCase();
  const unitId = String(input?.unitId || '').trim().toLowerCase();
  const detail = String(input?.detail || '').trim();

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Tanggal kejadian tidak valid.');
  if (!unitId) throw new Error('Ruangan / lokasi kejadian wajib dipilih.');
  if (!detail) throw new Error('Kronologi komplain/insiden wajib diisi.');

  const [yStr, mStr] = date.split('-');
  const nowIso = new Date().toISOString();
  const incidentId =
    input?.incidentId ||
    (isFirebaseConfigured && db
      ? doc(collection(db, 'shift_incidents')).id
      : `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);

  const photoFileIds = Array.isArray(input?.photoFileIds)
    ? input.photoFileIds.filter(Boolean).slice(0, 3)
    : [];

  const payload = {
    incidentId,
    briefingId: getBriefingDocId(date, shiftCode),
    date,
    year: Number(yStr) || new Date().getFullYear(),
    month: Number(mStr) || new Date().getMonth() + 1,
    shiftCode,
    unitId,
    unitName: String(input?.unitName || unitId.toUpperCase()).trim(),
    spotDetail: String(input?.spotDetail || '').trim().slice(0, 140),
    time: String(input?.time || getCurrentTimeHHMM()).trim(),
    category: String(input?.category || INCIDENT_CATEGORIES[0]).trim(),
    relatedRoleId: String(input?.relatedRoleId || '').trim().toLowerCase(),
    detail: detail.slice(0, 700),
    action: String(input?.action || '').trim().slice(0, 500),
    status: INCIDENT_STATUSES.some((s) => s.id === input?.status)
      ? input.status
      : 'Open / Eskalasi',
    pic: String(input?.pic || '').trim().slice(0, 120),
    photoFileIds,
    reportedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Supervisor',
      role: currentUser.role || 'supervisor'
    },
    karuNote: '',
    createdAt: nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(doc(db, 'shift_incidents', incidentId), {
      ...payload,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp()
    });
    if (photoFileIds.length > 0) {
      await attachFilesToEntity(photoFileIds, incidentId).catch(() => {});
    }
  }

  const map = readLocalIncidents();
  map[incidentId] = payload;
  writeLocalIncidents(map);
  return payload;
}

export async function updateShiftIncident(incidentId, updates, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memperbarui komplain/insiden.');
  if (!incidentId) throw new Error('ID insiden tidak valid.');

  const nowIso = new Date().toISOString();
  const patch = {
    updatedAt: nowIso,
    lastUpdatedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Petugas'
    }
  };
  if (updates.status && INCIDENT_STATUSES.some((s) => s.id === updates.status)) {
    patch.status = updates.status;
  }
  if (updates.action !== undefined) {
    patch.action = String(updates.action || '').trim().slice(0, 500);
  }
  if (updates.pic !== undefined) {
    patch.pic = String(updates.pic || '').trim().slice(0, 120);
  }
  if (updates.karuNote !== undefined) {
    patch.karuNote = String(updates.karuNote || '').trim().slice(0, 500);
  }

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'shift_incidents', incidentId),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
  }

  const map = readLocalIncidents();
  if (map[incidentId]) {
    map[incidentId] = { ...map[incidentId], ...patch };
    writeLocalIncidents(map);
    return map[incidentId];
  }
  return { incidentId, ...patch };
}

export async function deleteShiftIncident(incidentId) {
  if (!incidentId) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'shift_incidents', incidentId));
  }
  const map = readLocalIncidents();
  delete map[incidentId];
  writeLocalIncidents(map);
}

export async function queryShiftIncidents({
  briefingId = '',
  unitId = 'ALL',
  year = null,
  month = null,
  status = 'ALL'
} = {}) {
  let rows = [];

  if (isFirebaseConfigured && db) {
    try {
      let q;
      if (briefingId) {
        q = query(collection(db, 'shift_incidents'), where('briefingId', '==', briefingId));
      } else if (unitId && unitId !== 'ALL') {
        q = query(collection(db, 'shift_incidents'), where('unitId', '==', unitId));
      } else if (year && month) {
        q = query(
          collection(db, 'shift_incidents'),
          where('year', '==', Number(year)),
          where('month', '==', Number(month))
        );
      } else if (status === 'ACTIVE') {
        q = collection(db, 'shift_incidents');
      } else {
        q = collection(db, 'shift_incidents');
      }
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ incidentId: d.id, ...d.data() }));
    } catch {
      rows = Object.values(readLocalIncidents());
    }
  } else {
    rows = Object.values(readLocalIncidents());
  }

  return rows
    .filter((r) => {
      if (briefingId && r.briefingId !== briefingId) return false;
      if (unitId && unitId !== 'ALL' && r.unitId !== unitId) return false;
      if (year && Number(r.year) !== Number(year)) return false;
      if (month && Number(r.month) !== Number(month)) return false;
      if (status === 'ACTIVE' && r.status === 'Closed') return false;
      if (status && status !== 'ALL' && status !== 'ACTIVE' && r.status !== status) return false;
      return true;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}
