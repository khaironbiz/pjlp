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

const LOCAL_FACILITY_ISSUES_KEY = 'pjlp_local_facility_issues_v1';

export const FACILITY_ISSUE_STATUSES = [
  { id: 'open', label: 'Dilaporkan', badgeClass: 'badge-red' },
  { id: 'forwarded', label: 'Diteruskan ke IPSRS', badgeClass: 'badge-yellow' },
  { id: 'in_progress', label: 'Dalam Perbaikan', badgeClass: 'inline-flex items-center rounded-full bg-sky-100 text-sky-800 px-2 py-0.5 text-[11px] font-semibold' },
  { id: 'resolved', label: 'Selesai Diperbaiki', badgeClass: 'badge-green' }
];

export function getFacilityIssueStatusMeta(status) {
  return (
    FACILITY_ISSUE_STATUSES.find((s) => s.id === status) || {
      id: status || 'open',
      label: 'Dilaporkan',
      badgeClass: 'badge-red'
    }
  );
}

function readLocalMap() {
  try {
    const raw = localStorage.getItem(LOCAL_FACILITY_ISSUES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map) {
  localStorage.setItem(LOCAL_FACILITY_ISSUES_KEY, JSON.stringify(map));
}

export async function createFacilityIssue(issueInput, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk melaporkan kerusakan fasilitas.');
  const date = String(issueInput?.date || '').trim();
  const unitId = String(issueInput?.unitId || '').trim().toLowerCase();
  const locationName = String(issueInput?.locationName || '').trim();
  const description = String(issueInput?.description || '').trim();

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Tanggal laporan tidak valid.');
  if (!unitId) throw new Error('Ruangan / Unit wajib dipilih.');
  if (!locationName) throw new Error('Lokasi / Sub-ruangan kerusakan wajib ditentukan.');
  if (!description) throw new Error('Deskripsi kerusakan fasilitas wajib diisi.');

  const [yearStr, monthStr] = date.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const nowIso = new Date().toISOString();

  const issueId =
    issueInput?.issueId ||
    (isFirebaseConfigured && db
      ? doc(collection(db, 'facility_issues')).id
      : `issue_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);

  const payload = {
    issueId,
    date,
    year,
    month,
    shiftCode: String(issueInput?.shiftCode || 'P').trim().toUpperCase(),
    unitId,
    unitName: String(issueInput?.unitName || unitId.toUpperCase()).trim(),
    locationId: String(issueInput?.locationId || '').trim(),
    locationName,
    spotDetail: String(issueInput?.spotDetail || '').trim().slice(0, 160),
    category: String(issueInput?.category || 'Lainnya').trim(),
    urgency: ['Ringan', 'Sedang', 'Darurat'].includes(issueInput?.urgency)
      ? issueInput.urgency
      : 'Sedang',
    description: description.slice(0, 600),
    photoFileIds: Array.isArray(issueInput?.photoFileIds)
      ? issueInput.photoFileIds.filter(Boolean).slice(0, 3)
      : [],
    sourceReportId: issueInput?.sourceReportId || null,
    reportedBy: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || 'Petugas',
      role: currentUser.role || 'cleaner'
    },
    status: 'open',
    resolution: {
      forwardedTo: '',
      updatedByUid: null,
      updatedByName: null,
      note: '',
      resolvedAt: null
    },
    createdAt: nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(doc(db, 'facility_issues', issueId), {
      ...payload,
      serverCreatedAt: serverTimestamp(),
      serverUpdatedAt: serverTimestamp()
    });
    return payload;
  }

  const all = readLocalMap();
  all[issueId] = payload;
  writeLocalMap(all);
  return payload;
}

export async function updateFacilityIssueStatus(
  issueId,
  { status, forwardedTo = '', note = '' },
  currentUser
) {
  if (!issueId) throw new Error('ID laporan kerusakan tidak valid.');
  const validIds = FACILITY_ISSUE_STATUSES.map((s) => s.id);
  if (!validIds.includes(status)) throw new Error('Status tindak lanjut tidak valid.');

  const nowIso = new Date().toISOString();
  const patch = {
    status,
    resolution: {
      forwardedTo: String(forwardedTo || '').trim().slice(0, 120),
      updatedByUid: currentUser?.uid || null,
      updatedByName: currentUser?.displayName || currentUser?.username || 'Supervisor',
      note: String(note || '').trim().slice(0, 400),
      resolvedAt: status === 'resolved' ? nowIso : null
    },
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'facility_issues', issueId),
      { ...patch, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return patch;
  }

  const all = readLocalMap();
  if (all[issueId]) {
    all[issueId] = { ...all[issueId], ...patch };
    writeLocalMap(all);
  }
  return patch;
}

export async function deleteFacilityIssue(issueId) {
  if (!issueId) return;
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, 'facility_issues', issueId));
    return;
  }
  const all = readLocalMap();
  delete all[issueId];
  writeLocalMap(all);
}

export async function queryFacilityIssues({
  year = null,
  month = null,
  unitId = 'ALL',
  locationId = '',
  uid = '',
  status = 'ALL',
  urgency = 'ALL'
} = {}) {
  let rows = [];

  if (isFirebaseConfigured && db) {
    try {
      let q;
      if (year && month) {
        q = query(
          collection(db, 'facility_issues'),
          where('year', '==', Number(year)),
          where('month', '==', Number(month))
        );
      } else if (year) {
        q = query(collection(db, 'facility_issues'), where('year', '==', Number(year)));
      } else if (unitId && unitId !== 'ALL') {
        q = query(collection(db, 'facility_issues'), where('unitId', '==', unitId));
      } else if (uid) {
        q = query(collection(db, 'facility_issues'), where('reportedBy.uid', '==', uid));
      } else {
        q = collection(db, 'facility_issues');
      }
      const snap = await getDocs(q);
      rows = snap.docs.map((d) => ({ issueId: d.id, ...d.data() }));
    } catch {
      rows = [];
    }
  } else {
    const all = readLocalMap();
    rows = Object.entries(all).map(([id, data]) => ({ issueId: id, ...data }));
  }

  return rows
    .filter((r) => {
      if (year && Number(r.year) !== Number(year)) return false;
      if (month && Number(r.month) !== Number(month)) return false;
      if (unitId && unitId !== 'ALL' && r.unitId !== unitId) return false;
      if (locationId && r.locationId !== locationId) return false;
      if (uid && r.reportedBy?.uid !== uid) return false;
      if (status === 'ACTIVE' && r.status === 'resolved') return false;
      if (status && status !== 'ALL' && status !== 'ACTIVE' && r.status !== status) return false;
      if (urgency && urgency !== 'ALL' && r.urgency !== urgency) return false;
      return true;
    })
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

export async function getActiveFacilityIssuesForLocation(unitId, locationId) {
  if (!unitId) return [];
  const rows = await queryFacilityIssues({ unitId, locationId: locationId || '', status: 'ACTIVE' });
  return rows;
}
