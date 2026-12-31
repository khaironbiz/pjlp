import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase.js';
import { normalizeRosterRoleId } from './rosterService.js';

const LOCAL_ROLE_TASKS_KEY = 'pjlp_local_role_tasks_v1';
const LOCAL_DAILY_PLANS_KEY = 'pjlp_local_daily_plans_v1';

export const SAMPLE_ROLE_TASKS = {
  asper: [
    { taskId: 'asper-1', title: 'Membantu personal hygiene pasien (mandi, oral hygiene, ganti linen)', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 1 },
    { taskId: 'asper-2', title: 'Membantu mobilisasi / alih baring pasien', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 2 },
    { taskId: 'asper-3', title: 'Membantu pemberian makan & minum pasien', unitLabel: 'pasien', category: 'Rutin', defaultQty: 5, active: true, order: 3 },
    { taskId: 'asper-4', title: 'Menyiapkan & merapikan tempat tidur pasien (bed making)', unitLabel: 'bed', category: 'Rutin', defaultQty: 6, active: true, order: 4 },
    { taskId: 'asper-5', title: 'Membantu mengantar pasien ke unit penunjang (radiologi/lab/fisioterapi)', unitLabel: 'kali', category: 'Rutin', defaultQty: 3, active: true, order: 5 },
    { taskId: 'asper-6', title: 'Membersihkan & menyiapkan alat medis non-kritikal', unitLabel: 'set', category: 'Rutin', defaultQty: 4, active: true, order: 6 }
  ],
  cleaner: [
    { taskId: 'cleaner-1', title: 'Pembersihan lantai & koridor ruangan (sweeping & mopping)', unitLabel: 'area', category: 'Rutin', defaultQty: 3, active: true, order: 1 },
    { taskId: 'cleaner-2', title: 'Pembersihan & disinfeksi toilet pasien/petugas', unitLabel: 'unit', category: 'Rutin', defaultQty: 4, active: true, order: 2 },
    { taskId: 'cleaner-3', title: 'Pengangkutan sampah medis & non-medis ke TPS', unitLabel: 'kali', category: 'Rutin', defaultQty: 2, active: true, order: 3 }
  ],
  porter: [
    { taskId: 'porter-1', title: 'Antar-jemput pasien antar unit/instalasi', unitLabel: 'pasien', category: 'Rutin', defaultQty: 6, active: true, order: 1 },
    { taskId: 'porter-2', title: 'Pengantaran sampel laboratorium / berkas rekam medis', unitLabel: 'kali', category: 'Rutin', defaultQty: 5, active: true, order: 2 },
    { taskId: 'porter-3', title: 'Distribusi tabung oksigen / logistik ruangan', unitLabel: 'kali', category: 'Rutin', defaultQty: 3, active: true, order: 3 }
  ],
  pramu_saji: [
    { taskId: 'pramu-1', title: 'Distribusi makanan pasien sesuai diet', unitLabel: 'pasien', category: 'Rutin', defaultQty: 15, active: true, order: 1 },
    { taskId: 'pramu-2', title: 'Pengambilan & pembersihan alat makan pasien', unitLabel: 'set', category: 'Rutin', defaultQty: 15, active: true, order: 2 }
  ],
  keamanan: [
    { taskId: 'keamanan-1', title: 'Patroli keamanan area gedung & rawat inap', unitLabel: 'kali', category: 'Rutin', defaultQty: 4, active: true, order: 1 },
    { taskId: 'keamanan-2', title: 'Pengaturan jam besuk & ketertiban pengunjung', unitLabel: 'sesi', category: 'Rutin', defaultQty: 2, active: true, order: 2 }
  ],
  supervisor: [
    { taskId: 'spv-1', title: 'Keliling supervisi ruangan & cek kepatuhan SOP', unitLabel: 'ruangan', category: 'Rutin', defaultQty: 5, active: true, order: 1 },
    { taskId: 'spv-2', title: 'Verifikasi kehadiran & kelengkapan SDM shift', unitLabel: 'sesi', category: 'Rutin', defaultQty: 1, active: true, order: 2 }
  ]
};

