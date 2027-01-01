import {
  collection,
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

export const LOCAL_ASPER_REPORTS_KEY = 'pjlp_local_asper_reports_v1';
const COLLECTION = 'asper_reports';

export const ASPER_REPORT_STATUSES = [
  { id: 'draft', label: 'Draft', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200' },
  {
    id: 'submitted',
    label: 'Menunggu Verifikasi',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200'
  },
  {
    id: 'approved',
    label: 'Disetujui',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200'
  },
  {
    id: 'revision',
    label: 'Perlu Revisi',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200'
  }
];

export function getAsperReportStatusMeta(status) {
  return (
    ASPER_REPORT_STATUSES.find((s) => s.id === status) || {
      id: String(status || 'draft'),
      label: String(status || 'Belum Ada Laporan'),
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200'
    }
  );
}

function readLocalMap() {
  try {
    const raw = localStorage.getItem(LOCAL_ASPER_REPORTS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(map) {
  localStorage.setItem(LOCAL_ASPER_REPORTS_KEY, JSON.stringify(map));
}

export function getAsperReportDocId(date, shiftCode, asperUid) {
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanDate}__${cleanShift}__${String(asperUid || '').trim()}`;
}

/**
 * Bangun daftar item laporan dari master uraian tugas (`role_tasks/asper`),
 * mempertahankan nilai yang sudah diisi pada laporan sebelumnya.
 */
export function buildAsperReportItems(tasks = [], existingItems = []) {
  const existingMap = new Map(
    (Array.isArray(existingItems) ? existingItems : []).map((it) => [it.taskId, it])
  );
  return (Array.isArray(tasks) ? tasks : [])
    .filter((t) => t && t.active !== false)
    .map((t) => {
      const prev = existingMap.get(t.taskId);
      return {
        taskId: t.taskId,
        title: t.title,
        unitLabel: t.unitLabel || 'kali',
        category: t.category || 'Rutin',
        checked: prev ? Boolean(prev.checked) : false,
        plannedQty: prev ? Math.max(0, Number(prev.plannedQty) || 0) : Number(t.defaultQty) || 1,
        actualQty: prev ? Math.max(0, Number(prev.actualQty) || 0) : 0
      };
    });
}

export function computeAsperReportSummary(items = []) {
  const checked = (Array.isArray(items) ? items : []).filter((it) => it.checked);
  const totalPlannedQty = checked.reduce((s, it) => s + Math.max(0, Number(it.plannedQty) || 0), 0);
  const totalActualQty = checked.reduce((s, it) => s + Math.max(0, Number(it.actualQty) || 0), 0);
  const achievementPct =
    totalPlannedQty > 0 ? Math.min(200, Math.round((totalActualQty / totalPlannedQty) * 100)) : 0;
  return { totalTasks: checked.length, totalPlannedQty, totalActualQty, achievementPct };
}

export async function getAsperReportById(reportId) {
  if (!reportId) return null;
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, COLLECTION, reportId));
      return snap.exists() ? { reportId: snap.id, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap();
  return all[reportId] ? { reportId, ...all[reportId] } : null;
}

/**
 * Query laporan Asper. Semua filter bersifat persamaan (tanpa indeks komposit).
 */
export async function queryAsperReports({ date, shiftCode, uid, year, month } = {}) {
  const constraints = [];
  if (date) constraints.push(['date', date]);
  if (shiftCode) constraints.push(['shiftCode', String(shiftCode).toUpperCase()]);
  if (uid) constraints.push(['asper.uid', uid]);
  if (year) constraints.push(['year', Number(year)]);
  if (month) constraints.push(['month', Number(month)]);

  let list;
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(
      query(collection(db, COLLECTION), ...constraints.map(([f, v]) => where(f, '==', v)))
    );
    list = snap.docs.map((d) => ({ reportId: d.id, ...d.data() }));
  } else {
    const getVal = (obj, path) => path.split('.').reduce((o, k) => o?.[k], obj);
    list = Object.entries(readLocalMap())
      .map(([id, v]) => ({ reportId: id, ...v }))
      .filter((r) => constraints.every(([f, v]) => getVal(r, f) === v));
  }
  return list.sort((a, b) => {
    const cmp = String(b.date || '').localeCompare(String(a.date || ''));
    return cmp !== 0 ? cmp : String(a.shiftCode || '').localeCompare(String(b.shiftCode || ''));
  });
}

export async function saveAsperReport(
  {
    date,
    shiftCode,
    shiftLabel = '',
    placement,
    items = [],
    coordinationNote = '',
    handoverNote = '',
    photoFileIds = [],
    status = 'draft'
  },
  currentUser
) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk menyimpan laporan.');
  if (!['draft', 'submitted'].includes(status)) throw new Error('Status laporan tidak valid.');
  if (!placement?.placementId || !(placement.unitIds || []).length) {
    throw new Error('Buat penempatan harian terlebih dahulu sebelum mengisi laporan.');
  }
  const cleanDate = String(date || '').trim();
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  const reportId = getAsperReportDocId(cleanDate, cleanShift, currentUser.uid);
  const existing = await getAsperReportById(reportId);
  if (existing?.verification?.locked) {
    throw new Error('Laporan sudah disetujui & terkunci, tidak dapat diubah.');
  }

  const cleanItems = (Array.isArray(items) ? items : []).map((it) => ({
    taskId: it.taskId,
    title: it.title,
    unitLabel: it.unitLabel || 'kali',
    category: it.category || 'Rutin',
    checked: Boolean(it.checked),
    plannedQty: Math.max(0, Math.min(999, Number(it.plannedQty) || 0)),
    actualQty: Math.max(0, Math.min(999, Number(it.actualQty) || 0))
  }));
  const summary = computeAsperReportSummary(cleanItems);
  if (status === 'submitted' && summary.totalTasks === 0) {
    throw new Error('Pilih minimal 1 kegiatan yang dikerjakan sebelum mengirim laporan.');
  }

  const [yearStr, monthStr] = cleanDate.split('-');
  const nowIso = new Date().toISOString();
  const payload = {
    reportId,
    date: cleanDate,
    year: Number(yearStr),
    month: Number(monthStr),
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || placement.shiftLabel || `Shift ${cleanShift}`).trim(),
    asper: {
      uid: currentUser.uid,
      name: currentUser.displayName || currentUser.username || currentUser.uid,
      nip: currentUser.nip || ''
    },
    placementId: placement.placementId,
    placementStatus: placement.status || 'proposed',
    unitIds: placement.unitIds,
    units: placement.units || [],
    items: cleanItems,
    summary,
    coordinationNote: String(coordinationNote || '').trim().slice(0, 400),
    handoverNote: String(handoverNote || '').trim().slice(0, 600),
    photoFileIds: (Array.isArray(photoFileIds) ? photoFileIds : []).slice(0, 3),
    status,
    hadRevision: Boolean(existing?.hadRevision),
    verification: {
      locked: false,
      verifiedByUid: null,
      verifiedByName: null,
      verifiedByRole: null,
      verifiedAt: null,
      note: ''
    },
    submittedAt: status === 'submitted' ? nowIso : existing?.submittedAt || null,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, COLLECTION, reportId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: false }
    );
  } else {
    const all = readLocalMap();
    all[reportId] = payload;
    writeLocalMap(all);
  }
  return payload;
}

export async function verifyAsperReport(reportId, { decision, note = '' }, currentUser) {
  if (!currentUser?.uid) throw new Error('Anda harus login untuk memverifikasi laporan.');
  if (!['approved', 'revision'].includes(decision)) throw new Error('Keputusan tidak valid.');
  const cleanNote = String(note || '').trim().slice(0, 400);
  if (decision === 'revision' && !cleanNote) throw new Error('Catatan revisi wajib diisi.');

  const existing = await getAsperReportById(reportId);
  if (!existing) throw new Error('Laporan tidak ditemukan.');
  if (existing.status !== 'submitted' && currentUser.role !== 'admin') {
    throw new Error('Hanya laporan berstatus "Menunggu Verifikasi" yang dapat diverifikasi.');
  }

  const nowIso = new Date().toISOString();
  const fields = {
    status: decision,
    hadRevision: decision === 'revision' ? true : Boolean(existing.hadRevision),
    verification: {
      locked: decision === 'approved',
      verifiedByUid: currentUser.uid,
      verifiedByName: currentUser.displayName || currentUser.username || 'Verifikator',
      verifiedByRole: currentUser.role || 'supervisor',
      verifiedAt: nowIso,
      note: cleanNote
    },
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, COLLECTION, reportId), { ...fields, serverUpdatedAt: serverTimestamp() });
  } else {
    const all = readLocalMap();
    all[reportId] = { ...existing, ...fields };
    writeLocalMap(all);
  }
  return { ...existing, ...fields };
}