function readLocalMap(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalMap(key, map) {
  localStorage.setItem(key, JSON.stringify(map));
}

export function normalizeRoleTaskItem(raw, idx = 0) {
  const title = String(raw?.title || '').trim();
  const taskId =
    String(raw?.taskId || '').trim() ||
    `task-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
  const unitLabel = String(raw?.unitLabel || 'kali').trim() || 'kali';
  const category = raw?.category === 'Tambahan' ? 'Tambahan' : 'Rutin';
  const defaultQty = Math.max(1, parseInt(raw?.defaultQty, 10) || 1);
  return {
    taskId,
    title,
    unitLabel,
    category,
    defaultQty,
    active: raw?.active !== false,
    order: Number.isFinite(Number(raw?.order)) ? Number(raw.order) : idx + 1
  };
}

export async function getRoleTasks(roleId) {
  const cleanRole = normalizeRosterRoleId(roleId);
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'role_tasks', cleanRole));
      if (!snap.exists()) return [];
      const data = snap.data();
      return (Array.isArray(data?.tasks) ? data.tasks : [])
        .map((t, i) => normalizeRoleTaskItem(t, i))
        .filter((t) => t.title)
        .sort((a, b) => a.order - b.order);
    } catch {
      return [];
    }
  }
  const all = readLocalMap(LOCAL_ROLE_TASKS_KEY);
  const entry = all[cleanRole];
  return (Array.isArray(entry?.tasks) ? entry.tasks : [])
    .map((t, i) => normalizeRoleTaskItem(t, i))
    .filter((t) => t.title)
    .sort((a, b) => a.order - b.order);
}

export async function saveRoleTasks(roleId, tasksList, currentUser) {
  const cleanRole = normalizeRosterRoleId(roleId);
  const normalized = (Array.isArray(tasksList) ? tasksList : [])
    .map((t, i) => normalizeRoleTaskItem({ ...t, order: i + 1 }, i))
    .filter((t) => t.title);

  const payload = {
    roleId: cleanRole,
    tasks: normalized,
    updatedBy: currentUser?.displayName || currentUser?.username || 'Admin',
    updatedAt: new Date().toISOString()
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'role_tasks', cleanRole),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return normalized;
  }

  const all = readLocalMap(LOCAL_ROLE_TASKS_KEY);
  all[cleanRole] = payload;
  writeLocalMap(LOCAL_ROLE_TASKS_KEY, all);
  return normalized;
}

export function getDailyPlanDocId(date, roleId, shiftCode, uid) {
  const cleanRole = normalizeRosterRoleId(roleId);
  const cleanShift = String(shiftCode || 'P').trim().toUpperCase();
  return `${cleanRole}__${date}__${cleanShift}__${uid}`;
}

export async function getDailyActivityPlan({ date, roleId, shiftCode, uid }) {
  if (!date || !roleId || !shiftCode || !uid) return null;
  const docId = getDailyPlanDocId(date, roleId, shiftCode, uid);
  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, 'daily_activity_plans', docId));
      return snap.exists() ? { planId: docId, ...snap.data() } : null;
    } catch {
      return null;
    }
  }
  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  return all[docId] ? { planId: docId, ...all[docId] } : null;
}

export async function getDailyActivityPlansForUserDate({ date, roleId, uid }) {
  if (!date || !roleId || !uid) return {};
  const cleanRole = normalizeRosterRoleId(roleId);
  if (isFirebaseConfigured && db) {
    try {
      const q = query(
        collection(db, 'daily_activity_plans'),
        where('date', '==', date),
        where('roleId', '==', cleanRole),
        where('uid', '==', uid)
      );
      const snap = await getDocs(q);
      const map = {};
      snap.docs.forEach((d) => {
        const data = d.data();
        if (data?.shiftCode) {
          map[data.shiftCode] = { planId: d.id, ...data };
        }
      });
      return map;
    } catch {
      return {};
    }
  }
  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  const map = {};
  for (const [id, data] of Object.entries(all)) {
    if (data?.date === date && data?.roleId === cleanRole && data?.uid === uid && data?.shiftCode) {
      map[data.shiftCode] = { planId: id, ...data };
    }
  }
  return map;
}

export async function saveDailyActivityPlan(
  {
    date,
    roleId,
    shiftCode,
    shiftLabel = '',
    shiftStart = '',
    shiftEnd = '',
    items = [],
    note = ''
  },
  currentUser
) {
  if (!date || !roleId || !shiftCode) {
    throw new Error('Tanggal, role, dan shift wajib ditentukan.');
  }
  if (!currentUser?.uid) {
    throw new Error('Pengguna tidak valid.');
  }

  const cleanRole = normalizeRosterRoleId(roleId);
  const cleanShift = String(shiftCode).trim().toUpperCase();
  const docId = getDailyPlanDocId(date, cleanRole, cleanShift, currentUser.uid);

  const normalizedItems = (Array.isArray(items) ? items : [])
    .filter((it) => it && it.checked)
    .map((it) => ({
      taskId: String(it.taskId || ''),
      title: String(it.title || '').trim(),
      unitLabel: String(it.unitLabel || 'kali').trim() || 'kali',
      category: it.category === 'Tambahan' ? 'Tambahan' : 'Rutin',
      plannedQty: Math.max(1, parseInt(it.plannedQty, 10) || 1),
      checked: true
    }))
    .filter((it) => it.title);

  if (normalizedItems.length === 0) {
    throw new Error('Pilih minimal 1 kegiatan rutin dengan qty minimal 1.');
  }

  const nowIso = new Date().toISOString();
  const payload = {
    planId: docId,
    date,
    roleId: cleanRole,
    shiftCode: cleanShift,
    shiftLabel: String(shiftLabel || cleanShift).trim(),
    shiftStart: String(shiftStart || '').trim(),
    shiftEnd: String(shiftEnd || '').trim(),
    uid: currentUser.uid,
    userName: currentUser.displayName || currentUser.username || 'Petugas',
    items: normalizedItems,
    totalTasks: normalizedItems.length,
    totalQty: normalizedItems.reduce((sum, it) => sum + (Number(it.plannedQty) || 0), 0),
    note: String(note || '').trim().slice(0, 500),
    status: 'planned',
    updatedAt: nowIso
  };

  if (isFirebaseConfigured && db) {
    await setDoc(
      doc(db, 'daily_activity_plans', docId),
      { ...payload, serverUpdatedAt: serverTimestamp() },
      { merge: true }
    );
    return payload;
  }

  const all = readLocalMap(LOCAL_DAILY_PLANS_KEY);
  const prev = all[docId] || {};
  all[docId] = {
    createdAt: prev.createdAt || nowIso,
    ...payload
  };
  writeLocalMap(LOCAL_DAILY_PLANS_KEY, all);
  return all[docId];
}
